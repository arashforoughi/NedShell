package ssh

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"sort"
	"sync"
	"time"

	"github.com/pkg/sftp"
	gossh "golang.org/x/crypto/ssh"
)

const maxInlineEditBytes = 2 * 1024 * 1024 // 2 MB limit for inline browser editor

type FileEntry struct {
	Name      string    `json:"name"`
	Path      string    `json:"path"`
	Size      int64     `json:"size"`
	Mode      string    `json:"mode"`
	OctalMode string    `json:"octal_mode"`
	ModTime   time.Time `json:"mod_time"`
	IsDir     bool      `json:"is_dir"`
}

type pooledSFTP struct {
	sftpClient *sftp.Client
	cleanup    func()
	lastUsed   time.Time
}

type SFTPManager struct {
	mu              sync.Mutex
	conns           map[string]*pooledSFTP
	hostKeyCallback gossh.HostKeyCallback
}

func NewSFTPManager(hostKeyCallback gossh.HostKeyCallback) *SFTPManager {
	m := &SFTPManager{
		conns:           make(map[string]*pooledSFTP),
		hostKeyCallback: hostKeyCallback,
	}
	go m.reaper()
	return m
}

func (m *SFTPManager) reaper() {
	ticker := time.NewTicker(1 * time.Minute)
	for range ticker.C {
		m.mu.Lock()
		for id, p := range m.conns {
			if time.Since(p.lastUsed) > 5*time.Minute {
				_ = p.sftpClient.Close()
				p.cleanup()
				delete(m.conns, id)
			}
		}
		m.mu.Unlock()
	}
}

func (m *SFTPManager) CloseAll() {
	m.mu.Lock()
	defer m.mu.Unlock()
	for id, p := range m.conns {
		_ = p.sftpClient.Close()
		p.cleanup()
		delete(m.conns, id)
	}
}

func (m *SFTPManager) getClient(sessionID string, hops []Hop) (*sftp.Client, error) {
	m.mu.Lock()
	if p, ok := m.conns[sessionID]; ok {
		if _, err := p.sftpClient.Getwd(); err == nil {
			p.lastUsed = time.Now()
			m.mu.Unlock()
			return p.sftpClient, nil
		}
		_ = p.sftpClient.Close()
		p.cleanup()
		delete(m.conns, sessionID)
	}
	m.mu.Unlock()

	sshClient, cleanup, err := DialChain(hops, m.hostKeyCallback)
	if err != nil {
		return nil, err
	}

	sc, err := sftp.NewClient(sshClient, sftp.UseConcurrentReads(true), sftp.UseConcurrentWrites(true))
	if err != nil {
		cleanup()
		return nil, fmt.Errorf("sftp subsystem init: %w", err)
	}

	m.mu.Lock()
	m.conns[sessionID] = &pooledSFTP{
		sftpClient: sc,
		cleanup:    cleanup,
		lastUsed:   time.Now(),
	}
	m.mu.Unlock()

	return sc, nil
}

func (m *SFTPManager) ListDir(sessionID string, hops []Hop, dir string) (string, []FileEntry, error) {
	if isLocalHostSession(sessionID) {
		return localListDir(dir)
	}
	sc, err := m.getClient(sessionID, hops)
	if err != nil {
		return "", nil, err
	}

	if dir == "" || dir == "." {
		dir, err = sc.Getwd()
		if err != nil {
			dir = "/"
		}
	}

	infos, err := sc.ReadDir(dir)
	if err != nil {
		return dir, nil, err
	}

	entries := make([]FileEntry, 0, len(infos))
	for _, info := range infos {
		isDir := info.IsDir()
		effectiveMode := info.Mode()
		if info.Mode()&os.ModeSymlink != 0 {
			if targetInfo, statErr := sc.Stat(path.Join(dir, info.Name())); statErr == nil {
				isDir = targetInfo.IsDir()
				effectiveMode = targetInfo.Mode()
			}
		}
		entries = append(entries, FileEntry{
			Name:      info.Name(),
			Path:      path.Join(dir, info.Name()),
			Size:      info.Size(),
			Mode:      info.Mode().String(),
			OctalMode: fmt.Sprintf("%04o", effectiveMode.Perm()),
			ModTime:   info.ModTime(),
			IsDir:     isDir,
		})
	}

	sort.Slice(entries, func(i, j int) bool {
		if entries[i].IsDir != entries[j].IsDir {
			return entries[i].IsDir
		}
		return entries[i].Name < entries[j].Name
	})

	return dir, entries, nil
}

func (m *SFTPManager) OpenDownload(sessionID string, hops []Hop, remotePath string) (io.ReadCloser, int64, error) {
	if isLocalHostSession(sessionID) {
		return localOpenDownload(remotePath)
	}
	sc, err := m.getClient(sessionID, hops)
	if err != nil {
		return nil, 0, err
	}
	info, err := sc.Stat(remotePath)
	if err != nil {
		return nil, 0, err
	}
	f, err := sc.Open(remotePath)
	if err != nil {
		return nil, 0, err
	}
	return f, info.Size(), nil
}

