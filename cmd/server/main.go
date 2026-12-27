package main

import (
	"context"
	"embed"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/arashforoughi/NedShell/internal/appserver"
)

//go:embed all:dist
var embeddedUI embed.FS

func main() {
	dataDir := flag.String("data-dir", "./data", "Directory for sessions.json, vault.enc, known_hosts.json, and Git repo")
	listenAddr := flag.String("listen", ":8080", "HTTP listen address")
	flag.Parse()

	distFS, err := fs.Sub(embeddedUI, "dist")
	if err != nil {
		log.Fatalf("embed dist: %v", err)
	}

	inst, err := appserver.Start(appserver.Config{
		DataDir:    *dataDir,
		ListenAddr: *listenAddr,
	}, distFS)
	if err != nil {
		log.Fatalf("start server: %v", err)
	}
	if os.Getenv("NEDSHELL_PRINT_READY") == "1" {
		fmt.Printf("NEDSHELL_READY=http://%s\n", inst.Addr)
	}

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)
	<-stop

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = inst.Shutdown(ctx)
}
