//go:build !windows

package appserver

import "os/exec"

func hideWindow(_ *exec.Cmd) {}
