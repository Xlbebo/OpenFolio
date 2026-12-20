package main

import (
	"database/sql"
	"errors"
	"net/http"
	"regexp"
	"strings"
	"time"
)

// All links read a single published snapshot. projects.link keeps the primary
// address for older libraries and for the project card.
const sharingSchema = `
 CREATE TABLE IF NOT EXISTS public_links(
  slug TEXT PRIMARY KEY,project TEXT NOT NULL,viewing TEXT NOT NULL,downloading TEXT NOT NULL,
  expires INTEGER NOT NULL, revision INTEGER NOT NULL,blocked INTEGER NOT NULL,note TEXT NOT NULL,created INTEGER NOT NULL
 );
 CREATE INDEX IF NOT EXISTS links_project ON public_links(project,created);
 CREATE UNIQUE INDEX IF NOT EXISTS links_case ON public_links(lower(slug));
 CREATE TABLE IF NOT EXISTS claimed_addresses(slug TEXT PRIMARY KEY COLLATE NOCASE, project TEXT NOT NULL);
 INSERT OR IGNORE INTO public_links SELECT p.link,p.id,coalesce(a.viewing,''),coalesce(a.downloading,''),coalesce(a.expires,0),coalesce(a.revision,1),0,'',p.modified
 FROM projects p LEFT JOIN link_access a ON p.id=a.project WHERE p.link IS NOT NULL AND p.published IS NOT NULL;
 INSERT OR IGNORE INTO claimed_addresses SELECT slug,project FROM public_links;`

