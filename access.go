package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"
)

// Only the booleans and the deadline are returned to the studio.
type linkPolicy struct {
	viewing, downloading string
	expires              int64
	revision             int
}
type policyInput struct {
	View, Download *string
	Expires        int64
	Revision       int
}

func policyFor(db queryRow, key string) (linkPolicy, error) {
	var p linkPolicy
	err := db.QueryRow("SELECT viewing,downloading,expires,revision FROM link_access WHERE project=?", key).Scan(&p.viewing, &p.downloading, &p.expires, &p.revision)
	if errors.Is(err, sql.ErrNoRows) {
		err = nil
	}
	return p, err
}
func (s *app) policyInfo(w http.ResponseWriter, r *http.Request) error {
	p, err := policyFor(s.db, r.PathValue("key"))
	if err != nil {
		return err
	}
	return respond(w, 200, map[string]any{"view": p.viewing != "", "download": p.downloading != "", "expires": p.expires, "revision": p.revision})
}

type publication struct {
	policy      linkPolicy
	liveVersion int
}

func (s *app) preparePublication(r *http.Request, key, action string, version int, input *policyInput) (*publication, error) {
	if action != "publish" && action != "access" {
		return nil, nil
	}
	if action == "access" && input == nil {
		return nil, invalid
	}
	p, err := policyFor(s.db, key)
	if err != nil {
		return nil, err
	}
	if input != nil {
		if input.Revision != p.revision {
			return nil, problem{409, "conflict"}
		}
		if input.Expires < 0 || input.Expires > 253402300800 {
			return nil, invalid
		}
		p.expires = input.Expires
		// Omitted passwords stay unchanged. An explicit empty string removes one.
		for _, field := range []struct{ value, hash *string }{{input.View, &p.viewing}, {input.Download, &p.downloading}} {
			if field.value == nil {
				continue
			}
			*field.hash = ""
			if *field.value != "" {
				*field.hash, err = passwordHash(*field.value, 4)
				if err != nil {
					return nil, problem{400, "link_password"}
				}
			}
		}
	}
	plan := &publication{policy: p}
	var source record
	if action == "access" {
		var token string
		err = s.db.QueryRow("SELECT link FROM projects WHERE id=? AND published IS NOT NULL", key).Scan(&token)
		if err != nil {
			return nil, err
		}
		source, err = s.get(token, true)
		if err == nil {
			plan.liveVersion = *source.LiveVersion
		}
	} else {
		source, err = s.get(key, false)
	}
	if err != nil {
		return nil, err
	}
	if source.Version != version {
		return nil, problem{409, "conflict"}
	}
	if action == "publish" && len(source.Items) == 0 {
		return nil, problem{400, "empty"}
	}
	if p.downloading != "" {
		if err = s.preparePlayback(r.Context(), currentAccount(r).ID, source); err != nil {
			return nil, err
		}
	}
	return plan, nil
}

// Commit permissions with the publication so a new link is never briefly public.
func applyAccess(tx *sql.Tx, key, action string, m metadata, plan *publication) error {
	if action == "save" {
		return nil
	}
	before, err := policyFor(tx, key)
	if err != nil {
		return err
	}
	after := before
	if action != "unpublish" {
		if plan == nil || plan.policy.revision != before.revision {
			return problem{409, "conflict"}
		}
		if action == "access" && (m.LiveVersion == nil || *m.LiveVersion != plan.liveVersion) {
			return problem{409, "conflict"}
		}
		after = plan.policy
		if before == after {
			return nil
		}
	}
	if m.Link != nil {
		if _, err = tx.Exec("DELETE FROM link_sessions WHERE link=?", *m.Link); err != nil {
			return err
		}
	}
	_, err = tx.Exec("INSERT OR REPLACE INTO link_access VALUES(?,?,?,?,?)", key, after.viewing, after.downloading, after.expires, before.revision+1)
	return err
}

type publicAccess struct {
	link    string
	policy  linkPolicy
	gallery record
}
type accessContext struct{}

