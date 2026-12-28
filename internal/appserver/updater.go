package appserver

import (
	"archive/tar"
	"compress/gzip"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
)

const updateReleaseRepo = "arashforoughi/NedShell"

type ghReleaseAsset struct {
	Name               string `json:"name"`
	Size               int64  `json:"size"`
	BrowserDownloadURL string `json:"browser_download_url"`
}

type updateProgressSnapshot struct {
	Active          bool   `json:"active"`
	Phase           string `json:"phase"`
	TagName         string `json:"tag_name"`
	LatestVersion   string `json:"latest_version"`
	AssetName       string `json:"asset_name"`
	HTMLURL         string `json:"html_url"`
	PkgKind         string `json:"pkg_kind"`
	DownloadedBytes int64  `json:"downloaded_bytes"`
	TotalBytes      int64  `json:"total_bytes"`
	Percent         int    `json:"percent"`
	SpeedBPS        int64  `json:"speed_bps"`
	ETASeconds      int64  `json:"eta_seconds"`
	Installed       bool   `json:"installed"`
	Relaunching     bool   `json:"relaunching"`
	DownloadPath    string `json:"download_path,omitempty"`
	Message         string `json:"message"`
	Error           string `json:"error,omitempty"`
	UpdatedAt       string `json:"updated_at"`
}

type updateJobManager struct {
	mu     sync.Mutex
	state  updateProgressSnapshot
	cancel context.CancelFunc
}

func newUpdateJobManager() *updateJobManager {
	return &updateJobManager{
		state: updateProgressSnapshot{
			Phase:      "idle",
			ETASeconds: -1,
			UpdatedAt:  time.Now().UTC().Format(time.RFC3339),
		},
	}
}

func (m *updateJobManager) snapshot() updateProgressSnapshot {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.state
}

func (m *updateJobManager) update(fn func(s *updateProgressSnapshot)) {
	m.mu.Lock()
	fn(&m.state)
	m.state.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
	m.mu.Unlock()
}

func (m *updateJobManager) tryStart() (context.Context, bool, updateProgressSnapshot) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.state.Active {
		return nil, false, m.state
	}
	ctx, cancel := context.WithCancel(context.Background())
	m.cancel = cancel
	m.state = updateProgressSnapshot{
		Active:     true,
		Phase:      "checking",
		Percent:    0,
		ETASeconds: -1,
		Message:    "Resolving latest release package...",
		UpdatedAt:  time.Now().UTC().Format(time.RFC3339),
	}
	return ctx, true, m.state
}

func (m *updateJobManager) clearCancel() {
	m.mu.Lock()
	m.cancel = nil
	m.mu.Unlock()
}

func (m *updateJobManager) cancelActive() updateProgressSnapshot {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.cancel != nil && (m.state.Phase == "checking" || m.state.Phase == "downloading") {
		m.cancel()
		m.cancel = nil
		m.state.Active = false
		m.state.Phase = "idle"
		m.state.Percent = 0
		m.state.SpeedBPS = 0
		m.state.ETASeconds = -1
		m.state.Error = ""
		m.state.Message = "Update download canceled"
		m.state.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
	}
	return m.state
}

type ghReleaseInfo struct {
	TagName     string           `json:"tag_name"`
	Name        string           `json:"name"`
	Body        string           `json:"body"`
	PublishedAt string           `json:"published_at"`
	HTMLURL     string           `json:"html_url"`
	Assets      []ghReleaseAsset `json:"assets"`
}

func normSemver(v string) string {
	return strings.TrimPrefix(strings.TrimSpace(v), "v")
}

func isNewerSemver(latest, current string) bool {
	parseParts := func(v string) []int {
		v = normSemver(v)
		if i := strings.IndexAny(v, "-+"); i >= 0 {
			v = v[:i]
		}
		segs := strings.Split(v, ".")
		out := make([]int, 0, len(segs))
		for _, seg := range segs {
			n, err := strconv.Atoi(strings.TrimSpace(seg))
			if err != nil {
				return nil
			}
			out = append(out, n)
		}
		return out
	}
	lParts := parseParts(latest)
	cParts := parseParts(current)
	if len(lParts) == 0 || len(cParts) == 0 {
		return false
	}
	maxLen := len(lParts)
	if len(cParts) > maxLen {
		maxLen = len(cParts)
	}
	for i := 0; i < maxLen; i++ {
		lv, cv := 0, 0
		if i < len(lParts) {
			lv = lParts[i]
		}
		if i < len(cParts) {
			cv = cParts[i]
		}
		if lv != cv {
			return lv > cv
		}
	}
	return false
}

