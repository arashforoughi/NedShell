package ssh

import (
	"context"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"

	"github.com/pkg/sftp"
)

type TransferProgress struct {
	FileName   string  `json:"file_name"`
	Sent       int64   `json:"sent"`
	Total      int64   `json:"total"`
	Percent    float64 `json:"percent"`
	FilesDone  int     `json:"files_done"`
	FilesTotal int     `json:"files_total"`
}

type transferTracker struct {
	total      int64
	sent       int64
	filesTotal int
	filesDone  int
	lastEmit   time.Time
	cb         func(TransferProgress)
}

func newTransferTracker(total int64, filesTotal int, initialName string, cb func(TransferProgress)) *transferTracker {
	t := &transferTracker{
		total:      total,
		filesTotal: filesTotal,
		cb:         cb,
	}
	t.emit(initialName, true)
	return t
}

func (t *transferTracker) percent(done bool) float64 {
	if done {
		return 100
	}
	if t.total <= 0 {
		return 0
	}
	pct := (float64(t.sent) / float64(t.total)) * 100
	if pct > 99.9 {
		pct = 99.9
	}
	if pct < 0 {
		pct = 0
	}
	return pct
}

func (t *transferTracker) emit(fileName string, force bool) {
	if t == nil || t.cb == nil {
		return
	}
	now := time.Now()
	if !force && now.Sub(t.lastEmit) < 80*time.Millisecond {
		return
	}
	t.lastEmit = now
	total := t.total
	if t.sent > total {
		total = t.sent
	}
	t.cb(TransferProgress{
		FileName:   fileName,
		Sent:       t.sent,
		Total:      total,
		Percent:    t.percent(false),
		FilesDone:  t.filesDone,
		FilesTotal: t.filesTotal,
	})
}

func (t *transferTracker) addBytes(n int64, fileName string) {
	if t == nil {
		return
	}
	t.sent += n
	t.emit(fileName, false)
}

func (t *transferTracker) finishFile(fileName string) {
	if t == nil {
		return
	}
	t.filesDone++
	t.emit(fileName, true)
}

func (t *transferTracker) finish(fileName string) {
	if t == nil || t.cb == nil {
		return
	}
	total := t.total
	if t.sent > total {
		total = t.sent
	}
	sent := t.sent
	if total > sent {
		sent = total
	}
	t.cb(TransferProgress{
		FileName:   fileName,
		Sent:       sent,
		Total:      total,
		Percent:    100,
		FilesDone:  t.filesTotal,
		FilesTotal: t.filesTotal,
	})
}

func copyStreamWithProgress(ctx context.Context, dst io.Writer, src io.Reader, tr *transferTracker, fileName string) error {
	buf := make([]byte, 128*1024)
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		nr, rerr := src.Read(buf)
		if nr > 0 {
			written := 0
			for written < nr {
				if err := ctx.Err(); err != nil {
					return err
				}
				nw, werr := dst.Write(buf[written:nr])
				if nw > 0 {
					written += nw
					tr.addBytes(int64(nw), fileName)
				}
				if werr != nil {
					return werr
				}
				if nw == 0 {
					return io.ErrShortWrite
				}
			}
		}
		if rerr != nil {
			if rerr == io.EOF {
				return nil
			}
			return rerr
		}
	}
}

func calcLocalTransferTotals(ctx context.Context, srcActual string, info os.FileInfo) (int64, int, error) {
	if !info.IsDir() {
		return info.Size(), 1, nil
	}
	var total int64
	var files int
	err := filepath.Walk(srcActual, func(_ string, fi os.FileInfo, walkErr error) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		if walkErr != nil || fi == nil || fi.IsDir() {
			return nil
		}
		total += fi.Size()
		files++
		return nil
	})
	return total, files, err
}

func calcSFTPTransferTotals(ctx context.Context, sc *sftp.Client, srcPath string, info os.FileInfo) (int64, int, error) {
	if !info.IsDir() {
		return info.Size(), 1, nil
	}
	var total int64
	var files int
	w := sc.Walk(srcPath)
	for w.Step() {
		if err := ctx.Err(); err != nil {
			return 0, 0, err
		}
		if w.Err() == nil && w.Stat() != nil && !w.Stat().IsDir() {
			total += w.Stat().Size()
			files++
		}
	}
	return total, files, nil
}

func (m *SFTPManager) TransferEntry(srcID string, srcHops []Hop, srcPath, dstID string, dstHops []Hop, dstDir string) (string, error) {
	return m.TransferEntryWithProgress(context.Background(), srcID, srcHops, srcPath, dstID, dstHops, dstDir, nil)
}

