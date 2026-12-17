package main

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func testServer(t *testing.T, dir string) *app {
	t.Helper()
	s, err := newApp(dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.db.Close() })
	const id = "fixture"
	if _, err = s.db.Exec("INSERT OR IGNORE INTO accounts(id,name,email,secret,admin,created) VALUES(?,?,?,?,1,0)", id, "Studio", "studio@example.test", ""); err != nil {
		t.Fatal(err)
	}
	if _, err = s.db.Exec("INSERT OR IGNORE INTO project_owners SELECT id,? FROM projects", id); err != nil {
		t.Fatal(err)
	}
	if _, err = s.db.Exec("INSERT OR REPLACE INTO sessions VALUES(?,?,?)", digest("test-session"), id, time.Now().Add(time.Hour).Unix()); err != nil {
		t.Fatal(err)
	}
	return s
}
func request(t *testing.T, s *app, method, endpoint string, body any, code int) []byte {
	t.Helper()
	data, raw := body.([]byte)
	if !raw && body != nil {
		var err error
		data, err = json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
	}
	req := httptest.NewRequest(method, "http://127.0.0.1"+endpoint, bytes.NewReader(data))
	req.AddCookie(&http.Cookie{Name: sessionName, Value: "test-session"})
	if !raw {
		req.Header.Set("Content-Type", "application/json")
	}
	w := httptest.NewRecorder()
	s.handler().ServeHTTP(w, req)
	if w.Code != code {
		t.Fatalf("%s %s: got %d, want %d: %.200s", method, endpoint, w.Code, code, w.Body.String())
	}
	return w.Body.Bytes()
}
func unpack(t *testing.T, data []byte) map[string][]byte {
	t.Helper()
	z, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	files := map[string][]byte{}
	for _, entry := range z.File {
		f, err := entry.Open()
		if err != nil {
			t.Fatal(err)
		}
		files[entry.Name], err = io.ReadAll(f)
		f.Close()
		if err != nil {
			t.Fatal(err)
		}
	}
	return files
}
func decode[T any](t *testing.T, raw []byte) T {
	t.Helper()
	var result T
	if err := json.Unmarshal(raw, &result); err != nil {
		t.Fatal(err)
	}
	return result
}
func TestDemo(t *testing.T) {
	dir := t.TempDir()
	s := testServer(t, dir)
	names := []string{"ALTA_0241.jpg", "ALTA_0353.jpg"}
	for _, flat := range []bool{false, true} {
		query := "/archive?type=favorites&files=" + strings.Join(names, ",")
		if flat {
			query += "&flat=1"
		}
		files := unpack(t, request(t, s, "GET", query, nil, 200))
		for _, name := range names {
			original, _ := bundle.ReadFile("gallery/" + s.demo[name])
			dest := strings.TrimPrefix(s.demo[name], "media/")
			if flat {
				dest = name
			}
			if !bytes.Equal(original, files[dest]) {
				t.Errorf("original mismatch: %s", dest)
			}
		}
	}
	c := comment{ID: "e419bce3-2b44-4469-86e4-0983ba06002f", File: names[0]}
	for _, value := range []string{"Снег", "Светлее", ""} {
		c.Text = value
		request(t, s, "POST", "/comments", c, 204)
		files, _ := filepath.Glob(filepath.Join(dir, "comments", "*.json"))
		if value == "" {
			if len(files) != 0 {
				t.Fatal("comment was not deleted")
			}
			continue
		}
		if len(files) != 1 {
			t.Fatal("comment was not replaced")
		}
		data, _ := os.ReadFile(files[0])
		if decode[comment](t, data).Text != value {
			t.Fatal("wrong comment")
		}
		request(t, s, "GET", "/.private/comments/"+filepath.Base(files[0]), nil, 404)
	}
	for _, bad := range []comment{{File: c.File}, {ID: c.ID, File: "missing"}, {File: c.File, ID: c.ID, Text: strings.Repeat("ж", 1001)}} {
		request(t, s, "POST", "/comments", bad, 400)
	}
}
func TestDraftAndSnapshot(t *testing.T) {
	dir := t.TempDir()
	s := testServer(t, dir)
	projectPath := "/api/projects"
	p := decode[record](t, request(t, s, "POST", projectPath, map[string]string{"name": "Новая серия"}, 201))
	endpoint := projectPath + "/" + p.ID
	request(t, s, "POST", endpoint+"/publish", p, 400)
	original, _ := bundle.ReadFile("gallery/media/Ascent/ALTA_0241.jpg")
	upload := func() publicAsset {
		return decode[publicAsset](t, request(t, s, "POST", endpoint+"/upload?role=media&name=frame.jpg", original, 201))
	}
	a, b := upload(), upload()
	request(t, s, "POST", endpoint+"/upload?role=media&name=invalid.jpg", []byte("hello"), 422)
	if !bytes.Equal(original, request(t, s, "GET", a.Original, nil, 200)) {
		t.Fatal("original changed")
	}
	if bytes.Equal(original, request(t, s, "GET", a.Src, nil, 200)) {
		t.Fatal("expected a preview")
	}
	p.Items = []item{{a.ID, "one"}, {b.ID, "one"}}
	p.Folders = []folder{{"one", "../Горы"}}
	p.Style.Cover = a.ID
	p.Style.Subtitle = "</script><script>danger()</script>"
	p.Style.Website = "javascript:invalid"
	request(t, s, "PUT", endpoint, p, 400)
	p.Style.Website = "https://example.org"
	meta := decode[metadata](t, request(t, s, "PUT", endpoint, p, 200))
	request(t, s, "PUT", endpoint, p, 409)
	p.metadata = meta
	p.metadata = decode[metadata](t, request(t, s, "POST", endpoint+"/publish", p, 200))
	link := *p.Link
	page := request(t, s, "GET", link, nil, 200)
	if bytes.Contains(page, []byte("<script>danger")) || bytes.Contains(page, []byte(p.ID)) {
		t.Fatal("unsafe or private data in page")
	}
	p.Style.Title = "Updated title"
	p.Items = p.Items[:1]
	p.metadata = decode[metadata](t, request(t, s, "PUT", endpoint, p, 200))
	if bytes.Contains(request(t, s, "GET", link, nil, 200), []byte(p.Style.Title)) {
		t.Fatal("draft became visible")
	}
	zip := unpack(t, request(t, s, "GET", link+"archive", nil, 200))
	if len(zip) != 2 || !bytes.Equal(zip["_Горы/frame.jpg"], original) || !bytes.Equal(zip["_Горы/frame (2).jpg"], original) {
		t.Fatalf("incorrect archive: %d files", len(zip))
	}
	if len(unpack(t, request(t, s, "GET", link+"archive?ids="+a.ID, nil, 200))) != 1 {
		t.Fatal("incorrect selection")
	}
	c := comment{ID: token(), Photo: a.ID, Text: "Светлее"}
	request(t, s, "POST", link+"comments", c, 204)
	s.db.Close()
	s = testServer(t, dir)
	if actual := decode[record](t, request(t, s, "GET", endpoint, nil, 200)); actual.Style.Title != p.Style.Title || *actual.Link != link {
		t.Fatal("failed to restore project")
	}
	notes := decode[[]feedback](t, request(t, s, "GET", endpoint+"/comments", nil, 200))
	if len(notes) != 1 || notes[0].Text != c.Text {
		t.Fatal("comment not restored")
	}
	p.metadata = decode[metadata](t, request(t, s, "POST", endpoint+"/publish", p, 200))
	if *p.Link != link || !bytes.Contains(request(t, s, "GET", link, nil, 200), []byte(p.Style.Title)) {
		t.Fatal("link changed or content is stale")
	}
	request(t, s, "GET", link+"files/"+b.ID+"/original", nil, 404)
	request(t, s, "GET", link+"archive?ids="+b.ID, nil, 400)
	request(t, s, "POST", endpoint+"/unpublish", p, 200)
	for _, suffix := range []string{"", "archive", "files/" + a.ID + "/original"} {
		request(t, s, "GET", link+suffix, nil, 404)
	}
}
func TestRangesAndOrigins(t *testing.T) {
	s := testServer(t, t.TempDir())
	for _, test := range []struct {
		method, path, header, value string
		code                        int
	}{
		{"GET", "/preview/alta/files/241/original", "Range", "bytes=100-199", 206},
		{"GET", "/preview/alta/files/241/original", "Range", "bytes=999999999-", 416},
		{"POST", "/api/projects", "Origin", "https://other.invalid", 403},
	} {
		r := httptest.NewRequest(test.method, "http://127.0.0.1"+test.path, nil)
		r.Header.Set(test.header, test.value)
		r.AddCookie(&http.Cookie{Name: sessionName, Value: "test-session"})
		w := httptest.NewRecorder()
		s.handler().ServeHTTP(w, r)
		if w.Code != test.code {
			t.Error(fmt.Sprintf("%s: got %d", test.value, w.Code))
		}
		if w.Code == 206 && w.Body.Len() != 100 {
			t.Error("wrong range")
		}
	}
}

