package appserver

import (
	"testing"
)

func TestPreferencesPersistAndMergeUIState(t *testing.T) {
	dir := t.TempDir()
	store := NewPreferencesStore(dir)

	if err := store.SetUIState(map[string]any{
		"pinned_toolbar_items": []string{"layout", "tunnels", "topology"},
		"toolbar_locked":       true,
	}); err != nil {
		t.Fatalf("SetUIState pinned items failed: %v", err)
	}

	if err := store.SetUIState(map[string]any{
		"fs_hide_topbar":  true,
		"fs_hide_sidebar": true,
	}); err != nil {
		t.Fatalf("SetUIState fullscreen chrome failed: %v", err)
	}

	reloaded := NewPreferencesStore(dir)
	got := reloaded.Get().UIState

	if got["toolbar_locked"] != true {
		t.Fatalf("expected toolbar_locked=true after reload, got %#v", got["toolbar_locked"])
	}
	if got["fs_hide_topbar"] != true || got["fs_hide_sidebar"] != true {
		t.Fatalf("expected fullscreen flags preserved after reload, got %#v", got)
	}
	pins, ok := got["pinned_toolbar_items"].([]any)
	if !ok || len(pins) != 3 || pins[1] != "tunnels" || pins[2] != "topology" {
		t.Fatalf("expected pinned_toolbar_items persisted after reload, got %#v", got["pinned_toolbar_items"])
	}
}
