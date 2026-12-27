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
	"time"
)

const updateReleaseRepo = "arashforoughi/NedShell"

type ghReleaseAsset struct {
	Name               string `json:"name"`
	BrowserDownloadURL string `json:"browser_download_url"`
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

func downloadAssetToFile(ctx context.Context, asset *ghReleaseAsset, destPath, currentVersion string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, asset.BrowserDownloadURL, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", "NedShell/"+currentVersion)
	client := &http.Client{Timeout: 5 * time.Minute}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("download returned HTTP %d", resp.StatusCode)
	}
	f, err := os.Create(destPath)
	if err != nil {
		return err
	}
	n, copyErr := io.Copy(f, resp.Body)
	closeErr := f.Close()
	if copyErr != nil {
		_ = os.Remove(destPath)
		return copyErr
	}
	if closeErr != nil {
		_ = os.Remove(destPath)
		return closeErr
	}
	if n == 0 {
		_ = os.Remove(destPath)
		return fmt.Errorf("downloaded file %s is empty", asset.Name)
	}
	return nil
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

	mux.HandleFunc("POST /api/update/apply", func(w http.ResponseWriter, r *http.Request) {
		rel, err := fetchLatestGitHubRelease(r.Context(), currentAppVersion)
		if err != nil {
			writeErr(w, http.StatusBadGateway, err)
			return
		}

		chosenAsset, pkgKind, err := selectReleaseAsset(rel.Assets)
		if err != nil || chosenAsset == nil {
			writeErr(w, http.StatusNotFound, fmt.Errorf("could not match release package for %s/%s: %v", runtime.GOOS, runtime.GOARCH, err))
			return
		}

		exePath, _ := os.Executable()
		exePath = strings.TrimSuffix(exePath, " (deleted)")

		tmpDir, err := os.MkdirTemp("", "nedshell-update-*")
		if err != nil {
			writeErr(w, http.StatusInternalServerError, err)
			return
		}
		tmpPkg := filepath.Join(tmpDir, filepath.Base(chosenAsset.Name))
		if err := downloadAssetToFile(r.Context(), chosenAsset, tmpPkg, currentAppVersion); err != nil {
			_ = os.RemoveAll(tmpDir)
			writeErr(w, http.StatusBadGateway, fmt.Errorf("failed to download %s: %v", chosenAsset.Name, err))
			return
		}

		switch pkgKind {
		case "macos-dmg":
			if _, err := installMacOSDMG(tmpPkg); err != nil {
				dlPath := saveFallbackToDownloads(tmpPkg, chosenAsset.Name)
				_ = os.RemoveAll(tmpDir)
				writeErr(w, http.StatusInternalServerError, fmt.Errorf("%v (package saved to %s)", err, dlPath))
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{
				"ok":          true,
				"installed":   true,
				"relaunching": true,
				"tag_name":    rel.TagName,
				"html_url":    rel.HTMLURL,
				"asset_name":  chosenAsset.Name,
				"message":     fmt.Sprintf("Installed %s (%s) — relaunching NedShell...", rel.TagName, chosenAsset.Name),
			})
			if f, ok := w.(http.Flusher); ok {
				f.Flush()
			}
			time.AfterFunc(800*time.Millisecond, func() { os.Exit(0) })
			return

		case "linux-rpm", "linux-deb":
			okInstall, reason, installErr := installLinuxPackage(tmpPkg, pkgKind, exePath)
			if installErr != nil {
				_ = os.RemoveAll(tmpDir)
				writeErr(w, http.StatusInternalServerError, installErr)
				return
			}
			if okInstall {
				_ = os.RemoveAll(tmpDir)
				writeJSON(w, http.StatusOK, map[string]any{
					"ok":          true,
					"installed":   true,
					"relaunching": true,
					"tag_name":    rel.TagName,
					"html_url":    rel.HTMLURL,
					"asset_name":  chosenAsset.Name,
					"message":     fmt.Sprintf("Installed %s (%s) — relaunching NedShell...", rel.TagName, chosenAsset.Name),
				})
				if f, ok := w.(http.Flusher); ok {
					f.Flush()
				}
				time.AfterFunc(800*time.Millisecond, func() { os.Exit(0) })
				return
			}
			dlPath := saveFallbackToDownloads(tmpPkg, chosenAsset.Name)
			_ = os.RemoveAll(tmpDir)
			writeJSON(w, http.StatusOK, map[string]any{
				"ok":            true,
				"installed":     false,
				"relaunching":   false,
				"tag_name":      rel.TagName,
				"html_url":      rel.HTMLURL,
				"asset_name":    chosenAsset.Name,
				"download_path": dlPath,
				"message":       fmt.Sprintf("Downloaded %s to %s (%s)", chosenAsset.Name, dlPath, reason),
			})
			return

		case "windows-installer":
			if err := installWindowsInstaller(tmpPkg); err != nil {
				dlPath := saveFallbackToDownloads(tmpPkg, chosenAsset.Name)
				_ = os.RemoveAll(tmpDir)
				writeErr(w, http.StatusInternalServerError, fmt.Errorf("failed to launch installer: %v (saved to %s)", err, dlPath))
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{
				"ok":          true,
				"installed":   true,
				"relaunching": true,
				"tag_name":    rel.TagName,
				"html_url":    rel.HTMLURL,
				"asset_name":  chosenAsset.Name,
				"message":     fmt.Sprintf("Launched Windows installer for %s (%s) — closing NedShell to complete upgrade...", rel.TagName, chosenAsset.Name),
			})
			if f, ok := w.(http.Flusher); ok {
				f.Flush()
			}
			time.AfterFunc(800*time.Millisecond, func() { os.Exit(0) })
			return

		case "linux-tar":
			if okTar, err := installLinuxTarball(tmpPkg, exePath); err == nil && okTar {
				_ = os.RemoveAll(tmpDir)
				writeJSON(w, http.StatusOK, map[string]any{
					"ok":          true,
					"installed":   true,
					"relaunching": true,
					"tag_name":    rel.TagName,
					"html_url":    rel.HTMLURL,
					"asset_name":  chosenAsset.Name,
					"message":     fmt.Sprintf("Installed %s (%s) — relaunching NedShell...", rel.TagName, chosenAsset.Name),
				})
				if f, ok := w.(http.Flusher); ok {
					f.Flush()
				}
				time.AfterFunc(800*time.Millisecond, func() { os.Exit(0) })
				return
			}
		}

		dlPath := saveFallbackToDownloads(tmpPkg, chosenAsset.Name)
		_ = os.RemoveAll(tmpDir)
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":            true,
			"installed":     false,
			"relaunching":   false,
			"tag_name":      rel.TagName,
			"html_url":      rel.HTMLURL,
			"asset_name":    chosenAsset.Name,
			"download_path": dlPath,
			"message":       fmt.Sprintf("Downloaded %s to %s", chosenAsset.Name, dlPath),
		})
	})
}
