package main

import (
	"context"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/base64"
	"errors"
	"net/http"
	"net/mail"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

const accountSchema = `
 CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
  secret TEXT NOT NULL, admin INTEGER NOT NULL, disabled INTEGER NOT NULL DEFAULT 0,
  quota INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL
 );
 CREATE TABLE IF NOT EXISTS project_owners (
  project TEXT PRIMARY KEY, owner TEXT NOT NULL
 );
 CREATE INDEX IF NOT EXISTS owner_projects ON project_owners(owner);
 CREATE TABLE IF NOT EXISTS sessions (
  digest BLOB PRIMARY KEY, account TEXT NOT NULL, expires INTEGER NOT NULL
 );
 CREATE INDEX IF NOT EXISTS session_account ON sessions(account);
 CREATE TABLE IF NOT EXISTS asset_usage (
  project TEXT NOT NULL, asset TEXT NOT NULL, bytes INTEGER NOT NULL, PRIMARY KEY(project,asset)
 );
 CREATE TABLE IF NOT EXISTS link_access (
  project TEXT PRIMARY KEY, viewing TEXT NOT NULL, downloading TEXT NOT NULL,
  expires INTEGER NOT NULL, revision INTEGER NOT NULL
 );
 CREATE TABLE IF NOT EXISTS link_sessions (
  digest BLOB PRIMARY KEY, link TEXT NOT NULL, scope TEXT NOT NULL, revision INTEGER NOT NULL,
  expires INTEGER NOT NULL
 );`

const sessionName = "polka_session"
const maxQuota = 1 << 52

type account struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Email    string `json:"email"`
	Admin    bool   `json:"admin"`
	Disabled bool   `json:"disabled"`
	Quota    int64  `json:"quota"`
	Used     int64  `json:"used"`
	Language string `json:"language,omitempty"`
}
type accountInput struct {
	Name     string `json:"name"`
	Email    string `json:"email"`
	Password string `json:"password"`
	Current  string `json:"current"`
	Quota    int64  `json:"quota"`
	Disabled bool   `json:"disabled"`
	Remember bool   `json:"remember"`
}

type accountContext struct{}

func currentAccount(r *http.Request) account { return r.Context().Value(accountContext{}).(account) }

func randomSecret() string {
	raw := make([]byte, 32)
	rand.Read(raw)
	return base64.RawURLEncoding.EncodeToString(raw)
}
func digest(raw string) []byte {
	hash := sha256.Sum256([]byte(raw))
	return hash[:]
}
func passwordHash(password string, minimum int) (string, error) {
	if utf8.RuneCountInString(strings.TrimSpace(password)) < minimum || len(password) > 512 {
		return "", problem{400, "password"}
	}
	salt := make([]byte, 16)
	rand.Read(salt)
	hash, err := pbkdf2.Key(sha256.New, password, salt, 600000, 32)
	if err != nil {
		return "", err
	}
	return "p1:" + base64.RawStdEncoding.EncodeToString(append(salt, hash...)), nil
}
func matchesPassword(password, encoded string) bool {
	raw, err := base64.RawStdEncoding.DecodeString(strings.TrimPrefix(encoded, "p1:"))
	valid := err == nil && len(raw) == 48 && strings.HasPrefix(encoded, "p1:")
	if !valid {
		raw = make([]byte, 48)
	}
	hash, err := pbkdf2.Key(sha256.New, password, raw[:16], 600000, 32)
	return err == nil && subtle.ConstantTimeCompare(hash, raw[16:]) == 1 && valid
}

type attemptWindow struct {
	until time.Time
	count int
}
type attempts struct {
	sync.Mutex
	windows map[string]attemptWindow
}

func (a *attempts) allow(key string) bool {
	a.Lock()
	defer a.Unlock()
	now := time.Now()
	if a.windows == nil {
		a.windows = make(map[string]attemptWindow)
	}
	for k, window := range a.windows {
		if !now.Before(window.until) {
			delete(a.windows, k)
		}
	}
	window := a.windows[key]
	if window.count >= 8 {
		return false
	}
	if window.count == 0 {
		window.until = now.Add(time.Minute)
	}
	window.count++
	a.windows[key] = window
	return true
}
func (a *attempts) reset(key string) {
	a.Lock()
	defer a.Unlock()
	delete(a.windows, key)
}

