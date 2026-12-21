//go:build windows

package ssh

import (
	"fmt"
	"os"
	"strings"
	"sync"
	"unicode/utf16"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	modKernel32                   = windows.NewLazySystemDLL("kernel32.dll")
	procUpdateProcThreadAttribute = modKernel32.NewProc("UpdateProcThreadAttribute")
)

type winConPTYSession struct {
	hPC        windows.Handle
	inWrite    *os.File
	outRead    *os.File
	inRead     windows.Handle
	outWrite   windows.Handle
	procHandle windows.Handle
	attrList   *windows.ProcThreadAttributeListContainer
	mu         sync.Mutex
	closed     bool
}

func buildWindowsEnvBlock(env []string) *uint16 {
	var block []uint16
	for _, kv := range env {
		if kv == "" {
			continue
		}
		block = append(block, utf16.Encode([]rune(kv))...)
		block = append(block, 0)
	}
	if len(block) == 0 {
		return nil
	}
	block = append(block, 0)
	return &block[0]
}

func startLocalPTY(cols, rows int) (localPTYSession, error) {
	if cols <= 0 {
		cols = 80
	}
	if rows <= 0 {
		rows = 24
	}

	var inRead, inWrite, outRead, outWrite windows.Handle
	if err := windows.CreatePipe(&inRead, &inWrite, nil, 0); err != nil {
		return nil, fmt.Errorf("create conpty input pipe: %w", err)
	}
	if err := windows.CreatePipe(&outRead, &outWrite, nil, 0); err != nil {
		_ = windows.CloseHandle(inRead)
		_ = windows.CloseHandle(inWrite)
		return nil, fmt.Errorf("create conpty output pipe: %w", err)
	}

	var hPC windows.Handle
	size := windows.Coord{X: int16(cols), Y: int16(rows)}
	if err := windows.CreatePseudoConsole(size, inRead, outWrite, 0, &hPC); err != nil {
		_ = windows.CloseHandle(inRead)
		_ = windows.CloseHandle(inWrite)
		_ = windows.CloseHandle(outRead)
		_ = windows.CloseHandle(outWrite)
		return nil, fmt.Errorf("CreatePseudoConsole (requires Windows 10 1809+): %w", err)
	}

	attrList, err := windows.NewProcThreadAttributeList(1)
	if err != nil {
		windows.ClosePseudoConsole(hPC)
		_ = windows.CloseHandle(inRead)
		_ = windows.CloseHandle(inWrite)
		_ = windows.CloseHandle(outRead)
		_ = windows.CloseHandle(outWrite)
		return nil, fmt.Errorf("NewProcThreadAttributeList: %w", err)
	}

	r1, _, e1 := procUpdateProcThreadAttribute.Call(
		uintptr(unsafe.Pointer(attrList.List())),
		0,
		windows.PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE,
		uintptr(hPC),
		unsafe.Sizeof(hPC),
		0,
		0,
	)
	if r1 == 0 {
		attrList.Delete()
		windows.ClosePseudoConsole(hPC)
		_ = windows.CloseHandle(inRead)
		_ = windows.CloseHandle(inWrite)
		_ = windows.CloseHandle(outRead)
		_ = windows.CloseHandle(outWrite)
		return nil, fmt.Errorf("UpdateProcThreadAttribute: %w", e1)
	}

	shellPath := ResolveLocalShell()
	cmdLine := shellPath
	if strings.Contains(cmdLine, " ") && !strings.HasPrefix(cmdLine, `"`) {
		cmdLine = `"` + cmdLine + `"`
	}
	cmdLinePtr, err := windows.UTF16PtrFromString(cmdLine)
	if err != nil {
		attrList.Delete()
		windows.ClosePseudoConsole(hPC)
		_ = windows.CloseHandle(inRead)
		_ = windows.CloseHandle(inWrite)
		_ = windows.CloseHandle(outRead)
		_ = windows.CloseHandle(outWrite)
		return nil, err
	}

	var workDirPtr *uint16
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		workDirPtr, _ = windows.UTF16PtrFromString(home)
	}

	env := append(os.Environ(),
		"TERM=xterm-256color",
		"COLORTERM=truecolor",
	)
	envBlock := buildWindowsEnvBlock(env)

	si := &windows.StartupInfoEx{
		StartupInfo: windows.StartupInfo{
			Cb: uint32(unsafe.Sizeof(windows.StartupInfoEx{})),
		},
		ProcThreadAttributeList: attrList.List(),
	}

	var pi windows.ProcessInformation
	flags := uint32(windows.EXTENDED_STARTUPINFO_PRESENT | windows.CREATE_UNICODE_ENVIRONMENT)
	if err := windows.CreateProcess(
		nil,
		cmdLinePtr,
		nil,
		nil,
		false,
		flags,
		envBlock,
		workDirPtr,
		&si.StartupInfo,
		&pi,
	); err != nil {
		attrList.Delete()
		windows.ClosePseudoConsole(hPC)
		_ = windows.CloseHandle(inRead)
		_ = windows.CloseHandle(inWrite)
		_ = windows.CloseHandle(outRead)
		_ = windows.CloseHandle(outWrite)
		return nil, fmt.Errorf("CreateProcess (%s): %w", shellPath, err)
	}

	_ = windows.CloseHandle(pi.Thread)

	return &winConPTYSession{
		hPC:        hPC,
		inWrite:    os.NewFile(uintptr(inWrite), "conpty-in"),
		outRead:    os.NewFile(uintptr(outRead), "conpty-out"),
		inRead:     inRead,
		outWrite:   outWrite,
		procHandle: pi.Process,
		attrList:   attrList,
	}, nil
}

func (w *winConPTYSession) Read(p []byte) (int, error) {
	return w.outRead.Read(p)
}

func (w *winConPTYSession) Write(p []byte) (int, error) {
	return w.inWrite.Write(p)
}

func (w *winConPTYSession) Resize(cols, rows int) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.closed {
		return nil
	}
	return windows.ResizePseudoConsole(w.hPC, windows.Coord{
		X: int16(cols),
		Y: int16(rows),
	})
}

func (w *winConPTYSession) Close() error {
	w.mu.Lock()
	if w.closed {
		w.mu.Unlock()
		return nil
	}
	w.closed = true
	w.mu.Unlock()

	windows.ClosePseudoConsole(w.hPC)
	if w.procHandle != 0 {
		_ = windows.TerminateProcess(w.procHandle, 0)
		_ = windows.CloseHandle(w.procHandle)
	}
	_ = w.inWrite.Close()
	_ = w.outRead.Close()
	_ = windows.CloseHandle(w.inRead)
	_ = windows.CloseHandle(w.outWrite)
	if w.attrList != nil {
		w.attrList.Delete()
	}
	return nil
}

func (w *winConPTYSession) Wait() error {
	if w.procHandle == 0 {
		return nil
	}
	_, err := windows.WaitForSingleObject(w.procHandle, windows.INFINITE)
	return err
}
