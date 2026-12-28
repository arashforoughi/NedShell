#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

VERSION="${1:-$(node -p "require('./web/package.json').version")}"
VERSION="${VERSION#v}"
TARGET_ARCH="${2:-amd64}" # amd64 | arm64 | all

export GOPROXY="${GOPROXY:-https://mirror-go.runflare.com,https://goproxy.cn,direct}"

if ! command -v dpkg-deb >/dev/null 2>&1 && ! command -v docker >/dev/null 2>&1; then
  echo "Error: either dpkg-deb or docker is required to build .deb packages" >&2
  exit 1
fi

if [ "${SKIP_WEB_BUILD:-0}" != "1" ]; then
  echo "==> Building NedShell frontend (v${VERSION})..."
  if [ ! -d web/node_modules ]; then
    npm --prefix web ci
  fi
  npm --prefix web run build

  mkdir -p cmd/server/dist
  find cmd/server/dist -mindepth 1 ! -name '.gitkeep' -delete
  cp -r web/dist/. cmd/server/dist/
fi

mkdir -p dist

run_dpkg_deb() {
  local stage_dir="$1"
  local pkg_name="$2"
  local out_deb="$3"

  if command -v dpkg-deb >/dev/null 2>&1; then
    dpkg-deb --build --root-owner-group "${stage_dir}/${pkg_name}" "${out_deb}"
    return
  fi

  local base_image="${DEB_BUILDER_IMAGE:-docker.devneeds.ir/alpine:3.21}"
  local apk_mirror="${APK_MIRROR:-https://mirror.arvancloud.ir/alpine}"
  docker run --rm \
    -v "${stage_dir}:/work:ro" \
    -v "${ROOT_DIR}/dist:/dist" \
    "${base_image}" \
    sh -c "
      set -e
      if [ -n '${apk_mirror}' ]; then
        sed -i -E 's#https?://dl-cdn.alpinelinux.org/alpine#${apk_mirror%/}#g' /etc/apk/repositories
      fi
      apk add --no-cache dpkg >/dev/null
      dpkg-deb --build --root-owner-group '/work/${pkg_name}' '/dist/$(basename "${out_deb}")'
    "
}