var retryLater = problem{429, "too_many"}
var signInRequired = problem{401, "sign_in"}
var wrongPassword = problem{401, "credentials"}
var forbidden = problem{403, "forbidden"}

func setCookie(w http.ResponseWriter, r *http.Request, name, value, path string, age int) {
	http.SetCookie(w, &http.Cookie{Name: name, Value: value, Path: path, MaxAge: age, Secure: r.TLS != nil || r.URL.Scheme == "https", HttpOnly: true, SameSite: http.SameSiteLaxMode})
}
func beginSession(db executor, id string, remember bool) (string, int, error) {
	ttl := 24 * time.Hour
	age := 0
	if remember {
		ttl = 30 * 24 * time.Hour
		age = int(ttl.Seconds())
	}
	value := randomSecret()
	if _, err := db.Exec("DELETE FROM sessions WHERE expires<=?", time.Now().Unix()); err != nil {
		return "", 0, err
	}
	_, err := db.Exec("INSERT INTO sessions VALUES (?,?,?)", digest(value), id, time.Now().Add(ttl).Unix())
	return value, age, err
}

func (s *app) identify(r *http.Request) (account, error) {
	var a account
	c, err := r.Cookie(sessionName)
	if err != nil || c.Value == "" {
		return a, signInRequired
	}
	err = s.db.QueryRow(`SELECT a.id,a.name,a.email,a.admin,a.quota FROM accounts a
 JOIN sessions s ON s.account=a.id WHERE s.digest=? AND s.expires>? AND a.disabled=0`,
		digest(c.Value), time.Now().Unix()).Scan(&a.ID, &a.Name, &a.Email, &a.Admin, &a.Quota)
	if errors.Is(err, sql.ErrNoRows) {
		return a, signInRequired
	}
	return a, err
}
func (s *app) private(fn route) route {
	return func(w http.ResponseWriter, r *http.Request) error {
		a, err := s.identify(r)
		if err != nil {
			return err
		}
		if key := r.PathValue("key"); key != "" {
			var ok int
			if err = s.db.QueryRow("SELECT 1 FROM project_owners WHERE owner=? AND project=?", a.ID, key).Scan(&ok); err != nil {
				return err
			}
		}
		return fn(w, r.WithContext(context.WithValue(r.Context(), accountContext{}, a)))
	}
}

const usedSQL = `SELECT COALESCE(SUM(bytes),0) FROM asset_usage u JOIN project_owners o ON o.project=u.project WHERE o.owner=?`

