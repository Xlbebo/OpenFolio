package main

import (
	"log"
	"net/http"
	"sync"
	"time"
)

// A daily aggregate per project. No visitor IDs, client addresses or favorites.
type counts struct {
	Views    int `json:"views"`
	Singles  int `json:"singles"`
	Archives int `json:"archives"`
}
type daily struct {
	Day string `json:"day"`
	counts
}
type statistics struct {
	Hours [24]hourStat `json:"hours"`
	Total counts       `json:"total"`
	Week  [7]daily     `json:"week"`
}

func (l *library) recordActivity(id string, event counts) {
	_, err := l.db.Exec(`INSERT INTO gallery_activity(project,day,views,singles,archives)
 VALUES(?,?,?,?,?) ON CONFLICT(project,day) DO UPDATE SET
 views=views+excluded.views,singles=singles+excluded.singles,archives=archives+excluded.archives`,
		id, time.Now().Format(time.DateOnly), event.Views, event.Singles, event.Archives)
	if err != nil {
		log.Printf("record gallery activity: %v", err)
	}
}
func (s *app) stats(w http.ResponseWriter, r *http.Request) error {
	key := r.PathValue("key")
	if _, err := s.get(key, false); err != nil {
		return err
	}
	var result statistics
	days := make(map[string]int)
	today := time.Now()
	for i := range result.Week {
		day := today.AddDate(0, 0, i-6).Format(time.DateOnly)
		result.Week[i].Day = day
		days[day] = i
	}
	rows, err := s.db.Query("SELECT day,views,singles,archives FROM gallery_activity WHERE project=?", key)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var d daily
		if err = rows.Scan(&d.Day, &d.Views, &d.Singles, &d.Archives); err != nil {
			return err
		}
		result.Total.Views += d.Views
		result.Total.Singles += d.Singles
		result.Total.Archives += d.Archives
		if i, ok := days[d.Day]; ok {
			result.Week[i] = d
		}
	}
	if err = rows.Err(); err != nil {
		return err
	}
	if err = s.hourly(key, &result); err != nil {
		return err
	}
	return respond(w, 200, result)
}

const statisticsSchema = `CREATE TABLE IF NOT EXISTS project_load(
 project TEXT NOT NULL, hour INTEGER NOT NULL, requests INTEGER NOT NULL,
 bytes INTEGER NOT NULL, peak INTEGER NOT NULL, duration INTEGER NOT NULL,
 slowest INTEGER NOT NULL, client_errors INTEGER NOT NULL, server_errors INTEGER NOT NULL,
 overloads INTEGER NOT NULL, interrupted INTEGER NOT NULL, PRIMARY KEY(project,hour));`

type hourStat struct {
	Hour         int64 `json:"hour"`
	Requests     int64 `json:"requests"`
	Bytes        int64 `json:"bytes"`
	Peak         int   `json:"peak"`
	Duration     int64 `json:"duration"`
	Slowest      int64 `json:"slowest"`
	ClientErrors int   `json:"clientErrors"`
	ServerErrors int   `json:"serverErrors"`
	Overloads    int   `json:"overloads"`
	Interrupted  int   `json:"interrupted"`
}
type activityTracker struct {
	sync.Mutex
	active    map[string]int
	lastClean int64
}

func (s *app) measure(id string, w *response, method string, start time.Time) {
	hour := start.Truncate(time.Hour).Unix()
	tracker := &s.traffic
	tracker.Lock()
	if tracker.active == nil {
		tracker.active = map[string]int{}
	}
	tracker.active[id]++
	peak := tracker.active[id]
	clean := tracker.lastClean != hour
	tracker.lastClean = hour
	tracker.Unlock()
	w.finish = func() {
		micros := time.Since(start).Microseconds()
		tracker.Lock()
		tracker.active[id]--
		if tracker.active[id] == 0 {
			delete(tracker.active, id)
		}
		tracker.Unlock()
		size := w.written
		if method == "HEAD" {
			size = 0
		}
		code := w.status
		if code == 0 {
			code = 500
		}
		_, err := s.db.Exec(`INSERT INTO project_load VALUES(?,?,1,?,?,?,?,?,?,?,?) ON CONFLICT(project,hour)
   DO UPDATE SET requests=requests+1,bytes=bytes+excluded.bytes,peak=max(peak,excluded.peak),
   duration=duration+excluded.duration,slowest=max(slowest,excluded.slowest),
   client_errors=client_errors+excluded.client_errors,server_errors=server_errors+excluded.server_errors,
   overloads=overloads+excluded.overloads,interrupted=interrupted+excluded.interrupted`, id, hour, size, peak, micros, micros, code >= 400 && code < 500, code >= 500, code == 429 || code == 503 || code == 504, w.failed)
		if err != nil {
			log.Print("record project load: ", err)
		}
		if clean {
			if _, err = s.db.Exec("DELETE FROM project_load WHERE hour<?", hour-24*3600); err != nil {
				log.Print("expire project load: ", err)
			}
		}
	}
}
func (s *app) hourly(id string, result *statistics) error {
	start := time.Now().Truncate(time.Hour).Unix() - 23*3600
	for i := range result.Hours {
		result.Hours[i].Hour = start + int64(i)*3600
	}
	rows, err := s.db.Query("SELECT hour,requests,bytes,peak,duration,slowest,client_errors,server_errors,overloads,interrupted FROM project_load WHERE project=? AND hour>=?", id, start)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var h hourStat
		if err = rows.Scan(&h.Hour, &h.Requests, &h.Bytes, &h.Peak, &h.Duration, &h.Slowest, &h.ClientErrors, &h.ServerErrors, &h.Overloads, &h.Interrupted); err != nil {
			return err
		}
		if i := (h.Hour - start) / 3600; i >= 0 && i < 24 {
			result.Hours[i] = h
		}
	}
	return rows.Err()
}
