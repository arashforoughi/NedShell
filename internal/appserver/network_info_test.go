package appserver

import "testing"

func TestDetectLocalInterfaces(t *testing.T) {
	privIP, _, ifaces := detectLocalInterfaces()
	if privIP == "" && len(ifaces) > 0 {
		t.Fatalf("expected non-empty primary private IP when interfaces exist: %+v", ifaces)
	}
	for _, iface := range ifaces {
		if iface.IP == "127.0.0.1" {
			t.Fatalf("loopback address should not be returned: %+v", iface)
		}
	}
}
