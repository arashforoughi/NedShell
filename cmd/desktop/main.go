package main

import (
	"context"
	"embed"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"time"

	"github.com/arashforoughi/NedShell/internal/appserver"
	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/linux"
	"github.com/wailsapp/wails/v2/pkg/options/mac"
	"github.com/wailsapp/wails/v2/pkg/runtime"
)

//go:embed all:dist
var embeddedUI embed.FS

//go:embed build/appicon.png
var appIcon []byte

func resolveDesktopDataDir() string {
	if v := os.Getenv("NEDSHELL_DATA_DIR"); v != "" {
		return v
	}
	if v := os.Getenv("DATA_DIR"); v != "" {
		return v
	}
	cfgDir, err := os.UserConfigDir()
	if err == nil && cfgDir != "" {
		dir := filepath.Join(cfgDir, "NedShell")
		_ = os.MkdirAll(dir, 0o750)
		return dir
	}
	return "./data"
}

type DesktopApp struct {
	ctx       context.Context
	serverURL string
	inst      *appserver.Instance
}

func (a *DesktopApp) startup(ctx context.Context) {
	a.ctx = ctx
	// Safety fallback so window is always shown even if domReady is delayed
	go func() {
		time.Sleep(1200 * time.Millisecond)
		runtime.WindowShow(ctx)
	}()
}

func (a *DesktopApp) domReady(ctx context.Context) {
	if a.serverURL != "" {
		runtime.WindowExecJS(ctx, fmt.Sprintf("if (window.location.origin !== %q) { window.location.replace(%q); }", a.serverURL, a.serverURL+"/"))
	}
	go func() {
		time.Sleep(140 * time.Millisecond)
		runtime.WindowShow(ctx)
	}()
}

func (a *DesktopApp) shutdown(ctx context.Context) {
	if a.inst != nil {
		c, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = a.inst.Shutdown(c)
	}
}

func main() {
	distFS, err := fs.Sub(embeddedUI, "dist")
	if err != nil {
		log.Fatalf("embed dist: %v", err)
	}

	dataDir := resolveDesktopDataDir()
	inst, err := appserver.Start(appserver.Config{
		DataDir:    dataDir,
		ListenAddr: "127.0.0.1:0",
	}, distFS)
	if err != nil {
		log.Fatalf("start embedded server: %v", err)
	}

	app := &DesktopApp{
		serverURL: "http://" + inst.Addr,
		inst:      inst,
	}

	err = wails.Run(&options.App{
		Title:            "NedShell",
		Width:            1440,
		Height:           900,
		MinWidth:         1024,
		MinHeight:        680,
		StartHidden:      true,
		BackgroundColour: &options.RGBA{R: 9, G: 13, B: 22, A: 255},
		AssetServer: &assetserver.Options{
			Assets:  distFS,
			Handler: inst.Handler,
		},
		OnStartup:  app.startup,
		OnDomReady: app.domReady,
		OnShutdown: app.shutdown,
		Mac: &mac.Options{
			TitleBar: mac.TitleBarDefault(),
			About: &mac.AboutInfo{
				Title:   "NedShell v0.8.10",
				Message: "Self-Hosted Web SSH Workspace, SFTP Browser & Encrypted Vault\nCreated by Arash Foroughi",
				Icon:    appIcon,
			},
		},
		Linux: &linux.Options{
			Icon:             appIcon,
			ProgramName:      "nedshell",
			WebviewGpuPolicy: linux.WebviewGpuPolicyOnDemand,
		},
	})
	if err != nil {
		log.Fatalf("wails run: %v", err)
	}
}
