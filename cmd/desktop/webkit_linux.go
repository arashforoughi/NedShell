//go:build linux

package main

import "os"

func init() {
	// Work around WebKitGTK + Mesa DMABUF/GBM teardown SIGSEGV on exit.
	if _, exists := os.LookupEnv("WEBKIT_DISABLE_DMABUF_RENDERER"); !exists {
		_ = os.Setenv("WEBKIT_DISABLE_DMABUF_RENDERER", "1")
	}
}
