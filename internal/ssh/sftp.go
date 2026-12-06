package ssh

import (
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

type FileEntry struct {
	Name    string    `json:"name"`
	Path    string    `json:"path"`
	Size    int64     `json:"size"`
	Mode    string    `json:"mode"`
	ModTime time.Time `json:"mod_time"`
	IsDir   bool      `json:"is_dir"`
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
		if info.Mode()&os.ModeSymlink != 0 {
			if targetInfo, statErr := sc.Stat(path.Join(dir, info.Name())); statErr == nil {
				isDir = targetInfo.IsDir()
			}
		}
		entries = append(entries, FileEntry{
			Name:    info.Name(),
			Path:    path.Join(dir, info.Name()),
			Size:    info.Size(),
			Mode:    info.Mode().String(),
			ModTime: info.ModTime(),
			IsDir:   isDir,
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
