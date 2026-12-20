package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
)

const settingsSchema = `
 CREATE TABLE IF NOT EXISTS server_settings (
  id INTEGER PRIMARY KEY CHECK(id=1),version INTEGER NOT NULL, data TEXT NOT NULL
 );
 CREATE TABLE IF NOT EXISTS preferences (
  account TEXT PRIMARY KEY,language TEXT NOT NULL
 );`

type imageOptions struct {
	Thumbnail        int `json:"thumbnail"`
	ThumbnailQuality int `json:"thumbnailQuality"`
	Preview          int `json:"preview"`
	PreviewQuality   int `json:"previewQuality"`
}
type serverConfig struct {
	Domain  string `json:"domain"`
	Version int    `json:"version"`
	Reserve int64  `json:"reserve"`
	Workers int    `json:"workers"`
	imageOptions
}

var defaults = serverConfig{Workers: 2, imageOptions: imageOptions{Thumbnail: 840, ThumbnailQuality: 84, Preview: 2400, PreviewQuality: 90}}

var domainLabel = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$`)

func validDomain(name string) bool {
	if name == "" {
		return true
	}
	parts := strings.Split(name, ".")
	if len(name) > 253 || len(parts) < 2 || !strings.ContainsAny(parts[len(parts)-1], "abcdefghijklmnopqrstuvwxyz") {
		return false
	}
	for _, part := range parts {
		if !domainLabel.MatchString(part) {
			return false
		}
	}
	return true
}

func (s *app) publicOrigin() string {
	if s.origin != "" {
		return s.origin
	}
	s.processors.mu.Lock()
	domain := s.processors.config.Domain
	s.processors.mu.Unlock()
	if domain == "" {
		return ""
	}
	return "https://" + domain
}

func (c serverConfig) valid() bool {
	return validDomain(c.Domain) && c.Reserve >= 0 && c.Reserve <= maxQuota && c.Workers >= 1 && c.Workers <= 4 &&
		c.Thumbnail >= 320 && c.Thumbnail <= 1600 && c.Preview >= 1600 && c.Preview <= 4096 &&
		c.ThumbnailQuality >= 55 && c.ThumbnailQuality <= 98 && c.PreviewQuality >= 55 && c.PreviewQuality <= 98
}
func configuration(db queryRow) (serverConfig, error) {
	var raw []byte
	err := db.QueryRow("SELECT data FROM server_settings WHERE id=1").Scan(&raw)
	c := defaults
	if errors.Is(err, sql.ErrNoRows) {
		return c, nil
	}
	if err != nil {
		return c, err
	}
	if err = json.Unmarshal(raw, &c); err != nil {
		return c, err
	}
	if !c.valid() {
		return c, errors.New("invalid server configuration")
	}
	return c, nil
}

// Running jobs finish with the settings they started with. Reducing the
// concurrency limit pauses new jobs until the running count falls below it.
type mediaPool struct {
	mu      sync.Mutex
	config  serverConfig
	active  int
	changed chan struct{}
}

func (p *mediaPool) signal() {
	if p.changed != nil {
		close(p.changed)
	}
	p.changed = make(chan struct{})
}
func (p *mediaPool) configure(c serverConfig) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.config = c
	p.signal()
}
func (p *mediaPool) acquire(ctx context.Context) (imageOptions, error) {
	for {
		p.mu.Lock()
		if p.active < p.config.Workers {
			p.active++
			options := p.config.imageOptions
			p.mu.Unlock()
			return options, nil
		}
		wait := p.changed
		p.mu.Unlock()
		select {
		case <-ctx.Done():
			return imageOptions{}, ctx.Err()
		case <-wait:
		}
	}
}
func (p *mediaPool) release() {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.active--
	p.signal()
}

func (s *app) serverSettings(w http.ResponseWriter, r *http.Request) error {
	if !currentAccount(r).Admin {
		return forbidden
	}
	if r.Method == http.MethodPut {
		var next serverConfig
		if err := readJSON(r, &next, 8192); err != nil {
			return err
		}
		next.Domain = strings.ToLower(strings.TrimSpace(next.Domain))
		if !validDomain(next.Domain) {
			return problem{400, "domain"}
		}
		if !next.valid() {
			return invalid
		}
		// Serialize the commit and the in-memory update across admin sessions.
		s.settingsMu.Lock()
		defer s.settingsMu.Unlock()
		current, err := configuration(s.db)
		if err != nil {
			return err
		}
		if s.origin != "" && next.Domain != current.Domain {
			return forbidden
		}
		if next.Version != current.Version {
			return problem{409, "settings_conflict"}
		}
		if next.Reserve != current.Reserve && next.Reserve > 0 {
			total, _ := diskSpace(s.root)
			if total < 0 || next.Reserve >= total {
				return problem{400, "reserve"}
			}
		}
		next.Version++
		data, err := json.Marshal(next)
		if err != nil {
			return err
		}
		result, err := s.db.Exec(`INSERT INTO server_settings VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET
   data=excluded.data,version=excluded.version WHERE server_settings.version=?`, next.Version, string(data), current.Version)
		if err != nil {
			return err
		}
		if n, _ := result.RowsAffected(); n != 1 {
			return problem{409, "settings_conflict"}
		}
		s.processors.configure(next)
		return respond(w, 200, next)
	}
	c, err := configuration(s.db)
	if err != nil {
		return err
	}
	path, err := filepath.Abs(s.root)
	if err != nil {
		return err
	}
	total, free := diskSpace(path)
	port := 4173
	if addr, ok := r.Context().Value(http.LocalAddrContextKey).(*net.TCPAddr); ok {
		port = addr.Port
	}
	_, ffmpeg := exec.LookPath("ffmpeg")
	_, ffprobe := exec.LookPath("ffprobe")
	return respond(w, 200, map[string]any{
		"config": c, "defaults": defaults, "system": map[string]any{
			"port": port, "originOverride": s.origin != "", "os": runtime.GOOS, "arch": runtime.GOARCH, "cpu": runtime.NumCPU(), "memory": hostMemory(),
			"ffmpeg": ffmpeg == nil, "ffprobe": ffprobe == nil, "path": path, "total": total, "free": free,
		},
	})
}

func (s *app) preferences(w http.ResponseWriter, r *http.Request) error {
	var input struct{ Name, Language string }
	if err := readJSON(r, &input, 2048); err != nil {
		return err
	}
	input.Name = strings.TrimSpace(input.Name)
	if input.Name == "" || !validText(input.Name, 80) || !oneOf(input.Language, "ru", "en") {
		return invalid
	}
	id := currentAccount(r).ID
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.Exec("UPDATE accounts SET name=? WHERE id=?", input.Name, id); err != nil {
		return err
	}
	if _, err = tx.Exec("INSERT OR REPLACE INTO preferences VALUES(?,?)", id, input.Language); err != nil {
		return err
	}
	if err = tx.Commit(); err != nil {
		return err
	}
	return respond(w, 200, map[string]bool{"ok": true})
}