func (m *SFTPManager) Upload(sessionID string, hops []Hop, remotePath string, src io.Reader) error {
	if isLocalHostSession(sessionID) {
		return localUpload(remotePath, src)
	}
	sc, err := m.getClient(sessionID, hops)
	if err != nil {
		return err
	}
	dst, err := sc.Create(remotePath)
	if err != nil {
		return err
	}
	defer dst.Close()

	_, err = io.Copy(dst, src)
	return err
}

func (m *SFTPManager) ReadTextFile(sessionID string, hops []Hop, remotePath string) (string, string, error) {
	if isLocalHostSession(sessionID) {
		return localReadTextFile(remotePath)
	}
	sc, err := m.getClient(sessionID, hops)
	if err != nil {
		return "", "", err
	}
	info, err := sc.Stat(remotePath)
	if err != nil {
		return "", "", err
	}
	if info.IsDir() {
		return "", "", errors.New("cannot open a directory in the text editor")
	}
	if info.Size() > maxInlineEditBytes {
		return "", "", fmt.Errorf("file is %.1f MB (inline editor limit is 2 MB); download it instead", float64(info.Size())/(1024*1024))
	}

	f, err := sc.Open(remotePath)
	if err != nil {
		return "", "", err
	}
	defer f.Close()

	data, err := io.ReadAll(io.LimitReader(f, maxInlineEditBytes+1))
	if err != nil {
		return "", "", err
	}
	if bytes.IndexByte(data, 0) != -1 {
		return "", "", errors.New("binary file detected; inline editing is restricted to text files")
	}

	octal := fmt.Sprintf("%04o", info.Mode().Perm())
	return string(data), octal, nil
}

func (m *SFTPManager) WriteTextFile(sessionID string, hops []Hop, remotePath, content string) error {
	if isLocalHostSession(sessionID) {
		return localWriteTextFile(remotePath, content)
	}
	sc, err := m.getClient(sessionID, hops)
	if err != nil {
		return err
	}

	var existingPerm os.FileMode
	hasExisting := false
	if info, statErr := sc.Stat(remotePath); statErr == nil {
		if info.IsDir() {
			return errors.New("target path is a directory")
		}
		existingPerm = info.Mode().Perm()
		hasExisting = true
	}

	f, err := sc.OpenFile(remotePath, os.O_WRONLY|os.O_CREATE|os.O_TRUNC)
	if err != nil {
		return err
	}
	if _, writeErr := io.WriteString(f, content); writeErr != nil {
		_ = f.Close()
		return writeErr
	}
	if closeErr := f.Close(); closeErr != nil {
		return closeErr
	}

	if hasExisting {
		_ = sc.Chmod(remotePath, existingPerm)
	}
	return nil
}

func (m *SFTPManager) Mkdir(sessionID string, hops []Hop, remotePath string) error {
	if isLocalHostSession(sessionID) {
		return localMkdir(remotePath)
	}
	sc, err := m.getClient(sessionID, hops)
	if err != nil {
		return err
	}
	return sc.MkdirAll(remotePath)
}

func (m *SFTPManager) Rename(sessionID string, hops []Hop, oldPath, newPath string) error {
	if isLocalHostSession(sessionID) {
		return localRename(oldPath, newPath)
	}
	sc, err := m.getClient(sessionID, hops)
	if err != nil {
		return err
	}
	return sc.Rename(oldPath, newPath)
}

func (m *SFTPManager) Chmod(sessionID string, hops []Hop, remotePath string, mode uint32) error {
	if isLocalHostSession(sessionID) {
		return localChmod(remotePath, mode)
	}
	sc, err := m.getClient(sessionID, hops)
	if err != nil {
		return err
	}
	return sc.Chmod(remotePath, os.FileMode(mode))
}

func (m *SFTPManager) Delete(sessionID string, hops []Hop, remotePath string) error {
	if isLocalHostSession(sessionID) {
		return localDelete(remotePath)
	}
	if remotePath == "" || remotePath == "/" {
		return errors.New("refusing to delete root directory")
	}
	sc, err := m.getClient(sessionID, hops)
	if err != nil {
		return err
	}
	info, err := sc.Lstat(remotePath)
	if err != nil {
		return err
	}
	if !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return sc.Remove(remotePath)
	}
	return removeDirRecursive(sc, remotePath)
}

func removeDirRecursive(sc *sftp.Client, dir string) error {
	entries, err := sc.ReadDir(dir)
	if err != nil {
		return err
	}
	for _, entry := range entries {
		full := path.Join(dir, entry.Name())
		if entry.IsDir() && entry.Mode()&os.ModeSymlink == 0 {
			if err := removeDirRecursive(sc, full); err != nil {
				return err
			}
		} else {
			if err := sc.Remove(full); err != nil {
				return err
			}
		}
	}
	return sc.RemoveDirectory(dir)
}
