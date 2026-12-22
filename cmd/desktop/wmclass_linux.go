//go:build linux

package main

/*
#cgo linux pkg-config: gtk+-3.0
#include <gtk/gtk.h>
#include <stdlib.h>

static void set_linux_desktop_identity(const char *prgname, const char *appname) {
	g_set_prgname(prgname);
	g_set_application_name(appname);
	gdk_set_program_class(prgname);
}
*/
import "C"
import "unsafe"

// configureLinuxDesktopIdentity sets GLib prgname and GDK program class BEFORE
// Wails calls gtk_init_check(nil, nil) and creates the GtkWindow, so GNOME
// (both Wayland app_id and X11 WM_CLASS) matches nedshell.desktop properly.
func configureLinuxDesktopIdentity() {
	prg := C.CString("nedshell")
	defer C.free(unsafe.Pointer(prg))
	app := C.CString("NedShell")
	defer C.free(unsafe.Pointer(app))
	C.set_linux_desktop_identity(prg, app)
}