func fetchLatestGitHubRelease(ctx context.Context, currentVersion string) (*ghReleaseInfo, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://api.github.com/repos/"+updateReleaseRepo+"/releases/latest", nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "NedShell/"+currentVersion)
	client := &http.Client{Timeout: 15 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("GitHub release check returned HTTP %d", resp.StatusCode)
	}
	var rel ghReleaseInfo
	if err := json.NewDecoder(resp.Body).Decode(&rel); err != nil {
		return nil, err
	}
	return &rel, nil
}

// detectLinuxPkgFormat returns "deb", "rpm", or "tar.gz" based on /etc/os-release and installed tools.
func detectLinuxPkgFormat() string {
	data, err := os.ReadFile("/etc/os-release")
	if err == nil {
		var id, idLike string
		for _, line := range strings.Split(string(data), "\n") {
			line = strings.TrimSpace(line)
			if strings.HasPrefix(line, "ID=") {
				id = strings.ToLower(strings.Trim(strings.TrimPrefix(line, "ID="), "\"'"))
			} else if strings.HasPrefix(line, "ID_LIKE=") {
				idLike = strings.ToLower(strings.Trim(strings.TrimPrefix(line, "ID_LIKE="), "\"'"))
			}
		}
		tokens := strings.Fields(id + " " + idLike)
		for _, tok := range tokens {
			switch tok {
			case "ubuntu", "debian", "pop", "linuxmint", "mint", "kali", "elementary", "zorin", "raspbian", "neon", "mx":
				return "deb"
			case "fedora", "rhel", "centos", "rocky", "almalinux", "alma", "opensuse", "opensuse-tumbleweed", "opensuse-leap", "suse", "nobara", "bazzite", "ol":
				return "rpm"
			}
		}
	}
	_, hasDpkg := exec.LookPath("dpkg")
	_, hasRpm := exec.LookPath("rpm")
	if hasDpkg == nil && hasRpm != nil {
		return "deb"
	}
	if hasRpm == nil {
		return "rpm"
	}
	return "tar.gz"
}

func assetMatchesArch(nameLower, goarch string) bool {
	hasAMD64 := strings.Contains(nameLower, "amd64") || strings.Contains(nameLower, "x86_64")
	hasARM64 := strings.Contains(nameLower, "arm64") || strings.Contains(nameLower, "aarch64")
	switch goarch {
	case "amd64":
		return hasAMD64 && !hasARM64
	case "arm64":
		return hasARM64 && !hasAMD64
	default:
		return strings.Contains(nameLower, goarch)
	}
}

func selectReleaseAsset(assets []ghReleaseAsset) (*ghReleaseAsset, string, error) {
	goos := runtime.GOOS
	goarch := runtime.GOARCH

	switch goos {
	case "darwin":
		for i := range assets {
			nl := strings.ToLower(assets[i].Name)
			if strings.HasSuffix(nl, ".dmg") && strings.Contains(nl, "universal") {
				return &assets[i], "macos-dmg", nil
			}
		}
		for i := range assets {
			nl := strings.ToLower(assets[i].Name)
			if strings.HasSuffix(nl, ".dmg") && assetMatchesArch(nl, goarch) {
				return &assets[i], "macos-dmg", nil
			}
		}
		for i := range assets {
			nl := strings.ToLower(assets[i].Name)
			if strings.HasSuffix(nl, ".dmg") {
				return &assets[i], "macos-dmg", nil
			}
		}
		return nil, "macos-dmg", fmt.Errorf("no macOS .dmg asset found for %s/%s", goos, goarch)

	case "linux":
		pkgFmt := detectLinuxPkgFormat()
		if pkgFmt == "rpm" {
			for i := range assets {
				nl := strings.ToLower(assets[i].Name)
				if strings.HasSuffix(nl, ".rpm") && assetMatchesArch(nl, goarch) {
					return &assets[i], "linux-rpm", nil
				}
			}
		}
		if pkgFmt == "deb" {
			for i := range assets {
				nl := strings.ToLower(assets[i].Name)
				if strings.HasSuffix(nl, ".deb") && assetMatchesArch(nl, goarch) {
					return &assets[i], "linux-deb", nil
				}
			}
		}
		for i := range assets {
			nl := strings.ToLower(assets[i].Name)
			if strings.Contains(nl, "linux") && strings.HasSuffix(nl, ".tar.gz") && assetMatchesArch(nl, goarch) {
				return &assets[i], "linux-tar", nil
			}
		}
		return nil, "linux-" + pkgFmt, fmt.Errorf("no compatible Linux %s asset found for architecture %s", pkgFmt, goarch)

	case "windows":
		for i := range assets {
			nl := strings.ToLower(assets[i].Name)
			if strings.Contains(nl, "windows") && strings.HasSuffix(nl, "-installer.exe") && assetMatchesArch(nl, goarch) {
				return &assets[i], "windows-installer", nil
			}
		}
		for i := range assets {
			nl := strings.ToLower(assets[i].Name)
			if strings.Contains(nl, "windows") && strings.Contains(nl, "portable") && strings.HasSuffix(nl, ".zip") && assetMatchesArch(nl, goarch) {
				return &assets[i], "windows-portable-zip", nil
			}
		}
		for i := range assets {
			nl := strings.ToLower(assets[i].Name)
			if strings.Contains(nl, "windows") && assetMatchesArch(nl, goarch) {
				return &assets[i], "windows-zip", nil
			}
		}
		return nil, "windows", fmt.Errorf("no Windows asset found for architecture %s", goarch)
	}

	return nil, goos + "/" + goarch, fmt.Errorf("unsupported platform %s/%s", goos, goarch)
}

