package main

import (
	"os"
	"path/filepath"
	"testing"
)

// A library created before accounts existed must keep its projects and
// count only the real files once, including assets no longer in the draft.
func TestFirstOwnerAndUsageMigration(t *testing.T) {
	dir := t.TempDir()
	start := func() *app {
		s, err := newApp(dir)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { s.db.Close() })
		return s
	}
	s := start()
	if err := insertProject(s.db, "existing", newProject("Existing")); err != nil {
		t.Fatal(err)
	}
	if err := insertAsset(s.db, "existing", "file", asset{Original: "photo.bin", Preview: "photo.jpg"}); err != nil {
		t.Fatal(err)
	}
	folder := filepath.Join(s.root, "files", "existing")
	if err := os.MkdirAll(folder, 0700); err != nil {
		t.Fatal(err)
	}
	for name, size := range map[string]int{"photo.bin": 2345, "photo.jpg": 111} {
		if err := os.WriteFile(filepath.Join(folder, name), make([]byte, size), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.db.Close(); err != nil {
		t.Fatal(err)
	}
	s = start()
	setup := accountInput{Email: "owner@example.test", Name: "Owner", Password: "my-test-password"}
	first := decode[account](t, request(t, s, "POST", "/api/session/setup", setup, 201))
	setup.Email = "second@example.test"
	request(t, s, "POST", "/api/session/setup", setup, 403)
	if err := s.db.Close(); err != nil {
		t.Fatal(err)
	}
	s = start()
	projects, err := s.list(first.ID)
	if err != nil || len(projects) != 2 {
		t.Fatalf("first owner has %d projects, error %v", len(projects), err)
	}
	var bytes int64
	if err = s.db.QueryRow(usedSQL, first.ID).Scan(&bytes); err != nil || bytes != 2456 {
		t.Fatalf("usage after restart = %d, error %v", bytes, err)
	}
	var hash string
	if err = s.db.QueryRow("SELECT secret FROM accounts WHERE id=?", first.ID).Scan(&hash); err != nil || hash == setup.Password || !matchesPassword(setup.Password, hash) {
		t.Fatal("missing or invalid password hash")
	}
}

func TestQuotaCountsPreviewsAndPendingFiles(t *testing.T) {
	s := testServer(t, t.TempDir())
	photo, err := bundle.ReadFile("gallery/media/Ascent/ALTA_0241.jpg")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.db.Exec("UPDATE accounts SET quota=? WHERE id='fixture'", len(photo)); err != nil {
		t.Fatal(err)
	}
	release, err := s.reserve("fixture", int64(len(photo)))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.reserve("fixture", 1); err != overQuota {
		t.Fatal("overlapping reservations exceeded quota")
	}
	release()
	request(t, s, "POST", "/api/projects/alta/upload?name=test.jpg&role=media", photo, 413)
	files, err := os.ReadDir(filepath.Join(s.root, "files", "alta"))
	if err != nil || len(files) != 0 {
		t.Fatal("rejected upload left files behind")
	}
	var used int64
	if err = s.db.QueryRow(usedSQL, "fixture").Scan(&used); err != nil || used != 0 {
		t.Fatal("rejected upload increased usage")
	}
}
