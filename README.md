<div align="center">
  <img src="docs/logo.png" alt="NedShell Logo" width="25%" />
  <h1>NedShell</h1>
  <p><strong>Self-Hosted Web SSH Workspace, Multi-Hop Jump Manager & Encrypted Credential Vault</strong></p>

  <p>
    <img src="https://img.shields.io/badge/Go-1.26+-00ADD8?style=flat-square&logo=go&logoColor=white" alt="Go Version" />
    <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React" />
    <img src="https://img.shields.io/badge/Terminal-xterm.js-0F172A?style=flat-square" alt="xterm.js" />
    <img src="https://img.shields.io/badge/Docker-~25MB_Image-2496ED?style=flat-square&logo=docker&logoColor=white" alt="Docker" />
    <img src="https://img.shields.io/badge/License-MIT-10B981?style=flat-square" alt="License" />
  </p>
</div>

---

**NedShell** brings a Tabby and MobaXterm-inspired SSH workspace into a lightweight, self-hosted web application. Compiled into a single Go binary with an embedded React frontend, it runs inside a ~25 MB Docker container with no external database, system `git` binary, or `ssh-agent` required.

<div align="center">
  <img src="docs/screenshot.png" alt="NedShell Workspace Screenshot" width="100%" />
</div>

---

## Key Features

* **Multi-Tab Browser Terminal:** Full PTY emulation powered by `@xterm/xterm` over binary WebSocket frames with automatic window resizing (`SIGWINCH`) and clickable web links.
* **In-Memory Multi-Hop `ProxyJump`:** Chain `0..N` bastion jump servers per session. NedShell dials nested TCP channels directly inside Go's SSH client—no `netcat` (`nc`) or agent forwarding required on intermediate bastion hosts.
* **Encrypted Credential Vault:** Stores SSH private keys (with optional passphrases) and passwords encrypted with **Argon2id** + **AES-256-GCM**. Secrets are decrypted in RAM only while the vault is unlocked.
* **MobaXterm-Style SFTP Drawer:** Slide-out file browser over the active SSH tunnel (including multi-hop bastion chains) with connection pooling, directory navigation, file downloads, and drag-and-drop uploads.
* **Trust-On-First-Use (`known_hosts`) Verification:** Automatically records SHA-256 host key fingerprints on initial connection, validates every hop in a jump chain, blocks mismatched keys, and provides a UI modal to revoke rebuilt servers.
* **Private GitHub Cloud Sync:** Uses an embedded pure-Go Git client (`go-git`) to pull and push `sessions.json`, `vault.enc`, and `known_hosts.json` to a private GitHub repository.

---

## Architecture

