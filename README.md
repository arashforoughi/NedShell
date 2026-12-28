<div align="center">
  <img src="web/public/logo.png" alt="NedShell Logo" width="128" height="128" />
  <h1> </h1>
  <p><strong>Self-Hosted Web SSH Workspace, SFTP Browser &amp; Port-Forwarding Controller</strong></p>

  <p>
    <a href="https://github.com/arashforoughi/NedShell/releases"><img src="https://img.shields.io/badge/releases-v0.9.10-6366f1?style=flat-square&logo=github" alt="GitHub Releases" /></a>
    <img src="https://img.shields.io/badge/Go-1.26-00ADD8?style=flat-square&logo=go&logoColor=white" alt="Go 1.26" />
    <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React 19" />
    <img src="https://img.shields.io/badge/TypeScript-5-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript 5" />
    <img src="https://img.shields.io/badge/Docker-Alpine_3.21-2496ED?style=flat-square&logo=docker&logoColor=white" alt="Docker" />
  </p>

  <br />

  <img src="docs/screenshot.png" alt="NedShell Workspace Screenshot" width="100%" />
</div>

<br />

**NedShell** compiles into a single static Go binary with an embedded React/TypeScript interface. Private keys and passwords are encrypted at rest inside an **Argon2id + AES-256-GCM** zero-knowledge vault while giving you unlimited tiled cluster terminals, live host telemetry, multi-cloud backup sync, auto-reconnecting port forwarding, in-browser `.cast` session replay, and reverse-proxy SSO.

---

## What's New in `v0.8.3`

- **Session-Preserving Vault Lock & Auto-Lock:** Locking NedShell manually or via idle timeout wipes decrypted keys from RAM while keeping active SSH, Localhost, VNC, RDP, SFTP, and port-forwarding sessions alive in the background until you unlock.
- **Multi-Format Session Export Modal:** Export all saved hosts or a folder-grouped selection of servers to **Excel (`.xlsx`)**, **OpenSSH Config (`~/.ssh/config`)**, **Ansible Inventory (`hosts.ini`)**, **CSV**, **JSON**, or **Markdown**.
- **About NedShell Modal & Creator Links:** Click the **NedShell** logo in the sidebar, collapsed icon rail, or Quick-Launch home screen (or press `Ctrl+K` → **About NedShell**) to view version details, architecture highlights, and creator links.
- **Expanded Terminal Font Library:** Added native macOS monospace fonts (**SF Mono**, **Menlo**, **Monaco**) alongside **IBM Plex Mono**, **Source Code Pro**, **Roboto Mono**, **Ubuntu Mono**, **Inconsolata**, **Hack**, and **MesloLGS NF** in Terminal Appearance.
- **Collapsed Rail MRU Quick-Launch:** Hover-preview recently used sessions directly from the collapsed sidebar icon rail.

### Previous Releases

