package ssh

import "testing"

func TestParsePuttyRegConfig(t *testing.T) {
	reg := `Windows Registry Editor Version 5.00

[HKEY_CURRENT_USER\Software\SimonTatham\PuTTY\Sessions\Default%20Settings]
"HostName"=""
"PortNumber"=dword:00000016

[HKEY_CURRENT_USER\Software\SimonTatham\PuTTY\Sessions\Prod%20K8s%20Master]
"Protocol"="ssh"
"HostName"="deploy@10.24.0.15"
"PortNumber"=dword:000008ae
"PublicKeyFile"="C:\\Users\\arash\\.ssh\\prod.ppk"

[HKEY_CURRENT_USER\Software\SimonTatham\PuTTY\Sessions\Serial%20Console]
"Protocol"="serial"
"HostName"="COM3"
`
	preview := ParseImportConfig("auto", reg, "PuTTY", "root", "cred-1")
	if len(preview.Sessions) != 1 {
		t.Fatalf("expected 1 session, got %d (warnings: %v)", len(preview.Sessions), preview.Warnings)
	}
	s := preview.Sessions[0]
	if s.Name != "Prod K8s Master" || s.Host != "10.24.0.15" || s.Port != 2222 || s.Username != "deploy" {
		t.Fatalf("unexpected putty session: %+v", s)
	}
	if len(preview.IdentityFiles) != 1 || preview.IdentityFiles[0] != `C:\Users\arash\.ssh\prod.ppk` {
		t.Fatalf("unexpected identity files: %+v", preview.IdentityFiles)
	}
}

func TestParseTermiusJSONAndCSV(t *testing.T) {
	jsonExport := `{
  "groups": [{"id": "g1", "label": "Production"}],
  "hosts": [
    {"label": "edge-01", "address": "203.0.113.10", "port": 2200, "username": "ubuntu", "group_id": "g1", "tags": ["prod", "edge"], "key": "id_ed25519"}
  ]
}`
	prevJSON := ParseImportConfig("auto", jsonExport, "Termius", "root", "cred-1")
	if len(prevJSON.Sessions) != 1 {
		t.Fatalf("expected 1 JSON host, got %d", len(prevJSON.Sessions))
	}
	if prevJSON.Sessions[0].FolderID != "Production" || prevJSON.Sessions[0].Port != 2200 || prevJSON.Sessions[0].Username != "ubuntu" {
		t.Fatalf("unexpected Termius JSON session: %+v", prevJSON.Sessions[0])
	}

	csvExport := "Groups,Label,Tags,Hostname/IP,Protocol,Port,Username\nStaging,api-stg,\"web,api\",10.10.2.5,ssh,22,deploy\n"
	prevCSV := ParseImportConfig("termius", csvExport, "Termius", "root", "cred-1")
	if len(prevCSV.Sessions) != 1 {
		t.Fatalf("expected 1 CSV host, got %d", len(prevCSV.Sessions))
	}
	if prevCSV.Sessions[0].Name != "api-stg" || prevCSV.Sessions[0].FolderID != "Staging" || len(prevCSV.Sessions[0].Tags) != 2 {
		t.Fatalf("unexpected Termius CSV session: %+v", prevCSV.Sessions[0])
	}
}
