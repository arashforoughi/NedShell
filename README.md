```markdown
# NedShell

[![Version](https://img.shields.io/badge/version-v0.4.0-6366f1?style=flat-square)](https://github.com/arashforoughi/NedShell/releases/tag/v0.4.0)
[![Go](https://img.shields.io/badge/Go-1.26-00ADD8?style=flat-square&logo=go&logoColor=white)](https://go.dev/)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Docker](https://img.shields.io/badge/Docker-Multi--Stage_Alpine-2496ED?style=flat-square&logo=docker&logoColor=white)](https://www.docker.com/)

**NedShell** is a self-hosted, web-based SSH workspace, SFTP file manager, and port-forwarding controller engineered for infrastructure teams and DevOps workflows. Compiled into a single static Go binary with an embedded React/TypeScript interface, NedShell protects private keys and credentials inside an **Argon2id + AES-256-GCM** zero-knowledge vault while delivering multi-pane terminals, live host telemetry, multi-cloud backup sync, reverse tunneling, in-browser session replay, and reverse-proxy SSO.

---

## Table of Contents

- [Key Features](#key-features)
- [System Architecture](#system-architecture)
- [Quick Start (Docker Compose)](#quick-start-docker-compose)
- [Building from Source](#building-from-source)
- [Storage & Remote Sync Backends](#storage--remote-sync-backends)
- [Reverse Proxy & SSO Integration](#reverse-proxy--sso-integration)
- [Configuration Reference](#configuration-reference)
- [Keyboard Shortcuts](#keyboard-shortcuts)
- [Security Model](#security-model)
- [Project Structure](#project-structure)

---

## Key Features

### Multi-Pane SSH Workspace & Terminal Engine
- **Flexible Split Layouts:** Run multiple interactive SSH sessions in **Single**, **Columns** (side-by-side), **Rows** (stacked), or **2×2 Grid** layouts with draggable splitters and double-click reset.
- **Broadcast Input Mode:** Mirror keystrokes and command snippets across all open SSH tabs simultaneously for multi-node administration.
- **Multi-Hop Bastion (`ProxyJump`):** Chain connections natively through one or more jump hosts, or bulk-import hosts, `IdentityFile` keys, and `ProxyJump` topologies directly from an OpenSSH `~/.ssh/config` file.
- **Terminal Themes & Buffer Search:** Switch between **Deep Slate**, **Tokyo Night**, **Dracula**, **Nord**, and **Gruvbox** themes with customizable fonts and cursors, and search live terminal scrollback buffers via `Ctrl+Shift+F`.
- **Integrated SFTP & Snippet Library:** Browse directories, upload files, and download artifacts over SFTP alongside a reusable command snippet drawer with one-click execution.

### Command Palette, Quick Connect & Telemetry
- **Fuzzy Command Palette (`Ctrl+K` / `Cmd+K`):** Launch saved servers, execute snippets, toggle tunnels, switch split layouts, trigger sync, or open replay tools without leaving the keyboard.
- **Ephemeral Quick Connect:** Open ad-hoc SSH connections (`user@host:port`) that live strictly in server RAM and leave zero trace in `sessions.json` or `vault.enc`.
- **Live Host Health Telemetry:** Lightweight 5-second footer bar polling remote CPU load, memory usage, `/` filesystem utilization, and system uptime (toggleable per workspace).

### Port Forwarding (`-L` / `-R` / `-D`) & Auto-Start Tunnels
- **Three Forwarding Modes:**
  - **Local (`-L`):** Bind a local port on the NedShell host and forward traffic through the SSH tunnel (including multi-hop chains) to an internal target.
  - **Remote (`-R`):** Open a listening TCP port on the remote SSH server and tunnel incoming connections back to a local service.
  - **Dynamic SOCKS5 (`-D`):** Expose a local RFC 1928 SOCKS5 proxy routed through the target SSH host.
- **Keepalives & Auto-Start:** Background tunnels send `keepalive@openssh.com` probes every 30 seconds to prevent NAT/firewall timeouts and can be flagged to start automatically as soon as the vault unlocks.

### Session Recording & Built-In `.cast` Replay
- **Zero-Overhead In-Memory Capture:** Record any terminal tab on demand and export either standard **Asciinema v2 (`.cast`)** NDJSON files or ANSI-stripped **plain-text (`.log`)** transcripts.
- **Built-In `asciinema-player` Modal:** Replay captured sessions immediately inside NedShell—or drag and drop `.cast` files from disk—with playback speed controls (`0.5x`–`4x`), idle-time compression (`Off`, `1s`, `2s`, `5s`), and pause-to-copy text selection.

### Multi-Backend Encrypted Sync & Proxy SSO
- **UI-Configurable Storage Backends:** Back up and synchronize `vault.enc` and `sessions.json` across **Local Volume**, **Git** (GitHub/GitLab/Gitea), **S3-Compatible Object Storage** (AWS S3, Hetzner Object Storage, MinIO), or **WebDAV** with live connection testing and manual Push/Pull controls.
- **Trusted Proxy Header Auth (SSO):** Integrate with **Authentik**, **Authelia**, **Cloudflare Access**, or **Nginx/Envoy** `auth_request` proxies using CIDR-restricted identity headers while retaining master-password decryption for `vault.enc`.

---

## System Architecture

```mermaid
flowchart LR
    subgraph Client["Browser Workspace (React 19 + TypeScript)"]
        UI["xterm.js Split Panes<br/>Command Palette (Ctrl+K)<br/>SFTP & Tunnel Drawers"]
        Player["Session Recorder &<br/>asciinema-player Modal"]
    end

    subgraph Proxy["Optional Reverse Proxy / IdP"]
        SSO["Authentik / Authelia /<br/>Cloudflare Access / Nginx"]
    end

    subgraph Server["NedShell Single Binary (Go 1.26)"]
        Auth["ProxyAuth (CIDR Check)<br/>& Session Middleware"]
        Vault["Zero-Knowledge Vault<br/>Argon2id + AES-256-GCM<br/>(RAM-Only Decrypted Keys)"]
        SSH["SSH / SFTP / ProxyJump<br/>& -L / -R / -D Tunnel Engine"]
        Sync["Storage Sync Manager"]
    end

    subgraph Targets["Infrastructure & Storage"]
        Hosts["Target SSH Servers<br/>& Bastion Hops"]
        RemoteStore["Git Repo / S3 Bucket /<br/>WebDAV / Local /data"]
    end

    UI <-->|"HTTP / WebSocket"| SSO
    SSO -->|"Remote-User Header<br/>(Trusted CIDR)"| Auth
    UI <-->|"Direct HTTP / WS"| Auth
    Auth --> Vault
    Auth --> SSH
    Auth --> Sync
    SSH <-->|"SSHv2 + Keepalives"| Hosts
    Sync <-->|"Encrypted vault.enc<br/>& sessions.json"| RemoteStore