func downloadAssetToFileWithProgress(
	ctx context.Context,
	asset *ghReleaseAsset,
	destPath string,
	currentVersion string,
	onProgress func(downloaded, total int64, speedBPS, etaSec int64, percent int),
) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, asset.BrowserDownloadURL, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", "NedShell/"+currentVersion)
	client := &http.Client{Timeout: 15 * time.Minute}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("download returned HTTP %d", resp.StatusCode)
	}

	total := resp.ContentLength
	if total <= 0 && asset.Size > 0 {
		total = asset.Size
	}

	f, err := os.Create(destPath)
	if err != nil {
		return err
	}

	buf := make([]byte, 64*1024)
	var downloaded int64
	start := time.Now()
	lastEmit := time.Time{}

	emit := func(force bool) {
		if onProgress == nil {
			return
		}
		now := time.Now()
		if !force && !lastEmit.IsZero() && now.Sub(lastEmit) < 120*time.Millisecond {
			return
		}
		lastEmit = now
		elapsed := now.Sub(start).Seconds()
		var speed int64
		if elapsed > 0.15 {
			speed = int64(float64(downloaded) / elapsed)
		}
		percent := -1
		var eta int64 = -1
		if total > 0 {
			percent = int((downloaded * 100) / total)
			if percent > 100 {
				percent = 100
			}
			if speed > 0 && elapsed > 0.4 && downloaded < total {
				eta = (total - downloaded) / speed
			} else if downloaded >= total {
				eta = 0
			}
		}
		onProgress(downloaded, total, speed, eta, percent)
	}

	emit(true)
	for {
		if err := ctx.Err(); err != nil {
			_ = f.Close()
			_ = os.Remove(destPath)
			return err
		}
		nr, rErr := resp.Body.Read(buf)
		if nr > 0 {
			nw, wErr := f.Write(buf[:nr])
			if wErr != nil {
				_ = f.Close()
				_ = os.Remove(destPath)
				return wErr
			}
			downloaded += int64(nw)
			emit(false)
		}
		if rErr != nil {
			if rErr == io.EOF {
				break
			}
			_ = f.Close()
			_ = os.Remove(destPath)
			return rErr
		}
	}

	if closeErr := f.Close(); closeErr != nil {
		_ = os.Remove(destPath)
		return closeErr
	}
	if downloaded == 0 {
		_ = os.Remove(destPath)
		return fmt.Errorf("downloaded file %s is empty", asset.Name)
	}
	if total <= 0 {
		total = downloaded
	}
	emit(true)
	return nil
}

func downloadAssetToFile(ctx context.Context, asset *ghReleaseAsset, destPath, currentVersion string) error {
	return downloadAssetToFileWithProgress(ctx, asset, destPath, currentVersion, nil)
}