func (m *SFTPManager) TransferEntryWithProgress(
	ctx context.Context,
	srcID string,
	srcHops []Hop,
	srcPath string,
	dstID string,
	dstHops []Hop,
	dstDir string,
	onProgress func(TransferProgress),
) (string, error) {
	srcLocal := isLocalHostSession(srcID)
	dstLocal := isLocalHostSession(dstID)

	base := path.Base(strings.TrimRight(strings.ReplaceAll(srcPath, `\`, "/"), "/"))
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
		total, files, err := calcLocalTransferTotals(ctx, srcActual, info)
		if err != nil {
			return "", err
		}
		tr := newTransferTracker(total, files, base, onProgress)
		targetDisplay := path.Join(dstDisplayDir, base)
		targetActual := filepath.Join(dstActualDir, base)
		if err := copyLocalToLocal(ctx, srcActual, info, targetActual, uid, gid, tr); err != nil {
			return "", err
		}
		tr.finish(base)
		return targetDisplay, nil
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
		total, files, err := calcLocalTransferTotals(ctx, srcActual, info)
		if err != nil {
			return "", err
		}
		tr := newTransferTracker(total, files, base, onProgress)
		target := path.Join(dir, base)
		if err := copyLocalToSFTP(ctx, srcActual, info, dc, target, tr); err != nil {
			return "", err
		}
		tr.finish(base)
		return target, nil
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
		total, files, err := calcSFTPTransferTotals(ctx, sc, srcPath, info)
		if err != nil {
			return "", err
		}
		tr := newTransferTracker(total, files, base, onProgress)
		targetDisplay := path.Join(dstDisplayDir, base)
		targetActual := filepath.Join(dstActualDir, base)
		if err := copySFTPToLocal(ctx, sc, srcPath, info, targetActual, uid, gid, tr); err != nil {
			return "", err
		}
		tr.finish(base)
		return targetDisplay, nil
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
	total, files, err := calcSFTPTransferTotals(ctx, sc, srcPath, info)
	if err != nil {
		return "", err
	}
	tr := newTransferTracker(total, files, base, onProgress)
	target := path.Join(dir, base)
	if err := copySFTPRecursive(ctx, sc, srcPath, info, dc, target, tr); err != nil {
		return "", err
	}
	tr.finish(base)
	return target, nil
}

func copyLocalToLocal(ctx context.Context, srcActual string, info os.FileInfo, dstActual string, uid, gid int, tr *transferTracker) error {
	if err := ctx.Err(); err != nil {
		return err
	}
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
			if err := copyLocalToLocal(ctx, filepath.Join(srcActual, it.Name()), fi, filepath.Join(dstActual, it.Name()), uid, gid, tr); err != nil {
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
	fileName := filepath.Base(srcActual)
	if err := copyStreamWithProgress(ctx, out, in, tr, fileName); err != nil {
		_ = out.Close()
		return err
	}
	if err := out.Close(); err != nil {
		return err
	}
	if os.Geteuid() == 0 && uid > 0 {
		_ = os.Chown(dstActual, uid, gid)
	}
	tr.finishFile(fileName)
	return nil
}

func copyLocalToSFTP(ctx context.Context, srcActual string, info os.FileInfo, dst *sftp.Client, dp string, tr *transferTracker) error {
	if err := ctx.Err(); err != nil {
		return err
	}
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
			if err := copyLocalToSFTP(ctx, filepath.Join(srcActual, it.Name()), fi, dst, path.Join(dp, it.Name()), tr); err != nil {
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
	fileName := filepath.Base(srcActual)
	if err := copyStreamWithProgress(ctx, out, in, tr, fileName); err != nil {
		_ = out.Close()
		return err
	}
	if err := out.Close(); err != nil {
		return err
	}
	if p := info.Mode().Perm(); p != 0 {
		_ = dst.Chmod(dp, p)
	}
	tr.finishFile(fileName)
	return nil
}

func copySFTPToLocal(ctx context.Context, src *sftp.Client, sp string, info os.FileInfo, dstActual string, uid, gid int, tr *transferTracker) error {
	if err := ctx.Err(); err != nil {
		return err
	}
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
			if err := copySFTPToLocal(ctx, src, path.Join(sp, it.Name()), it, filepath.Join(dstActual, it.Name()), uid, gid, tr); err != nil {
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
	fileName := path.Base(sp)
	if err := copyStreamWithProgress(ctx, out, in, tr, fileName); err != nil {
		_ = out.Close()
		return err
	}
	if err := out.Close(); err != nil {
		return err
	}
	if os.Geteuid() == 0 && uid > 0 {
		_ = os.Chown(dstActual, uid, gid)
	}
	tr.finishFile(fileName)
	return nil
}

func copySFTPRecursive(ctx context.Context, src *sftp.Client, sp string, info os.FileInfo, dst *sftp.Client, dp string, tr *transferTracker) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if info.IsDir() {
		if err := dst.MkdirAll(dp); err != nil {
			return err
		}
		items, err := src.ReadDir(sp)
		if err != nil {
			return err
		}
		for _, it := range items {
			if err := copySFTPRecursive(ctx, src, path.Join(sp, it.Name()), it, dst, path.Join(dp, it.Name()), tr); err != nil {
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
	fileName := path.Base(sp)
	if err := copyStreamWithProgress(ctx, out, in, tr, fileName); err != nil {
		_ = out.Close()
		return err
	}
	if err := out.Close(); err != nil {
		return err
	}
	if p := info.Mode().Perm(); p != 0 {
		_ = dst.Chmod(dp, p)
	}
	tr.finishFile(fileName)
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
