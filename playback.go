package main

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
)

// Prepare playback copies before changing publication settings. Never keep
// a SQLite transaction open while FFmpeg is processing a large video.
func (l *library) preparePlayback(ctx context.Context, owner string, p record) error {
	assets, err := getAssets(l.db, p.ID)
	if err != nil {
		return err
	}
	for id := range p.refs() {
		a, ok := assets[id]
		if !ok {
			return invalid
		}
		if a.Kind != "video" || a.Playback != "" {
			continue
		}
		if _, err = l.processors.acquire(ctx); err != nil {
			return err
		}
		err = l.transcode(ctx, owner, p.ID, id, a)
		l.processors.release()
		if err != nil {
			return err
		}
	}
	return nil
}

func (l *library) transcode(ctx context.Context, owner, key, id string, a asset) error {
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		return problem{422, "ffmpeg"}
	}
	dir := filepath.Join(l.root, "files", key)
	tmp, err := os.MkdirTemp(dir, ".playback-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(tmp)
	format := "mov"
	if a.MIME == "video/webm" {
		format = "matroska,webm"
	}
	a.Playback = id + ".watch.mp4"
	file := filepath.Join(tmp, a.Playback)
	args := []string{"-v", "error", "-nostdin", "-protocol_whitelist", "file", "-f", format, "-i", filepath.Join(dir, a.Original),
		"-map", "0:v:0", "-map", "0:a:0?", "-map_metadata", "-1", "-map_chapters", "-1",
		"-vf", "scale=w='min(iw,1280)':h='min(ih,720)':force_original_aspect_ratio=decrease:force_divisible_by=2",
		"-c:v", "libx264", "-threads", "2", "-preset", "fast", "-crf", "25", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", file}
	if exec.CommandContext(ctx, "ffmpeg", args...).Run() != nil {
		return problem{422, "playback"}
	}
	info, err := os.Stat(file)
	if err != nil {
		return err
	}
	data, err := json.Marshal(a)
	if err != nil {
		return err
	}
	tx, err := l.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	// Concurrent publications of the same video must only count one copy.
	var cached bool
	if err = tx.QueryRow("SELECT json_extract(data,'$.playback') IS NOT NULL FROM assets WHERE project=? AND id=?", key, id).Scan(&cached); err != nil || cached {
		return err
	}
	if err = checkQuota(tx, owner, info.Size()); err != nil {
		return err
	}
	if err = l.checkFree(tx); err != nil {
		return err
	}
	if _, err = tx.Exec("UPDATE assets SET data=? WHERE project=? AND id=?", string(data), key, id); err != nil {
		return err
	}
	if _, err = tx.Exec("UPDATE asset_usage SET bytes=bytes+? WHERE project=? AND asset=?", info.Size(), key, id); err != nil {
		return err
	}
	dest := filepath.Join(dir, a.Playback)
	if err = os.Rename(file, dest); err != nil {
		return err
	}
	if err = tx.Commit(); err != nil {
		os.Remove(dest)
	}
	return err
}
