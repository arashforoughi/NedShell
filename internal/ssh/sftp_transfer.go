package ssh

import (
	"fmt"
	"io"
	"os"
	"path"
	"strings"

	"github.com/pkg/sftp"
)

func (m *SFTPManager) TransferEntry(srcID string, srcHops []Hop, srcPath, dstID string, dstHops []Hop, dstDir string) (string, error) {
	sc, err := m.getClient(srcID, srcHops)
	if err != nil {
		return "", err
	}
	dc, err := m.getClient(dstID, dstHops)
	if err != nil {
		return "", err
	}
	info, err := sc.Stat(srcPath)
	if err != nil {
		return "", err
	}
	base := path.Base(strings.TrimRight(srcPath, "/"))
	if base == "" || base == "." || base == "/" {
		return "", fmt.Errorf("invalid source path %q", srcPath)
	}
	dir := strings.TrimSpace(dstDir)
	if dir == "" || dir == "." {
		if wd, e := dc.Getwd(); e == nil && wd != "" {
			dir = wd
		} else {
			dir = "/tmp"
		}
	}
	target := path.Join(dir, base)
	return target, copySFTPRecursive(sc, srcPath, info, dc, target)
}

func copySFTPRecursive(src *sftp.Client, sp string, info os.FileInfo, dst *sftp.Client, dp string) error {
	if info.IsDir() {
		if err := dst.MkdirAll(dp); err != nil {
			return err
		}
		items, err := src.ReadDir(sp)
		if err != nil {
			return err
		}
		for _, it := range items {
			if err := copySFTPRecursive(src, path.Join(sp, it.Name()), it, dst, path.Join(dp, it.Name())); err != nil {
				return err
			}
		}
		return nil
	}
	in, err := src.Open(sp)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := dst.OpenFile(dp, os.O_WRONLY|os.O_CREATE|os.O_TRUNC)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		_ = out.Close()
		return err
	}
	if err := out.Close(); err != nil {
		return err
	}
	if p := info.Mode().Perm(); p != 0 {
		_ = dst.Chmod(dp, p)
	}
	return nil
}

func (m *SFTPManager) CalcDirSize(sessionID string, hops []Hop, targetPath string) (int64, error) {
	sc, err := m.getClient(sessionID, hops)
	if err != nil {
		return 0, err
	}
	info, err := sc.Stat(targetPath)
	if err != nil {
		return 0, err
	}
	if !info.IsDir() {
		return info.Size(), nil
	}
	var total int64
	w := sc.Walk(targetPath)
	for w.Step() {
		if w.Err() == nil && w.Stat() != nil && !w.Stat().IsDir() {
			total += w.Stat().Size()
		}
	}
	return total, nil
}
