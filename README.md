
<div align="center">
  <img src="docs/logo.png" alt="NedShell Logo" width="180" />
  <h1>NedShell</h1>
  <p><strong>Self-Hosted Web SSH Workspace, Multi-Hop Jump Manager, Tunnel Proxy & Encrypted Vault</strong></p>

  <p>
    <img src="https://img.shields.io/badge/Go-1.26+-00ADD8?style=flat-square&logo=go&logoColor=white" alt="Go Version" />
    <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React" />
    <img src="https://img.shields.io/badge/Terminal-xterm.js-0F172A?style=flat-square" alt="xterm.js" />
    <img src="https://img.shields.io/badge/Docker-amd64%20%7C%20arm64-2496ED?style=flat-square&logo=docker&logoColor=white" alt="Docker" />
    <img src="https://img.shields.io/badge/License-MIT-10B981?style=flat-square" alt="License" />
  </p>
</div>

---

**NedShell** brings a Tabby and MobaXterm-inspired SSH workspace into a self-hosted web application. Compiled into a single Go binary with an embedded React frontend, it runs inside a ~25 MB container image with no external database, system `git` binary, or `ssh-agent` required.

<div align="center">
  <img src="docs/screenshot.png" alt="NedShell Workspace Screenshot" width="100%" />
</div>

---

## Key Features

* **Multi-Tab Browser Terminal:** Full PTY emulation powered by `@xterm/xterm` over binary WebSocket frames with automatic window resizing (`SIGWINCH`), periodic `keepalive@openssh.com` probes, and one-click tab reconnect.
* **In-Memory Multi-Hop `ProxyJump`:** Chain `0..N` bastion jump servers per session. NedShell dials nested TCP channels directly inside Go's SSH client—no `netcat` (`nc`) or agent forwarding required on intermediate bastion hosts.
* **Local (`-L`) & SOCKS5 (`-D`) Port Forwarding:** Spin up local TCP port forwards or RFC 1928 SOCKS5 dynamic proxies (with remote DNS resolution) over any single-hop or multi-hop bastion session, complete with live connection and byte counters.
* **Encrypted Credential Vault:** Stores SSH private keys (with optional passphrases) and passwords encrypted with **Argon2id** + **AES-256-GCM**. Secrets remain decrypted in RAM only while unlocked and wipe automatically on idle timeout.
* **MobaXterm-Style SFTP Drawer:** Connection-pooled SFTP file browser over active SSH tunnels with directory navigation, file downloads, and uploads.
* **OpenSSH `~/.ssh/config` Importer:** Paste or upload an OpenSSH config file to parse hosts, `IdentityFile` mappings, and multi-hop `ProxyJump` chains in one step.
* **Command Snippets & Broadcast Input:** Store reusable command snippets and toggle Broadcast mode to mirror keystrokes across all open SSH tabs simultaneously.
* **Trust-On-First-Use (`known_hosts`) Verification:** Records SHA-256 host key fingerprints on initial connection, validates every hop in a jump chain, blocks mismatched keys, and lets you revoke rebuilt servers from the UI.
* **Private GitHub Cloud Sync:** Uses an embedded pure-Go Git client (`go-git`) to pull and push `sessions.json`, `vault.enc`, and `known_hosts.json` to a private GitHub repository.

---

## Architecture

```mermaid
flowchart TB
    subgraph Browser["Web Browser (Client)"]
        UI["React + Tailwind Workspace"]
        XTerm["@xterm/xterm Tabs + Broadcast"]
        Drawers["SFTP | Snippets | Tunnels Drawers"]
    end

    subgraph Container["NedShell Container (Single Go Binary)"]
        Auth["Optional Login Gate & Origin Check"]
        Vault["In-Memory Vault<br/>(Argon2id + AES-256-GCM)"]
        TOFU["TOFU Host Verifier<br/>(known_hosts.json)"]
        Dialer["Multi-Hop SSH Dialer"]
        Bridge["WS-to-PTY Stream Bridge"]
        SFTPMgr["Pooled SFTP Manager"]
        TunMgr["Local (-L) & SOCKS5 (-D) Manager"]
        GitSync["Pure-Go Git Syncer<br/>(go-git)"]
    end

    subgraph Persistence["Local Persistence & Cloud Sync"]
        Volume[("Local /data Volume<br/>sessions.json | vault.enc | known_hosts.json")]
        GitHub[("Private GitHub Repo<br/>(NedShell-Sync)")]
    end

    subgraph Infra["Target Infrastructure"]
        Bastion["Jump Host / Bastion<br/>(Hop 1..N)"]
        Target["Target Linux / Unix Server"]
    end

    UI --> Auth
    XTerm <-->|"Binary PTY + JSON Resize (WS)"| Bridge
    Drawers <-->|"REST Control & Transfers"| Auth

    Auth --> Vault
    Auth --> SFTPMgr
    Auth --> TunMgr
    Bridge --> Dialer
    SFTPMgr --> Dialer
    TunMgr --> Dialer

    Dialer -->|"Lookup Decrypted Keys"| Vault
    Dialer -->|"Verify SHA-256 Fingerprint"| TOFU
    Dialer -->|"TCP Tunnel"| Bastion
    Bastion -->|"Nested SSH Channel"| Target

    Vault <--> Volume
    TOFU <--> Volume
    GitSync <--> Volume
    GitSync <-->|"HTTPS + PAT Push/Pull"| GitHub

```

