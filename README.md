<div align="center">
  <img src="docs/logo.png" alt="NedShell Logo" width="25%" />
  <h1> </h1>
  <p><strong>Self-Hosted Web SSH Workspace, SFTP Browser &amp; Port-Forwarding Controller</strong></p>

  <p>
    <a href="https://github.com/arashforoughi/NedShell/releases/tag/v0.7.0"><img src="https://img.shields.io/badge/version-v0.7.0-6366f1?style=flat-square" alt="Version v0.7.0" /></a>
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

## What's New in `v0.7.0`

- **Multi-Protocol Remote Desktop (`VNC` & `RDP`):** Launch native browser-based VNC (`noVNC`) and Windows/Linux RDP (`Guacamole` + embedded `guacd`) sessions alongside SSH—complete with SSH `ProxyJump` bastion tunneling, floating remote action pills (`Ctrl+Alt+Del`, clipboard sync, viewport scaling, and fullscreen mode), and multi-pane tiling.
- **Full Workspace & Terminal Themes:** Switch between 7 coordinated workspace and terminal themes (**Midnight Slate**, **Obsidian OLED**, **Tokyo Night**, **Dracula**, **Nordic Frost**, **Gruvbox Dark**, and **Daylight Light**) with optional independent terminal color presets.
- **Quick-Launch Workspace Home:** Zero-tab launchpad featuring **Recent Connections**, **Pinned Favorites**, color-coded **Folder Cards** (`Connect All` in tiled broadcast mode), and one-click `Localhost`, `Quick Connect`, and Command Palette (`Ctrl+K`) actions.
- **Streamlined Right-Click Menus & Folder Drag-and-Drop:** Color-coded collapsible sidebar folders with drag-and-drop folder and server reordering, right-click context menus across folders, servers, and open tabs (`Duplicate`, `Open SFTP`, `Mute/Unmute Broadcast`, `Reconnect`), Copy-on-Select + Right-Click Paste in terminals, and per-pane **Live / Muted** broadcast isolation.

### Previous Releases (`v0.6.0`)

- **Cross-Platform `Localhost` Host Terminal:** Open a `Localhost` tab with zero SSH configuration—automatically routing to your native workstation shell across Linux, macOS, and Windows Docker Desktop/VM runtimes with `UID >= 1000` user detection.
- **`cssh` Cluster Multi-Open & Unlimited Grid Tiling:** Click **Open All** on any folder (or multi-select servers across folders) to launch all sessions simultaneously in an auto-balanced `cols × rows` interactive terminal grid with **Broadcast** keystroke mirroring.
- **Pinned Favorite Servers & Fixed-Height Session Cards:** Pin frequently accessed hosts to a top-level **Favorites** section and manage sessions cleanly via a fixed-height 3-dot menu (`Pin/Unpin`, `Edit`, `Duplicate`, `Delete`).
- **Quick Port-Forward Service Presets & Auto-Reconnect:** One-click presets for **PostgreSQL (`5432`)**, **Kubernetes API (`6443`)**, **Redis (`6379`)**, **MySQL (`3306`)**, **Grafana (`3000`)**, and **SOCKS5 (`1080`)**, complete with exponential-backoff automatic reconnection and live `conn` / `↑TX ↓RX` traffic counters.
- **Vault SSH Keypair Generator & One-Click `ssh-copy-id`:** Generate `Ed25519` or `RSA-4096` keypairs inside the encrypted Vault, copy `.pub` keys in one click, and deploy public keys directly to remote `~/.ssh/authorized_keys`.
- **Host File Browser, Inline Editor & Dual-Pane Commander:** Browse, edit, `chmod`, and drag-and-drop files directly between your local workstation and any remote SSH server.

### Previous Highlights

- **Live Host Health Telemetry:** Lightweight 5-second footer bar polling remote CPU load, RAM, `/` filesystem usage, and system uptime (toggleable from the top bar or Command Palette).
- **Command Palette (`Ctrl+K`) & Quick Connect:** Fuzzy launcher for servers, snippets, tunnels, and split layouts, plus RAM-only ephemeral SSH sessions that leave zero trace on disk.
- **UI-Configurable Storage & Sync:** Back up and synchronize encrypted `vault.enc` and `sessions.json` across **Local Volume**, **Git** (GitHub / GitLab / Gitea), **S3-Compatible Object Storage** (AWS S3 / Hetzner / MinIO), or **WebDAV** with live connection testing and one-click Push/Pull.
- **Local (`-L`), Remote (`-R`) & SOCKS5 (`-D`) Tunnels:** Manage forward and reverse tunnels with SSH keepalives and automatic startup upon vault unlock.
- **Session Recording & Built-In `.cast` Replay:** Capture terminal output in memory and export **Asciinema v2 (`.cast`)** recordings or ANSI-stripped **plain-text (`.log`)** transcripts, or replay `.cast` files directly inside NedShell with speed (`0.5x`–`4x`) and idle-time compression controls.
- **Trusted Proxy Header Auth (SSO):** Place NedShell behind **Authentik**, **Authelia**, **Cloudflare Access**, or **Nginx / Envoy** using CIDR-restricted identity headers while keeping `vault.enc` protected by your master password.

---

## Core Features

