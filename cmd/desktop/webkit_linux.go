//go:build linux

package main

import "os"

func init() {
	// Work around WebKitGTK + Mesa DMABUF/GBM teardown SIGSEGV on exit.
	if _, exists := os.LookupEnv("WEBKIT_DISABLE_DMABUF_RENDERER"); !exists {
		_ = os.Setenv("WEBKIT_DISABLE_DMABUF_RENDERER", "1")
	}
	// Work around WebKitGTK 4.1 + GStreamer VA-API SIGABRT in WebCore::setGstElementGLContext
	// when DMABUF/GL context is unavailable (e.g. Fedora 43 WebCodecs probe).
	if _, exists := os.LookupEnv("GST_PLUGIN_FEATURE_RANK"); !exists {
		_ = os.Setenv("GST_PLUGIN_FEATURE_RANK", "vah264dec:NONE,vah265dec:NONE,vavp9dec:NONE,vaav1dec:NONE,vaapidecodebin:NONE")
	}
}
