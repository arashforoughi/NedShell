package ssh

import (
	"fmt"
	"os"
	"strings"
)

type VPNLogEntry struct {
	TS      string `json:"ts"`
	Level   string `json:"level"` // info | ok | warn | error
	Message string `json:"message"`
}

type VPNStatus struct {
	Platform          string        `json:"platform"`
	Supported         bool          `json:"supported"`
	Installed         bool          `json:"installed"`
	BinaryPath        string        `json:"binary_path,omitempty"`
	InContainer       bool          `json:"in_container"`
	CurrentUser       string        `json:"current_user,omitempty"`
	PasswordlessSudo  bool          `json:"passwordless_sudo"`
	InstallHint       string        `json:"install_hint,omitempty"`
	SudoersHint       string        `json:"sudoers_hint,omitempty"`
	State             string        `json:"state"` // stopped | connecting | connected | error
	ActiveProfileID   string        `json:"active_profile_id,omitempty"`
	ActiveProfileName string        `json:"active_profile_name,omitempty"`
	ActiveSessionID   string        `json:"active_session_id,omitempty"`
	ResolvedRoute     string        `json:"resolved_route,omitempty"`
	Subnets           []string      `json:"subnets,omitempty"`
	ExcludeIPs        []string      `json:"exclude_ips,omitempty"`
	DNS               bool          `json:"dns"`
	Compression       bool          `json:"compression"`
	CommandPreview    string        `json:"command_preview,omitempty"`
	StartedAt         string        `json:"started_at,omitempty"`
	Error             string        `json:"error,omitempty"`
	Logs              []VPNLogEntry `json:"logs"`
}

type VPNStartOptions struct {
	ProfileID    string
	ProfileName  string
	SessionID    string
	Subnets      []string
	ExcludeIPs   []string
	DNS          bool
	Compression  bool
	ExtraArgs    string
	SudoPassword string
}

func vpnInContainer() bool {
	if _, err := os.Stat("/.dockerenv"); err == nil {
		return true
	}
	if _, err := os.Stat("/run/.containerenv"); err == nil {
		return true
	}
	return false
}

func validateVPNSafeToken(label, val string) error {
	if strings.ContainsAny(val, "\x00\r\n;|&`$()<>\"'\\") {
		return fmt.Errorf("invalid characters in %s: %q", label, val)
	}
	return nil
}

func vpnShellSingleQuote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
}