var validSlug = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]{0,62}[A-Za-z0-9]$`)
var changedLink = problem{409, "conflict"}

type linkPolicy struct {
	slug, viewing, downloading, note string
	blocked                          bool
	expires                          int64
	revision                         int
}
type policyInput struct {
	Target                     string
	Slug, View, Download, Note *string
	Blocked                    *bool
	Expires                    int64
	Revision                   int
}

func (p linkPolicy) restricted() bool { return p.blocked || p.downloading != "" }
func policyFor(db queryRow, key, slug string) (linkPolicy, error) {
	var p linkPolicy
	err := db.QueryRow(`SELECT slug,viewing,downloading,expires,revision,blocked,note FROM public_links WHERE project=? AND slug=coalesce(nullif(?,''),(SELECT link FROM projects WHERE id=?))`, key, slug, key).Scan(&p.slug, &p.viewing, &p.downloading, &p.expires, &p.revision, &p.blocked, &p.note)
	if errors.Is(err, sql.ErrNoRows) && slug == "" {
		err = nil
	}
	return p, err
}
func (p linkPolicy) info() map[string]any {
	return map[string]any{"slug": p.slug, "view": p.viewing != "", "download": p.downloading != "", "expires": p.expires, "revision": p.revision, "blocked": p.blocked, "note": p.note}
}
func (s *app) policyInfo(w http.ResponseWriter, r *http.Request) error {
	p, err := policyFor(s.db, r.PathValue("key"), r.URL.Query().Get("slug"))
	if err != nil {
		return err
	}
	return respond(w, 200, p.info())
}
func (s *app) links(w http.ResponseWriter, r *http.Request) error {
	rows, err := s.db.Query(`SELECT a.project,p.version,json_extract(p.draft,'$.name'),a.slug,a.viewing!='',a.downloading!='',a.expires,a.revision,a.blocked,a.note,a.created,p.link=a.slug
 FROM public_links a JOIN projects p ON p.id=a.project JOIN project_owners o ON o.project=a.project
 WHERE o.owner=? ORDER BY a.created DESC,a.rowid DESC`, currentAccount(r).ID)
	if err != nil {
		return err
	}
	defer rows.Close()
	list := []map[string]any{}
	for rows.Next() {
		var key, name, slug, note string
		var revision, version int
		var created, expires int64
		var view, download, blocked, primary bool
		if err = rows.Scan(&key, &version, &name, &slug, &view, &download, &expires, &revision, &blocked, &note, &created, &primary); err != nil {
			return err
		}
		list = append(list, map[string]any{"project": key, "name": name, "version": version, "slug": slug, "note": note, "view": view, "download": download, "blocked": blocked, "expires": expires, "revision": revision, "created": created, "primary": primary})
	}
	if err = rows.Err(); err != nil {
		return err
	}
	return respond(w, 200, list)
}

type publication struct {
	before, after linkPolicy
	liveVersion   int
	playback      bool
}

func (s *app) preparePublication(r *http.Request, key, action string, version int, input *policyInput) (*publication, error) {
	if action == "save" || action == "unpublish" {
		return nil, nil
	}
	if input == nil && action != "publish" {
		return nil, invalid
	}
	var plan publication
	var err error
	if action != "share" {
		target := ""
		if input != nil {
			target = input.Target
		}
		plan.before, err = policyFor(s.db, key, target)
		if err != nil {
			return nil, err
		}
	}
	plan.after = plan.before
	p := &plan.after
	if input != nil {
		if input.Revision != p.revision {
			return nil, changedLink
		}
		if input.Expires < 0 || input.Expires > 253402300800 {
			return nil, invalid
		}
		p.expires = input.Expires
		if input.Slug != nil {
			p.slug = strings.TrimSpace(*input.Slug)
			if p.slug != "" && !validSlug.MatchString(p.slug) {
				return nil, problem{400, "slug"}
			}
		}
		if input.Note != nil {
			p.note = strings.TrimSpace(*input.Note)
			if !validText(p.note, 240) {
				return nil, invalid
			}
		}
		if input.Blocked != nil {
			p.blocked = *input.Blocked
		}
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
	if p.slug == "" {
		p.slug = token()
	}
	if action == "revoke" {
		if plan.before.slug == "" {
			return nil, invalid
		}
		return &plan, nil
	}
	var source record
	if action == "publish" {
		source, err = s.get(key, false)
		if err == nil && len(source.Items) == 0 {
			return nil, problem{400, "empty"}
		}
		if err == nil {
			err = s.db.QueryRow("SELECT EXISTS(SELECT 1 FROM public_links WHERE project=? AND (blocked OR downloading!=''))", key).Scan(&plan.playback)
		}
	} else {
		var primary string
		if err = s.db.QueryRow("SELECT link FROM projects WHERE id=? AND published IS NOT NULL", key).Scan(&primary); err != nil {
			return nil, err
		}
		source, err = s.get(primary, true)
		if err == nil {
			plan.liveVersion = *source.LiveVersion
		}
	}
	if err != nil {
		return nil, err
	}
	if source.Version != version {
		return nil, changedLink
	}
	plan.playback = plan.playback || p.restricted()
	if plan.playback {
		if err = s.preparePlayback(r.Context(), currentAccount(r).ID, source); err != nil {
			return nil, err
		}
	}
	return &plan, nil
}

// Recheck the target after any slow password hashing or video transcoding.
// A rename or revocation also invalidates proofs issued for the old URL.
func applyAccess(tx *sql.Tx, key, action string, m *metadata, plan *publication) error {
	if action == "save" {
		return nil
	}
	if action == "unpublish" {
		if _, err := tx.Exec("DELETE FROM link_sessions WHERE link IN (SELECT slug FROM public_links WHERE project=?)", key); err != nil {
			return err
		}
		_, err := tx.Exec("DELETE FROM public_links WHERE project=?", key)
		return err
	}
	if plan == nil {
		return invalid
	}
	old, p := plan.before, plan.after
	if action != "share" {
		current, err := policyFor(tx, key, old.slug)
		if err != nil || current != old {
			return changedLink
		}
	}
	if action == "publish" && !plan.playback {
		var required bool
		if err := tx.QueryRow("SELECT EXISTS(SELECT 1 FROM public_links WHERE project=? AND (blocked OR downloading!=''))", key).Scan(&required); err != nil {
			return err
		}
		if required {
			return changedLink
		}
	}
	if action == "access" || action == "share" {
		if m.LiveVersion == nil || *m.LiveVersion != plan.liveVersion {
			return changedLink
		}
	}
	if action != "revoke" && p == old {
		return nil
	}
	if old.slug != "" {
		if _, err := tx.Exec("DELETE FROM link_sessions WHERE link=?", old.slug); err != nil {
			return err
		}
	}
	primary := m.Link == nil || *m.Link == old.slug
	if action == "revoke" {
		if _, err := tx.Exec("DELETE FROM public_links WHERE slug=? AND project=?", old.slug, key); err != nil {
			return err
		}
		if !primary {
			return nil
		}
		var next string
		err := tx.QueryRow("SELECT slug FROM public_links WHERE project=? ORDER BY created,rowid LIMIT 1", key).Scan(&next)
		if errors.Is(err, sql.ErrNoRows) {
			m.Link = nil
			m.LiveVersion = nil
			_, err = tx.Exec("UPDATE projects SET published=NULL,live_version=NULL,link=NULL WHERE id=?", key)
			return err
		}
		if err != nil {
			return err
		}
		m.Link = &next
	} else {
		var taken bool
		if err := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM claimed_addresses WHERE slug=? AND project!=?) OR
   EXISTS(SELECT 1 FROM public_links WHERE lower(slug)=lower(?) AND slug!=?)`, p.slug, key, p.slug, old.slug).Scan(&taken); err != nil {
			return err
		}
		if taken {
			return problem{409, "slug_taken"}
		}
		if _, err := tx.Exec("INSERT OR IGNORE INTO claimed_addresses VALUES(?,?)", p.slug, key); err != nil {
			return err
		}
		if old.slug == "" {
			if _, err := tx.Exec("INSERT INTO public_links VALUES(?,?,?,?,?,1,?,?,?)", p.slug, key, p.viewing, p.downloading, p.expires, p.blocked, p.note, time.Now().Unix()); err != nil {
				return err
			}
		} else if _, err := tx.Exec("UPDATE public_links SET slug=?,viewing=?,downloading=?,expires=?,revision=revision+1,blocked=?,note=? WHERE slug=? AND project=?", p.slug, p.viewing, p.downloading, p.expires, p.blocked, p.note, old.slug, key); err != nil {
			return err
		}
		if !primary {
			return nil
		}
		m.Link = &p.slug
	}
	_, err := tx.Exec("UPDATE projects SET link=? WHERE id=?", *m.Link, key)
	return err
}