func (s *app) hasProof(r *http.Request, a publicAccess, scope string) (bool, error) {
	c, err := r.Cookie("polka_" + scope)
	if err != nil || c.Value == "" {
		return false, nil
	}
	var valid bool
	err = s.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM link_sessions WHERE digest=? AND link=? AND scope=? AND revision=? AND expires>?)`, digest(c.Value), a.link, scope, a.policy.revision, time.Now().Unix()).Scan(&valid)
	return valid, err
}

func authorizedLink(r *http.Request) publicAccess {
	return r.Context().Value(accessContext{}).(publicAccess)
}
func (l *library) requestedProject(r *http.Request, live bool) (record, error) {
	if live {
		return authorizedLink(r).gallery, nil
	}
	return l.get(r.PathValue("key"), false)
}
func (s *app) protect(fn route) route {
	return func(w http.ResponseWriter, r *http.Request) error {
		a := publicAccess{link: r.PathValue("key")}
		p := &a.policy
		page := r.Pattern == "GET /g/{key}/{$}"
		// Read the publication and its policy in the same SQLite snapshot. A
		// concurrent publish must not pair old permissions with new content.
		var published []byte
		err := s.db.QueryRow(`SELECT p.id,p.published,
    coalesce(a.viewing,''),coalesce(a.downloading,''),coalesce(a.expires,0),coalesce(a.revision,0)
    FROM projects p LEFT JOIN link_access a ON a.project=p.id WHERE p.link=? AND p.published IS NOT NULL`,
			a.link).Scan(&a.gallery.ID, &published, &p.viewing, &p.downloading, &p.expires, &p.revision)
		if err != nil {
			return err
		}
		if err = json.Unmarshal(published, &a.gallery.project); err != nil {
			return err
		}
		r = r.WithContext(context.WithValue(r.Context(), accessContext{}, a))
		if p.expires > 0 && time.Now().Unix() >= p.expires {
			if page {
				return a.gate(w, 410)
			}
			return problem{410, "expired"}
		}
		if r.Pattern == "POST /g/{key}/unlock" {
			return fn(w, r)
		}
		if p.viewing != "" {
			ok, err := s.hasProof(r, a, "view")
			if err != nil {
				return err
			}
			if !ok {
				if page {
					return a.gate(w, 401)
				}
				return problem{401, "view"}
			}
		}
		if p.downloading != "" && (r.Pattern == "GET /g/{key}/archive" || r.PathValue("kind") == "original") {
			allowed, err := s.hasProof(r, a, "download")
			if err != nil {
				return err
			}
			if !allowed {
				return problem{403, "download"}
			}
		}
		return fn(w, r)
	}
}
func (s *app) downloadStatus(w http.ResponseWriter, r *http.Request) error {
	a := authorizedLink(r)
	allowed := a.policy.downloading == ""
	if !allowed {
		var err error
		allowed, err = s.hasProof(r, a, "download")
		if err != nil {
			return err
		}
	}
	return respond(w, 200, map[string]bool{"downloadRequired": !allowed})
}
func (a publicAccess) gate(w http.ResponseWriter, status int) error {
	page, err := bundle.ReadFile("gallery/gate.html")
	if err != nil {
		return err
	}
	lang, state := "ru", "view"
	if a.gallery.Style.Language == "en" {
		lang = "en"
	}
	if status == 410 {
		state = "expired"
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(status)
	_, err = w.Write([]byte(strings.NewReplacer("__LANG__", lang, "__STATE__", state).Replace(string(page))))
	return err
}
func (s *app) unlock(w http.ResponseWriter, r *http.Request) error {
	a := authorizedLink(r)
	var body struct{ Scope, Password string }
	if err := readJSON(r, &body, 4096); err != nil {
		return err
	}
	if !oneOf(body.Scope, "view", "download") {
		return invalid
	}
	hash := a.policy.viewing
	if body.Scope == "download" {
		if a.policy.viewing != "" {
			ok, err := s.hasProof(r, a, "view")
			if err != nil {
				return err
			}
			if !ok {
				return problem{401, "view"}
			}
		}
		hash = a.policy.downloading
	}
	if hash == "" {
		return invalid
	}
	key := "gallery:" + a.link + ":" + body.Scope
	if !s.attempts.allow(key) {
		return problem{429, "too_many"}
	}
	if !matchesPassword(body.Password, hash) {
		return wrongPassword
	}
	s.attempts.reset(key)
	value := randomSecret()
	until := time.Now().Add(24 * time.Hour).Unix()
	if a.policy.expires > 0 {
		until = min(until, a.policy.expires)
	}
	if _, err := s.db.Exec("DELETE FROM link_sessions WHERE expires<=?", time.Now().Unix()); err != nil {
		return err
	}
	if _, err := s.db.Exec("INSERT INTO link_sessions VALUES(?,?,?,?,?)", digest(value), a.link, body.Scope, a.policy.revision, until); err != nil {
		return err
	}
	setCookie(w, r, "polka_"+body.Scope, value, "/g/"+a.link+"/", 0)
	w.WriteHeader(204)
	return nil
}
