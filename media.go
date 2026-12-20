package main

import (
	"archive/zip"
	"bytes"
	"context"
	"database/sql"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"golang.org/x/image/font/sfnt"
	"image"
	"image/jpeg"
	"image/png"
	"io"
	"mime"
	"net/http"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"strings"
	"time"
	"unicode"

	"github.com/disintegration/imaging"
	_ "golang.org/x/image/webp"
)

var badFormat = problem{422, "format"}

func filename(s string) string {
	s = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || strings.ContainsRune("/\\:*?\"<>|", r) {
			return '_'
		}
		return r
	}, s)
	runes := []rune(strings.Trim(s, " ."))
	if len(runes) > 160 {
		runes = runes[:160]
	}
	if len(runes) == 0 {
		return "Untitled"
	}
	return string(runes)
}
func writePreview(file string, img image.Image, quality int, transparent bool) error {
	out, err := os.OpenFile(file, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	if transparent {
		err = png.Encode(out, img)
	} else {
		err = jpeg.Encode(out, img, &jpeg.Options{Quality: quality})
	}
	if closeErr := out.Close(); err == nil {
		err = closeErr
	}
	return err
}
func makeImage(src, dir, id string, a *asset, options imageOptions) error {
	f, err := os.Open(src)
	if err != nil {
		return err
	}
	defer f.Close()
	cfg, format, err := image.DecodeConfig(f)
	if err != nil || !oneOf(format, "jpeg", "png", "webp") || cfg.Width <= 0 || cfg.Height <= 0 {
		return badFormat
	}
	if int64(cfg.Width)*int64(cfg.Height) > 80000000 {
		return problem{422, "pixels"}
	}
	if _, err = f.Seek(0, 0); err != nil {
		return err
	}
	img, err := imaging.Decode(f, imaging.AutoOrientation(true))
	if err != nil {
		return badFormat
	}
	a.Kind = "image"
	a.MIME = "image/" + format
	a.Width, a.Height = img.Bounds().Dx(), img.Bounds().Dy()
	transparent := false
	if opacity, ok := img.(interface{ Opaque() bool }); ok {
		transparent = !opacity.Opaque()
	}
	ext := ".jpg"
	if transparent {
		ext = ".png"
	}
	a.Large = id + ".large" + ext
	a.Preview = id + ext
	if max(a.Width, a.Height) > options.Preview {
		img = imaging.Fit(img, options.Preview, options.Preview, imaging.Lanczos)
	}
	if err = writePreview(filepath.Join(dir, a.Large), img, options.PreviewQuality, transparent); err != nil {
		return err
	}
	if max(a.Width, a.Height) > options.Thumbnail {
		img = imaging.Fit(img, options.Thumbnail, options.Thumbnail, imaging.Lanczos)
	}
	return writePreview(filepath.Join(dir, a.Preview), img, options.ThumbnailQuality, transparent)
}

func makeVideo(ctx context.Context, src, dir, id string, a *asset, ext string) error {
	if a.Role == "logo" {
		return badFormat
	}
	for _, binary := range []string{"ffprobe", "ffmpeg"} {
		if _, err := exec.LookPath(binary); err != nil {
			return problem{422, "ffmpeg"}
		}
	}
	ctx, cancel := context.WithTimeout(ctx, 90*time.Second)
	defer cancel()
	a.Kind = "video"
	a.MIME = "video/mp4"
	format := "mov"
	if ext == ".webm" {
		a.MIME = "video/webm"
		format = "matroska,webm"
	}
	media := []string{"-v", "error", "-protocol_whitelist", "file", "-f", format, "-i", src}
	args := append(media, "-select_streams", "v:0", "-show_entries", "stream=width,height,codec_name", "-of", "json")
	raw, err := exec.CommandContext(ctx, "ffprobe", args...).Output()
	var info struct {
		Streams []struct {
			Width, Height int
			Codec         string `json:"codec_name"`
		}
	}
	if err != nil || json.Unmarshal(raw, &info) != nil || len(info.Streams) == 0 {
		return badFormat
	}
	v := info.Streams[0]
	if !oneOf(v.Codec, "h264", "hevc", "vp8", "vp9", "av1") || v.Width <= 0 || v.Height <= 0 || int64(v.Width)*int64(v.Height) > 40000000 {
		return badFormat
	}
	a.Preview = id + ".jpg"
	poster := filepath.Join(dir, a.Preview)
	args = append([]string{"-nostdin"}, media...)
	args = append(args, "-vf", "scale=1280:1280:force_original_aspect_ratio=decrease", "-frames:v", "1", "-q:v", "3", poster)
	if exec.CommandContext(ctx, "ffmpeg", args...).Run() != nil {
		return badFormat
	}
	f, err := os.Open(poster)
	if err != nil {
		return badFormat
	}
	defer f.Close()
	cfg, err := jpeg.DecodeConfig(f)
	if err != nil {
		return badFormat
	}
	a.Width, a.Height = cfg.Width, cfg.Height
	return nil
}

// Stream to a temporary file on the same volume. Only publish an asset ID
// after every derivative is complete and the original has reached the disk.
func (l *library) upload(r *http.Request, key string) (publicAsset, error) {
	var result publicAsset
	q := r.URL.Query()
	role, name := q.Get("role"), q.Get("name")
	if !oneOf(role, "media", "cover", "logo", "font") || name == "" {
		return result, invalid
	}
	limit := int64(64 << 30)
	if role == "font" {
		limit = 8 << 20
	}
	if role == "logo" {
		limit = 16 << 20
	}
	if r.ContentLength <= 0 || r.ContentLength > limit {
		return result, problem{413, "size"}
	}
	if _, err := l.get(key, false); err != nil {
		return result, err
	}
	owner := currentAccount(r).ID
	release, err := l.reserve(owner, r.ContentLength)
	if err != nil {
		return result, err
	}
	defer release()
	dir := filepath.Join(l.root, "files", key)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return result, err
	}
	tmp, err := os.MkdirTemp(dir, ".upload-")
	if err != nil {
		return result, err
	}
	defer os.RemoveAll(tmp)
	id := token()
	a := asset{mediaInfo: mediaInfo{File: filename(name), Size: r.ContentLength, Focus: 50}, Role: role, Original: id + ".bin"}
	src := filepath.Join(tmp, a.Original)
	out, err := os.OpenFile(src, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return result, err
	}
	_, err = io.CopyN(out, r.Body, r.ContentLength)
	if err == nil {
		err = out.Sync()
	}
	if closeErr := out.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return result, err
	}
	options, err := l.processors.acquire(r.Context())
	if err != nil {
		return result, err
	}
	defer l.processors.release()
	ext := strings.ToLower(path.Ext(a.File))
	if role == "font" {
		err = makeFont(src, ext, &a)
	} else if oneOf(ext, ".mp4", ".m4v", ".webm") {
		err = makeVideo(r.Context(), src, tmp, id, &a, ext)
	} else {
		err = makeImage(src, tmp, id, &a, options)
	}
	if err != nil {
		return result, err
	}
	moved := []string{}
	defer func() {
		if result.ID == "" {
			for _, file := range moved {
				os.Remove(file)
			}
		}
	}()
	for _, file := range []string{a.Original, a.Preview, a.Large} {
		if file == "" {
			continue
		}
		dest := filepath.Join(dir, file)
		if err = os.Rename(filepath.Join(tmp, file), dest); err != nil {
			return result, err
		}
		moved = append(moved, dest)
	}
	if err = l.storeAsset(owner, key, id, a); err != nil {
		return result, err
	}
	result = a.public(id, "/preview/"+key+"/")
	return result, nil
}

