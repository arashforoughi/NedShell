//go:build !windows

package ssh

import (
	"os"
	"os/exec"

	"github.com/creack/pty"
)

type unixPTYSession struct {
	cmd  *exec.Cmd
	ptmx *os.File
}

func startLocalPTY(cols, rows int) (localPTYSession, error) {
	if cols <= 0 {
		cols = 80
	}
	if rows <= 0 {
		rows = 24
	}
	cmd := buildLocalShellCommand()
	ptmx, err := pty.StartWithSize(cmd, &pty.Winsize{
		Rows: uint16(rows),
		Cols: uint16(cols),
	})
	if err != nil {
		return nil, err
	}
	return &unixPTYSession{cmd: cmd, ptmx: ptmx}, nil
}

func (u *unixPTYSession) Read(p []byte) (int, error) {
	return u.ptmx.Read(p)
}

func (u *unixPTYSession) Write(p []byte) (int, error) {
	return u.ptmx.Write(p)
}

func (u *unixPTYSession) Resize(cols, rows int) error {
	return pty.Setsize(u.ptmx, &pty.Winsize{
		Rows: uint16(rows),
		Cols: uint16(cols),
	})
}

func (u *unixPTYSession) Close() error {
	err := u.ptmx.Close()
	if u.cmd.Process != nil {
		_ = u.cmd.Process.Kill()
	}
	return err
}

func (u *unixPTYSession) Wait() error {
	return u.cmd.Wait()
}