```

---

## Quick Start (Docker Compose)

1. **Create or review `docker-compose.yml`:**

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
         # Optional: require application password when not behind an SSO proxy
         # NEDSHELL_AUTH_PASSWORD: "change-me-strong-password"
         # Optional: lock vault automatically after N minutes of inactivity (0 = disabled)
         NEDSHELL_AUTO_LOCK_MINUTES: "15"
         # Optional: SSO via trusted reverse proxy (Authentik / Authelia / Cloudflare Access)
         # NEDSHELL_TRUSTED_PROXIES: "127.0.0.1/32,172.16.0.0/12"
         # NEDSHELL_PROXY_HEADER: "Remote-User"
         # NEDSHELL_PROXY_LOGOUT_URL: ""
   ```

2. **Build and launch NedShell:**

   ```bash
   docker compose up -d --build
   ```

3. **Initialize your workspace:**
   - Open `http://127.0.0.1:8080` in your browser.
   - Set your **Master Vault Password** to initialize `/data/vault.enc`.
   - Click **New Server** (or **Import** for `~/.ssh/config`) to add your SSH hosts.

---

## Building from Source

Requires **Go 1.26+** and **Node.js 22+**.

```bash
# 1. Build the React/TypeScript frontend
cd web
npm ci
npm run build
cd ..

# 2. Embed frontend assets and compile static Go binary
mkdir -p cmd/server/dist
cp -r web/dist/* cmd/server/dist/
CGO_ENABLED=0 go build -ldflags="-s -w" -o nedshell ./cmd/server

# 3. Run the server
./nedshell -data /var/lib/nedshell -addr :8080
```

