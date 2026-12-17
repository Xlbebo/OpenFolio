package main

import (
	"log"
	"net/http"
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
	Total counts   `json:"total"`
	Week  [7]daily `json:"week"`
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
	return respond(w, 200, result)
}
