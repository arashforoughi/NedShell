package main

import (
	"context"
	"embed"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	stdruntime "runtime"
	"strings"
	"sync"
	"time"

	"github.com/arashforoughi/NedShell/internal/appserver"
	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/linux"
	"github.com/wailsapp/wails/v2/pkg/options/mac"
	"github.com/wailsapp/wails/v2/pkg/options/windows"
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
	ctx               context.Context
	serverURL         string
	inst              *appserver.Instance
	startMaximizeOnce sync.Once
	shutdownOnce      sync.Once
}

func (a *DesktopApp) showAndMaximize(ctx context.Context) {
	a.startMaximizeOnce.Do(func() {
		runtime.WindowShow(ctx)
		runtime.WindowMaximise(ctx)
	})
}

func (a *DesktopApp) startup(ctx context.Context) {
	a.ctx = ctx
	// Safety fallback so window is always shown even if domReady is delayed
	go func() {
		time.Sleep(1200 * time.Millisecond)
		a.showAndMaximize(ctx)
	}()
}

func (a *DesktopApp) domReady(ctx context.Context) {
	if a.serverURL != "" {
		runtime.WindowExecJS(ctx, fmt.Sprintf("if (window.location.origin !== %q) { window.location.replace(%q); }", a.serverURL, a.serverURL+"/"))
	}
	go func() {
		time.Sleep(180 * time.Millisecond)
		a.showAndMaximize(ctx)
	}()
}

func (a *DesktopApp) shutdown(ctx context.Context) {
	a.shutdownOnce.Do(func() {
		if a.inst != nil {
			c, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			_ = a.inst.Shutdown(c)
		}
	})
}

func main() {
	distFS, err := fs.Sub(embeddedUI, "dist")
	if err != nil {
		log.Fatalf("embed dist: %v", err)
	}

	dataDir := resolveDesktopDataDir()
	useNativeLinuxTitlebar := strings.EqualFold(strings.TrimSpace(os.Getenv("NEDSHELL_NATIVE_TITLEBAR")), "1") ||
		strings.EqualFold(strings.TrimSpace(os.Getenv("NEDSHELL_NATIVE_TITLEBAR")), "true")
	framelessWindow := (stdruntime.GOOS == "linux" || stdruntime.GOOS == "windows") && !useNativeLinuxTitlebar
	if stdruntime.GOOS == "linux" && framelessWindow && strings.TrimSpace(os.Getenv("GDK_BACKEND")) == "" {
		// On KDE Plasma / Wayland, KWin ignores GTK3 gtk_window_set_decorated(FALSE).
		// Prefer X11/XWayland (with Wayland fallback) so frameless mode drops the OS titlebar cleanly.
		_ = os.Setenv("GDK_BACKEND", "x11,wayland")
	}
	app := &DesktopApp{}
	inst, err := appserver.Start(appserver.Config{
		DataDir:    dataDir,
		ListenAddr: "127.0.0.1:0",
		ReadClipboard: func() (string, error) {
			if app.ctx == nil {
				return "", fmt.Errorf("desktop context not ready")
			}
			return runtime.ClipboardGetText(app.ctx)
		},
		WriteClipboard: func(text string) error {
			if app.ctx == nil {
				return fmt.Errorf("desktop context not ready")
			}
			return runtime.ClipboardSetText(app.ctx, text)
		},
		IsFullscreen: func() bool {
			if app.ctx == nil {
				return false
			}
			return runtime.WindowIsFullscreen(app.ctx)
		},
		ToggleFullscreen: func() bool {
			if app.ctx == nil {
				return false
			}
			if runtime.WindowIsFullscreen(app.ctx) {
				runtime.WindowUnfullscreen(app.ctx)
				return false
			}
			runtime.WindowFullscreen(app.ctx)
			return true
		},
		WindowPlatform:  stdruntime.GOOS,
		WindowFrameless: framelessWindow,
		MinimizeWindow: func() {
			if app.ctx != nil {
				runtime.WindowMinimise(app.ctx)
			}
		},
		ToggleMaximize: func() bool {
			if app.ctx == nil {
				return false
			}
			runtime.WindowToggleMaximise(app.ctx)
			return runtime.WindowIsMaximised(app.ctx)
		},
		IsMaximized: func() bool {
			if app.ctx == nil {
				return false
			}
			return runtime.WindowIsMaximised(app.ctx)
		},
		CloseWindow: func() {
			if app.ctx != nil {
				runtime.Quit(app.ctx)
			}
		},
		GetWindowPos: func() (int, int) {
			if app.ctx == nil {
				return 0, 0
			}
			return runtime.WindowGetPosition(app.ctx)
		},
		SetWindowPos: func(x, y int) {
			if app.ctx != nil {
				runtime.WindowSetPosition(app.ctx, x, y)
			}
		},
	}, distFS)
	if err != nil {
		log.Fatalf("start embedded server: %v", err)
	}

	app.serverURL = "http://" + inst.Addr
	app.inst = inst
	defer app.shutdown(context.Background())

	configureLinuxDesktopIdentity()

	err = wails.Run(&options.App{
		Title:                  "NedShell",
		BindingsAllowedOrigins: app.serverURL,
		Width:                  1440,
		Height:                 900,
		MinWidth:               1024,
		MinHeight:              680,
		StartHidden:            true,
		WindowStartState:       options.Maximised,
		Frameless:              framelessWindow,
		BackgroundColour:       &options.RGBA{R: 9, G: 13, B: 22, A: 255},
		AssetServer: &assetserver.Options{
			Assets:  distFS,
			Handler: inst.Handler,
		},
		OnStartup:  app.startup,
		OnDomReady: app.domReady,
		OnShutdown: app.shutdown,
		SingleInstanceLock: &options.SingleInstanceLock{
			UniqueId: "com_arashforoughi_nedshell",
			OnSecondInstanceLaunch: func(secondInstanceData options.SecondInstanceData) {
				if app.ctx != nil {
					runtime.WindowUnminimise(app.ctx)
					runtime.WindowShow(app.ctx)
				}
			},
		},
		Mac: &mac.Options{
			TitleBar: mac.TitleBarHiddenInset(),
			About: &mac.AboutInfo{
				Title:   "NedShell v0.9.15",
				Message: "Self-Hosted Web SSH Workspace, SFTP Browser & Encrypted Vault\nCreated by Arash Foroughi",
				Icon:    appIcon,
			},
		},
		Windows: &windows.Options{
			WebviewIsTransparent: false,
			WindowIsTranslucent:  false,
			DisableWindowIcon:    false,
			Theme:                windows.Dark,
		},
		Linux: &linux.Options{
			Icon:        appIcon,
			ProgramName: "nedshell",
			WebviewGpuPolicy: func() linux.WebviewGpuPolicy {
				switch strings.ToLower(strings.TrimSpace(os.Getenv("NEDSHELL_GPU_POLICY"))) {
				case "never":
					return linux.WebviewGpuPolicyNever
				case "ondemand":
					return linux.WebviewGpuPolicyOnDemand
				default:
					return linux.WebviewGpuPolicyAlways
				}
			}(),
		},
	})
	if err != nil {
		log.Fatalf("wails run: %v", err)
	}
}