- **`v0.8.0` – `v0.8.2`:** Keyboard tab cycling (`Ctrl+``) and `Alt+1..9` tab jump peek, customizable Keyboard Shortcuts panel (`Ctrl+/`), PWA desktop app install, streamlined Quick-Launch home, and collapsed sidebar MRU session rail.

- **`v0.7.0`:** Native browser `VNC` (`noVNC`) & `RDP` (`Guacamole`) sessions with `ProxyJump` support, 7 workspace/terminal themes, Quick-Launch home view, folder/tab drag-and-drop, right-click menus, and per-pane broadcast muting.
- **`v0.6.0`:** Cross-platform `Localhost` host terminal, `cssh` folder multi-open cluster grid, pinned favorites, port-forward presets with auto-reconnect, Vault SSH keypair generator + `ssh-copy-id`, and dual-pane SFTP file browser/editor.
- **`v0.1.0` – `v0.5.0`:** Live 5s host health telemetry, Command Palette (`Ctrl+K`) + RAM-only Quick Connect, Git/S3/WebDAV encrypted backup sync, `-L`/`-R`/`-D` SSH tunnels, Asciinema `.cast` recording & replay, and CIDR-restricted proxy SSO.

---

## Core Features

- **Unlimited Multi-Pane & Cluster Grid Terminals:** Run SSH, VNC, and RDP sessions in **Single**, **Columns**, **Rows**, or dynamic **Cluster Grid** (`N`-pane) layouts with draggable dividers and buffer search (`Ctrl+Shift+F`).
- **Broadcast Input:** Mirror live keystrokes and command snippets across active tiled panes with per-pane mute toggles.
- **Multi-Hop Bastion (`ProxyJump`):** Chain connections through jump hosts and bulk-import hosts, keys, and `ProxyJump` rules from `~/.ssh/config`.
- **Integrated SFTP & Snippets:** Dual-pane file browser, inline editor, and reusable `{{var}}` command snippet library.

---

## Download & Installation

All versions, native desktop installers (`.dmg`), Linux packages (`.deb` / `.rpm`), and standalone binaries are published together on the **[GitHub Releases](https://github.com/arashforoughi/NedShell/releases)** page.

### 1. Docker Compose (Prebuilt Container — Recommended)

No local build required—pulls the multi-arch image directly from GitHub Container Registry:

```bash
docker compose up -d
```

To pin a specific version instead of `:latest`, set `image: ghcr.io/arashforoughi/nedshell:v0.8.3` in `docker-compose.yml`.

### 2. Debian / Ubuntu (`.deb` Package)

Download `nedshell_0.8.3_amd64.deb` (or `arm64`) from **[GitHub Releases](https://github.com/arashforoughi/NedShell/releases)** and install:

```bash
sudo apt install ./nedshell_0.8.0_amd64.deb
```

NedShell starts automatically as a `systemd` service on `http://127.0.0.1:8080` (vault data in `/var/lib/nedshell`, config in `/etc/nedshell/nedshell.env`).

### 3. RHEL / Rocky / AlmaLinux / Fedora (`.rpm` Package)

Download `nedshell-0.8.3-1.x86_64.rpm` (or `aarch64`) from **[GitHub Releases](https://github.com/arashforoughi/NedShell/releases)** and install:

```bash
sudo dnf install ./nedshell-0.8.3-1.x86_64.rpm
```

NedShell starts automatically as a `systemd` service on `http://127.0.0.1:8080` (vault data in `/var/lib/nedshell`, config in `/etc/nedshell/nedshell.env`).

### 4. macOS Native Desktop App (`.dmg`)

Download `NedShell_0.9.10_macOS_universal.dmg` (Apple Silicon & Intel) from **[GitHub Releases](https://github.com/arashforoughi/NedShell/releases)**, drag **NedShell** into `/Applications`, and launch it directly without a browser (vault data is stored in `~/Library/Application Support/NedShell`).

For **Windows 10/11 (x64)**, download `NedShell_0.9.10_windows_amd64-installer.exe` (NSIS installer) or `NedShell_0.9.10_windows_amd64_portable.zip` (standalone `.exe` with native ConPTY local PowerShell/CMD terminal).

### 5. Standalone Binaries (Linux / macOS / Windows)

Download the archive for your OS from **[GitHub Releases](https://github.com/arashforoughi/NedShell/releases)**, extract it, and run:

```bash
./nedshell --data-dir ./data --listen 127.0.0.1:8080
```

### 6. First-Time Vault Setup & Local Dev Build

- Open `http://127.0.0.1:8080`, create your **Master Vault Password** to initialize `vault.enc`, and optionally connect a Git, S3, or WebDAV backup target in the sidebar.
- To build locally from source during development:

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build
```

---

## Configuration Reference

| Environment Variable | Default | Description |
| :--- | :--- | :--- |
| `DATA_DIR` / `NEDSHELL_DATA_DIR` | `/data` | Directory path for `vault.enc`, `sessions.json`, `known_hosts`, and `storage_config.json`. |
| `LISTEN_ADDR` / `NEDSHELL_ADDR` | `:8080` | HTTP listen address and port. |
| `APP_PASSWORD` / `NEDSHELL_AUTH_PASSWORD` | *(unset)* | Optional standalone login password when not using reverse-proxy SSO. |
| `VAULT_AUTO_LOCK_MINUTES` | `15` | Automatically lock the vault and wipe RAM keys after `N` idle minutes while preserving active sessions (`0` disables auto-lock). |
| `HOST_SSH_USER` | *(auto)* | Optional host username override for the `Localhost` terminal tab. |
| `NEDSHELL_TRUSTED_PROXIES` | *(unset)* | Comma-separated IP/CIDR ranges allowed to supply SSO headers (e.g., `127.0.0.1/32,172.16.0.0/12`). |
| `NEDSHELL_PROXY_HEADER` | *(auto)* | Custom SSO header name (`Remote-User`, `X-Forwarded-User`, `Cf-Access-Authenticated-User-Email`). |
| `NEDSHELL_PROXY_LOGOUT_URL` | *(unset)* | Optional IdP logout redirect URL when clicking **Sign Out** in proxy SSO mode. |

---

## Keyboard Shortcuts

All shortcuts below can be viewed and rebound inside the **Keyboard Shortcuts** panel (`Ctrl+/`).

| Shortcut | Context | Action |
| :--- | :--- | :--- |
| `Ctrl+`` / `Ctrl+Shift+`` | Global (Vault Unlocked) | Next / Previous open tab |
| `Alt+1..8` / `Alt+9` | Global (Vault Unlocked) | Jump to tab 1–8 / last tab (hold `Alt` to peek tab numbers) |
| `Alt+T` / `Alt+W` | Global (Vault Unlocked) | Open new `Localhost` tab / Close active tab |
| `Ctrl+K` / `Cmd+K` | Global (Vault Unlocked) | Open Fuzzy Command Palette & Quick Connect |
| `Ctrl+B` / `Cmd+B` | Global (Vault Unlocked) | Toggle Session Manager Sidebar |
| `Ctrl+/` / `Cmd+/` | Global (Vault Unlocked) | Open customizable Keyboard Shortcuts panel |
| `Ctrl+Shift+F` | Active Terminal | Search terminal scrollback buffer |
| `Space` / `Left` / `Right` | Session Replay Modal | Play/Pause or seek `.cast` recording |
| `Esc` | Modals & Drawers | Close active modal, palette, or search bar |

---

## Security Architecture

- **Argon2id + AES-256-GCM Vault (`vault.enc`):** Private keys and passwords are encrypted at rest; decrypted secrets remain in server RAM only while unlocked and are wiped on lock, inactivity timeout, or logout while active terminal, desktop, SFTP, and tunnel sessions remain shielded until unlocked.
- **TOFU Host Verification (`known_hosts`):** Remote SSH host public keys are fingerprinted with SHA-256 on first connection and verified against `/data/known_hosts` on subsequent connections.
- **RAM-Only Quick Connect:** Ephemeral sessions launched from Quick Connect are never written to disk and are cleared when the vault locks.
- **CIDR-Restricted Proxy SSO:** Identity headers (`Remote-User`, `X-Forwarded-User`, `Cf-Access-Authenticated-User-Email`) are accepted only when the direct TCP socket peer (`RemoteAddr`) matches `NEDSHELL_TRUSTED_PROXIES`.
