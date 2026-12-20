package main

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io/fs"
	"mime"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	_ "modernc.org/sqlite"
)

type folder struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}
type item struct {
	ID     string `json:"id"`
	Folder string `json:"folder"`
}
type style struct {
	FontID      string `json:"fontId"`
	HideCover   bool   `json:"hideCover"`
	HideHeading bool   `json:"hideHeading"`
	HideCaption bool   `json:"hideCaption"`
	HideAuthor  bool   `json:"hideAuthor"`
	Title       string `json:"title"`
	Subtitle    string `json:"subtitle"`
	Language    string `json:"language"`
	Mode        string `json:"mode"`
	Cover       string `json:"cover"`
	Logo        string `json:"logo"`
	Height      string `json:"height"`
	Shade       int    `json:"shade"`
	Focus       int    `json:"focus"`
	Scale       int    `json:"scale"`
	Rotation    int    `json:"rotation"`
	Font        string `json:"font"`
	Background  string `json:"background"`
	Gap         int    `json:"gap"`
	Columns     int    `json:"columns"`
	Layout      string `json:"layout"`
	Buttons     string `json:"buttons"`
	Author      string `json:"author"`
	Website     string `json:"website"`
}
type project struct {
	FeedbackOff bool     `json:"feedbackOff"`
	Name        string   `json:"name"`
	Items       []item   `json:"items"`
	Folders     []folder `json:"folders"`
	Style       style    `json:"style"`
}
type metadata struct {
	Version     int     `json:"version"`
	LiveVersion *int    `json:"liveVersion"`
	Link        *string `json:"link"`
}
type record struct {
	project
	metadata
	ID       string                 `json:"id"`
	Modified int64                  `json:"modified"`
	Assets   map[string]publicAsset `json:"assets"`
}

// Only the fields of publicAsset are serialized into gallery pages.
type mediaInfo struct {
	File   string `json:"file"`
	Kind   string `json:"kind"`
	Width  int    `json:"width"`
	Height int    `json:"height"`
	Size   int64  `json:"size"`
	Focus  int    `json:"focus"`
}
type asset struct {
	mediaInfo
	Role     string `json:"role"`
	MIME     string `json:"mime"`
	Builtin  string `json:"builtin,omitempty"`
	Preview  string `json:"preview,omitempty"`
	Large    string `json:"large,omitempty"`
	Original string `json:"original,omitempty"`
	Playback string `json:"playback,omitempty"`
}
type publicAsset struct {
	mediaInfo
	ID       string    `json:"id"`
	Src      string    `json:"src"`
	Large    string    `json:"large"`
	Original string    `json:"original"`
	Playback string    `json:"playback,omitempty"`
	Alt      [2]string `json:"alt"`
}

func (a asset) public(id, base string) publicAsset {
	prefix := base + "files/" + id + "/"
	if a.Role == "font" {
		return publicAsset{mediaInfo: a.mediaInfo, ID: id, Src: prefix + "font"}
	}
	return publicAsset{mediaInfo: a.mediaInfo, ID: id, Src: prefix + "preview", Large: prefix + "large", Original: prefix + "original", Alt: [2]string{a.File, a.File}}
}
func newProject(name string) project {
	return project{Name: name, Items: []item{}, Folders: []folder{}, Style: style{Title: name, Language: "ru", Mode: "title", Height: "normal", Shade: 36, Focus: 55, Scale: 100, Font: "rubik", Background: "#f7f4f0", Gap: 6, Columns: 4, Layout: "mosaic", Buttons: "soft"}}
}
func token() string {
	var b [12]byte
	rand.Read(b[:])
	return hex.EncodeToString(b[:])
}
func validText(s string, limit int) bool { return utf8.RuneCountInString(s) <= limit }

var hexColor = regexp.MustCompile("^#[a-fA-F0-9]{6}$")

