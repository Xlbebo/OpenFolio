package main

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestSettingsPersistAndRejectStaleWrites(t *testing.T) {
	dir := t.TempDir()
	s := testServer(t, dir)
	const url = "/api/admin/settings"
	get := func() serverConfig {
		return decode[struct {
			Config serverConfig `json:"config"`
		}](t, request(t, s, "GET", url, nil, 200)).Config
	}
	initial := get()
	if initial != defaults {
		t.Fatalf("unexpected defaults %+v", initial)
	}
	for _, change := range []func(*serverConfig){
		func(c *serverConfig) { c.Thumbnail = 0 },
		func(c *serverConfig) { c.Preview = 12000 },
		func(c *serverConfig) { c.Workers = 0 },
		func(c *serverConfig) { c.Domain = "photos.example.org/file" },
		func(c *serverConfig) { c.Domain = "https://photos.example.org" },
		func(c *serverConfig) { c.Domain = "bad..domain" },
		func(c *serverConfig) { c.ThumbnailQuality = 101 },
		func(c *serverConfig) { c.PreviewQuality = 30 },
		func(c *serverConfig) { c.Reserve = -1 },
	} {
		c := initial
		change(&c)
		request(t, s, "PUT", url, c, 400)
	}
	next := initial
	next.Workers = 1
	next.Domain = "photos.example.org"
	next.Thumbnail = 480
	next.Preview = 1920
	next.PreviewQuality = 75
	stored := decode[serverConfig](t, request(t, s, "PUT", url, next, 200))
	next.Version++
	if stored != next {
		t.Fatalf("wrong settings: %+v", stored)
	}
	request(t, s, "PUT", url, initial, 409)
	request(t, s, "PUT", "/api/session/preferences", map[string]string{"name": "New", "language": "xx"}, 400)
	request(t, s, "PUT", "/api/session/preferences", map[string]string{"name": "Photographer", "language": "en"}, 200)
	if err := s.db.Close(); err != nil {
		t.Fatal(err)
	}
	s = testServer(t, dir)
	if s.publicOrigin() != "https://photos.example.org" {
		t.Fatal("public domain lost after restart")
	}
	if got := get(); got != next {
		t.Fatalf("settings lost after restart: %+v", got)
	}
	a := decode[struct {
		Account account `json:"account"`
	}](t, request(t, s, "GET", "/api/session", nil, 200)).Account
	if a.Name != "Photographer" || a.Language != "en" {
		t.Fatal("preferences lost after restart")
	}
	options, err := s.processors.acquire(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer s.processors.release()
	if options != next.imageOptions {
		t.Fatalf("worker options not restored: %+v", options)
	}
}

func TestReserveProtectsFreeSpace(t *testing.T) {
	s := testServer(t, t.TempDir())
	total, free := diskSpace(s.root)
	if total <= 0 || free <= 0 || free >= total || total > maxQuota {
		t.Skip("test needs measurable disk usage")
	}
	c := defaults
	c.Reserve = total
	request(t, s, "PUT", "/api/admin/settings", c, 400)
	c.Reserve = total - 1
	c = decode[serverConfig](t, request(t, s, "PUT", "/api/admin/settings", c, 200))
	photo, err := bundle.ReadFile("gallery/media/Ascent/ALTA_0241.jpg")
	if err != nil {
		t.Fatal(err)
	}
	url := "/api/projects/alta/upload?name=test.jpg&role=media"
	denied := decode[map[string]string](t, request(t, s, "POST", url, photo, 507))
	if denied["error"] != "reserve_reached" {
		t.Fatal(denied)
	}
	status := decode[struct {
		Available int64 `json:"available"`
	}](t, request(t, s, "GET", "/api/session", nil, 200))
	if status.Available != 0 {
		t.Fatal("reserved space offered to account")
	}
	if err = s.checkFree(s.db); err == nil {
		t.Fatal("post-processing reserve check failed")
	}
	c.Reserve = 0
	request(t, s, "PUT", "/api/admin/settings", c, 200)
	request(t, s, "POST", url, photo, 201)
}

func TestMediaPoolChangesWhileRunning(t *testing.T) {
	var p mediaPool
	c := defaults
	c.Workers = 1
	p.configure(c)
	if _, err := p.acquire(t.Context()); err != nil {
		t.Fatal(err)
	}
	cancelled, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := p.acquire(cancelled); !errors.Is(err, context.Canceled) {
		t.Fatal("cancelled job was accepted")
	}
	result := make(chan imageOptions, 1)
	ctx, stop := context.WithTimeout(t.Context(), 2*time.Second)
	defer stop()
	go func() { options, _ := p.acquire(ctx); result <- options }()
	c.Workers = 2
	c.Thumbnail = 640
	p.configure(c)
	if options := <-result; options.Thumbnail != 640 {
		t.Fatal("queued worker did not use new settings")
	}
	c.Workers = 1
	p.configure(c)
	p.release()
	if _, err := p.acquire(cancelled); !errors.Is(err, context.Canceled) {
		t.Fatal("lower limit ignored")
	}
	p.release()
	if _, err := p.acquire(t.Context()); err != nil {
		t.Fatal(err)
	}
	p.release()
}
