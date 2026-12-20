package main

import (
	"bytes"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestIndependentLinksAndRevocation(t *testing.T) {
	dir := t.TempDir()
	s := testServer(t, dir)
	const endpoint = "/api/projects/alta"
	draft := decode[record](t, request(t, s, "GET", endpoint, nil, 200))
	modify := func(action string, settings map[string]any, status int) []byte {
		return request(t, s, "POST", endpoint+"/"+action, map[string]any{"version": draft.Version, "access": settings}, status)
	}
	modify("publish", map[string]any{"slug": "Kopirka", "note": "Internal only", "blocked": true}, 200)
	modify("share", map[string]any{"slug": "kopirka"}, 409)
	modify("share", map[string]any{"slug": "a/b"}, 400)
	modify("share", map[string]any{"slug": "Client_two"}, 200)
	read := func(slug string) string { return string(request(t, s, "GET", "/g/"+slug+"/", nil, 200)) }
	if strings.Contains(read("Kopirka"), "Internal only") {
		t.Fatal("private note in page")
	}
	request(t, s, "GET", "/g/Kopirka/archive", nil, 403)
	request(t, s, "HEAD", "/g/Kopirka/files/241/original", nil, 403)
	request(t, s, "GET", "/g/Client_two/files/241/original", nil, 200)
	request(t, s, "GET", "/g/Client_two/archive?ids=241", nil, 200)
	draft.Style.Subtitle = "New edition"
	draft.FeedbackOff = true
	draft.metadata = decode[metadata](t, request(t, s, "PUT", endpoint, draft, 200))
	modify("access", map[string]any{"target": "Client_two", "slug": "Delivery", "revision": 1}, 200)
	request(t, s, "GET", "/g/Client_two/", nil, 404)
	if strings.Contains(read("Delivery"), "New edition") {
		t.Fatal("access update published draft")
	}
	modify("publish", nil, 200)
	for _, slug := range []string{"Kopirka", "Delivery"} {
		if !strings.Contains(read(slug), "New edition") {
			t.Fatal("stale publication")
		}
		request(t, s, "POST", "/g/"+slug+"/comments", map[string]string{}, 403)
	}
	modify("revoke", map[string]any{"target": "Kopirka", "revision": 1}, 200)
	s.db.Close()
	s = testServer(t, dir)
	request(t, s, "GET", "/g/Kopirka/", nil, 404)
	read("Delivery")
	links := decode[[]struct {
		Slug    string
		Primary bool
	}](t, request(t, s, "GET", "/api/links", nil, 200))
	if len(links) != 1 || !links[0].Primary || links[0].Slug != "Delivery" {
		t.Fatal(links)
	}
	modify("revoke", map[string]any{"target": "Delivery", "revision": 2}, 200)
	request(t, s, "GET", "/g/Delivery/", nil, 404)
	current := decode[record](t, request(t, s, "GET", endpoint, nil, 200))
	if current.Link != nil || current.LiveVersion != nil || current.Style.Subtitle != "New edition" {
		t.Fatal("bad final revoke")
	}
}

func TestMigratePublishedLinks(t *testing.T) {
	dir := t.TempDir()
	s := testServer(t, dir)
	_, err := s.db.Exec(`UPDATE projects SET link='legacy',published=draft,live_version=version WHERE id='alta';
   INSERT INTO link_access VALUES('alta','protected','',0,7)`)
	if err != nil {
		t.Fatal(err)
	}
	s.db.Close()
	for i := 0; i < 2; i++ {
		s = testServer(t, dir)
		request(t, s, "GET", "/g/legacy/", nil, 401)
		policy, err := policyFor(s.db, "alta", "legacy")
		if err != nil || policy.viewing != "protected" || policy.revision != 7 {
			t.Fatalf("migration failed %v", err)
		}
		s.db.Close()
	}
}

func TestProjectRequestCounters(t *testing.T) {
	s := testServer(t, t.TempDir())
	start := func(id, method string, code int) *response {
		w := &response{ResponseWriter: httptest.NewRecorder()}
		s.measure(id, w, method, time.Now())
		w.WriteHeader(code)
		w.Write([]byte("abcd"))
		return w
	}
	a := start("alta", "GET", 200)
	b := start("alta", "HEAD", 429)
	c := start("second", "GET", 200)
	b.finish()
	a.failed = true
	a.finish()
	c.finish()
	start("alta", "GET", 503).finish()
	data := decode[statistics](t, request(t, s, "GET", "/api/projects/alta/stats", nil, 200))
	h := data.Hours[23]
	if h.Requests != 3 || h.Bytes != 8 || h.Peak != 2 || h.ClientErrors != 1 || h.ServerErrors != 1 || h.Overloads != 2 || h.Interrupted != 1 || h.Slowest > h.Duration {
		t.Fatalf("unexpected load %+v", h)
	}
}

func TestForwardedOrigin(t *testing.T) {
	s := testServer(t, t.TempDir())
	const site = "https://photos.example.test"
	check := func(host, origin string, status int) {
		r := httptest.NewRequest("POST", "http://"+host+"/api/session/logout", bytes.NewBufferString("{}"))
		r.Header.Set("Origin", origin)
		w := httptest.NewRecorder()
		s.handler().ServeHTTP(w, r)
		if w.Code != status {
			t.Fatalf("%s returned %d", host, w.Code)
		}
		if status == 200 && !strings.Contains(w.Header().Get("Set-Cookie"), "Secure") {
			t.Fatal("missing secure cookie")
		}
	}
	check("photos.example.test", site, 403)
	s.origin = site
	check("photos.example.test", site, 200)
	check("photos.example.test", "https://other.example.test", 403)
	check("other.example.test", site, 403)
}
