package ssh

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
)

func isLocalHostSession(sessionID string) bool {
	return sessionID == "__local__" || sessionID == "__host__"
}

func isWindowsDrivePrefix(p string) bool {
	if len(p) < 2 || p[1] != ':' {
		return false
	}
	c := p[0]
	return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z')
}

func isWindowsDriveRoot(displayPath string) bool {
	return len(displayPath) == 3 && isWindowsDrivePrefix(displayPath) && displayPath[2] == '/'
}

func normalizeWindowsPath(rawPath string) (actualPath string, displayPath string, err error) {
	homeDir, err := os.UserHomeDir()
	if err != nil || strings.TrimSpace(homeDir) == "" {
		homeDir = `C:\`
	}
	homeSlash := filepath.ToSlash(homeDir)
	if len(homeSlash) == 2 && isWindowsDrivePrefix(homeSlash) {
		homeSlash += "/"
	}

	p := strings.TrimSpace(strings.ReplaceAll(rawPath, `\`, "/"))
	if p == "" || p == "." || p == "~" {
		p = homeSlash
	} else if p == "/" {
		return "/", "/", nil
	} else if strings.HasPrefix(p, "~/") {
		p = path.Join(homeSlash, p[2:])
	} else if strings.HasPrefix(p, "/") && len(p) >= 3 && isWindowsDrivePrefix(p[1:]) {
		p = p[1:]
	} else if !isWindowsDrivePrefix(p) {
		p = path.Join(homeSlash, p)
	}

	clean := path.Clean(p)
	if len(clean) == 2 && isWindowsDrivePrefix(clean) {
		clean += "/"
	}
	if isWindowsDrivePrefix(clean) {
		clean = strings.ToUpper(clean[:1]) + clean[1:]
	}
	if len(clean) == 2 && isWindowsDrivePrefix(clean) {
		clean += "/"
	}
	return filepath.FromSlash(clean), clean, nil
}

func listWindowsDrives() []FileEntry {
	var drives []FileEntry
	for ch := 'A'; ch <= 'Z'; ch++ {
		root := fmt.Sprintf("%c:\\", ch)
		if info, err := os.Stat(root); err == nil && info.IsDir() {
			label := fmt.Sprintf("%c:", ch)
			drives = append(drives, FileEntry{
				Name:      label,
				Path:      fmt.Sprintf("%c:/", ch),
				Size:      0,
				Mode:      info.Mode().String(),
				OctalMode: "0755",
				ModTime:   info.ModTime(),
				IsDir:     true,
			})
		}
	}
	return drives
}

func resolveHostFSPath(rawPath string) (actualPath string, displayPath string, uid int, gid int, err error) {
	if runtime.GOOS == "windows" {
		actual, display, normErr := normalizeWindowsPath(rawPath)
		return actual, display, 0, 0, normErr
	}

	_, _, targetUser := HostTargetConfig()
	homeDir, uid, gid := ResolveHostUserHome(targetUser)

	p := strings.TrimSpace(rawPath)
	if p == "" || p == "." || p == "~" {
		p = homeDir
	} else if strings.HasPrefix(p, "~/") {
		p = path.Join(homeDir, p[2:])
	} else if !strings.HasPrefix(p, "/") {
		p = path.Join(homeDir, p)
	}

	displayPath = path.Clean(p)
	if !strings.HasPrefix(displayPath, "/") {
		displayPath = "/" + displayPath
	}

	if canEnterHostNamespace() {
		const rootPrefix = "/proc/1/root"
		actualPath = filepath.Join(rootPrefix, filepath.FromSlash(displayPath))
		if actualPath != rootPrefix && !strings.HasPrefix(actualPath, rootPrefix+string(os.PathSeparator)) {
			return "", "", 0, 0, errors.New("invalid host path")
		}
		return actualPath, displayPath, uid, gid, nil
	}

	return filepath.FromSlash(displayPath), displayPath, uid, gid, nil
}

func localListDir(dir string) (string, []FileEntry, error) {
	actualDir, displayDir, _, _, err := resolveHostFSPath(dir)
	if err != nil {
		return "", nil, err
	}

	if runtime.GOOS == "windows" && displayDir == "/" {
		return "/", listWindowsDrives(), nil
	}

	dirEntries, err := os.ReadDir(actualDir)
	if err != nil {
		return displayDir, nil, err
	}

	entries := make([]FileEntry, 0, len(dirEntries))
	for _, de := range dirEntries {
		info, infoErr := de.Info()
		if infoErr != nil {
			continue
		}
		isDir := info.IsDir()
		effectiveMode := info.Mode()
		size := info.Size()
		modTime := info.ModTime()

		if info.Mode()&os.ModeSymlink != 0 {
			if targetInfo, statErr := os.Stat(filepath.Join(actualDir, de.Name())); statErr == nil {
				isDir = targetInfo.IsDir()
				effectiveMode = targetInfo.Mode()
				size = targetInfo.Size()
				modTime = targetInfo.ModTime()
			}
		}

		entryPath := path.Join(displayDir, de.Name())
		if runtime.GOOS == "windows" && isWindowsDriveRoot(displayDir) {
			entryPath = displayDir + de.Name()
		}

		entries = append(entries, FileEntry{
			Name:      de.Name(),
			Path:      entryPath,
			Size:      size,
			Mode:      info.Mode().String(),
			OctalMode: fmt.Sprintf("%04o", effectiveMode.Perm()),
			ModTime:   modTime,
			IsDir:     isDir,
		})
	}

	sort.Slice(entries, func(i, j int) bool {
		if entries[i].IsDir != entries[j].IsDir {
			return entries[i].IsDir
		}
		return entries[i].Name < entries[j].Name
	})

	return displayDir, entries, nil
}

func localOpenDownload(remotePath string) (io.ReadCloser, int64, error) {
	actualPath, _, _, _, err := resolveHostFSPath(remotePath)
	if err != nil {
		return nil, 0, err
	}
	info, err := os.Stat(actualPath)
	if err != nil {
		return nil, 0, err
	}
	f, err := os.Open(actualPath)
	if err != nil {
		return nil, 0, err
	}
	return f, info.Size(), nil
}

func localUpload(remotePath string, src io.Reader) error {
	actualPath, _, uid, gid, err := resolveHostFSPath(remotePath)
	if err != nil {
		return err
	}
	_, statErr := os.Lstat(actualPath)
	existed := statErr == nil

	dst, err := os.OpenFile(actualPath, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0644)
	if err != nil {
		return err
	}
	if _, copyErr := io.Copy(dst, src); copyErr != nil {
		_ = dst.Close()
		return copyErr
	}
	if closeErr := dst.Close(); closeErr != nil {
		return closeErr
	}
	if !existed && os.Geteuid() == 0 && uid > 0 {
		_ = os.Chown(actualPath, uid, gid)
	}
	return nil
}

func localReadTextFile(remotePath string) (string, string, error) {
	actualPath, _, _, _, err := resolveHostFSPath(remotePath)
	if err != nil {
		return "", "", err
	}
	info, err := os.Stat(actualPath)
	if err != nil {
		return "", "", err
	}
	if info.IsDir() {
		return "", "", errors.New("cannot open a directory in the text editor")
	}
	if info.Size() > maxInlineEditBytes {
		return "", "", fmt.Errorf("file is %.1f MB (inline editor limit is 2 MB); download it instead", float64(info.Size())/(1024*1024))
	}

	f, err := os.Open(actualPath)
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

	return string(data), fmt.Sprintf("%04o", info.Mode().Perm()), nil
}

func localWriteTextFile(remotePath, content string) error {
	actualPath, _, uid, gid, err := resolveHostFSPath(remotePath)
	if err != nil {
		return err
	}

	var existingPerm os.FileMode = 0644
	hasExisting := false
	if info, statErr := os.Stat(actualPath); statErr == nil {
		if info.IsDir() {
			return errors.New("target path is a directory")
		}
		existingPerm = info.Mode().Perm()
		hasExisting = true
	}

	if err := os.WriteFile(actualPath, []byte(content), existingPerm); err != nil {
		return err
	}
	if !hasExisting && os.Geteuid() == 0 && uid > 0 {
		_ = os.Chown(actualPath, uid, gid)
	}
	return nil
}

func localMkdir(remotePath string) error {
	actualPath, _, uid, gid, err := resolveHostFSPath(remotePath)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(actualPath, 0755); err != nil {
		return err
	}
	if os.Geteuid() == 0 && uid > 0 {
		_ = os.Chown(actualPath, uid, gid)
	}
	return nil
}

func localRename(oldPath, newPath string) error {
	oldActual, _, _, _, err := resolveHostFSPath(oldPath)
	if err != nil {
		return err
	}
	newActual, _, _, _, err := resolveHostFSPath(newPath)
	if err != nil {
		return err
	}
	return os.Rename(oldActual, newActual)
}

func localChmod(remotePath string, mode uint32) error {
	actualPath, _, _, _, err := resolveHostFSPath(remotePath)
	if err != nil {
		return err
	}
	return os.Chmod(actualPath, os.FileMode(mode))
}

func localDelete(remotePath string) error {
	actualPath, displayPath, _, _, err := resolveHostFSPath(remotePath)
	if err != nil {
		return err
	}
	if displayPath == "" || displayPath == "/" || (runtime.GOOS == "windows" && isWindowsDriveRoot(displayPath)) {
		return errors.New("refusing to delete root directory")
	}
	return os.RemoveAll(actualPath)
}

func localCalcDirSize(targetPath string) (int64, error) {
	actualPath, _, _, _, err := resolveHostFSPath(targetPath)
	if err != nil {
		return 0, err
	}
	info, err := os.Stat(actualPath)
	if err != nil {
		return 0, err
	}
	if !info.IsDir() {
		return info.Size(), nil
	}
	var total int64
	_ = filepath.WalkDir(actualPath, func(_ string, d os.DirEntry, walkErr error) error {
		if walkErr == nil && !d.IsDir() {
			if fi, e := d.Info(); e == nil {
				total += fi.Size()
			}
		}
		return nil
	})
	return total, nil
}