func saveFallbackToDownloads(srcPath, assetName string) string {
	homeDir, err := os.UserHomeDir()
	if err != nil || strings.TrimSpace(homeDir) == "" {
		return srcPath
	}
	dlDir := filepath.Join(homeDir, "Downloads")
	_ = os.MkdirAll(dlDir, 0755)
	dst := filepath.Join(dlDir, filepath.Base(assetName))
	if in, err := os.Open(srcPath); err == nil {
		defer in.Close()
		if out, err := os.Create(dst); err == nil {
			_, _ = io.Copy(out, in)
			_ = out.Close()
			_ = os.Remove(srcPath)
			return dst
		}
	}
	return srcPath
}

func installMacOSDMG(dmgPath string) (string, error) {
	targetApp := "/Applications/NedShell.app"
	if exePath, err := os.Executable(); err == nil {
		if idx := strings.Index(exePath, ".app/"); idx != -1 {
			targetApp = exePath[:idx+4]
		}
	}

	mntDir, err := os.MkdirTemp("", "nedshell-dmg-mnt-*")
	if err != nil {
		return "", err
	}
	detach := func() {
		_ = exec.Command("hdiutil", "detach", mntDir, "-force").Run()
		_ = os.RemoveAll(mntDir)
	}

	attachOut, err := exec.Command("hdiutil", "attach", dmgPath, "-nobrowse", "-readonly", "-mountpoint", mntDir).CombinedOutput()
	if err != nil {
		_ = os.RemoveAll(mntDir)
		return "", fmt.Errorf("failed to mount DMG: %s (%v)", strings.TrimSpace(string(attachOut)), err)
	}
	defer detach()

	var srcApp string
	entries, err := os.ReadDir(mntDir)
	if err != nil {
		return "", err
	}
	for _, e := range entries {
		if e.IsDir() && strings.HasSuffix(e.Name(), ".app") {
			srcApp = filepath.Join(mntDir, e.Name())
			break
		}
	}
	if srcApp == "" {
		return "", fmt.Errorf("no .app bundle found inside DMG")
	}

	parentDir := filepath.Dir(targetApp)
	stagedApp := filepath.Join(parentDir, ".NedShell.app.update")
	_ = os.RemoveAll(stagedApp)

	dittoOut, err := exec.Command("ditto", srcApp, stagedApp).CombinedOutput()
	if err != nil {
		return "", fmt.Errorf("failed to stage new app bundle into %s: %s (%v)", parentDir, strings.TrimSpace(string(dittoOut)), err)
	}

	_ = exec.Command("xattr", "-cr", stagedApp).Run()
	_ = exec.Command("codesign", "--force", "--deep", "--sign", "-", stagedApp).Run()

	scriptFile, err := os.CreateTemp("", "nedshell-relaunch-*.sh")
	if err != nil {
		_ = os.RemoveAll(stagedApp)
		return "", err
	}
	scriptPath := scriptFile.Name()
	scriptBody := `#!/bin/sh
OLD_PID="$1"
TARGET_APP="$2"
STAGED_APP="$3"
DMG_DIR="$4"
SCRIPT_PATH="$5"

i=0
while kill -0 "$OLD_PID" 2>/dev/null && [ $i -lt 50 ]; do
  sleep 0.2
  i=$((i + 1))
done

rm -rf "${TARGET_APP}.bak"
if [ -d "$TARGET_APP" ]; then
  mv "$TARGET_APP" "${TARGET_APP}.bak" || exit 1
fi

if mv "$STAGED_APP" "$TARGET_APP"; then
  rm -rf "${TARGET_APP}.bak"
  open "$TARGET_APP"
else
  if [ -d "${TARGET_APP}.bak" ]; then
    mv "${TARGET_APP}.bak" "$TARGET_APP"
  fi
  open "$TARGET_APP"
fi

rm -rf "$DMG_DIR" "$SCRIPT_PATH"
`
	_, _ = scriptFile.WriteString(scriptBody)
	_ = scriptFile.Close()
	_ = os.Chmod(scriptPath, 0700)

	cmd := exec.Command("/bin/sh", scriptPath, strconv.Itoa(os.Getpid()), targetApp, stagedApp, filepath.Dir(dmgPath), scriptPath)
	if err := cmd.Start(); err != nil {
		_ = os.RemoveAll(stagedApp)
		_ = os.Remove(scriptPath)
		return "", fmt.Errorf("failed to launch updater helper: %v", err)
	}

	return targetApp, nil
}