```mermaid
flowchart TB
    subgraph Browser["Web Browser (Client)"]
        UI["React + Tailwind Workspace"]
        XTerm["@xterm/xterm Tabs"]
        SFTP_UI["SFTP File Drawer"]
    end

    subgraph Container["NedShell Container (Single Go Binary)"]
        HTTP["HTTP & WebSocket Router"]
        Vault["In-Memory Vault<br/>(Argon2id + AES-256-GCM)"]
        TOFU["TOFU Host Verifier<br/>(known_hosts.json)"]
        Dialer["Multi-Hop SSH Dialer"]
        Bridge["WS-to-PTY Stream Bridge"]
        SFTPMgr["Pooled SFTP Manager"]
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

    UI --> HTTP
    XTerm <-->|"Binary PTY + JSON Resize (WS)"| Bridge
    SFTP_UI <-->|"REST Upload / Download"| SFTPMgr

    HTTP --> Vault
    HTTP --> SFTPMgr
    Bridge --> Dialer
    SFTPMgr --> Dialer

    Dialer -->|"Lookup Decrypted Keys"| Vault
    Dialer -->|"Verify SHA-256 Fingerprint"| TOFU
    Dialer -->|"TCP Tunnel"| Bastion
    Bastion -->|"Nested SSH Channel"| Target

    Vault <--> Volume
    TOFU <--> Volume
    GitSync <--> Volume
    GitSync <-->|"HTTPS + PAT Push/Pull"| GitHub
````

## Security & Encryption Design

NedShell is built so your session inventory and credentials can safely sync through a private Git repository without exposing secrets in plaintext:

1. **Master Password Derivation:** On unlock, NedShell derives a 256-bit symmetric key in memory using **Argon2id** (`time=3`, `memory=64 MB`, `threads=4`) with a random 16-byte salt. The Master Password is never written to disk or committed to Git.
    
2. **Authenticated Encryption (`vault.enc`):** All credentials are serialized and sealed with **AES-256-GCM** using a unique 12-byte nonce on every save:
    
    ```plaintext
    [ 16-byte random salt ][ 12-byte random nonce ][ AES-256-GCM ciphertext + auth tag ]
    ```
    
3. **Clean Repository Separation:**
    
    - `sessions.json` — Non-sensitive session labels, folder paths, hostnames, ports, usernames, `credential_id` references, and ordered `jump_host_ids`.
        
    - `vault.enc` — Encrypted credential store.
        
    - `known_hosts.json` — Trusted server public keys and SHA-256 fingerprints.
        
4. **Localhost Binding by Default:** The default `docker-compose.yml` binds strictly to `127.0.0.1:8080`. If exposing NedShell on a network or domain, place it behind a reverse proxy (such as Nginx, Caddy, or Cloudflare Access) with TLS and an authentication layer.
    
## Quick Start (Docker Compose)

### 1. Clone the Repository

```bash
git clone [https://github.com/arashforoughi/NedShell.git](https://github.com/arashforoughi/NedShell.git)
cd NedShell
```

### 2. Configure Private GitHub Sync (Optional)

1. Create an empty **private** repository on GitHub (for example, `NedShell-Sync`).
    
2. Generate a GitHub **Fine-Grained Personal Access Token** with **Contents: Read and write** permission scoped exclusively to `NedShell-Sync`.
    
3. Export your token in your shell or place it in a `.env` file alongside `docker-compose.yml`:
    

```bash
export GITHUB_SYNC_TOKEN="github_pat_your_token_here"
```

### 3. Start NedShell

```yaml
# docker-compose.yml
services:
  nedshell:
    build: .
    container_name: nedshell
    ports:
      - "127.0.0.1:8080:8080"
    volumes:
      - ./data:/data
    environment:
      - GITHUB_SYNC_REPO=[https://github.com/arashforoughi/NedShell-Sync.git](https://github.com/arashforoughi/NedShell-Sync.git)
      - GITHUB_SYNC_TOKEN=${GITHUB_SYNC_TOKEN}
    restart: unless-stopped
```

Build and launch the container:

```bash
docker compose up -d --build
```

Open **`http://127.0.0.1:8080`** in your browser, create your Master Password to initialize `vault.enc`, add your SSH keys or passwords in the Vault modal, and create your first server or bastion session.

## Configuration

| **Variable / Flag** | **Default**                  | **Description**                                                                              |
| ------------------- | ---------------------------- | -------------------------------------------------------------------------------------------- |
| `GITHUB_SYNC_REPO`  | _(empty)_                    | HTTPS URL of your private GitHub sync repository. Leave unset to run purely locally.         |
| `GITHUB_SYNC_TOKEN` | _(empty)_                    | GitHub Personal Access Token with read/write contents access to `GITHUB_SYNC_REPO`.          |
| `--data-dir`        | `./data` (`/data` in Docker) | Directory storing `sessions.json`, `vault.enc`, `known_hosts.json`, and the local Git clone. |
| `--listen`          | `:8080`                      | TCP address and port the HTTP/WebSocket server binds to inside the container.                |

## Local Development

Run the Go backend and Vite frontend concurrently with hot-module replacement:

```bash
# Terminal 1: Start the Go API & WebSocket server
go run ./cmd/server --data-dir ./data --listen :8080

# Terminal 2: Start the Vite + React dev server (proxies /api to :8080)
cd web
npm install
npm run dev
```

Visit `http://localhost:5173` while developing; changes to React components hot-reload immediately while SSH WebSockets and SFTP calls route to the Go backend.

## Project Structure

```plaintext
NedShell/
├── cmd/server/
│   ├── main.go                 # HTTP/WS endpoints, go:embed UI, graceful shutdown
│   └── dist/                   # Production Vite frontend bundle
├── internal/
│   ├── model/models.go         # Folder, Session, and Credential data schemas
│   ├── vault/
│   │   ├── crypto.go           # Argon2id key derivation & AES-256-GCM encryption
│   │   └── store.go            # In-memory vault lifecycle & ProxyJump hop resolver
│   ├── ssh/
│   │   ├── dialer.go           # Multi-hop nested SSH connection dialer
│   │   ├── ws_bridge.go        # Bidirectional WebSocket <-> SSH PTY bridge
│   │   ├── sftp.go             # Connection-pooled SFTP directory & transfer manager
│   │   └── known_hosts.go      # Trust-On-First-Use (TOFU) host key verifier
│   └── sync/github.go          # Pure-Go Git clone/pull/commit/push syncer
├── web/                        # React + TypeScript + Tailwind + @xterm/xterm UI
├── docs/                       # README logo and workspace screenshots
├── Dockerfile                  # Multi-stage Node + Go + Alpine static build
└── docker-compose.yml
```

## License

Released under the [MIT License](https://www.google.com/search?q=LICENSE).

To add the repository assets and push `README.md` to `arashforoughi/NedShell`:

```bash
cd ~/Documents/NedShell
mkdir -p docs
cp /path/to/NedShell_Logo_Transparent.jpg docs/logo.png
# Save your workspace screenshot as docs/screenshot.png

git add README.md docs/
git commit -m "docs: add README with Mermaid architecture diagram and quickstart"
git push -u origin main
```
