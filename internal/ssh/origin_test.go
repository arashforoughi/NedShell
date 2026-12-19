package ssh

import (
	"net/http/httptest"
	"slices"
	"testing"
)

func TestBuildOriginPatterns(t *testing.T) {
	req := httptest.NewRequest("GET", "http://127.0.0.1:8080/ws/vnc", nil)
	patterns := buildOriginPatterns(req, nil)

	if !slices.Contains(patterns, "127.0.0.1:8080") {
		t.Fatalf("expected Host in origin patterns, got %v", patterns)
	}
	if !slices.Contains(patterns, "localhost:*") || !slices.Contains(patterns, "127.0.0.1:*") {
		t.Fatalf("expected loopback wildcard patterns, got %v", patterns)
	}
	if slices.Contains(patterns, "*") {
		t.Fatalf("wildcard '*' must not be allowed by default, got %v", patterns)
	}
}