func spawnLinuxRelaunch(exePath string) error {
	exePath = strings.TrimSuffix(exePath, " (deleted)")
	if os.Getenv("NEDSHELL_PRINT_READY") == "1" {
		if _, err := os.Stat("/usr/bin/nedshell-desktop"); err == nil {
			exePath = "/usr/bin/nedshell-desktop"
		}
	}
	scriptFile, err := os.CreateTemp("", "nedshell-relaunch-*.sh")
	if err != nil {
		return err
	}
	scriptPath := scriptFile.Name()
	scriptBody := `#!/bin/sh
OLD_PID="$1"
EXE_PATH="$2"
SCRIPT_PATH="$3"

i=0
while kill -0 "$OLD_PID" 2>/dev/null && [ $i -lt 50 ]; do
  sleep 0.2
  i=$((i + 1))
done

CACHE_DIR="${XDG_CACHE_HOME:-$HOME/.cache}"
rm -f "$CACHE_DIR"/icon-cache.kcache "$CACHE_DIR"/plasma_theme_*.kcache 2>/dev/null || true
if command -v kbuildsycoca6 >/dev/null 2>&1; then
  kbuildsycoca6 --noincremental >/dev/null 2>&1 || true
elif command -v kbuildsycoca5 >/dev/null 2>&1; then
  kbuildsycoca5 --noincremental >/dev/null 2>&1 || true
fi

nohup "$EXE_PATH" >/dev/null 2>&1 &
rm -f "$SCRIPT_PATH"
`
	_, _ = scriptFile.WriteString(scriptBody)
	_ = scriptFile.Close()
	_ = os.Chmod(scriptPath, 0700)

	cmd := exec.Command("/bin/sh", scriptPath, strconv.Itoa(os.Getpid()), exePath, scriptPath)
	cmd.Env = os.Environ()
	return cmd.Start()
}

func installLinuxPackage(pkgPath, pkgKind, exePath string) (bool, string, error) {
	_ = os.Chmod(filepath.Dir(pkgPath), 0755)
	_ = os.Chmod(pkgPath, 0644)
	isRoot := os.Geteuid() == 0
	_, hasPkexec := exec.LookPath("pkexec")

	if !isRoot && hasPkexec != nil {
		return false, "pkexec not available for graphical elevation", nil
	}

	var installScript string
	switch pkgKind {
	case "linux-rpm":
		installScript = `rpm -Uvh --replacepkgs "$1" || dnf install -y "$1"`
	case "linux-deb":
		installScript = `dpkg -i "$1" || (apt-get update && apt-get -f install -y)`
	default:
		return false, "unsupported package kind", nil
	}

	var cmd *exec.Cmd
	if isRoot {
		cmd = exec.Command("/bin/sh", "-c", installScript, "_", pkgPath)
	} else {
		cmd = exec.Command("pkexec", "/bin/sh", "-c", installScript, "_", pkgPath)
	}
	out, err := cmd.CombinedOutput()
	if err != nil {
		msg := strings.TrimSpace(string(out))
		if msg == "" {
			msg = err.Error()
		}
		return false, "", fmt.Errorf("installation failed or canceled: %s", msg)
	}

	_ = os.Remove(pkgPath)
	if exePath != "" {
		_ = spawnLinuxRelaunch(exePath)
	}
	return true, "Installed package successfully", nil
}

func installLinuxTarball(tarPath, exePath string) (bool, error) {
	exePath = strings.TrimSuffix(exePath, " (deleted)")
	if exePath == "" {
		return false, fmt.Errorf("cannot determine current executable path")
	}
	f, err := os.Open(tarPath)
	if err != nil {
		return false, err
	}
	defer f.Close()

	gz, err := gzip.NewReader(f)
	if err != nil {
		return false, err
	}
	defer gz.Close()

	tr := tar.NewReader(gz)
	tmpBin := exePath + ".update"
	extracted := false
	for {
		hdr, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return false, err
		}
		if hdr.Typeflag == tar.TypeReg {
			base := strings.ToLower(filepath.Base(hdr.Name))
			if base == "nedshell" || strings.HasPrefix(base, "nedshell-") {
				out, err := os.OpenFile(tmpBin, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0755)
				if err != nil {
					return false, err
				}
				if _, err := io.Copy(out, tr); err != nil {
					_ = out.Close()
					_ = os.Remove(tmpBin)
					return false, err
				}
				_ = out.Close()
				extracted = true
				break
			}
		}
	}
	if !extracted {
		return false, fmt.Errorf("nedshell binary not found inside tarball")
	}
	if err := os.Rename(tmpBin, exePath); err != nil {
		_ = os.Remove(tmpBin)
		return false, err
	}
	_ = os.Remove(tarPath)
	_ = spawnLinuxRelaunch(exePath)
	return true, nil
}

