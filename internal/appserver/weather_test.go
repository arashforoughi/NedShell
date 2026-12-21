package appserver

import "testing"

func TestWeatherCodeMapping(t *testing.T) {
	if got := wmoConditionLabel(0); got != "Clear Sky" {
		t.Fatalf("expected Clear Sky, got %q", got)
	}
	if got := wmoConditionLabel(95); got != "Thunderstorm" {
		t.Fatalf("expected Thunderstorm, got %q", got)
	}
	if got := metSymbolToWMO("clearsky_day"); got != 0 {
		t.Fatalf("expected 0 for clearsky_day, got %d", got)
	}
	if got := metSymbolToWMO("heavyrainandthunder"); got != 95 {
		t.Fatalf("expected 95 for heavyrainandthunder, got %d", got)
	}
	if got := metSymbolToWMO("lightsnow_night"); got != 71 {
		t.Fatalf("expected 71 for lightsnow_night, got %d", got)
	}
}
