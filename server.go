package main

import (
	"bytes"
	"context"
	"database/sql"
	"embed"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"mime"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"os/signal"
	"path"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"time"

	"github.com/google/uuid"
)

//go:embed gallery assets/fullOpenFolio.svg assets/emblemOpenFolio.svg
var bundle embed.FS

//go:embed demo.json
var demoJSON []byte

type problem struct {
	status int
	code   string
}

func (p problem) Error() string { return p.code }

var invalid = problem{400, "invalid"}

const version = "0.2.0"

type app struct {
	origin  string
	traffic activityTracker
	*library
	page        string
	demo        map[string]string
	commentsDir string
	attempts    attempts
}

func newApp(root string) (*app, error) {
	lib, err := openLibrary(root)
	if err != nil {
		return nil, err
	}
	html, err := bundle.ReadFile("gallery/index.html")
	if err != nil {
		lib.db.Close()
		return nil, err
	}
	page := strings.NewReplacer(
		`<link rel="preload" href="/assets/cover.webp" as="image">`, "",
		`<script defer src="/project.js"></script>`, `<script type="application/json" id="project-data">__PROJECT__</script>
  <script defer src="/managed.js"></script>`,
		`src="/assets/cover.webp"`, "", `src="/assets/alta.svg"`, "hidden", `alt="ALTA"`, `alt=""`,
		"ALTA — Зимняя кампания 2026", "Gallery",
	).Replace(string(html))
	var demo struct{ Photos []struct{ File, Src string } }
	if err = json.Unmarshal(demoJSON, &demo); err != nil {
		lib.db.Close()
		return nil, err
	}
	files := map[string]string{}
	for _, p := range demo.Photos {
		files[p.File] = p.Src
	}
	return &app{library: lib, page: page, demo: files, commentsDir: filepath.Join(root, "comments")}, nil
}
func respond(w http.ResponseWriter, status int, data any) error {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	return json.NewEncoder(w).Encode(data)
}
func readJSON(r *http.Request, target any, maxBytes int64) error {
	typ, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || typ != "application/json" {
		return problem{415, "content_type"}
	}
	data, err := io.ReadAll(io.LimitReader(r.Body, maxBytes+1))
	if int64(len(data)) > maxBytes {
		return problem{413, "size"}
	}
	if err != nil || json.Unmarshal(data, target) != nil {
		return invalid
	}
	return nil
}

type route func(http.ResponseWriter, *http.Request) error
type response struct {
	http.ResponseWriter
	started bool
	status  int
	written int64
	failed  bool
	finish  func()
}