func oneOf(s string, options ...string) bool {
	for _, v := range options {
		if s == v {
			return true
		}
	}
	return false
}
func (p *project) validate(assets map[string]asset) error {
	s := &p.Style
	p.Name = strings.TrimSpace(p.Name)
	if p.Name == "" || !validText(p.Name, 100) || p.Items == nil || p.Folders == nil ||
		!validText(s.Title, 240) || !validText(s.Subtitle, 240) || !validText(s.Author, 240) ||
		!oneOf(s.Language, "ru", "en") || !oneOf(s.Mode, "title", "logo") || !oneOf(s.Height, "short", "normal", "tall") ||
		!oneOf(s.Font, "rubik", "fraunces", "custom", "swiss", "humanist", "serif", "mono") || !oneOf(s.Buttons, "round", "soft", "square") ||
		!oneOf(s.Layout, "tiles", "mosaic") || !hexColor.MatchString(s.Background) ||
		s.Scale < 50 || s.Scale > 150 || s.Rotation < -180 || s.Rotation > 180 || s.Shade < 0 || s.Shade > 85 || s.Focus < 0 || s.Focus > 100 ||
		s.Gap < 0 || s.Gap > 24 || s.Columns < 2 || s.Columns > 6 {
		return invalid
	}
	if s.Website != "" {
		u, err := url.Parse(s.Website)
		if err != nil || !oneOf(u.Scheme, "http", "https") || u.Hostname() == "" || !validText(s.Website, 1024) {
			return problem{400, "url"}
		}
	}
	folders := map[string]bool{"": true}
	for j, f := range p.Folders {
		f.Name = strings.TrimSpace(f.Name)
		if folders[f.ID] || !validText(f.ID, 60) || f.Name == "" || !validText(f.Name, 80) {
			return invalid
		}
		folders[f.ID] = true
		p.Folders[j] = f
	}
	ids := map[string]bool{}
	for _, i := range p.Items {
		if ids[i.ID] || !folders[i.Folder] || assets[i.ID].Role != "media" {
			return invalid
		}
		ids[i.ID] = true
	}
	if (s.Font == "custom" && s.FontID == "") || (s.FontID != "" && assets[s.FontID].Role != "font") {
		return invalid
	}
	if s.Logo != "" && assets[s.Logo].Role != "logo" {
		return invalid
	}
	if s.Cover != "" && !ids[s.Cover] && assets[s.Cover].Role != "cover" {
		return invalid
	}
	return nil
}
func (p project) refs() map[string]bool {
	ids := map[string]bool{}
	for _, i := range p.Items {
		ids[i.ID] = true
	}
	if p.Style.Font == "custom" {
		ids[p.Style.FontID] = true
	}
	if !p.Style.HideCover && p.Style.Cover != "" {
		ids[p.Style.Cover] = true
	}
	if !p.Style.HideCover && !p.Style.HideHeading && p.Style.Mode == "logo" && p.Style.Logo != "" {
		ids[p.Style.Logo] = true
	}
	return ids
}

type library struct {
	db           *sql.DB
	root         string
	processors   mediaPool
	settingsMu   sync.Mutex
	reservations reservations
}

const schema = `
 PRAGMA busy_timeout=10000;
 PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY, draft TEXT NOT NULL, version INTEGER NOT NULL,
  published TEXT, link TEXT UNIQUE, live_version INTEGER, modified INTEGER
 );
 CREATE TABLE IF NOT EXISTS assets (
  project TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(project,id)
 );
 CREATE TABLE IF NOT EXISTS gallery_activity (
  project TEXT NOT NULL, day TEXT NOT NULL, views INTEGER NOT NULL,
  singles INTEGER NOT NULL, archives INTEGER NOT NULL, PRIMARY KEY(project,day)
 );
 CREATE TABLE IF NOT EXISTS feedback (
  project TEXT NOT NULL, photo TEXT NOT NULL, id TEXT NOT NULL,
  comment TEXT NOT NULL, modified INTEGER, PRIMARY KEY(project,photo,id)
 );`

func openLibrary(directory string) (*library, error) {
	root := filepath.Join(directory, "studio")
	if err := os.MkdirAll(filepath.Join(root, "files"), 0700); err != nil {
		return nil, err
	}
	db, err := sql.Open("sqlite", filepath.Join(root, "library.sqlite3"))
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	lib := &library{db: db, root: root}
	if _, err = db.Exec(schema + accountSchema + settingsSchema + sharingSchema + statisticsSchema); err == nil {
		err = lib.seed()
	}
	if err == nil {
		err = lib.indexUsage()
	}
	if err == nil {
		var c serverConfig
		c, err = configuration(db)
		if err == nil {
			lib.processors.configure(c)
		}
	}
	if err != nil {
		db.Close()
		return nil, err
	}
	return lib, nil
}