func installWindowsInstaller(installerPath string) error {
	cmd := exec.Command(installerPath)
	return cmd.Start()
}

func initUpdateRoutes(mux *http.ServeMux, currentAppVersion string) {
	mux.HandleFunc("GET /api/update/check", func(w http.ResponseWriter, r *http.Request) {
		rel, err := fetchLatestGitHubRelease(r.Context(), currentAppVersion)
		if err != nil {
			writeErr(w, http.StatusBadGateway, err)
			return
		}
		latestVer := normSemver(rel.TagName)
		if latestVer == "" {
			latestVer = normSemver(rel.Name)
		}
		updateAvail := isNewerSemver(latestVer, currentAppVersion)
		asset, pkgKind, _ := selectReleaseAsset(rel.Assets)
		assetName := ""
		downloadURL := rel.HTMLURL
		if asset != nil {
			assetName = asset.Name
			if asset.BrowserDownloadURL != "" {
				downloadURL = asset.BrowserDownloadURL
			}
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"current_version":  normSemver(currentAppVersion),
			"latest_version":   latestVer,
			"tag_name":         rel.TagName,
			"html_url":         rel.HTMLURL,
			"download_url":     downloadURL,
			"release_notes":    strings.TrimSpace(rel.Body),
			"published_at":     rel.PublishedAt,
			"pkg_kind":         pkgKind,
			"update_available": updateAvail,
			"platform":         runtime.GOOS + "/" + runtime.GOARCH + " (" + pkgKind + ")",
			"asset_name":       assetName,
		})
	})

	startTelemetryHeartbeat(currentAppVersion)
	updateMgr := newUpdateJobManager()

	mux.HandleFunc("GET /api/update/progress", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, updateMgr.snapshot())
	})

	mux.HandleFunc("POST /api/update/cancel", func(w http.ResponseWriter, r *http.Request) {
		snap := updateMgr.cancelActive()
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "progress": snap})
	})

	mux.HandleFunc("POST /api/update/apply", func(w http.ResponseWriter, r *http.Request) {
		ctx, started, snap := updateMgr.tryStart()
		if !started {
			writeJSON(w, http.StatusOK, map[string]any{
				"ok":              true,
				"started":         false,
				"already_running": true,
				"progress":        snap,
				"message":         snap.Message,
			})
			return
		}

		go func() {
			defer updateMgr.clearCancel()

			fail := func(msg string) {
				updateMgr.update(func(s *updateProgressSnapshot) {
					if s.Phase == "idle" {
						return
					}
					s.Active = false
					s.Phase = "error"
					s.SpeedBPS = 0
					s.ETASeconds = -1
					s.Error = msg
					s.Message = ""
				})
			}

			rel, err := fetchLatestGitHubRelease(ctx, currentAppVersion)
			if err != nil {
				if ctx.Err() != nil {
					return
				}
				fail(err.Error())
				return
			}

			chosenAsset, pkgKind, err := selectReleaseAsset(rel.Assets)
			if err != nil || chosenAsset == nil {
				fail(fmt.Sprintf("could not match release package for %s/%s: %v", runtime.GOOS, runtime.GOARCH, err))
				return
			}

			exePath, _ := os.Executable()
			exePath = strings.TrimSuffix(exePath, " (deleted)")

			tmpDir, err := os.MkdirTemp("", "nedshell-update-*")
			if err != nil {
				fail(err.Error())
				return
			}
			tmpPkg := filepath.Join(tmpDir, filepath.Base(chosenAsset.Name))

			updateMgr.update(func(s *updateProgressSnapshot) {
				s.Phase = "downloading"
				s.TagName = rel.TagName
				s.LatestVersion = normSemver(rel.TagName)
				s.AssetName = chosenAsset.Name
				s.HTMLURL = rel.HTMLURL
				s.PkgKind = pkgKind
				s.TotalBytes = chosenAsset.Size
				s.Percent = 0
				s.Message = fmt.Sprintf("Downloading %s...", chosenAsset.Name)
			})

			err = downloadAssetToFileWithProgress(ctx, chosenAsset, tmpPkg, currentAppVersion, func(downloaded, total, speedBPS, etaSec int64, percent int) {
				updateMgr.update(func(s *updateProgressSnapshot) {
					if s.Phase == "idle" {
						return
					}
					s.DownloadedBytes = downloaded
					s.TotalBytes = total
					s.SpeedBPS = speedBPS
					s.ETASeconds = etaSec
					s.Percent = percent
				})
			})
			if err != nil {
				_ = os.RemoveAll(tmpDir)
				if ctx.Err() != nil {
					return
				}
				fail(fmt.Sprintf("failed to download %s: %v", chosenAsset.Name, err))
				return
			}

			updateMgr.update(func(s *updateProgressSnapshot) {
				s.Phase = "installing"
				s.Percent = 100
				s.SpeedBPS = 0
				s.ETASeconds = 0
				if pkgKind == "linux-deb" || pkgKind == "linux-rpm" {
					s.Message = fmt.Sprintf("Waiting for authorization & installing %s...", chosenAsset.Name)
				} else {
					s.Message = fmt.Sprintf("Installing %s...", chosenAsset.Name)
				}
			})

			setRelaunching := func(msg string) {
				updateMgr.update(func(s *updateProgressSnapshot) {
					s.Active = true
					s.Phase = "relaunching"
					s.Installed = true
					s.Relaunching = true
					s.Percent = 100
					s.Message = msg
				})
				time.AfterFunc(1200*time.Millisecond, func() { os.Exit(0) })
			}

			switch pkgKind {
			case "macos-dmg":
				if _, err := installMacOSDMG(tmpPkg); err != nil {
					dlPath := saveFallbackToDownloads(tmpPkg, chosenAsset.Name)
					_ = os.RemoveAll(tmpDir)
					fail(fmt.Sprintf("%v (package saved to %s)", err, dlPath))
					return
				}
				setRelaunching(fmt.Sprintf("Installed %s (%s) — relaunching NedShell...", rel.TagName, chosenAsset.Name))
				return

			case "linux-rpm", "linux-deb":
				okInstall, reason, installErr := installLinuxPackage(tmpPkg, pkgKind, exePath)
				if installErr != nil {
					_ = os.RemoveAll(tmpDir)
					fail(installErr.Error())
					return
				}
				if okInstall {
					_ = os.RemoveAll(tmpDir)
					setRelaunching(fmt.Sprintf("Installed %s (%s) — relaunching NedShell...", rel.TagName, chosenAsset.Name))
					return
				}
				dlPath := saveFallbackToDownloads(tmpPkg, chosenAsset.Name)
				_ = os.RemoveAll(tmpDir)
				updateMgr.update(func(s *updateProgressSnapshot) {
					s.Active = false
					s.Phase = "completed"
					s.Installed = false
					s.Relaunching = false
					s.DownloadPath = dlPath
					s.Message = fmt.Sprintf("Downloaded %s to %s (%s)", chosenAsset.Name, dlPath, reason)
				})
				return

			case "windows-installer":
				if err := installWindowsInstaller(tmpPkg); err != nil {
					dlPath := saveFallbackToDownloads(tmpPkg, chosenAsset.Name)
					_ = os.RemoveAll(tmpDir)
					fail(fmt.Sprintf("failed to launch installer: %v (saved to %s)", err, dlPath))
					return
				}
				setRelaunching(fmt.Sprintf("Launched Windows installer for %s (%s) — closing NedShell to complete upgrade...", rel.TagName, chosenAsset.Name))
				return

			case "linux-tar":
				if okTar, err := installLinuxTarball(tmpPkg, exePath); err == nil && okTar {
					_ = os.RemoveAll(tmpDir)
					setRelaunching(fmt.Sprintf("Installed %s (%s) — relaunching NedShell...", rel.TagName, chosenAsset.Name))
					return
				}
			}

			dlPath := saveFallbackToDownloads(tmpPkg, chosenAsset.Name)
			_ = os.RemoveAll(tmpDir)
			updateMgr.update(func(s *updateProgressSnapshot) {
				s.Active = false
				s.Phase = "completed"
				s.Installed = false
				s.Relaunching = false
				s.DownloadPath = dlPath
				s.Message = fmt.Sprintf("Downloaded %s to %s", chosenAsset.Name, dlPath)
			})
		}()

		writeJSON(w, http.StatusAccepted, map[string]any{
			"ok":              true,
			"started":         true,
			"already_running": false,
			"progress":        snap,
			"message":         snap.Message,
		})
	})
}