---

## Storage & Remote Sync Backends

Click the **Configure Vault & Sessions Storage** icon in the sidebar toolbar to select where `vault.enc` and `sessions.json` are stored and synchronized:

| Backend | Required Fields | Notes |
| :--- | :--- | :--- |
| **Local Volume** | `/data` volume mount | Default mode; persists encrypted vault and metadata locally without external network calls. |
| **Git Repository** | HTTPS Repo URL, Branch, Personal Access Token (`PAT`) | Compatible with GitHub, GitLab, and Gitea. Stores encrypted `vault.enc` safely in private repositories. |
| **S3 Object Storage** | Endpoint URL, Bucket, Region, Prefix, Access Key, Secret Key | Works with AWS S3, Hetzner Object Storage, Cloudflare R2, and self-hosted MinIO. |
| **WebDAV** | Folder URL, Username, Password / App Token | Works with Nextcloud, ownCloud, or Google Drive exposed via `rclone serve webdav`. |

Use **Test Connection** to validate credentials before saving, **Save & Push Now** to seed a new remote target immediately, and the sidebar **Pull** / **Push** icons to sync across workstations.

---

## Reverse Proxy & SSO Integration

NedShell supports passwordless login behind an authenticating reverse proxy (such as **Authentik**, **Authelia**, **Cloudflare Access**, or **Nginx `auth_request`**) while keeping `vault.enc` protected by your master password.

### Security Guarantee
Identity headers (`Remote-User`, `X-Forwarded-User`, `Cf-Access-Authenticated-User-Email`) are **ignored** unless:
1. `NEDSHELL_TRUSTED_PROXIES` is explicitly configured, **and**
2. The direct TCP socket peer (`http.Request.RemoteAddr`) falls within one of those CIDR ranges.

Spoofed headers sent from untrusted clients are rejected.

### Example: Nginx + Authentik / Authelia (`auth_request`)

```nginx
server {
    listen 443 ssl http2;
    server_name ssh.example.com;

    location / {
        auth_request /outpost.goauthentik.io/auth/nginx;
        auth_request_set $auth_user $upstream_http_x_authentik_username;

        proxy_pass [http://127.0.0.1:8080](http://127.0.0.1:8080);
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header Remote-User $auth_user;
    }
}
```

Set the corresponding container environment variables in `docker-compose.yml`:

```yaml
environment:
  NEDSHELL_TRUSTED_PROXIES: "127.0.0.1/32,172.16.0.0/12"
  NEDSHELL_PROXY_HEADER: "Remote-User"
  NEDSHELL_PROXY_LOGOUT_URL: "[https://auth.example.com/if/flow/default-invalidation-flow/](https://auth.example.com/if/flow/default-invalidation-flow/)"
```

---

## Configuration Reference

| Environment Variable | Default | Description |
| :--- | :--- | :--- |
| `NEDSHELL_DATA_DIR` | `/data` | Directory path for `vault.enc`, `sessions.json`, `known_hosts`, and `storage_config.json`. |
| `NEDSHELL_ADDR` | `:8080` | HTTP listen address and port. |
| `NEDSHELL_AUTH_PASSWORD` | *(unset)* | Optional standalone login password when not using reverse-proxy SSO. |
| `NEDSHELL_AUTO_LOCK_MINUTES` | `0` | Automatically lock the vault and wipe RAM keys after `N` idle minutes (`0` disables auto-lock). |
| `NEDSHELL_TRUSTED_PROXIES` | *(unset)* | Comma-separated IP/CIDR ranges allowed to supply SSO headers (e.g., `127.0.0.1/32,10.0.0.0/8`). |
| `NEDSHELL_PROXY_HEADER` | *(auto)* | Specific header to read authenticated username from. Defaults to checking `Remote-User`, `X-Forwarded-User`, and `Cf-Access-Authenticated-User-Email`. |
| `NEDSHELL_PROXY_LOGOUT_URL` | *(unset)* | Optional IdP logout URL navigated to when clicking **Sign Out** in proxy SSO mode. |