type source interface {
	io.ReadSeeker
	io.Closer
}

func (l *library) openAsset(key string, a asset, kind string) (source, string, error) {
	if a.Builtin != "" {
		b, err := bundle.ReadFile("gallery/" + a.Builtin)
		if err != nil {
			return nil, "", err
		}
		reader := bytes.NewReader(b)
		return struct {
			io.ReadSeeker
			io.Closer
		}{reader, io.NopCloser(reader)}, a.MIME, nil
	}
	file, contentType := a.Original, a.MIME
	if kind == "watch" {
		if a.Kind != "video" || a.Playback == "" {
			return nil, "", sql.ErrNoRows
		}
		file, contentType = a.Playback, "video/mp4"
	} else if kind != "original" && kind != "font" {
		file = a.Preview
		if kind == "large" && a.Large != "" {
			file = a.Large
		}
		contentType = mime.TypeByExtension(filepath.Ext(file))
	}
	f, err := os.Open(filepath.Join(l.root, "files", key, file))
	return f, contentType, err
}

// ServeContent handles range and conditional responses internally. Count
// only a successful transfer of the entire original requested as a download.
type originalTransfer struct {
	http.ResponseWriter
	status  int
	written int64
}

func (w *originalTransfer) WriteHeader(code int) { w.status = code; w.ResponseWriter.WriteHeader(code) }
func (w *originalTransfer) Write(b []byte) (int, error) {
	n, err := w.ResponseWriter.Write(b)
	w.written += int64(n)
	return n, err
}

