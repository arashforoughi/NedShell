//go:build windows

package ssh

import "errors"

type VPNManager struct{}

func NewVPNManager() *VPNManager {
	return &VPNManager{}
}

func (m *VPNManager) Status() VPNStatus {
	return VPNStatus{
		Platform:    "windows",
		Supported:   false,
		Installed:   false,
		State:       "stopped",
		InstallHint: "sshuttle requires Linux or macOS. On Windows, use SOCKS5 dynamic forwarding in the Tunnels drawer.",
		Logs:        []VPNLogEntry{},
	}
}

func (m *VPNManager) Start(opts VPNStartOptions, hops []Hop) error {
	return errors.New("sshuttle VPN is only supported on Linux and macOS; use SOCKS5 tunnels on Windows")
}

func (m *VPNManager) Stop() {}