func (w *response) WriteHeader(code int) {
	if w.started {
		return
	}
	w.status = code
	w.started = true
	w.ResponseWriter.WriteHeader(code)
}
func (w *response) Write(b []byte) (int, error) {
	if !w.started {
		w.WriteHeader(200)
	}
	n, err := w.ResponseWriter.Write(b)
	w.written += int64(n)
	if err != nil {
		w.failed = true
	}
	return n, err
}
func (fn route) ServeHTTP(out http.ResponseWriter, r *http.Request) {
	w := &response{ResponseWriter: out}
	defer func() {
		if w.finish != nil {
			w.finish()
		}
	}()
	err := fn(w, r)
	if err == nil {
		return
	}
	if w.started {
		w.failed = true
		panic(http.ErrAbortHandler)
	}
	var p problem
	if errors.Is(err, sql.ErrNoRows) || errors.Is(err, os.ErrNotExist) {
		p = problem{404, "not_found"}
	} else if !errors.As(err, &p) {
		log.Printf("%s: %v", r.Method, err)
		p = problem{500, "disk"}
	}
	respond(w, p.status, map[string]string{"error": p.code})
}
func (s *app) handler() http.Handler {
	mux := http.NewServeMux()
	s.accountRoutes(mux)
	mux.Handle("GET /", route(s.static))
	mux.Handle("GET /archive", route(s.demoZip))
	mux.Handle("POST /comments", route(s.demoComment))
	mux.Handle("GET /api/links", s.private(s.links))
	mux.Handle("GET /api/projects", s.private(s.projects))
	mux.Handle("POST /api/projects", s.private(s.projects))
	mux.Handle("GET /api/projects/{key}", s.private(s.projects))
	mux.Handle("PUT /api/projects/{key}", s.private(s.projects))
	mux.Handle("GET /api/projects/{key}/comments", s.private(s.projects))
	mux.Handle("GET /api/projects/{key}/access", s.private(s.policyInfo))
	mux.Handle("GET /g/{key}/access", s.protect(s.downloadStatus))
	mux.Handle("POST /g/{key}/unlock", s.protect(s.unlock))
	mux.Handle("GET /api/projects/{key}/stats", s.private(s.stats))
	mux.Handle("POST /api/projects/{key}/{action}", s.private(s.projects))
	for _, prefix := range []string{"/preview/", "/g/"} {
		live := prefix == "/g/"
		guard := func(fn route) route {
			if !live {
				return s.private(fn)
			}
			return s.protect(fn)
		}
		mux.Handle("GET "+prefix+"{key}/{$}", guard(func(w http.ResponseWriter, r *http.Request) error { return s.gallery(w, r, live) }))
		mux.Handle("GET "+prefix+"{key}/archive", guard(func(w http.ResponseWriter, r *http.Request) error { return s.archive(w, r, live) }))
		mux.Handle("GET "+prefix+"{key}/files/{asset}/{kind}", guard(func(w http.ResponseWriter, r *http.Request) error { return s.serveAsset(w, r, live) }))
	}
	mux.Handle("POST /g/{key}/comments", s.protect(func(w http.ResponseWriter, r *http.Request) error {
		if authorizedLink(r).gallery.FeedbackOff {
			return problem{403, "disabled"}
		}
		var c comment
		if err := readJSON(r, &c, 16384); err != nil {
			return err
		}
		if err := s.comment(authorizedLink(r).gallery, c); err != nil {
			return err
		}
		w.WriteHeader(http.StatusNoContent)
		return nil
	}))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host := r.Host
		if h, _, err := net.SplitHostPort(host); err == nil {
			host = h
		}
		origin := r.Header.Get("Origin")
		local := oneOf(host, "127.0.0.1", "localhost")
		expected := "http://" + r.Host
		if !local {
			expected = "https://" + r.Host
			if s.publicOrigin() != expected {
				http.Error(w, "Forbidden", 403)
				return
			}
			r.URL.Scheme = "https"
		}
		if origin != "" && origin != expected && r.Method != "GET" && r.Method != "HEAD" {
			http.Error(w, "Forbidden", 403)
			return
		}
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'self'; object-src 'none'; base-uri 'none'")
		mux.ServeHTTP(w, r)
	})
}
func (s *app) static(w http.ResponseWriter, r *http.Request) error {
	name := r.URL.Path
	if name == "/studio" {
		http.Redirect(w, r, "/studio/", http.StatusTemporaryRedirect)
		return nil
	}
	if name == "/" || name == "/studio/" {
		name += "index.html"
	}
	file := "gallery" + name
	if name == "/studio/mark.svg" {
		file = "assets/emblemOpenFolio.svg"
	}
	if name == "/studio/logo.svg" {
		file = "assets/fullOpenFolio.svg"
	}
	b, err := bundle.ReadFile(file)
	if err != nil {
		return sql.ErrNoRows
	}
	w.Header().Set("Cache-Control", "no-cache")
	http.ServeContent(w, r, path.Base(name), time.Time{}, bytes.NewReader(b))
	return nil
}
func (s *app) projects(w http.ResponseWriter, r *http.Request) error {
	key, action := r.PathValue("key"), r.PathValue("action")
	if r.Method == "GET" || r.Method == "HEAD" {
		var data any
		var err error
		switch {
		case key == "":
			data, err = s.list(currentAccount(r).ID)
		case strings.HasSuffix(r.URL.Path, "/comments"):
			data, err = s.comments(key)
		default:
			data, err = s.full(key)
		}
		if err != nil {
			return err
		}
		return respond(w, 200, data)
	}
	if action == "upload" {
		a, err := s.upload(r, key)
		if err != nil {
			return err
		}
		return respond(w, 201, a)
	}
	var body struct {
		project
		Version int          `json:"version"`
		Access  *policyInput `json:"access"`
	}
	if err := readJSON(r, &body, 4<<20); err != nil {
		return err
	}
	if key == "" {
		name := strings.TrimSpace(body.Name)
		if name == "" || !validText(name, 100) {
			return invalid
		}
		key = token()
		if err := s.createOwnedProject(currentAccount(r).ID, key, newProject(name)); err != nil {
			return err
		}
		data, err := s.full(key)
		if err != nil {
			return err
		}
		return respond(w, 201, data)
	}
	if r.Method == "PUT" {
		action = "save"
	} else if !oneOf(action, "publish", "unpublish", "access", "share", "revoke") {
		return sql.ErrNoRows
	}
	plan, err := s.preparePublication(r, key, action, body.Version, body.Access)
	if err != nil {
		return err
	}
	meta, err := s.change(key, action, body.Version, body.project, plan)
	if err != nil {
		return err
	}
	if plan != nil && action != "revoke" {
		return respond(w, 200, struct {
			metadata
			Address string `json:"address"`
		}{meta, plan.after.slug})
	}
	return respond(w, 200, meta)
}
func (s *app) gallery(w http.ResponseWriter, r *http.Request, live bool) error {
	key := r.PathValue("key")
	p, err := s.requestedProject(r, live)
	if err != nil {
		return err
	}
	p, err = s.withAssets(p, key, live)
	if err != nil {
		return err
	}
	if p.Style.Title == "" {
		p.Style.Title = p.Name
	}
	if live && authorizedLink(r).policy.restricted() {
		for id, a := range p.Assets {
			if a.Kind == "video" {
				a.Playback = strings.TrimSuffix(a.Original, "original") + "watch"
				p.Assets[id] = a
			}
		}
	}
	// Never expose draft metadata, internal identifiers or unrelated assets.
	payload := map[string]any{"feedbackOff": p.FeedbackOff, "blocked": live && authorizedLink(r).policy.blocked, "id": key, "base": r.URL.Path, "name": p.Style.Title, "preview": !live,
		"items": p.Items, "folders": p.Folders, "style": p.Style, "assets": p.Assets}
	data, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	_, err = io.WriteString(w, strings.Replace(s.page, "__PROJECT__", string(data), 1))
	if live && err == nil && r.Method == http.MethodGet {
		s.recordActivity(p.ID, counts{Views: 1})
	}
	return err
}
func (s *app) demoZip(w http.ResponseWriter, r *http.Request) error {
	q := r.URL.Query()
	kind := q.Get("type")
	if !oneOf(kind, "favorites", "all", "Ascent", "Freeride", "Peaks") {
		return invalid
	}
	files := []entry{}
	seen := map[string]bool{}
	for _, name := range strings.Split(q.Get("files"), ",") {
		file, ok := s.demo[name]
		if !ok || seen[name] {
			return invalid
		}
		seen[name] = true
		dest := strings.TrimPrefix(file, "media/")
		if q.Get("flat") == "1" {
			dest = name
		}
		files = append(files, entry{dest, asset{Builtin: file}})
	}
	return s.stream(w, r, "alta", "ALTA-"+kind+".zip", files)
}
func (s *app) demoComment(w http.ResponseWriter, r *http.Request) error {
	var c comment
	if err := readJSON(r, &c, 16384); err != nil {
		return err
	}
	id, err := uuid.Parse(c.ID)
	if err != nil || s.demo[c.File] == "" || !validText(c.Text, 1000) {
		return invalid
	}
	target := filepath.Join(s.commentsDir, strings.TrimSuffix(c.File, path.Ext(c.File))+"-"+strings.ReplaceAll(id.String(), "-", "")+".json")
	text := strings.TrimSpace(c.Text)
	if text == "" {
		if err = os.Remove(target); err != nil && !os.IsNotExist(err) {
			return err
		}
	} else {
		if err = os.MkdirAll(s.commentsDir, 0700); err != nil {
			return err
		}
		tmp, err := os.CreateTemp(s.commentsDir, "*.tmp")
		if err != nil {
			return err
		}
		defer os.Remove(tmp.Name())
		err = json.NewEncoder(tmp).Encode(map[string]any{"file": c.File, "comment": text, "updated": time.Now().UTC()})
		if err == nil {
			err = tmp.Sync()
		}
		if closeErr := tmp.Close(); err == nil {
			err = closeErr
		}
		if err != nil {
			return err
		}
		if err = os.Rename(tmp.Name(), target); err != nil {
			return err
		}
	}
	w.WriteHeader(204)
	return nil
}

