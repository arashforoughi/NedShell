package appserver

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"sync"
)

type UserPreferences struct {
	TerminalSettings      map[string]any `json:"terminal_settings,omitempty"`
        UIState               map[string]any `json:"ui_state,omitempty"`
	RecordingHistoryLimit int            `json:"recording_history_limit,omitempty"`
}

type PreferencesStore struct {
	mu   sync.RWMutex
	path string
	data UserPreferences
}

func NewPreferencesStore(dataDir string) *PreferencesStore {
	p := &PreferencesStore{
		path: filepath.Join(dataDir, "preferences.json"),
		data: UserPreferences{
			RecordingHistoryLimit: 20,
		},
	}
	raw, err := os.ReadFile(p.path)
	if err == nil {
		_ = json.Unmarshal(raw, &p.data)
	}
	if p.data.RecordingHistoryLimit <= 0 {
		p.data.RecordingHistoryLimit = 20
	}
	return p
}

func (p *PreferencesStore) Get() UserPreferences {
	p.mu.RLock()
	defer p.mu.RUnlock()
	out := p.data
	if out.RecordingHistoryLimit <= 0 {
		out.RecordingHistoryLimit = 20
	}
	return out
}

func (p *PreferencesStore) saveLocked() error {
	_ = os.MkdirAll(filepath.Dir(p.path), 0700)
	raw, err := json.MarshalIndent(p.data, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(p.path, raw, 0600)
}

func (p *PreferencesStore) Reload() error {
        p.mu.Lock()
        defer p.mu.Unlock()
        raw, err := os.ReadFile(p.path)
        if err != nil {
                if os.IsNotExist(err) {
                        return nil
                }
                return err
        }
        var next UserPreferences
        if err := json.Unmarshal(raw, &next); err != nil {
                return err
        }
        if next.RecordingHistoryLimit <= 0 {
                next.RecordingHistoryLimit = 20
        }
        p.data = next
        return nil
}

func (p *PreferencesStore) SetUIState(ui map[string]any) error {
        p.mu.Lock()
        defer p.mu.Unlock()
        if p.data.UIState == nil {
                p.data.UIState = make(map[string]any)
        }
        for k, v := range ui {
                p.data.UIState[k] = v
        }
        return p.saveLocked()
}

func (p *PreferencesStore) SetTerminalSettings(ts map[string]any) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.data.TerminalSettings = ts
	return p.saveLocked()
}

func (p *PreferencesStore) GetRecordingLimit() int {
	p.mu.RLock()
	defer p.mu.RUnlock()
	if p.data.RecordingHistoryLimit <= 0 {
		return 20
	}
	return p.data.RecordingHistoryLimit
}

func (p *PreferencesStore) SetRecordingLimit(limit int) (int, error) {
	if limit < 1 {
		limit = 1
	}
	if limit > 200 {
		limit = 200
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	p.data.RecordingHistoryLimit = limit
	return limit, p.saveLocked()
}

func initPreferenceRoutes(mux *http.ServeMux, prefs *PreferencesStore) {
	mux.HandleFunc("GET /api/preferences", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, prefs.Get())
	})

	mux.HandleFunc("PUT /api/preferences", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			TerminalSettings      map[string]any `json:"terminal_settings"`
			UIState               map[string]any `json:"ui_state"`
			RecordingHistoryLimit *int           `json:"recording_history_limit"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		if req.TerminalSettings != nil {
			if err := prefs.SetTerminalSettings(req.TerminalSettings); err != nil {
				writeErr(w, http.StatusInternalServerError, err)
				return
			}
		}
		if req.UIState != nil {
			if err := prefs.SetUIState(req.UIState); err != nil {
				writeErr(w, http.StatusInternalServerError, err)
				return
			}
		}
		if req.RecordingHistoryLimit != nil {
			if _, err := prefs.SetRecordingLimit(*req.RecordingHistoryLimit); err != nil {
				writeErr(w, http.StatusInternalServerError, err)
				return
			}
		}
		writeJSON(w, http.StatusOK, prefs.Get())
	})
}