func (l *library) seed() error {
	tx, err := l.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var count int
	if err = tx.QueryRow("SELECT COUNT(*) FROM projects").Scan(&count); err != nil || count > 0 {
		return err
	}
	var demo struct {
		Title   []string
		Folders []struct {
			ID   string
			Name []string
		}
		Photos []struct {
			ID, Width, Height, Focus int
			Src, Folder              string
		}
	}
	if err = json.Unmarshal(demoJSON, &demo); err != nil {
		return err
	}
	p := newProject("ALTA")
	p.Style.Subtitle, p.Style.Mode, p.Style.Logo, p.Style.Cover = demo.Title[0], "logo", "mark", "hero"
	for _, f := range demo.Folders {
		p.Folders = append(p.Folders, folder{f.ID, f.Name[0]})
	}
	add := func(id, file, role string, w, h, focus int) error {
		info, err := fs.Stat(bundle, "gallery/"+file)
		if err != nil {
			return err
		}
		a := asset{mediaInfo: mediaInfo{path.Base(file), "image", w, h, info.Size(), focus}, Role: role, MIME: mime.TypeByExtension(path.Ext(file)), Builtin: file}
		return insertAsset(tx, "alta", id, a)
	}
	for _, i := range demo.Photos {
		key := strconv.Itoa(i.ID)
		p.Items = append(p.Items, item{key, i.Folder})
		if err = add(key, i.Src, "media", i.Width, i.Height, i.Focus); err != nil {
			return err
		}
	}
	if err = add("hero", "assets/cover.webp", "cover", 2400, 1600, 55); err != nil {
		return err
	}
	if err = add("mark", "assets/alta.svg", "logo", 228, 62, 50); err != nil {
		return err
	}
	if err = insertProject(tx, "alta", p); err != nil {
		return err
	}
	return tx.Commit()
}

type executor interface {
	Exec(string, ...any) (sql.Result, error)
}
type querier interface {
	Query(string, ...any) (*sql.Rows, error)
}

func insertProject(db executor, key string, p project) error {
	data, err := json.Marshal(p)
	if err != nil {
		return err
	}
	_, err = db.Exec("INSERT INTO projects(id,draft,version,modified) VALUES(?,?,1,?)", key, string(data), time.Now().Unix())
	return err
}
func insertAsset(db executor, key, id string, a asset) error {
	data, err := json.Marshal(a)
	if err != nil {
		return err
	}
	_, err = db.Exec("INSERT INTO assets VALUES(?,?,?)", key, id, string(data))
	return err
}
func getAssets(db querier, key string) (map[string]asset, error) {
	rows, err := db.Query("SELECT id,data FROM assets WHERE project=?", key)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	assets := map[string]asset{}
	for rows.Next() {
		var id string
		var data []byte
		var a asset
		a.Focus = 50
		if err = rows.Scan(&id, &data); err != nil {
			return nil, err
		}
		if err = json.Unmarshal(data, &a); err != nil {
			return nil, err
		}
		assets[id] = a
	}
	return assets, rows.Err()
}
func (l *library) get(key string, live bool) (record, error) {
	var p record
	var raw []byte
	query := "SELECT id,draft,version,live_version,link,modified FROM projects WHERE id=?"
	if live {
		query = "SELECT id,published,version,live_version,link,modified FROM projects WHERE link=? AND published IS NOT NULL"
	}
	err := l.db.QueryRow(query, key).Scan(&p.ID, &raw, &p.Version, &p.LiveVersion, &p.Link, &p.Modified)
	if err != nil {
		return p, err
	}
	if p.Link != nil {
		*p.Link = "/g/" + *p.Link + "/"
	}
	return p, json.Unmarshal(raw, &p.project)
}
func (l *library) full(key string) (record, error) {
	p, err := l.get(key, false)
	if err != nil {
		return p, err
	}
	return l.withAssets(p, key, false)
}
func (l *library) withAssets(p record, key string, live bool) (record, error) {
	assets, err := getAssets(l.db, p.ID)
	if err != nil {
		return p, err
	}
	refs := p.refs()
	base := "/preview/" + key + "/"
	if live {
		base = "/g/" + key + "/"
		if p.Style.HideCover {
			p.Style.Cover = ""
			p.Style.HideHeading = true
			p.Style.HideCaption = true
		}
		if p.Style.HideAuthor {
			p.Style.Author = ""
			p.Style.Website = ""
		}
		if p.Style.HideCaption {
			p.Style.Subtitle = ""
		}
		if p.Style.Font != "custom" {
			p.Style.FontID = ""
		}
		if p.Style.Mode != "logo" || p.Style.HideHeading {
			p.Style.Logo = ""
		}
	} else {
		for _, id := range []string{p.Style.Logo, p.Style.Cover, p.Style.FontID} {
			if id != "" {
				refs[id] = true
			}
		}
	}
	p.Assets = map[string]publicAsset{}
	for id := range refs {
		a, ok := assets[id]
		if !ok {
			return p, fmt.Errorf("missing asset %s", id)
		}
		p.Assets[id] = a.public(id, base)
	}
	return p, nil
}

type summary struct {
	metadata
	Expires  int64  `json:"expires"`
	ID       string `json:"id"`
	Name     string `json:"name"`
	Count    int    `json:"count"`
	Thumb    string `json:"thumb"`
	Modified int64  `json:"modified"`
}