---

## Keyboard Shortcuts

| Shortcut | Context | Action |
| :--- | :--- | :--- |
| `Ctrl+K` / `Cmd+K` | Global (Vault Unlocked) | Open Fuzzy Command Palette & Quick Connect |
| `Ctrl+Shift+F` | Active Terminal | Search terminal scrollback buffer |
| `Space` | Session Replay Modal | Play / Pause `.cast` playback (select text while paused) |
| `Left` / `Right` | Session Replay Modal | Seek backward / forward in `.cast` timeline |
| `Esc` | Modals & Drawers | Close active modal, palette, or search bar |

---

## Security Model

- **Zero-Knowledge Encryption (`vault.enc`):** SSH private keys and passwords are encrypted on disk using **AES-256-GCM** with a 256-bit key derived from your master password via **Argon2id**. Plaintext secrets exist strictly in volatile server memory while the vault is unlocked and are zeroed upon locking, inactivity timeout, or logout.
- **Trust-On-First-Use (`known_hosts`):** Remote SSH host public keys are fingerprinted with SHA-256 and persisted in `/data/known_hosts` on first connection; subsequent connections fail closed if a host key changes unexpectedly.
- **RAM-Only Quick Connect:** Ad-hoc sessions launched from Quick Connect are never serialized to disk and are purged automatically when the vault locks.
- **Strict Proxy CIDR Enforcement:** Reverse-proxy identity headers are evaluated against `net.Request.RemoteAddr` rather than spoofable `X-Forwarded-For` chains.

---

## Project Structure

```text
NedShell/
├── cmd/server/
│   └── main.go                     # HTTP/WebSocket server, API routes & embedded UI entrypoint
├── internal/
│   ├── auth/
│   │   └── proxy.go                # CIDR-validated Trusted Proxy Header SSO authenticator
│   ├── model/                      # Session, Credential, Snippet, Tunnel & Vault data models
│   ├── ssh/
│   │   ├── client.go               # Multi-hop ProxyJump dialer, PTY terminal & TOFU known_hosts
│   │   ├── sftp.go                 # SFTP directory listing, upload & download handlers
│   │   ├── stats.go                # Lightweight 5-second remote host health collector
│   │   └── tunnel.go               # Local (-L), Remote (-R) & SOCKS5 (-D) tunnel runtime
│   ├── sync/                       # Generic Local, Git, S3 & WebDAV storage/sync manager
│   └── vault/
│       ├── ephemeral.go            # RAM-only Quick Connect session store
│       └── store.go                # Argon2id + AES-256-GCM encrypted vault persistence
├── web/
│   └── src/
│       ├── components/
│       │   ├── CommandPaletteModal.tsx
│       │   ├── QuickConnectModal.tsx
│       │   ├── SessionReplayModal.tsx
│       │   ├── SftpDrawer.tsx
│       │   ├── SnippetsDrawer.tsx
│       │   ├── StorageSettingsModal.tsx
│       │   ├── TerminalTab.tsx
│       │   └── TunnelsDrawer.tsx
│       ├── sessionRecorder.ts      # Asciinema v2 (.cast) & plain-text (.log) recorder
│       └── App.tsx                 # Workspace layout, split panes & toolbar state
├── Dockerfile                      # Multi-stage Node 22 + Go 1.26 + Alpine 3.21 build
└── docker-compose.yml              # Production container & volume configuration
```

```