---

## Quick Start (Docker Compose)

### 1. Create a `docker-compose.yml`

Use the prebuilt multi-arch image (`linux/amd64` and `linux/arm64`) from GitHub Container Registry, or build locally from source:

```yaml
services:
  nedshell:
    image: ghcr.io/arashforoughi/nedshell:latest
    # build: . # Uncomment to build locally from source
    container_name: nedshell
    ports:
      - "127.0.0.1:8080:8080"
      - "127.0.0.1:10000-10019:10000-10019" # Local (-L) & SOCKS5 (-D) tunnel range
    volumes:
      - ./data:/data
    environment:
      # Optional: Sync sessions, encrypted vault, and known_hosts to a private GitHub repo
      - GITHUB_SYNC_REPO=[https://github.com/YOUR_USERNAME/NedShell-Sync.git](https://github.com/YOUR_USERNAME/NedShell-Sync.git)
      - GITHUB_SYNC_TOKEN=${GITHUB_SYNC_TOKEN}
      # Optional: Auto-lock vault after N minutes of inactivity
      - VAULT_AUTO_LOCK_MINUTES=30
      # Optional: Built-in login screen & reverse-proxy origin allowlist
      # - NEDSHELL_AUTH_USER=admin
      # - NEDSHELL_AUTH_PASS=change-me-strong-password
      # - ALLOWED_ORIGINS=[https://ssh.example.com](https://ssh.example.com)
    restart: unless-stopped

```

### 2. Start NedShell

```bash
docker compose up -d
```

Open **`http://127.0.0.1:8080`** in your browser, set a Master Password to initialize `vault.enc`, add your SSH keys or passwords in the Vault modal (or click **Import** to load `~/.ssh/config`), and connect to your servers.

---

## Security & Encryption Design

1. **Master Password Derivation:** On unlock, NedShell derives a 256-bit key in RAM using **Argon2id** (`time=3`, `memory=64 MB`, `threads=4`) with a random 16-byte salt. The Master Password is never written to disk or committed to Git.
2. **Authenticated Encryption (`vault.enc`):** Every credential is serialized and sealed with **AES-256-GCM** using a fresh 12-byte nonce on every write:
```text
[ 16-byte random salt ][ 12-byte random nonce ][ AES-256-GCM ciphertext + auth tag ]
```

3. **Clean Repository Separation:**
* `sessions.json` — Non-sensitive session metadata, folder tree, command snippets, and tunnel rules.
* `vault.enc` — Encrypted credential store.
* `known_hosts.json` — Trusted server public keys and SHA-256 fingerprints.

---

## Configuration Reference

| Variable / Flag | Default | Description |
| --- | --- | --- |
| `GITHUB_SYNC_REPO` | *(empty)* | HTTPS URL of your private GitHub sync repository. Leave unset for local-only mode. |
| `GITHUB_SYNC_TOKEN` | *(empty)* | Fine-grained GitHub PAT with `Contents: Read and write` scoped to `NedShell-Sync`. |
| `VAULT_AUTO_LOCK_MINUTES` | `0` *(disabled)* | Automatically wipes decrypted keys from memory and closes active SSH/tunnel sessions after N idle minutes. |
| `NEDSHELL_AUTH_USER` | *(empty)* | Enables the built-in login gate when set alongside `NEDSHELL_AUTH_PASS`. |
| `NEDSHELL_AUTH_PASS` | *(empty)* | Password for the built-in login screen (rate-limited after 5 failed attempts). |
| `ALLOWED_ORIGINS` | *(same-origin)* | Comma-separated hostnames or URLs permitted for WebSocket connections behind a reverse proxy. |
| `TUNNEL_BIND_ADDR` | `0.0.0.0` | Listen address inside the container for `-L` and `-D` tunnel ports. |
| `--data-dir` | `./data` (`/data` in Docker) | Directory storing `sessions.json`, `vault.enc`, `known_hosts.json`, and the local Git clone. |
| `--listen` | `:8080` | HTTP/WebSocket listen address inside the container. |

---

## Highlights of version 0.3.0:

**Split Terminal Panes**: Side-by-side (|), stacked (—), and 2×2 grid layouts with draggable dividers while keeping background tabs connected.

**Terminal Themes & Buffer Search**: Live theme switching (Deep Slate, Tokyo Night, Dracula, Nord, Gruvbox Dark), font/cursor controls, and Ctrl+Shift+F regex search.

**SFTP File Editor & Permissions**: Inline text/config editor (Ctrl+S), interactive octal chmod dialog, folder/file creation, rename, and recursive delete.

---

## License

Released under the [MIT License](https://www.google.com/search?q=LICENSE).
