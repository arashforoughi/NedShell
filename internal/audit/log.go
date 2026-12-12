package audit

import (
	"bufio"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const maxAuditEvents = 500

type Event struct {
	ID        string    `json:"id"`
	Timestamp time.Time `json:"timestamp"`
	Category  string    `json:"category"` // "ssh", "sftp", "tunnel", "vault", "config"
	Action    string    `json:"action"`
	Target    string    `json:"target"`
	Detail    string    `json:"detail,omitempty"`
	Status    string    `json:"status"` // "ok" or "error"
}

type Logger struct {
	mu       sync.RWMutex
	filePath string
	events   []Event
	seq      atomic.Uint64
}

func NewLogger(dataDir string) *Logger {
	l := &Logger{
		filePath: filepath.Join(dataDir, "audit.jsonl"),
		events:   make([]Event, 0, 128),
	}
	l.loadFromDisk()
	return l
}

func (l *Logger) loadFromDisk() {
	f, err := os.Open(l.filePath)
	if err != nil {
		return
	}
	defer f.Close()

	var loaded []Event
	scanner := bufio.NewScanner(f)
	scanner.Buffer(make([]byte, 0, 64*1024), 512*1024)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		var ev Event
		if err := json.Unmarshal([]byte(line), &ev); err == nil {
			loaded = append(loaded, ev)
		}
	}
	if len(loaded) > maxAuditEvents {
		loaded = loaded[len(loaded)-maxAuditEvents:]
	}
	l.events = loaded
}

func (l *Logger) Record(category, action, target, detail, status string) {
	if l == nil {
		return
	}
	if status == "" {
		status = "ok"
	}
	ev := Event{
		ID:        fmt.Sprintf("%d-%d", time.Now().UnixNano(), l.seq.Add(1)),
		Timestamp: time.Now().UTC(),
		Category:  category,
		Action:    action,
		Target:    target,
		Detail:    detail,
		Status:    status,
	}

	l.mu.Lock()
	defer l.mu.Unlock()

	l.events = append(l.events, ev)
	if len(l.events) > maxAuditEvents {
		l.events = l.events[len(l.events)-maxAuditEvents:]
		l.rewriteLocked()
		return
	}

	if f, err := os.OpenFile(l.filePath, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0600); err == nil {
		if raw, err := json.Marshal(ev); err == nil {
			_, _ = f.Write(append(raw, '\n'))
		}
		_ = f.Close()
	}
}

func (l *Logger) rewriteLocked() {
	tmp := l.filePath + ".tmp"
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0600)
	if err != nil {
		return
	}
	for _, ev := range l.events {
		if raw, err := json.Marshal(ev); err == nil {
			_, _ = f.Write(append(raw, '\n'))
		}
	}
	_ = f.Close()
	_ = os.Rename(tmp, l.filePath)
}

func (l *Logger) List(category, query string, limit int) []Event {
	if l == nil {
		return []Event{}
	}
	cat := strings.ToLower(strings.TrimSpace(category))
	q := strings.ToLower(strings.TrimSpace(query))
	if limit <= 0 || limit > maxAuditEvents {
		limit = maxAuditEvents
	}

	l.mu.RLock()
	defer l.mu.RUnlock()

	out := make([]Event, 0, min(limit, len(l.events)))
	for i := len(l.events) - 1; i >= 0; i-- {
		ev := l.events[i]
		if cat != "" && cat != "all" && strings.ToLower(ev.Category) != cat {
			continue
		}
		if q != "" {
			hay := strings.ToLower(ev.Action + " " + ev.Target + " " + ev.Detail + " " + ev.Category)
			if !strings.Contains(hay, q) {
				continue
			}
		}
		out = append(out, ev)
		if len(out) >= limit {
			break
		}
	}
	return out
}

func (l *Logger) Clear() {
	if l == nil {
		return
	}
	l.mu.Lock()
	l.events = l.events[:0]
	l.rewriteLocked()
	l.mu.Unlock()
	l.Record("config", "audit.clear", "audit.jsonl", "Cleared audit history", "ok")
}
