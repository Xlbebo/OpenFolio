package main

import (
	"database/sql"
	"encoding/json"
	"os"
	"path/filepath"
	"sync"
)

type reservations struct {
	sync.Mutex
	pending map[string]int64
}

var overQuota = problem{413, "quota"}

func (l *library) createOwnedProject(owner, id string, p project) error {
	tx, err := l.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err = insertProject(tx, id, p); err != nil {
		return err
	}
	if _, err = tx.Exec("INSERT INTO project_owners VALUES(?,?)", id, owner); err != nil {
		return err
	}
	return tx.Commit()
}
func (l *library) storedBytes(project string, a asset) (int64, error) {
	var size int64
	if a.Builtin != "" {
		return 0, nil
	}
	for _, name := range []string{a.Original, a.Large, a.Preview, a.Playback} {
		if name == "" {
			continue
		}
		info, err := os.Stat(filepath.Join(l.root, "files", project, name))
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return 0, err
		}
		size += info.Size()
	}
	return size, nil
}

// Existing installations have no accounting rows. Count their persisted
// originals, posters and previews once, without rewriting the media.
func (l *library) indexUsage() error {
	tx, err := l.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	rows, err := tx.Query(`SELECT project,id,data FROM assets a WHERE NOT EXISTS(
 SELECT 1 FROM asset_usage u WHERE u.project=a.project AND u.asset=a.id)`)
	if err != nil {
		return err
	}
	defer rows.Close()
	type usage struct {
		project, id string
		size        int64
	}
	var missing []usage
	for rows.Next() {
		var rec usage
		var data []byte
		var a asset
		if err = rows.Scan(&rec.project, &rec.id, &data); err != nil {
			return err
		}
		if err = json.Unmarshal(data, &a); err != nil {
			return err
		}
		rec.size, err = l.storedBytes(rec.project, a)
		if err != nil {
			return err
		}
		missing = append(missing, rec)
	}
	if err = rows.Err(); err != nil {
		return err
	}
	for _, rec := range missing {
		if _, err = tx.Exec("INSERT INTO asset_usage VALUES(?,?,?)", rec.project, rec.id, rec.size); err != nil {
			return err
		}
	}
	return tx.Commit()
}

type queryRow interface{ QueryRow(string, ...any) *sql.Row }

func checkQuota(db queryRow, owner string, added int64) error {
	var limit, used int64
	if err := db.QueryRow("SELECT quota,("+usedSQL+") FROM accounts WHERE id=? AND disabled=0", owner, owner).Scan(&limit, &used); err != nil {
		return err
	}
	if limit > 0 && added > limit-used {
		return overQuota
	}
	return nil
}
func (l *library) reserve(owner string, size int64) (func(), error) {
	r := &l.reservations
	r.Lock()
	defer r.Unlock()
	if r.pending == nil {
		r.pending = make(map[string]int64)
	}
	if err := checkQuota(l.db, owner, size+r.pending[owner]); err != nil {
		return nil, err
	}
	c, err := configuration(l.db)
	if err != nil {
		return nil, err
	}
	_, free := diskSpace(l.root)
	if free >= 0 {
		for _, n := range r.pending {
			free -= n
		}
		if size > free-c.Reserve && c.Reserve > 0 {
			return nil, problem{507, "reserve_reached"}
		}
		if size > free {
			return nil, problem{507, "disk"}
		}
	}
	r.pending[owner] += size
	return func() {
		r.Lock()
		defer r.Unlock()
		r.pending[owner] -= size
		if r.pending[owner] == 0 {
			delete(r.pending, owner)
		}
	}, nil
}

// Recheck the exact size after generating previews. The quota decision and
// asset registration share one transaction, including concurrent uploads.
func (l *library) storeAsset(owner, project, id string, a asset) error {
	size, err := l.storedBytes(project, a)
	if err != nil {
		return err
	}
	tx, err := l.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err = checkQuota(tx, owner, size); err != nil {
		return err
	}
	if err = l.checkFree(tx); err != nil {
		return err
	}
	if err = insertAsset(tx, project, id, a); err != nil {
		return err
	}
	if _, err = tx.Exec("INSERT INTO asset_usage VALUES(?,?,?)", project, id, size); err != nil {
		return err
	}
	return tx.Commit()
}

// Derivatives are already on disk at commit time, so do not subtract them again.
func (l *library) checkFree(db queryRow) error {
	c, err := configuration(db)
	if err != nil {
		return err
	}
	_, free := diskSpace(l.root)
	if c.Reserve > 0 && free < c.Reserve {
		return problem{507, "reserve_reached"}
	}
	return nil
}
