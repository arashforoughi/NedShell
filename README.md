<div align="center">
  <img src="docs/logo.png" alt="NedShell Logo" width="360" />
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