func (l *library) list(owner string) ([]summary, error) {
	rows, err := l.db.Query(`SELECT p.id,p.draft,p.version,p.live_version,p.link,p.modified,COALESCE((SELECT CASE WHEN min(expires)=0 THEN 0 ELSE max(expires) END FROM public_links WHERE project=p.id),0)
 FROM projects p JOIN project_owners o ON o.project=p.id
 WHERE o.owner=? ORDER BY p.modified DESC,p.rowid DESC`, owner)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []summary{}
	for rows.Next() {
		var s summary
		var data []byte
		var p project
		if err = rows.Scan(&s.ID, &data, &s.Version, &s.LiveVersion, &s.Link, &s.Modified, &s.Expires); err != nil {
			return nil, err
		}
		if err = json.Unmarshal(data, &p); err != nil {
			return nil, err
		}
		if s.Link != nil {
			*s.Link = "/g/" + *s.Link + "/"
		}
		s.Name = p.Name
		s.Count = len(p.Items)
		thumb := p.Style.Cover
		if thumb == "" && len(p.Items) > 0 {
			thumb = p.Items[0].ID
		}
		if thumb != "" {
			s.Thumb = "/preview/" + s.ID + "/files/" + thumb + "/preview"
		}
		result = append(result, s)
	}
	return result, rows.Err()
}
func (l *library) change(key, action string, version int, p project, plan *publication) (metadata, error) {
	var m metadata
	tx, err := l.db.Begin()
	if err != nil {
		return m, err
	}
	defer tx.Rollback()
	var data []byte
	if err = tx.QueryRow("SELECT draft,version,live_version,link FROM projects WHERE id=?", key).Scan(&data, &m.Version, &m.LiveVersion, &m.Link); err != nil {
		return m, err
	}
	if version != m.Version {
		return m, problem{409, "conflict"}
	}
	if err = applyAccess(tx, key, action, &m, plan); err != nil {
		return m, err
	}
	now := time.Now().Unix()
	switch action {
	case "access", "share", "revoke":
	// Keep the published version and its draft separate.
	case "save":
		assets, err := getAssets(tx, key)
		if err != nil {
			return m, err
		}
		if err = p.validate(assets); err != nil {
			return m, err
		}
		encoded, err := json.Marshal(p)
		if err != nil {
			return m, err
		}
		if _, err = tx.Exec("UPDATE projects SET draft=?,version=version+1,modified=? WHERE id=?", string(encoded), now, key); err != nil {
			return m, err
		}
		m.Version++
	case "publish":
		if err = json.Unmarshal(data, &p); err != nil {
			return m, err
		}
		if len(p.Items) == 0 {
			return m, problem{400, "empty"}
		}

		_, err = tx.Exec("UPDATE projects SET published=draft,live_version=version,link=?,modified=? WHERE id=?", *m.Link, now, key)
		m.LiveVersion = &m.Version
	case "unpublish":
		_, err = tx.Exec("UPDATE projects SET published=NULL,live_version=NULL,link=NULL,modified=? WHERE id=?", now, key)
		m.Link = nil
		m.LiveVersion = nil
	default:
		return m, invalid
	}
	if err != nil {
		return m, err
	}
	if m.Link != nil {
		*m.Link = "/g/" + *m.Link + "/"
	}
	return m, tx.Commit()
}

type comment struct {
	ID    string `json:"id"`
	Photo string `json:"photo"`
	File  string `json:"file"`
	Text  string `json:"comment"`
}

func (l *library) comment(p record, c comment) error {
	var err error
	valid := false
	for _, i := range p.Items {
		if i.ID == c.Photo {
			valid = true
			break
		}
	}
	if !valid || !validText(c.Text, 1000) || len(c.ID) < 1 || len(c.ID) > 60 {
		return invalid
	}
	c.Text = strings.TrimSpace(c.Text)
	if c.Text == "" {
		_, err = l.db.Exec("DELETE FROM feedback WHERE project=? AND photo=? AND id=?", p.ID, c.Photo, c.ID)
	} else {
		_, err = l.db.Exec("INSERT OR REPLACE INTO feedback VALUES(?,?,?,?,?)", p.ID, c.Photo, c.ID, c.Text, time.Now().Unix())
	}
	return err
}

type feedback struct {
	Photo publicAsset `json:"photo"`
	Text  string      `json:"text"`
	Time  int64       `json:"time"`
}

func (l *library) comments(key string) ([]feedback, error) {
	if _, err := l.get(key, false); err != nil {
		return nil, err
	}
	assets, err := getAssets(l.db, key)
	if err != nil {
		return nil, err
	}
	rows, err := l.db.Query("SELECT photo,comment,modified FROM feedback WHERE project=? ORDER BY modified DESC,rowid DESC", key)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	results := []feedback{}
	for rows.Next() {
		var f feedback
		var id string
		if err = rows.Scan(&id, &f.Text, &f.Time); err != nil {
			return nil, err
		}
		f.Photo = assets[id].public(id, "/preview/"+key+"/")
		results = append(results, f)
	}
	return results, rows.Err()
}
