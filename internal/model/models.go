package model

type Folder struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	ParentID string `json:"parent_id,omitempty"`
}

type Session struct {
	ID           string   `json:"id"`
	Name         string   `json:"name"`
	FolderID     string   `json:"folder_id,omitempty"`
	Source       string   `json:"source,omitempty"`
	Host         string   `json:"host"`
	Port         int      `json:"port"`
	Username     string   `json:"username"`
	CredentialID string   `json:"credential_id"`
	JumpHostIDs  []string `json:"jump_host_ids,omitempty"`
	Tags         []string `json:"tags,omitempty"`
	Environment  string   `json:"environment,omitempty"`
	AgentForward bool     `json:"agent_forward,omitempty"`
	Favorite     bool     `json:"favorite,omitempty"`
	Protocol     string   `json:"protocol,omitempty"`
	Domain       string   `json:"domain,omitempty"`
	IgnoreCert   bool     `json:"ignore_cert,omitempty"`
	DiskMount    string   `json:"disk_mount,omitempty"`
}

type Snippet struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Category  string `json:"category,omitempty"`
	Command   string `json:"command"`
	AutoEnter bool   `json:"auto_enter"`
}

type TunnelRule struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	SessionID          string `json:"session_id"`
        DirectHost         string `json:"direct_host,omitempty"`
        DirectPort         int    `json:"direct_port,omitempty"`
        DirectUser         string `json:"direct_user,omitempty"`
        DirectCredentialID string `json:"direct_credential_id,omitempty"`
	Type       string `json:"type"` // "local" (-L) or "socks5" (-D)
	LocalPort  int    `json:"local_port"`
	RemoteHost string `json:"remote_host,omitempty"`
	RemotePort int    `json:"remote_port,omitempty"`
	LocalHost  string `json:"local_host,omitempty"`
	AutoStart     bool   `json:"auto_start"`
	AutoReconnect bool   `json:"auto_reconnect,omitempty"`
}

type VPNProfile struct {
	ID          string   `json:"id"`
	Name        string   `json:"name"`
	SessionID   string   `json:"session_id"`
	Subnets     []string `json:"subnets"`
	ExcludeIPs  []string `json:"exclude_ips,omitempty"`
	DNS         bool     `json:"dns"`
	Compression bool     `json:"compression"`
	ExtraArgs   string   `json:"extra_args,omitempty"`
}

type SSHConfigSettings struct {
	Hidden       bool   `json:"hidden,omitempty"`
	CredentialID string `json:"credential_id,omitempty"`
}

type SessionsFile struct {
	Folders  []Folder     `json:"folders"`
	Sessions []Session    `json:"sessions"`
	Snippets []Snippet    `json:"snippets,omitempty"`
	Tunnels           []TunnelRule      `json:"tunnels,omitempty"`
	VPNProfiles       []VPNProfile      `json:"vpn_profiles,omitempty"`
	SSHConfigSettings SSHConfigSettings `json:"ssh_config_settings,omitempty"`
}

type Credential struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	Type       string `json:"type"` // "password" or "key"
	Password   string `json:"password,omitempty"`
	PrivateKey string `json:"private_key,omitempty"`
	Passphrase  string `json:"passphrase,omitempty"`
	PublicKey   string `json:"public_key,omitempty"`
	Fingerprint string `json:"fingerprint,omitempty"`
	ReadOnly    bool   `json:"read_only,omitempty"`
	Source      string `json:"source,omitempty"`
}

type VaultData struct {
	Credentials map[string]Credential `json:"credentials"`
}
