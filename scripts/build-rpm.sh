#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

VERSION="${1:-$(node -p "require('./web/package.json').version")}"
VERSION="${VERSION#v}"
RPM_VERSION="${VERSION//-/.}"
TARGET_ARCH="${2:-amd64}" # amd64 | x86_64 | arm64 | aarch64 | all

export GOPROXY="${GOPROXY:-https://mirror-go.runflare.com,https://goproxy.cn,direct}"

if ! command -v rpmbuild >/dev/null 2>&1 && ! command -v docker >/dev/null 2>&1; then
  echo "Error: either rpmbuild or docker is required to build .rpm packages" >&2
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

run_rpmbuild() {
  local stage_dir="$1"
  local rpm_arch="$2"
  local out_rpm="$3"

  if command -v rpmbuild >/dev/null 2>&1; then
    rpmbuild -bb \
      --define "_topdir ${stage_dir}/rpmbuild" \
      --define "_rpmdir ${stage_dir}/rpms" \
      --target "${rpm_arch}-linux" \
      "${stage_dir}/rpmbuild/SPECS/nedshell.spec"
    cp "${stage_dir}/rpms/${rpm_arch}/"*.rpm "${out_rpm}"
    return
  fi

  local base_image="${RPM_BUILDER_IMAGE:-docker.devneeds.ir/alpine:3.21}"
  local apk_mirror="${APK_MIRROR:-https://mirror.arvancloud.ir/alpine}"
  docker run --rm \
    -v "${stage_dir}:/work" \
    -v "${ROOT_DIR}/dist:/dist" \
    "${base_image}" \
    sh -c "
      set -e
      if [ -n '${apk_mirror}' ]; then
        sed -i -E 's#https?://dl-cdn.alpinelinux.org/alpine#${apk_mirror%/}#g' /etc/apk/repositories
      fi
      apk add --no-cache rpm >/dev/null
      rpmbuild -bb \
        --define '_topdir /work/rpmbuild' \
        --define '_rpmdir /work/rpms' \
        --target '${rpm_arch}-linux' \
        /work/rpmbuild/SPECS/nedshell.spec
      cp /work/rpms/${rpm_arch}/*.rpm '/dist/$(basename "${out_rpm}")'
    "
}

build_one_arch() {
  local raw_arch="$1"
  local go_arch rpm_arch
  case "$raw_arch" in
    amd64|x86_64)
      go_arch="amd64"
      rpm_arch="x86_64"
      ;;
    arm64|aarch64)
      go_arch="arm64"
      rpm_arch="aarch64"
      ;;
    *)
      echo "Unsupported architecture: ${raw_arch}" >&2
      exit 1
      ;;
  esac

  local stage_dir
  stage_dir="$(mktemp -d)"
  trap 'rm -rf "$stage_dir"' RETURN

  local payload_dir="${stage_dir}/payload"
  mkdir -p \
    "${payload_dir}/usr/bin" \
    "${payload_dir}/usr/lib/systemd/system" \
    "${payload_dir}/usr/lib/sysusers.d" \
    "${payload_dir}/etc/nedshell" \
    "${payload_dir}/usr/share/applications" \
    "${payload_dir}/usr/share/icons/hicolor/512x512/apps" \
    "${stage_dir}/rpmbuild/SPECS" \
    "${stage_dir}/rpmbuild/BUILD" \
    "${stage_dir}/rpmbuild/BUILDROOT" \
    "${stage_dir}/rpmbuild/SOURCES" \
    "${stage_dir}/rpms"

  echo "==> Compiling static Go binary for linux/${go_arch} (${rpm_arch})..."
  CGO_ENABLED=0 GOOS=linux GOARCH="${go_arch}" \
    go build -ldflags="-s -w" -o "${payload_dir}/usr/bin/nedshell" ./cmd/server
  chmod 0755 "${payload_dir}/usr/bin/nedshell"

  cat << 'ENVEOF' > "${payload_dir}/etc/nedshell/nedshell.env"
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
  chmod 0640 "${payload_dir}/etc/nedshell/nedshell.env"

  cat << 'SVCEOF' > "${payload_dir}/usr/lib/systemd/system/nedshell.service"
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
  chmod 0644 "${payload_dir}/usr/lib/systemd/system/nedshell.service"

  cat << 'SYSEOF' > "${payload_dir}/usr/lib/sysusers.d/nedshell.conf"
u nedshell - "NedShell Service" /var/lib/nedshell /sbin/nologin
SYSEOF
  chmod 0644 "${payload_dir}/usr/lib/sysusers.d/nedshell.conf"

  local icon_src=""
  if [ -f web/public/icon-512.png ]; then
    icon_src="web/public/icon-512.png"
  elif [ -f web/public/logo.png ]; then
    icon_src="web/public/logo.png"
  fi
  if [ -n "${icon_src}" ]; then
    mkdir -p "${payload_dir}/usr/share/pixmaps"
    cp "${icon_src}" "${payload_dir}/usr/share/icons/hicolor/512x512/apps/nedshell.png"
    chmod 0644 "${payload_dir}/usr/share/icons/hicolor/512x512/apps/nedshell.png"
    cp "${icon_src}" "${payload_dir}/usr/share/pixmaps/nedshell.png"
    chmod 0644 "${payload_dir}/usr/share/pixmaps/nedshell.png"
  fi

  local desktop_exec="xdg-open http://127.0.0.1:8080"
  local desktop_dir_var="DESKTOP_DIR_${go_arch}"
  local desktop_dir="${!desktop_dir_var:-}"
  local desktop_bin_var="DESKTOP_BIN_${go_arch}"
  local desktop_bin="${!desktop_bin_var:-}"
  local rpm_desktop_install=""
  local rpm_desktop_file=""
  local rpm_desktop_recommends="Recommends:     guacd"

  if [ -n "${desktop_dir}" ] && [ -d "${desktop_dir}" ]; then
    mkdir -p "${payload_dir}/opt"
    cp -a "${desktop_dir}" "${payload_dir}/opt/nedshell-desktop"
    if [ -n "${icon_src}" ]; then
      mkdir -p "${payload_dir}/opt/nedshell-desktop/resources"
      cp "${icon_src}" "${payload_dir}/opt/nedshell-desktop/resources/nedshell.png"
      chmod 0644 "${payload_dir}/opt/nedshell-desktop/resources/nedshell.png"
    fi
    chmod -R a+rX "${payload_dir}/opt/nedshell-desktop"
    chmod 0755 "${payload_dir}/opt/nedshell-desktop" "${payload_dir}/opt/nedshell-desktop/NedShell"
    cat << 'WRAPEOF' > "${payload_dir}/usr/bin/nedshell-desktop"
#!/bin/sh
export NEDSHELL_SERVER_BIN="/usr/bin/nedshell"
export CHROME_DESKTOP="nedshell.desktop"
exec /opt/nedshell-desktop/NedShell --class=nedshell "$@"
WRAPEOF
    chmod 0755 "${payload_dir}/usr/bin/nedshell-desktop"
    desktop_exec="/usr/bin/nedshell-desktop"
    rpm_desktop_install="mkdir -p %{buildroot}/opt
cp -a /work/payload/opt/nedshell-desktop %{buildroot}/opt/nedshell-desktop
chmod -R a+rX %{buildroot}/opt/nedshell-desktop
chmod 0755 %{buildroot}/opt/nedshell-desktop %{buildroot}/opt/nedshell-desktop/NedShell
install -m 0755 /work/payload/usr/bin/nedshell-desktop %{buildroot}/usr/bin/nedshell-desktop"
    rpm_desktop_file="%attr(0755,root,root) /usr/bin/nedshell-desktop
/opt/nedshell-desktop"
    rpm_desktop_recommends="Recommends:     guacd, gtk3, nss, alsa-lib, mesa-libgbm"
  elif [ -n "${desktop_bin}" ] && [ -f "${desktop_bin}" ]; then
    cp "${desktop_bin}" "${payload_dir}/usr/bin/nedshell-desktop"
    chmod 0755 "${payload_dir}/usr/bin/nedshell-desktop"
    desktop_exec="/usr/bin/nedshell-desktop"
    rpm_desktop_install="install -m 0755 /work/payload/usr/bin/nedshell-desktop %{buildroot}/usr/bin/nedshell-desktop"
    rpm_desktop_file="%attr(0755,root,root) /usr/bin/nedshell-desktop"
    rpm_desktop_recommends="Recommends:     guacd, webkit2gtk4.1"
  fi

  cat << DESKEOF > "${payload_dir}/usr/share/applications/nedshell.desktop"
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
  chmod 0644 "${payload_dir}/usr/share/applications/nedshell.desktop"

  cat << SPECEOF > "${stage_dir}/rpmbuild/SPECS/nedshell.spec"
%global debug_package %{nil}
%define _build_id_links none
%define __os_install_post %{nil}
%define __strip /bin/true
%define __objdump /bin/true

Name:           nedshell
Version:        ${RPM_VERSION}
Release:        1
Summary:        Self-hosted Web SSH, SFTP, VNC/RDP Workspace & Encrypted Vault
License:        MIT
URL:            https://github.com/arashforoughi/NedShell
Packager:       Arash Foroughi <arash@arashforoughi.com>
Requires:       ca-certificates
${rpm_desktop_recommends}
Provides:       user(nedshell)
Provides:       group(nedshell)

%description
NedShell compiles into a single static binary with an embedded web interface,
Argon2id + AES-256-GCM encrypted vault, multi-pane cluster terminals,
SFTP browser, and auto-reconnecting SSH port-forwarding controller.

%install
mkdir -p %{buildroot}/usr/bin
mkdir -p %{buildroot}/usr/lib/systemd/system
mkdir -p %{buildroot}/usr/lib/sysusers.d
mkdir -p %{buildroot}/etc/nedshell
mkdir -p %{buildroot}/usr/share/applications
mkdir -p %{buildroot}/usr/share/icons/hicolor/512x512/apps
mkdir -p %{buildroot}/usr/share/pixmaps
mkdir -p %{buildroot}/var/lib/nedshell

install -m 0755 /work/payload/usr/bin/nedshell %{buildroot}/usr/bin/nedshell
${rpm_desktop_install}
install -m 0644 /work/payload/usr/lib/systemd/system/nedshell.service %{buildroot}/usr/lib/systemd/system/nedshell.service
install -m 0644 /work/payload/usr/lib/sysusers.d/nedshell.conf %{buildroot}/usr/lib/sysusers.d/nedshell.conf
install -m 0640 /work/payload/etc/nedshell/nedshell.env %{buildroot}/etc/nedshell/nedshell.env
install -m 0644 /work/payload/usr/share/applications/nedshell.desktop %{buildroot}/usr/share/applications/nedshell.desktop
install -m 0644 /work/payload/usr/share/icons/hicolor/512x512/apps/nedshell.png %{buildroot}/usr/share/icons/hicolor/512x512/apps/nedshell.png
install -m 0644 /work/payload/usr/share/pixmaps/nedshell.png %{buildroot}/usr/share/pixmaps/nedshell.png

%pre
if command -v systemd-sysusers >/dev/null 2>&1; then
  systemd-sysusers /usr/lib/sysusers.d/nedshell.conf >/dev/null 2>&1 || true
fi
if command -v getent >/dev/null 2>&1 && command -v groupadd >/dev/null 2>&1; then
  getent group nedshell >/dev/null 2>&1 || groupadd -r nedshell || true
fi
if command -v getent >/dev/null 2>&1 && command -v useradd >/dev/null 2>&1; then
  getent passwd nedshell >/dev/null 2>&1 || useradd -r -g nedshell -d /var/lib/nedshell -s /sbin/nologin -c "NedShell Service" nedshell || true
fi

%post
if [ -d /opt/nedshell-desktop ]; then
  chmod 0755 /opt/nedshell-desktop 2>/dev/null || true
fi
if [ -f /opt/nedshell-desktop/chrome-sandbox ]; then
  chown root:root /opt/nedshell-desktop/chrome-sandbox 2>/dev/null || true
  chmod 4755 /opt/nedshell-desktop/chrome-sandbox 2>/dev/null || true
fi
install -d -o nedshell -g nedshell -m 0750 /var/lib/nedshell 2>/dev/null || mkdir -p /var/lib/nedshell
chown root:nedshell /etc/nedshell/nedshell.env 2>/dev/null || true
chmod 0640 /etc/nedshell/nedshell.env 2>/dev/null || true
if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
  systemctl daemon-reload >/dev/null 2>&1 || true
  if [ "\$1" -eq 1 ]; then
    systemctl enable nedshell.service >/dev/null 2>&1 || true
    systemctl start nedshell.service >/dev/null 2>&1 || true
  else
    systemctl try-restart nedshell.service >/dev/null 2>&1 || true
  fi
fi
touch --no-create /usr/share/icons/hicolor >/dev/null 2>&1 || true
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -f -t /usr/share/icons/hicolor >/dev/null 2>&1 || true
fi
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database /usr/share/applications >/dev/null 2>&1 || true
fi

%preun
if [ "\$1" -eq 0 ] && command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
  systemctl stop nedshell.service >/dev/null 2>&1 || true
  systemctl disable nedshell.service >/dev/null 2>&1 || true
fi

%postun
if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
  systemctl daemon-reload >/dev/null 2>&1 || true
fi
touch --no-create /usr/share/icons/hicolor >/dev/null 2>&1 || true
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -f -t /usr/share/icons/hicolor >/dev/null 2>&1 || true
fi
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database /usr/share/applications >/dev/null 2>&1 || true
fi

%files
%defattr(-,root,root,-)
%attr(0755,root,root) /usr/bin/nedshell
${rpm_desktop_file}
%attr(0644,root,root) /usr/lib/systemd/system/nedshell.service
%attr(0644,root,root) /usr/lib/sysusers.d/nedshell.conf
%config(noreplace) %attr(0640,root,nedshell) /etc/nedshell/nedshell.env
%attr(0644,root,root) /usr/share/applications/nedshell.desktop
%attr(0644,root,root) /usr/share/icons/hicolor/512x512/apps/nedshell.png
%attr(0644,root,root) /usr/share/pixmaps/nedshell.png
%dir %attr(0750,nedshell,nedshell) /var/lib/nedshell
SPECEOF

  if command -v rpmbuild >/dev/null 2>&1; then
    sed -i.bak "s|/work/payload|${payload_dir}|g" "${stage_dir}/rpmbuild/SPECS/nedshell.spec"
    rm -f "${stage_dir}/rpmbuild/SPECS/nedshell.spec.bak"
  fi

  local out_rpm="dist/nedshell-${RPM_VERSION}-1.${rpm_arch}.rpm"
  run_rpmbuild "${stage_dir}" "${rpm_arch}" "${out_rpm}"
  echo "[OK] Built ${out_rpm}"
}

if [ "${TARGET_ARCH}" = "all" ]; then
  build_one_arch amd64
  build_one_arch arm64
else
  build_one_arch "${TARGET_ARCH}"
fi
