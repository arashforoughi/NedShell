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
	Host         string   `json:"host"`
	Port         int      `json:"port"`
	Username     string   `json:"username"`
	CredentialID string   `json:"credential_id"`
	JumpHostIDs  []string `json:"jump_host_ids,omitempty"`
	Tags         []string `json:"tags,omitempty"`
}

type SessionsFile struct {
	Folders  []Folder  `json:"folders"`
	Sessions []Session `json:"sessions"`
}

type Credential struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	Type       string `json:"type"` // "password" or "key"
	Password   string `json:"password,omitempty"`
	PrivateKey string `json:"private_key,omitempty"`
	Passphrase string `json:"passphrase,omitempty"`
}

type VaultData struct {
	Credentials map[string]Credential `json:"credentials"`
}