func openBrowser(address string) {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		cmd = exec.Command("open", address)
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", address)
	default:
		cmd = exec.Command("xdg-open", address)
	}
	if err := cmd.Run(); err != nil {
		log.Print(err)
	}
}
func run() error {
	port := flag.Int("port", 4173, "local port, zero selects an available port")
	data := flag.String("data", ".private", "local storage directory")
	launch := flag.Bool("open", false, "open the local studio")
	external := flag.String("origin", "", "external HTTPS origin forwarded by a local reverse proxy")
	flag.Parse()
	if *external != "" {
		u, e := url.Parse(*external)
		if e != nil || u.Scheme != "https" || u.Host == "" || *external != "https://"+u.Host {
			return fmt.Errorf("expected -origin https://gallery.example.com")
		}
	}
	addr := fmt.Sprintf("127.0.0.1:%d", *port)
	ln, err := net.Listen("tcp", addr)
	if err != nil && *launch && errors.Is(err, syscall.EADDRINUSE) {
		client := http.Client{Timeout: time.Second}
		check, e := client.Get("http://" + addr + "/studio/mark.svg")
		if e == nil {
			defer check.Body.Close()
			expected, _ := bundle.ReadFile("assets/emblemOpenFolio.svg")
			got, _ := io.ReadAll(io.LimitReader(check.Body, 4096))
			if bytes.Equal(got, expected) {
				openBrowser("http://" + addr + "/studio/")
				return nil
			}
		}
	}
	if err != nil {
		return err
	}
	defer ln.Close()
	app, err := newApp(*data)
	if err != nil {
		return err
	}
	defer app.db.Close()
	app.origin = *external
	server := &http.Server{Handler: app.handler(), ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 2 * time.Minute}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	address := "http://" + ln.Addr().String() + "/studio/"
	fmt.Println(address)
	if *launch {
		go openBrowser(address)
	}
	done := make(chan error, 1)
	go func() { done <- server.Serve(ln) }()
	select {
	case <-ctx.Done():
		shutdown, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		return server.Shutdown(shutdown)
	case err := <-done:
		return err
	}
}
func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}