func (l *library) serveAsset(w http.ResponseWriter, r *http.Request, live bool) error {
	id, kind := r.PathValue("asset"), r.PathValue("kind")
	if !oneOf(kind, "preview", "large", "original", "font") && !(live && kind == "watch") {
		return sql.ErrNoRows
	}
	p, err := l.requestedProject(r, live)
	if err != nil {
		return err
	}
	if live && !p.refs()[id] {
		return sql.ErrNoRows
	}
	var data []byte
	var a asset
	if err = l.db.QueryRow("SELECT data FROM assets WHERE project=? AND id=?", p.ID, id).Scan(&data); err != nil {
		return err
	}
	if err = json.Unmarshal(data, &a); err != nil {
		return err
	}
	if (kind == "font") != (a.Role == "font") {
		return sql.ErrNoRows
	}
	if kind == "watch" && a.Kind != "video" {
		return sql.ErrNoRows
	}
	f, typ, err := l.openAsset(p.ID, a, kind)
	if err != nil {
		return err
	}
	defer f.Close()
	w.Header().Set("Content-Type", typ)
	if r.URL.Query().Get("download") == "1" {
		attachment(w, a.File)
		if live && kind == "original" && r.Method == http.MethodGet {
			transfer := &originalTransfer{ResponseWriter: w}
			http.ServeContent(transfer, r, a.File, time.Time{}, f)
			if transfer.status == http.StatusOK && transfer.written == a.Size {
				l.recordActivity(p.ID, counts{Singles: 1})
			}
			return nil
		}
	}
	http.ServeContent(w, r, a.File, time.Time{}, f)
	return nil
}
func attachment(w http.ResponseWriter, name string) {
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": name}))
}

type entry struct {
	file  string
	asset asset
}

func (l *library) archive(w http.ResponseWriter, r *http.Request, live bool) error {
	p, err := l.requestedProject(r, live)
	if err != nil {
		return err
	}
	assets, err := getAssets(l.db, p.ID)
	if err != nil {
		return err
	}
	q := r.URL.Query()
	ids := map[string]bool{}
	for _, id := range strings.Split(q.Get("ids"), ",") {
		if id != "" {
			ids[id] = true
		}
	}
	folders := map[string]string{}
	if q.Get("flat") != "1" {
		for _, f := range p.Folders {
			folders[f.ID] = filename(f.Name)
		}
	}
	files := []entry{}
	used := map[string]bool{}
	for _, i := range p.Items {
		if len(ids) > 0 && !ids[i.ID] {
			continue
		}
		a := assets[i.ID]
		base := path.Join(folders[i.Folder], filename(a.File))
		ext := path.Ext(base)
		dest := base
		for n := 2; used[strings.ToLower(dest)]; n++ {
			dest = fmt.Sprintf("%s (%d)%s", strings.TrimSuffix(base, ext), n, ext)
		}
		used[strings.ToLower(dest)] = true
		files = append(files, entry{dest, a})
	}
	if len(files) == 0 || len(ids) > 0 && len(files) != len(ids) {
		return invalid
	}
	name := filename(p.Name)
	if len(ids) > 0 {
		name += "-favorites"
	}
	err = l.stream(w, r, p.ID, name+".zip", files)
	if live && err == nil && r.Method == http.MethodGet {
		l.recordActivity(p.ID, counts{Archives: 1})
	}
	return err
}
func (l *library) stream(w http.ResponseWriter, r *http.Request, key, name string, files []entry) error {
	w.Header().Set("Content-Type", "application/zip")
	attachment(w, name)
	if r.Method == "HEAD" {
		return nil
	}
	archive := zip.NewWriter(w)
	for _, file := range files {
		src, _, err := l.openAsset(key, file.asset, "original")
		if err != nil {
			return err
		}
		header := &zip.FileHeader{Name: file.file, Method: zip.Store, Modified: time.Now()}
		dst, err := archive.CreateHeader(header)
		if err == nil {
			_, err = io.Copy(dst, src)
		}
		src.Close()
		if err != nil {
			return err
		}
	}
	return archive.Close()
}

func makeFont(src, ext string, a *asset) error {
	bad := problem{422, "font"}
	data, err := os.ReadFile(src)
	if err != nil {
		return err
	}
	if len(data) < 48 {
		return bad
	}
	switch ext {
	case ".ttf", ".otf":
		f, err := sfnt.Parse(data)
		if err != nil || f.NumGlyphs() < 1 {
			return bad
		}
	case ".woff", ".woff2":
		sig := "wOFF"
		if ext == ".woff2" {
			sig = "wOF2"
		}
		if string(data[:4]) != sig || int(binary.BigEndian.Uint32(data[8:])) != len(data) || binary.BigEndian.Uint16(data[12:]) == 0 || binary.BigEndian.Uint32(data[16:]) > 32<<20 {
			return bad
		}
	default:
		return bad
	}
	a.Kind = "font"
	a.MIME = "font/" + strings.TrimPrefix(ext, ".")
	return nil
}