func (s *app) session(w http.ResponseWriter, r *http.Request) error {
	a, err := s.identify(r)
	if err == nil {
		if err = s.db.QueryRow(usedSQL, a.ID).Scan(&a.Used); err != nil {
			return err
		}
		if err = s.db.QueryRow("SELECT COALESCE((SELECT language FROM preferences WHERE account=?),'')", a.ID).Scan(&a.Language); err != nil {
			return err
		}
		c, err := configuration(s.db)
		if err != nil {
			return err
		}
		total, free := diskSpace(s.root)
		physicalFree := free
		if free >= 0 {
			free = max(0, free-c.Reserve)
		}
		if a.Quota > 0 && (free < 0 || a.Quota-a.Used < free) {
			free = max(0, a.Quota-a.Used)
		}
		result := map[string]any{"account": a, "available": free, "version": version, "origin": s.publicOrigin()}
		if a.Admin {
			result["disk"] = map[string]int64{"total": total, "free": physicalFree}
		}
		return respond(w, 200, result)
	}
	if err != signInRequired {
		return err
	}
	var count int
	if err = s.db.QueryRow("SELECT COUNT(*) FROM accounts").Scan(&count); err != nil {
		return err
	}
	return respond(w, 200, map[string]bool{"setup": count == 0})
}
func validateAccount(input *accountInput) error {
	input.Email = strings.ToLower(strings.TrimSpace(input.Email))
	input.Name = strings.TrimSpace(input.Name)
	addr, err := mail.ParseAddress(input.Email)
	if err != nil || addr.Address != input.Email || len(input.Email) > 254 {
		return problem{400, "email"}
	}
	if input.Name == "" || !validText(input.Name, 80) || input.Quota < 0 || input.Quota > maxQuota {
		return invalid
	}
	return nil
}
func (s *app) addAccount(w http.ResponseWriter, r *http.Request) error {
	setup := r.Pattern == "POST /api/session/setup"
	if !setup && !currentAccount(r).Admin {
		return forbidden
	}
	var input accountInput
	if err := readJSON(r, &input, 8192); err != nil {
		return err
	}
	if err := validateAccount(&input); err != nil {
		return err
	}
	if setup {
		var exists bool
		if err := s.db.QueryRow("SELECT EXISTS(SELECT 1 FROM accounts)").Scan(&exists); err != nil {
			return err
		}
		if exists {
			return forbidden
		}
		input.Quota = 0
	}
	hash, err := passwordHash(input.Password, 8)
	if err != nil {
		return err
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var count int
	if err = tx.QueryRow("SELECT COUNT(*) FROM accounts").Scan(&count); err != nil {
		return err
	}
	if setup != (count == 0) {
		return forbidden
	}
	var used bool
	if err = tx.QueryRow("SELECT EXISTS(SELECT 1 FROM accounts WHERE email=?)", input.Email).Scan(&used); err != nil {
		return err
	}
	if used {
		return problem{409, "email_taken"}
	}
	id := token()
	if _, err = tx.Exec("INSERT INTO accounts(id,name,email,secret,admin,quota,created) VALUES(?,?,?,?,?,?,?)", id, input.Name, input.Email, hash, setup, input.Quota, time.Now().Unix()); err != nil {
		return err
	}
	var cookie string
	var age int
	if setup {
		// Claim pre-account projects exactly once, in the same transaction as setup.
		if _, err = tx.Exec("INSERT INTO project_owners(project,owner) SELECT id,? FROM projects", id); err != nil {
			return err
		}
		cookie, age, err = beginSession(tx, id, input.Remember)
		if err != nil {
			return err
		}
	}
	if err = tx.Commit(); err != nil {
		return err
	}
	if setup {
		setCookie(w, r, sessionName, cookie, "/", age)
	}
	return respond(w, 201, map[string]string{"id": id})
}
func (s *app) login(w http.ResponseWriter, r *http.Request) error {
	var input accountInput
	if err := readJSON(r, &input, 8192); err != nil {
		return err
	}
	var id, secret string
	err := s.db.QueryRow("SELECT id,secret FROM accounts WHERE email=? AND disabled=0", strings.ToLower(strings.TrimSpace(input.Email))).Scan(&id, &secret)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	scope := "login:" + id
	if !s.attempts.allow(scope) {
		return retryLater
	}
	if !matchesPassword(input.Password, secret) {
		return wrongPassword
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var ok bool
	if err = tx.QueryRow("SELECT EXISTS(SELECT 1 FROM accounts WHERE id=? AND secret=? AND disabled=0)", id, secret).Scan(&ok); err != nil {
		return err
	}
	if !ok {
		return wrongPassword
	}
	cookie, age, err := beginSession(tx, id, input.Remember)
	if err != nil {
		return err
	}
	if err = tx.Commit(); err != nil {
		return err
	}
	s.attempts.reset(scope)
	setCookie(w, r, sessionName, cookie, "/", age)
	return respond(w, 200, map[string]string{"id": id})
}
func (s *app) logout(w http.ResponseWriter, r *http.Request) error {
	if c, err := r.Cookie(sessionName); err == nil {
		if _, err = s.db.Exec("DELETE FROM sessions WHERE digest=?", digest(c.Value)); err != nil {
			return err
		}
	}
	setCookie(w, r, sessionName, "", "/", -1)
	return respond(w, 200, map[string]bool{"ok": true})
}
func (s *app) accounts(w http.ResponseWriter, r *http.Request) error {
	if !currentAccount(r).Admin {
		return forbidden
	}
	rows, err := s.db.Query(`SELECT a.id,a.name,a.email,a.admin,a.quota,a.disabled,COALESCE(SUM(u.bytes),0),
 COALESCE(SUM(CASE WHEN u.bytes>0 THEN json_extract(f.data,'$.size') ELSE 0 END),0),
 COUNT(CASE WHEN u.bytes>0 AND json_extract(f.data,'$.kind')='image' THEN 1 END),
 COUNT(CASE WHEN u.bytes>0 AND json_extract(f.data,'$.kind')='video' THEN 1 END)
 FROM accounts a LEFT JOIN project_owners o ON o.owner=a.id LEFT JOIN asset_usage u ON u.project=o.project
 LEFT JOIN assets f ON f.project=u.project AND f.id=u.asset
 GROUP BY a.id ORDER BY a.admin DESC,a.created,a.name`)
	if err != nil {
		return err
	}
	defer rows.Close()
	list := []account{}
	var originals, photos, videos int64
	for rows.Next() {
		var size, nPhoto, nVideo int64
		var a account
		if err = rows.Scan(&a.ID, &a.Name, &a.Email, &a.Admin, &a.Quota, &a.Disabled, &a.Used, &size, &nPhoto, &nVideo); err != nil {
			return err
		}
		list = append(list, a)
		originals += size
		photos += nPhoto
		videos += nVideo
	}
	if err = rows.Err(); err != nil {
		return err
	}
	total, free := diskSpace(s.root)
	c, err := configuration(s.db)
	if err != nil {
		return err
	}
	return respond(w, 200, map[string]any{"accounts": list, "free": free, "total": total, "reserve": c.Reserve, "originals": originals, "photos": photos, "videos": videos})
}
func (s *app) updateAccount(w http.ResponseWriter, r *http.Request) error {
	actor := currentAccount(r)
	var input accountInput
	if err := readJSON(r, &input, 8192); err != nil {
		return err
	}
	id := r.PathValue("id")
	changePassword := id == ""
	if changePassword {
		id = actor.ID
	} else if !actor.Admin {
		return forbidden
	}
	if input.Quota < 0 || input.Quota > maxQuota {
		return invalid
	}
	var hash, previous string
	if changePassword {
		if err := s.db.QueryRow("SELECT secret FROM accounts WHERE id=?", id).Scan(&previous); err != nil {
			return err
		}
		if !s.attempts.allow("password:" + id) {
			return retryLater
		}
		if !matchesPassword(input.Current, previous) {
			return problem{400, "current_password"}
		}
		s.attempts.reset("password:" + id)
	}
	if changePassword || input.Password != "" {
		if !changePassword && id == actor.ID {
			return forbidden
		}
		var err error
		hash, err = passwordHash(input.Password, 8)
		if err != nil {
			return err
		}
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var admin bool
	if err = tx.QueryRow("SELECT admin FROM accounts WHERE id=?", id).Scan(&admin); err != nil {
		return err
	}
	if !changePassword {
		if admin && input.Disabled {
			return forbidden
		}
		if _, err = tx.Exec("UPDATE accounts SET quota=?, disabled=? WHERE id=?", input.Quota, input.Disabled, id); err != nil {
			return err
		}
	}
	if hash != "" {
		result, err := tx.Exec("UPDATE accounts SET secret=? WHERE id=? AND (?='' OR secret=?)", hash, id, previous, previous)
		if err != nil {
			return err
		}
		if n, _ := result.RowsAffected(); n != 1 {
			return problem{409, "conflict"}
		}
	}
	if hash != "" || input.Disabled {
		if _, err = tx.Exec("DELETE FROM sessions WHERE account=?", id); err != nil {
			return err
		}
	}
	if changePassword {
		value, age, err := beginSession(tx, id, input.Remember)
		if err != nil {
			return err
		}
		if err = tx.Commit(); err != nil {
			return err
		}
		setCookie(w, r, sessionName, value, "/", age)
	} else if err = tx.Commit(); err != nil {
		return err
	}
	return respond(w, 200, map[string]bool{"ok": true})
}
func (s *app) accountRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/session", route(s.session))
	mux.Handle("POST /api/session/setup", route(s.addAccount))
	mux.Handle("POST /api/session/login", route(s.login))
	mux.Handle("POST /api/session/logout", route(s.logout))
	mux.Handle("PUT /api/session/password", s.private(s.updateAccount))
	mux.Handle("PUT /api/session/preferences", s.private(s.preferences))
	mux.Handle("GET /api/admin/settings", s.private(s.serverSettings))
	mux.Handle("PUT /api/admin/settings", s.private(s.serverSettings))
	mux.Handle("GET /api/accounts", s.private(s.accounts))
	mux.Handle("POST /api/accounts", s.private(s.addAccount))
	mux.Handle("PUT /api/accounts/{id}", s.private(s.updateAccount))
}