func TestGalleryControlsAndStats(t *testing.T) {
	dir := t.TempDir()
	s := testServer(t, dir)
	endpoint := "/api/projects/alta"
	draft := decode[record](t, request(t, s, "GET", endpoint, nil, 200))
	draft.Style.Layout = "tiles"
	draft.Style.Cover = ""
	draft.Style.Rotation = 181
	request(t, s, "PUT", endpoint, draft, 400)
	draft.Style.Rotation = -37
	draft.metadata = decode[metadata](t, request(t, s, "PUT", endpoint, draft, 200))
	draft.metadata = decode[metadata](t, request(t, s, "POST", endpoint+"/publish", draft, 200))
	link := *draft.Link

	request(t, s, "GET", "/preview/alta/", nil, 200)
	request(t, s, "GET", "/preview/alta/archive?ids=241", nil, 200)
	request(t, s, "HEAD", link, nil, 200)
	request(t, s, "HEAD", link+"archive", nil, 200)
	request(t, s, "GET", link+"files/241/original", nil, 200)
	request(t, s, "GET", link+"files/241/preview?download=1", nil, 200)
	request(t, s, "GET", link+"archive?ids=missing", nil, 400)
	metrics := func() statistics { return decode[statistics](t, request(t, s, "GET", endpoint+"/stats", nil, 200)) }
	if metrics().Total != (counts{}) {
		t.Fatal("previews, invalid downloads or media requests affected statistics")
	}

	html := string(request(t, s, "GET", link, nil, 200))
	for _, control := range []string{`data-layout=`, `id="layout"`, `id="modes"`, `data-slot=`} {
		if strings.Contains(html, control) {
			t.Fatalf("unexpected client control %s", control)
		}
	}
	for _, value := range []string{`"rotation":-37`, `"layout":"tiles"`, `"cover":""`} {
		if !strings.Contains(html, value) {
			t.Errorf("missing published setting %s", value)
		}
	}
	request(t, s, "GET", link+"files/241/original?download=1", nil, 200)
	request(t, s, "GET", link+"archive?ids=241", nil, 200)
	request(t, s, "GET", link, nil, 200)
	s.db.Close()
	s = testServer(t, dir)
	result := metrics()
	if result.Total != (counts{Views: 2, Singles: 1, Archives: 1}) || result.Week[6].counts != result.Total {
		t.Fatalf("unexpected statistics %+v", result)
	}
	request(t, s, "GET", "/api/projects/unknown/stats", nil, 404)
}
