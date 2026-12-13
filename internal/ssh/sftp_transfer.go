package ssh

import (
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"strings"

	"github.com/pkg/sftp"
)

func (m *SFTPManager) TransferEntry(srcID string, srcHops []Hop, srcPath, dstID string, dstHops []Hop, dstDir string) (string, error) {
	srcLocal := isLocalHostSession(srcID)
	dstLocal := isLocalHostSession(dstID)

	base := path.Base(strings.TrimRight(srcPath, "/"))
	if base == "" || base == "." || base == "/" {
		return "", fmt.Errorf("invalid source path %q", srcPath)
	}

	if srcLocal && dstLocal {
		srcActual, _, _, _, err := resolveHostFSPath(srcPath)
		if err != nil {
			return "", err
		}
		dstActualDir, dstDisplayDir, uid, gid, err := resolveHostFSPath(dstDir)
		if err != nil {
			return "", err
		}
		info, err := os.Stat(srcActual)
		if err != nil {
			return "", err
		}
		targetDisplay := path.Join(dstDisplayDir, base)
		targetActual := filepath.Join(dstActualDir, base)
		return targetDisplay, copyLocalToLocal(srcActual, info, targetActual, uid, gid)
	}

	if srcLocal && !dstLocal {
		srcActual, _, _, _, err := resolveHostFSPath(srcPath)
		if err != nil {
			return "", err
		}
		info, err := os.Stat(srcActual)
		if err != nil {
			return "", err
		}
		dc, err := m.getClient(dstID, dstHops)
		if err != nil {
			return "", err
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
		return target, copyLocalToSFTP(srcActual, info, dc, target)
	}

	if !srcLocal && dstLocal {
		sc, err := m.getClient(srcID, srcHops)
		if err != nil {
			return "", err
		}
		info, err := sc.Stat(srcPath)
		if err != nil {
			return "", err
		}
		dstActualDir, dstDisplayDir, uid, gid, err := resolveHostFSPath(dstDir)
		if err != nil {
			return "", err
		}
		targetDisplay := path.Join(dstDisplayDir, base)
		targetActual := filepath.Join(dstActualDir, base)
		return targetDisplay, copySFTPToLocal(sc, srcPath, info, targetActual, uid, gid)
	}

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

func copyLocalToLocal(srcActual string, info os.FileInfo, dstActual string, uid, gid int) error {
	if info.IsDir() {
		if err := os.MkdirAll(dstActual, 0755); err != nil {
			return err
		}
		if os.Geteuid() == 0 && uid > 0 {
			_ = os.Chown(dstActual, uid, gid)
		}
		items, err := os.ReadDir(srcActual)
		if err != nil {
			return err
		}
		for _, it := range items {
			fi, e := it.Info()
			if e != nil {
				return e
			}
			if err := copyLocalToLocal(filepath.Join(srcActual, it.Name()), fi, filepath.Join(dstActual, it.Name()), uid, gid); err != nil {
				return err
			}
		}
		return nil
	}
	in, err := os.Open(srcActual)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(dstActual, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, info.Mode().Perm())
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
	if os.Geteuid() == 0 && uid > 0 {
		_ = os.Chown(dstActual, uid, gid)
	}
	return nil
}

func copyLocalToSFTP(srcActual string, info os.FileInfo, dst *sftp.Client, dp string) error {
	if info.IsDir() {
		if err := dst.MkdirAll(dp); err != nil {
			return err
		}
		items, err := os.ReadDir(srcActual)
		if err != nil {
			return err
		}
		for _, it := range items {
			fi, e := it.Info()
			if e != nil {
				return e
			}
			if err := copyLocalToSFTP(filepath.Join(srcActual, it.Name()), fi, dst, path.Join(dp, it.Name())); err != nil {
				return err
			}
		}
		return nil
	}
	in, err := os.Open(srcActual)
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

func copySFTPToLocal(src *sftp.Client, sp string, info os.FileInfo, dstActual string, uid, gid int) error {
	if info.IsDir() {
		if err := os.MkdirAll(dstActual, 0755); err != nil {
			return err
		}
		if os.Geteuid() == 0 && uid > 0 {
			_ = os.Chown(dstActual, uid, gid)
		}
		items, err := src.ReadDir(sp)
		if err != nil {
			return err
		}
		for _, it := range items {
			if err := copySFTPToLocal(src, path.Join(sp, it.Name()), it, filepath.Join(dstActual, it.Name()), uid, gid); err != nil {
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
	perm := info.Mode().Perm()
	if perm == 0 {
		perm = 0644
	}
	out, err := os.OpenFile(dstActual, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, perm)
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
	if os.Geteuid() == 0 && uid > 0 {
		_ = os.Chown(dstActual, uid, gid)
	}
	return nil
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
	if isLocalHostSession(sessionID) {
		return localCalcDirSize(targetPath)
	}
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