- **Unlimited Multi-Pane & Cluster Grid Terminals:** Run SSH sessions in **Single**, **Columns**, **Rows**, or dynamic **Cluster Grid** (`N`-pane) layouts with draggable dividers, terminal buffer search (`Ctrl+Shift+F`), and 5 built-in themes (`Deep Slate`, `Tokyo Night`, `Dracula`, `Nord`, `Gruvbox`).
- **Broadcast Input:** Mirror live keystrokes (`sudo`, `vim`, `Ctrl+C`, tab-completion) and command snippets across all active tiled panes simultaneously.
- **Multi-Hop Bastion (`ProxyJump`):** Chain connections through one or more jump hosts and bulk-import hosts, keys, and `ProxyJump` rules directly from `~/.ssh/config`.
- **Integrated SFTP & Snippets:** Browse directories, upload files, and download artifacts over SFTP alongside a reusable `{{var}}` command snippet library.

---

## Quick Start (Docker Compose)

1. **Start NedShell:**

   ```bash
   docker compose up -d --build
   ```

2. **Initialize your vault:**
   - Open `http://127.0.0.1:8080` in your browser.
   - Create your **Master Vault Password** to initialize `/data/vault.enc`.
   - Click **New Server** (or **Import** for `~/.ssh/config`) to add your hosts, and click the **Configure Vault & Sessions Storage** icon in the sidebar toolbar to connect a Git, S3, or WebDAV backup target.

### Example `docker-compose.yml`

```yaml
services:
  nedshell:
    build: .
    container_name: nedshell
    restart: unless-stopped
    ports:
      - "127.0.0.1:8080:8080"
    volumes:
      - ./data:/data
    environment:
      # Optional: require login password when not behind an SSO reverse proxy
      # NEDSHELL_AUTH_PASSWORD: "change-me-strong-password"
      # Optional: lock vault automatically after N minutes of inactivity (0 = disabled)
      NEDSHELL_AUTO_LOCK_MINUTES: "15"
      # Optional: SSO via trusted reverse proxy (Authentik / Authelia / Cloudflare Access)
      # NEDSHELL_TRUSTED_PROXIES: "127.0.0.1/32,172.16.0.0/12"
      # NEDSHELL_PROXY_HEADER: "Remote-User"
      # NEDSHELL_PROXY_LOGOUT_URL: ""
```

---

## Configuration Reference

| Environment Variable | Default | Description |
| :--- | :--- | :--- |
| `NEDSHELL_DATA_DIR` | `/data` | Directory path for `vault.enc`, `sessions.json`, `known_hosts`, and `storage_config.json`. |
| `NEDSHELL_ADDR` | `:8080` | HTTP listen address and port. |
| `NEDSHELL_AUTH_PASSWORD` | *(unset)* | Optional standalone login password when not using reverse-proxy SSO. |
| `NEDSHELL_AUTO_LOCK_MINUTES` | `0` | Automatically lock the vault and wipe RAM keys after `N` idle minutes (`0` disables auto-lock). |
| `NEDSHELL_TRUSTED_PROXIES` | *(unset)* | Comma-separated IP/CIDR ranges allowed to supply SSO headers (e.g., `127.0.0.1/32,172.16.0.0/12`). |
| `NEDSHELL_PROXY_HEADER` | *(auto)* | Custom SSO header name. Defaults to checking `Remote-User`, `X-Forwarded-User`, and `Cf-Access-Authenticated-User-Email`. |
| `NEDSHELL_PROXY_LOGOUT_URL` | *(unset)* | Optional IdP logout redirect URL navigated to when clicking **Sign Out** in proxy SSO mode. |

---

## Keyboard Shortcuts

| Shortcut | Context | Action |
| :--- | :--- | :--- |
| `Ctrl+K` / `Cmd+K` | Global (Vault Unlocked) | Open Fuzzy Command Palette & Quick Connect |
| `Ctrl+B` / `Cmd+B` | Global (Vault Unlocked) | Toggle Session Manager Sidebar |
| `Ctrl+Shift+F` | Active Terminal | Search terminal scrollback buffer |
| `Space` | Session Replay Modal | Play / Pause `.cast` recording (text is selectable while paused) |
| `Left` / `Right` | Session Replay Modal | Seek backward / forward in `.cast` timeline |
| `Esc` | Modals & Drawers | Close active modal, palette, or search bar |

---

## Security Architecture

- **Argon2id + AES-256-GCM Vault (`vault.enc`):** Private keys and passwords are encrypted at rest; decrypted secrets remain in server RAM only while unlocked and are wiped on lock, inactivity timeout, or logout.
- **TOFU Host Verification (`known_hosts`):** Remote SSH host public keys are fingerprinted with SHA-256 on first connection and verified against `/data/known_hosts` on subsequent connections.
- **RAM-Only Quick Connect:** Ephemeral sessions launched from Quick Connect are never written to disk and are cleared when the vault locks.
- **CIDR-Restricted Proxy SSO:** Identity headers (`Remote-User`, `X-Forwarded-User`, `Cf-Access-Authenticated-User-Email`) are accepted only when the direct TCP socket peer (`RemoteAddr`) matches `NEDSHELL_TRUSTED_PROXIES`.
