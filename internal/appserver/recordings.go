package appserver

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

type RecordingMeta struct {
	ID          string  `json:"id"`
	Title       string  `json:"title"`
	Subtitle    string  `json:"subtitle,omitempty"`
	SessionID   string  `json:"session_id,omitempty"`
	CreatedAt   string  `json:"created_at"`
	DurationSec float64 `json:"duration_sec"`
	EventCount  int     `json:"event_count"`
	SizeBytes   int     `json:"size_bytes"`
}

type RecordingStore struct {
	mu        sync.Mutex
	dir       string
	indexPath string
	items     []RecordingMeta
	prefs     *PreferencesStore
}

func NewRecordingStore(dataDir string, prefs *PreferencesStore) *RecordingStore {
	dir := filepath.Join(dataDir, "recordings")
	_ = os.MkdirAll(dir, 0700)
	rs := &RecordingStore{
		dir:       dir,
		indexPath: filepath.Join(dir, "index.json"),
		items:     []RecordingMeta{},
		prefs:     prefs,
	}
	if raw, err := os.ReadFile(rs.indexPath); err == nil {
		_ = json.Unmarshal(raw, &rs.items)
	}
	return rs
}

func (rs *RecordingStore) saveIndexLocked() error {
	raw, err := json.MarshalIndent(rs.items, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(rs.indexPath, raw, 0600)
}

func (rs *RecordingStore) pruneLocked() {
	limit := 20
	if rs.prefs != nil {
		limit = rs.prefs.GetRecordingLimit()
	}
	if len(rs.items) <= limit {
		return
	}
	for _, old := range rs.items[limit:] {
		_ = os.Remove(filepath.Join(rs.dir, old.ID+".cast"))
	}
	rs.items = append([]RecordingMeta(nil), rs.items[:limit]...)
}

func (rs *RecordingStore) List() []RecordingMeta {
	rs.mu.Lock()
	defer rs.mu.Unlock()
	out := make([]RecordingMeta, len(rs.items))
	copy(out, rs.items)
	return out
}

func (rs *RecordingStore) Save(title, subtitle, sessionID, castData string, durationSec float64, eventCount int) (RecordingMeta, error) {
	rs.mu.Lock()
	defer rs.mu.Unlock()

	id := fmt.Sprintf("rec_%d", time.Now().UnixNano())
	castPath := filepath.Join(rs.dir, id+".cast")
	if err := os.WriteFile(castPath, []byte(castData), 0600); err != nil {
		return RecordingMeta{}, err
	}
	if strings.TrimSpace(title) == "" {
		title = "NedShell Session"
	}
	meta := RecordingMeta{
		ID:          id,
		Title:       strings.TrimSpace(title),
		Subtitle:    strings.TrimSpace(subtitle),
		SessionID:   strings.TrimSpace(sessionID),
		CreatedAt:   time.Now().UTC().Format(time.RFC3339),
		DurationSec: durationSec,
		EventCount:  eventCount,
		SizeBytes:   len(castData),
	}
	rs.items = append([]RecordingMeta{meta}, rs.items...)
	sort.SliceStable(rs.items, func(i, j int) bool {
		return rs.items[i].CreatedAt > rs.items[j].CreatedAt
	})
	rs.pruneLocked()
	_ = rs.saveIndexLocked()
	return meta, nil
}

func (rs *RecordingStore) Get(id string) (RecordingMeta, string, error) {
	rs.mu.Lock()
	defer rs.mu.Unlock()
	for _, item := range rs.items {
		if item.ID == id {
			raw, err := os.ReadFile(filepath.Join(rs.dir, id+".cast"))
			if err != nil {
				return RecordingMeta{}, "", err
			}
			return item, string(raw), nil
		}
	}
	return RecordingMeta{}, "", fmt.Errorf("recording not found")
}

func (rs *RecordingStore) Delete(id string) error {
	rs.mu.Lock()
	defer rs.mu.Unlock()
	next := make([]RecordingMeta, 0, len(rs.items))
	for _, item := range rs.items {
		if item.ID == id {
			_ = os.Remove(filepath.Join(rs.dir, id+".cast"))
			continue
		}
		next = append(next, item)
	}
	rs.items = next
	return rs.saveIndexLocked()
}

func (rs *RecordingStore) EnforceLimit() {
	rs.mu.Lock()
	defer rs.mu.Unlock()
	rs.pruneLocked()
	_ = rs.saveIndexLocked()
}

func sanitizeDownloadFilename(raw string) string {
	base := filepath.Base(strings.TrimSpace(raw))
	if base == "" || base == "." || base == "/" {
		return "nedshell-recording.cast"
	}
	var b strings.Builder
	for _, r := range base {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '.' || r == '-' || r == '_' {
			b.WriteRune(r)
		} else {
			b.WriteRune('-')
		}
	}
	clean := strings.Trim(b.String(), "-")
	if clean == "" {
		return "nedshell-recording.cast"
	}
	return clean
}

func uniqueLocalDownloadPath(dir, filename string) string {
	candidate := filepath.Join(dir, filename)
	if _, err := os.Stat(candidate); os.IsNotExist(err) {
		return candidate
	}
	ext := filepath.Ext(filename)
	stem := strings.TrimSuffix(filename, ext)
	for i := 1; i <= 500; i++ {
		next := filepath.Join(dir, fmt.Sprintf("%s-%d%s", stem, i, ext))
		if _, err := os.Stat(next); os.IsNotExist(err) {
			return next
		}
	}
	return candidate
}

func initRecordingRoutes(mux *http.ServeMux, recs *RecordingStore, prefs *PreferencesStore) {
	mux.HandleFunc("GET /api/recordings", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{
			"limit": prefs.GetRecordingLimit(),
			"items": recs.List(),
		})
	})

	mux.HandleFunc("POST /api/recordings", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Title       string  `json:"title"`
			Subtitle    string  `json:"subtitle"`
			SessionID   string  `json:"session_id"`
			CastData    string  `json:"cast_data"`
			DurationSec float64 `json:"duration_sec"`
			EventCount  int     `json:"event_count"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		if strings.TrimSpace(req.CastData) == "" {
			writeErr(w, http.StatusBadRequest, fmt.Errorf("cast_data is required"))
			return
		}
		meta, err := recs.Save(req.Title, req.Subtitle, req.SessionID, req.CastData, req.DurationSec, req.EventCount)
		if err != nil {
			writeErr(w, http.StatusInternalServerError, err)
			return
		}
		writeJSON(w, http.StatusOK, meta)
	})

	mux.HandleFunc("GET /api/recordings/{id}", func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		meta, castData, err := recs.Get(id)
		if err != nil {
			writeErr(w, http.StatusNotFound, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"meta":      meta,
			"cast_data": castData,
		})
	})

	mux.HandleFunc("DELETE /api/recordings/{id}", func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		if err := recs.Delete(id); err != nil {
			writeErr(w, http.StatusInternalServerError, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"deleted": id})
	})

	mux.HandleFunc("PUT /api/recordings/settings", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Limit int `json:"limit"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		limit, err := prefs.SetRecordingLimit(req.Limit)
		if err != nil {
			writeErr(w, http.StatusInternalServerError, err)
			return
		}
		recs.EnforceLimit()
		writeJSON(w, http.StatusOK, map[string]any{
			"limit": limit,
			"items": recs.List(),
		})
	})

	mux.HandleFunc("POST /api/recordings/save-local", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Filename string `json:"filename"`
			Content  string `json:"content"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		if req.Content == "" {
			writeErr(w, http.StatusBadRequest, fmt.Errorf("content is empty"))
			return
		}
		homeDir, err := os.UserHomeDir()
		if err != nil || strings.TrimSpace(homeDir) == "" {
			homeDir = os.TempDir()
		}
		dlDir := filepath.Join(homeDir, "Downloads")
		_ = os.MkdirAll(dlDir, 0755)
		safeName := sanitizeDownloadFilename(req.Filename)
		target := uniqueLocalDownloadPath(dlDir, safeName)
		if err := os.WriteFile(target, []byte(req.Content), 0644); err != nil {
			writeErr(w, http.StatusInternalServerError, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"saved_path": target})
	})
}
