package main

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"time"
)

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
		start := time.Now()
		a := publicAccess{link: r.PathValue("key")}
		p := &a.policy
		page := r.Pattern == "GET /g/{key}/{$}"
		// Read the publication and its policy in the same SQLite snapshot. A
		// concurrent publish must not pair old permissions with new content.
		var published []byte
		err := s.db.QueryRow(`SELECT p.id,p.published,
    a.viewing,a.downloading,a.expires,a.revision,a.blocked
 FROM projects p JOIN public_links a ON a.project=p.id WHERE a.slug=? AND p.published IS NOT NULL`,
			a.link).Scan(&a.gallery.ID, &published, &p.viewing, &p.downloading, &p.expires, &p.revision, &p.blocked)
		if err != nil {
			return err
		}
		s.measure(a.gallery.ID, w.(*response), r.Method, start)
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
		if p.restricted() && (r.Pattern == "GET /g/{key}/archive" || r.PathValue("kind") == "original") {
			if p.blocked {
				return problem{403, "disabled"}
			}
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
	if a.policy.blocked {
		return problem{403, "disabled"}
	}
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
		if a.policy.blocked {
			return problem{403, "disabled"}
		}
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
