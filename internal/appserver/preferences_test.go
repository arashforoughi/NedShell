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
		"fs_hide_topbar":          true,
		"fs_hide_sidebar":         true,
		"restore_tabs_on_startup": true,
		"sidebar_width":           348,
		"saved_tabs":              map[string]any{"activeTabId": "tab-1", "layoutMode": "cols", "paneTabIds": []string{"tab-1"}, "tabs": []map[string]any{{"tabId": "tab-1", "sessionId": "srv-1", "type": "ssh"}}},
	}); err != nil {
		t.Fatalf("SetUIState fullscreen chrome failed: %v", err)
	}

	reloaded := NewPreferencesStore(dir)
	got := reloaded.Get().UIState

	if got["toolbar_locked"] != true {
		t.Fatalf("expected toolbar_locked=true after reload, got %#v", got["toolbar_locked"])
	}
	if got["sidebar_width"] != float64(348) {
		t.Fatalf("expected sidebar_width=348 after reload, got %#v", got["sidebar_width"])
	}
	if got["restore_tabs_on_startup"] != true {
		t.Fatalf("expected restore_tabs_on_startup=true after reload, got %#v", got["restore_tabs_on_startup"])
	}
	if saved, ok := got["saved_tabs"].(map[string]any); !ok || saved["activeTabId"] != "tab-1" {
		t.Fatalf("expected saved_tabs persisted after reload, got %#v", got["saved_tabs"])
	}
	if got["fs_hide_topbar"] != true || got["fs_hide_sidebar"] != true {
		t.Fatalf("expected fullscreen flags preserved after reload, got %#v", got)
	}
	pins, ok := got["pinned_toolbar_items"].([]any)
	if !ok || len(pins) != 3 || pins[1] != "tunnels" || pins[2] != "topology" {
		t.Fatalf("expected pinned_toolbar_items persisted after reload, got %#v", got["pinned_toolbar_items"])
	}
}