build_one_arch() {
  local arch="$1"
  local stage_dir
  stage_dir="$(mktemp -d)"
  trap 'rm -rf "$stage_dir"' RETURN

  local pkg_name="nedshell_${VERSION}_${arch}"
  local pkg_root="${stage_dir}/${pkg_name}"
  mkdir -p \
    "${pkg_root}/DEBIAN" \
    "${pkg_root}/usr/bin" \
    "${pkg_root}/usr/lib/systemd/system" \
    "${pkg_root}/etc/nedshell" \
    "${pkg_root}/usr/share/applications" \
    "${pkg_root}/usr/share/icons/hicolor/512x512/apps"

  echo "==> Compiling static Go binary for linux/${arch}..."
  CGO_ENABLED=0 GOOS=linux GOARCH="${arch}" \
    go build -ldflags="-s -w" -o "${pkg_root}/usr/bin/nedshell" ./cmd/server
  chmod 0755 "${pkg_root}/usr/bin/nedshell"

  cat << 'ENVEOF' > "${pkg_root}/etc/nedshell/nedshell.env"
# NedShell systemd service configuration
NEDSHELL_LISTEN=127.0.0.1:8080
NEDSHELL_DATA_DIR=/var/lib/nedshell

# Optional built-in login credentials (when not behind an SSO reverse proxy)
# NEDSHELL_AUTH_USER=admin
# NEDSHELL_AUTH_PASS=change-me-strong-password

# Optional reverse-proxy SSO settings (Authentik / Authelia / Cloudflare Access)
# NEDSHELL_TRUSTED_PROXIES=127.0.0.1/32,172.16.0.0/12
# NEDSHELL_PROXY_HEADER=Remote-User
# NEDSHELL_PROXY_LOGOUT_URL=

# Optional comma-separated CORS allowed origins
# ALLOWED_ORIGINS=
ENVEOF
  chmod 0640 "${pkg_root}/etc/nedshell/nedshell.env"

  cat << 'SVCEOF' > "${pkg_root}/usr/lib/systemd/system/nedshell.service"
[Unit]
Description=NedShell — Web SSH Workspace, SFTP Browser & Encrypted Vault
Documentation=https://github.com/arashforoughi/NedShell
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=nedshell
Group=nedshell
Environment=NEDSHELL_LISTEN=127.0.0.1:8080
Environment=NEDSHELL_DATA_DIR=/var/lib/nedshell
EnvironmentFile=-/etc/nedshell/nedshell.env
WorkingDirectory=/var/lib/nedshell
ExecStart=/usr/bin/nedshell --data-dir ${NEDSHELL_DATA_DIR} --listen ${NEDSHELL_LISTEN}
Restart=on-failure
RestartSec=3
LimitNOFILE=65535

[Install]
WantedBy=multi-user.target
SVCEOF
  chmod 0644 "${pkg_root}/usr/lib/systemd/system/nedshell.service"

  local icon_src=""
  if [ -f web/public/icon-512.png ]; then
    icon_src="web/public/icon-512.png"
  elif [ -f web/public/logo.png ]; then
    icon_src="web/public/logo.png"
  fi
  if [ -n "${icon_src}" ]; then
    cp "${icon_src}" "${pkg_root}/usr/share/icons/hicolor/512x512/apps/nedshell.png"
    chmod 0644 "${pkg_root}/usr/share/icons/hicolor/512x512/apps/nedshell.png"
    mkdir -p "${pkg_root}/usr/share/pixmaps"
    cp "${icon_src}" "${pkg_root}/usr/share/pixmaps/nedshell.png"
    chmod 0644 "${pkg_root}/usr/share/pixmaps/nedshell.png"
  fi

  local desktop_exec="xdg-open http://127.0.0.1:8080"
  local desktop_dir_var="DESKTOP_DIR_${arch}"
  local desktop_dir="${!desktop_dir_var:-}"
  local desktop_bin_var="DESKTOP_BIN_${arch}"
  local desktop_bin="${!desktop_bin_var:-}"
  local deb_depends="ca-certificates, adduser"

  if [ -n "${desktop_dir}" ] && [ -d "${desktop_dir}" ]; then
    mkdir -p "${pkg_root}/opt"
    cp -a "${desktop_dir}" "${pkg_root}/opt/nedshell-desktop"
    if [ -n "${icon_src}" ]; then
      mkdir -p "${pkg_root}/opt/nedshell-desktop/resources"
      cp "${icon_src}" "${pkg_root}/opt/nedshell-desktop/resources/nedshell.png"
      chmod 0644 "${pkg_root}/opt/nedshell-desktop/resources/nedshell.png"
    fi
    chmod -R a+rX "${pkg_root}/opt/nedshell-desktop"
    chmod 0755 "${pkg_root}/opt/nedshell-desktop" "${pkg_root}/opt/nedshell-desktop/NedShell"
    if [ -f "${pkg_root}/opt/nedshell-desktop/chrome-sandbox" ]; then
      chmod 4755 "${pkg_root}/opt/nedshell-desktop/chrome-sandbox"
    fi
    cat << 'WRAPEOF' > "${pkg_root}/usr/bin/nedshell-desktop"
#!/bin/sh
export NEDSHELL_SERVER_BIN="/usr/bin/nedshell"
export CHROME_DESKTOP="nedshell.desktop"
exec /opt/nedshell-desktop/NedShell --class=nedshell "$@"
WRAPEOF
    chmod 0755 "${pkg_root}/usr/bin/nedshell-desktop"
    desktop_exec="/usr/bin/nedshell-desktop"
    deb_depends="ca-certificates, adduser, libgtk-3-0t64 | libgtk-3-0, libnss3, libasound2t64 | libasound2, libgbm1, libxss1"
  elif [ -n "${desktop_bin}" ] && [ -f "${desktop_bin}" ]; then
    cp "${desktop_bin}" "${pkg_root}/usr/bin/nedshell-desktop"
    chmod 0755 "${pkg_root}/usr/bin/nedshell-desktop"
    desktop_exec="/usr/bin/nedshell-desktop"
    deb_depends="ca-certificates, adduser, libgtk-3-0t64 | libgtk-3-0, libwebkit2gtk-4.1-0"
  fi

  cat << DESKEOF > "${pkg_root}/usr/share/applications/nedshell.desktop"
[Desktop Entry]
Type=Application
Name=NedShell
Comment=Native SSH Workspace, SFTP Browser & Encrypted Vault
Exec=${desktop_exec}
Icon=nedshell
Terminal=false
Categories=Network;System;Utility;
Keywords=ssh;sftp;terminal;vault;rdp;vnc;
StartupNotify=true
StartupWMClass=nedshell
DESKEOF
  chmod 0644 "${pkg_root}/usr/share/applications/nedshell.desktop"

  local installed_kb
  installed_kb="$(du -sk "${pkg_root}/usr" "${pkg_root}/etc" $([ -d "${pkg_root}/opt" ] && echo "${pkg_root}/opt") | awk '{sum+=$1} END {print sum}')"

  cat << CTRLEOF > "${pkg_root}/DEBIAN/control"
Package: nedshell
Version: ${VERSION}
Section: net
Priority: optional
Architecture: ${arch}
Installed-Size: ${installed_kb}
Maintainer: Arash Foroughi <arash@arashforoughi.com>
Depends: ${deb_depends}
Recommends: guacd
Homepage: https://github.com/arashforoughi/NedShell
Description: Self-hosted Web SSH, SFTP, VNC/RDP Workspace & Encrypted Vault
 NedShell compiles into a single static binary with an embedded web interface,
 Argon2id + AES-256-GCM encrypted vault, multi-pane cluster terminals,
 SFTP browser, and auto-reconnecting SSH port-forwarding controller.
CTRLEOF

  cat << 'CONFEOF' > "${pkg_root}/DEBIAN/conffiles"
/etc/nedshell/nedshell.env
CONFEOF

  cat << 'POSTINST' > "${pkg_root}/DEBIAN/postinst"
#!/bin/sh
set -e

if [ "$1" = "configure" ]; then
  if ! getent group nedshell >/dev/null 2>&1; then
    addgroup --system nedshell >/dev/null
  fi
  if ! getent passwd nedshell >/dev/null 2>&1; then
    adduser --system --ingroup nedshell \
      --home /var/lib/nedshell \
      --shell /bin/bash \
      --gecos "NedShell Service" \
      nedshell >/dev/null
  fi

  if [ -d /opt/nedshell-desktop ]; then
    chmod 0755 /opt/nedshell-desktop
  fi
  if [ -f /opt/nedshell-desktop/chrome-sandbox ]; then
    chown root:root /opt/nedshell-desktop/chrome-sandbox
    chmod 4755 /opt/nedshell-desktop/chrome-sandbox
  fi
  install -d -o nedshell -g nedshell -m 0750 /var/lib/nedshell
  chown root:nedshell /etc/nedshell/nedshell.env
  chmod 0640 /etc/nedshell/nedshell.env

  if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
    systemctl daemon-reload || true
    systemctl enable nedshell.service >/dev/null 2>&1 || true
    systemctl restart nedshell.service || true
  fi
  touch --no-create /usr/share/icons/hicolor >/dev/null 2>&1 || true
  if command -v gtk-update-icon-cache >/dev/null 2>&1; then
    gtk-update-icon-cache -f -t /usr/share/icons/hicolor >/dev/null 2>&1 || true
  fi
  if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database /usr/share/applications >/dev/null 2>&1 || true
  fi
fi

exit 0
POSTINST
  chmod 0755 "${pkg_root}/DEBIAN/postinst"

  cat << 'PRERM' > "${pkg_root}/DEBIAN/prerm"
#!/bin/sh
set -e

if [ "$1" = "remove" ] && command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
  systemctl stop nedshell.service >/dev/null 2>&1 || true
  systemctl disable nedshell.service >/dev/null 2>&1 || true
fi

exit 0
PRERM
  chmod 0755 "${pkg_root}/DEBIAN/prerm"

  cat << 'POSTRM' > "${pkg_root}/DEBIAN/postrm"
#!/bin/sh
set -e

if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
  systemctl daemon-reload || true
fi

if [ "$1" = "purge" ]; then
  rm -rf /var/lib/nedshell /etc/nedshell
fi

exit 0
POSTRM
  chmod 0755 "${pkg_root}/DEBIAN/postrm"

  local out_deb="dist/${pkg_name}.deb"
  run_dpkg_deb "${stage_dir}" "${pkg_name}" "${out_deb}"
  echo "[OK] Built ${out_deb}"
}

if [ "${TARGET_ARCH}" = "all" ]; then
  build_one_arch amd64
  build_one_arch arm64
else
  build_one_arch "${TARGET_ARCH}"
fi
