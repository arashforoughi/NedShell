package ssh

import (
	"bufio"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/arashforoughi/NedShell/internal/model"
)

func unescapeRegString(v string) string {
	v = strings.TrimSpace(v)
	if len(v) >= 2 && v[0] == '"' && v[len(v)-1] == '"' {
		v = v[1 : len(v)-1]
	}
	v = strings.ReplaceAll(v, `\\`, `\`)
	v = strings.ReplaceAll(v, `\"`, `"`)
	return v
}

// ParsePuttyRegConfig parses a Windows Registry (.reg) export of PuTTY saved sessions.
func ParsePuttyRegConfig(rawConfig, defaultFolder, defaultUser, defaultCredentialID string) SSHConfigPreview {
	cleaned := decodeTextWithBOM(rawConfig)
	cleaned = strings.ReplaceAll(cleaned, "\r\n", "\n")

	if strings.TrimSpace(defaultFolder) == "" {
		defaultFolder = "PuTTY"
	}
	if strings.TrimSpace(defaultUser) == "" {
		defaultUser = "root"
	}

	type puttySession struct {
		rawName       string
		hostName      string
		port          int
		userName      string
		protocol      string
		publicKeyFile string
	}

	var parsed []puttySession
	var current *puttySession

	const sessionsMarker = `\software\simontatham\putty\sessions\`

	scanner := bufio.NewScanner(strings.NewReader(cleaned))
	buf := make([]byte, 0, 64*1024)
	scanner.Buffer(buf, 2*1024*1024)

	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, ";") || strings.HasPrefix(line, "Windows Registry Editor") || strings.HasPrefix(line, "REGEDIT") {
			continue
		}

		if strings.HasPrefix(line, "[") && strings.HasSuffix(line, "]") {
			header := strings.TrimSpace(line[1 : len(line)-1])
			lower := strings.ToLower(header)
			idx := strings.Index(lower, sessionsMarker)
			if idx != -1 {
				sessRaw := header[idx+len(sessionsMarker):]
				if sessRaw != "" && !strings.Contains(sessRaw, `\`) {
					decodedName, err := url.PathUnescape(sessRaw)
					if err != nil {
						decodedName = strings.ReplaceAll(sessRaw, "%20", " ")
					}
					parsed = append(parsed, puttySession{
						rawName: decodedName,
						port:    22,
					})
					current = &parsed[len(parsed)-1]
					continue
				}
			}
			current = nil
			continue
		}

		if current == nil {
			continue
		}

		eqIdx := strings.Index(line, "=")
		if eqIdx == -1 {
			continue
		}
		key := strings.ToLower(unescapeRegString(line[:eqIdx]))
		valRaw := strings.TrimSpace(line[eqIdx+1:])

		switch key {
		case "hostname":
			current.hostName = unescapeRegString(valRaw)
		case "username":
			current.userName = unescapeRegString(valRaw)
		case "protocol":
			current.protocol = strings.ToLower(unescapeRegString(valRaw))
		case "publickeyfile":
			current.publicKeyFile = unescapeRegString(valRaw)
		case "portnumber":
			if strings.HasPrefix(strings.ToLower(valRaw), "dword:") {
				hexStr := strings.TrimSpace(valRaw[len("dword:"):])
				if n, err := strconv.ParseInt(hexStr, 16, 32); err == nil && n > 0 && n <= 65535 {
					current.port = int(n)
				}
			} else if n, err := strconv.Atoi(unescapeRegString(valRaw)); err == nil && n > 0 && n <= 65535 {
				current.port = n
			}
		}
	}

	nowPrefix := time.Now().UnixMilli()
	var drafts []ImportedSessionDraft
	var warnings []string
	identitySet := make(map[string]struct{})
	ppkWarned := false

	for i, ps := range parsed {
		nameTrim := strings.TrimSpace(ps.rawName)
		if nameTrim == "" || strings.EqualFold(nameTrim, "Default Settings") {
			continue
		}
		host := strings.TrimSpace(ps.hostName)
		if host == "" {
			continue
		}
		if ps.protocol != "" && ps.protocol != "ssh" {
			warnings = append(warnings, fmt.Sprintf("Skipped PuTTY session %q (protocol %q is not SSH)", nameTrim, ps.protocol))
			continue
		}

		user := strings.TrimSpace(ps.userName)
		if atIdx := strings.LastIndex(host, "@"); atIdx > 0 {
			if user == "" {
				user = strings.TrimSpace(host[:atIdx])
			}
			host = strings.TrimSpace(host[atIdx+1:])
		}
		if host == "" {
			continue
		}
		if user == "" {
			user = defaultUser
		}

		folder := defaultFolder
		displayName := nameTrim
		normSlash := strings.ReplaceAll(nameTrim, `\`, "/")
		if slashIdx := strings.LastIndex(normSlash, "/"); slashIdx > 0 {
			folder = strings.TrimSpace(normSlash[:slashIdx])
			displayName = strings.TrimSpace(normSlash[slashIdx+1:])
			if displayName == "" {
				displayName = nameTrim
			}
		}

		idFile := strings.TrimSpace(ps.publicKeyFile)
		if idFile != "" {
			identitySet[idFile] = struct{}{}
			if strings.HasSuffix(strings.ToLower(idFile), ".ppk") && !ppkWarned {
				ppkWarned = true
				warnings = append(warnings, "PuTTY .ppk key files detected — convert .ppk to OpenSSH PEM (via PuTTYgen) or map them to an existing Vault credential.")
			}
		}

		drafts = append(drafts, ImportedSessionDraft{
			Session: model.Session{
				ID:           fmt.Sprintf("sess_%d_putty_%d_%s", nowPrefix, i, sanitizeID(displayName)),
				Protocol:     "ssh",
				Name:         displayName,
				FolderID:     folder,
				Host:         host,
				Port:         ps.port,
				Username:     user,
				CredentialID: defaultCredentialID,
			},
			IdentityFile: idFile,
		})
	}

	identityFiles := make([]string, 0, len(identitySet))
	for k := range identitySet {
		identityFiles = append(identityFiles, k)
	}
	return SSHConfigPreview{
		Sessions:      drafts,
		IdentityFiles: identityFiles,
		Warnings:      warnings,
	}
}

// ParseTermiusConfig parses Termius JSON exports or Termius CSV host exports.
func ParseTermiusConfig(rawConfig, defaultFolder, defaultUser, defaultCredentialID string) SSHConfigPreview {
	cleaned := strings.TrimSpace(decodeTextWithBOM(rawConfig))
	if strings.TrimSpace(defaultFolder) == "" {
		defaultFolder = "Termius"
	}
	if strings.TrimSpace(defaultUser) == "" {
		defaultUser = "root"
	}
	if cleaned == "" {
		return SSHConfigPreview{Sessions: []ImportedSessionDraft{}, IdentityFiles: []string{}}
	}

	if strings.HasPrefix(cleaned, "{") || strings.HasPrefix(cleaned, "[") {
		if preview, ok := parseTermiusJSON(cleaned, defaultFolder, defaultUser, defaultCredentialID); ok {
			return preview
		}
	}
	return parseTermiusCSV(cleaned, defaultFolder, defaultUser, defaultCredentialID)
}

func firstNonEmptyString(m map[string]any, keys ...string) string {
	for _, k := range keys {
		if v, ok := m[k]; ok && v != nil {
			switch t := v.(type) {
			case string:
				if s := strings.TrimSpace(t); s != "" {
					return s
				}
			case float64:
				return strconv.FormatInt(int64(t), 10)
			case int:
				return strconv.Itoa(t)
			}
		}
	}
	return ""
}

func parsePortAny(m map[string]any, fallback int, keys ...string) int {
	for _, k := range keys {
		if v, ok := m[k]; ok && v != nil {
			switch t := v.(type) {
			case float64:
				if p := int(t); p > 0 && p <= 65535 {
					return p
				}
			case string:
				if p, err := strconv.Atoi(strings.TrimSpace(t)); err == nil && p > 0 && p <= 65535 {
					return p
				}
			}
		}
	}
	return fallback
}

func parseTagsAny(v any) []string {
	switch t := v.(type) {
	case []any:
		var out []string
		for _, item := range t {
			if s, ok := item.(string); ok {
				if clean := strings.TrimSpace(s); clean != "" {
					out = append(out, clean)
				}
			}
		}
		return out
	case string:
		var out []string
		for _, part := range strings.FieldsFunc(t, func(r rune) bool { return r == ',' || r == ';' }) {
			if clean := strings.TrimSpace(part); clean != "" {
				out = append(out, clean)
			}
		}
		return out
	}
	return nil
}

func parseTermiusJSON(cleaned, defaultFolder, defaultUser, defaultCredentialID string) (SSHConfigPreview, bool) {
	var rootAny any
	if err := json.Unmarshal([]byte(cleaned), &rootAny); err != nil {
		return SSHConfigPreview{}, false
	}

	groupNames := make(map[string]string)
	identityUsers := make(map[string]string)
	identityKeys := make(map[string]string)
	var hostObjects []map[string]any

	extractGroupMap := func(list []any) {
		for _, g := range list {
			gm, ok := g.(map[string]any)
			if !ok {
				continue
			}
			id := firstNonEmptyString(gm, "id", "uuid", "group_id")
			label := firstNonEmptyString(gm, "label", "name", "title")
			if id != "" && label != "" {
				groupNames[id] = label
			}
		}
	}

	extractIdentityMap := func(list []any) {
		for _, item := range list {
			im, ok := item.(map[string]any)
			if !ok {
				continue
			}
			id := firstNonEmptyString(im, "id", "uuid")
			u := firstNonEmptyString(im, "username", "user")
			k := firstNonEmptyString(im, "key", "key_label", "identity_file", "private_key_path")
			if id != "" {
				if u != "" {
					identityUsers[id] = u
				}
				if k != "" {
					identityKeys[id] = k
				}
			}
		}
	}

	switch root := rootAny.(type) {
	case []any:
		for _, item := range root {
			if hm, ok := item.(map[string]any); ok {
				hostObjects = append(hostObjects, hm)
			}
		}
	case map[string]any:
		if groups, ok := root["groups"].([]any); ok {
			extractGroupMap(groups)
		}
		if idents, ok := root["identities"].([]any); ok {
			extractIdentityMap(idents)
		}
		for _, key := range []string{"hosts", "sessions", "servers", "entries"} {
			if list, ok := root[key].([]any); ok {
				for _, item := range list {
					if hm, ok := item.(map[string]any); ok {
						hostObjects = append(hostObjects, hm)
					}
				}
			}
		}
		if len(hostObjects) == 0 && firstNonEmptyString(root, "address", "hostname", "host", "ip") != "" {
			hostObjects = append(hostObjects, root)
		}
	default:
		return SSHConfigPreview{}, false
	}

	nowPrefix := time.Now().UnixMilli()
	var drafts []ImportedSessionDraft
	var warnings []string
	identitySet := make(map[string]struct{})

	for i, hm := range hostObjects {
		host := firstNonEmptyString(hm, "address", "hostname", "host", "ip", "Hostname/IP")
		if host == "" {
			continue
		}
		name := firstNonEmptyString(hm, "label", "name", "title", "alias")
		if name == "" {
			name = host
		}

		proto := strings.ToLower(firstNonEmptyString(hm, "protocol", "type"))
		if proto == "" || proto == "mosh" || proto == "sftp" {
			proto = "ssh"
		}
		if proto != "ssh" && proto != "rdp" && proto != "vnc" {
			warnings = append(warnings, fmt.Sprintf("Skipped Termius host %q (unsupported protocol %q)", name, proto))
			continue
		}

		defaultPort := 22
		if proto == "rdp" {
			defaultPort = 3389
		} else if proto == "vnc" {
			defaultPort = 5900
		}

		port := parsePortAny(hm, defaultPort, "port", "ssh_port")
		user := firstNonEmptyString(hm, "username", "user", "login")
		idFile := firstNonEmptyString(hm, "identity_file", "key", "key_name", "ssh_key")

		// Nested ssh_config / credentials block used in some Termius JSON exports
		if sshCfg, ok := hm["ssh_config"].(map[string]any); ok {
			if p := parsePortAny(sshCfg, 0, "port"); p > 0 {
				port = p
			}
			if u := firstNonEmptyString(sshCfg, "username", "user"); u != "" && user == "" {
				user = u
			}
			if k := firstNonEmptyString(sshCfg, "key", "identity_file"); k != "" && idFile == "" {
				idFile = k
			}
		}
		if identID := firstNonEmptyString(hm, "identity_id", "identity"); identID != "" {
			if user == "" && identityUsers[identID] != "" {
				user = identityUsers[identID]
			}
			if idFile == "" && identityKeys[identID] != "" {
				idFile = identityKeys[identID]
			}
		}

		if user == "" {
			user = defaultUser
		}

		folder := defaultFolder
		if gRaw := firstNonEmptyString(hm, "group", "group_name", "folder", "group_id"); gRaw != "" {
			if resolved, ok := groupNames[gRaw]; ok {
				folder = resolved
			} else {
				folder = gRaw
			}
		} else if gObj, ok := hm["group"].(map[string]any); ok {
			if label := firstNonEmptyString(gObj, "label", "name"); label != "" {
				folder = label
			}
		} else if groupsArr, ok := hm["groups"].([]any); ok && len(groupsArr) > 0 {
			if first, ok := groupsArr[0].(string); ok && strings.TrimSpace(first) != "" {
				if resolved, exists := groupNames[strings.TrimSpace(first)]; exists {
					folder = resolved
				} else {
					folder = strings.TrimSpace(first)
				}
			}
		}

		tags := parseTagsAny(hm["tags"])
		if idFile != "" {
			identitySet[idFile] = struct{}{}
		}

		drafts = append(drafts, ImportedSessionDraft{
			Session: model.Session{
				ID:           fmt.Sprintf("sess_%d_termius_%d_%s", nowPrefix, i, sanitizeID(name)),
				Protocol:     proto,
				Name:         name,
				FolderID:     folder,
				Host:         host,
				Port:         port,
				Username:     user,
				CredentialID: defaultCredentialID,
				Tags:         tags,
			},
			IdentityFile: idFile,
		})
	}

	identityFiles := make([]string, 0, len(identitySet))
	for k := range identitySet {
		identityFiles = append(identityFiles, k)
	}
	return SSHConfigPreview{
		Sessions:      drafts,
		IdentityFiles: identityFiles,
		Warnings:      warnings,
	}, true
}

func parseTermiusCSV(cleaned, defaultFolder, defaultUser, defaultCredentialID string) SSHConfigPreview {
	r := csv.NewReader(strings.NewReader(cleaned))
	r.FieldsPerRecord = -1
	r.LazyQuotes = true
	rows, err := r.ReadAll()
	if err != nil || len(rows) < 2 {
		return SSHConfigPreview{
			Sessions:      []ImportedSessionDraft{},
			IdentityFiles: []string{},
			Warnings:      []string{"Could not parse Termius CSV/JSON: provide a Termius JSON export or a CSV with header row (Label, Hostname/IP, Port, Username, Groups)."},
		}
	}

	colIdx := make(map[string]int)
	for i, h := range rows[0] {
		norm := strings.ToLower(strings.TrimSpace(h))
		norm = strings.ReplaceAll(norm, " ", "_")
		colIdx[norm] = i
	}

	cell := func(row []string, keys ...string) string {
		for _, k := range keys {
			if idx, ok := colIdx[k]; ok && idx >= 0 && idx < len(row) {
				if v := strings.TrimSpace(row[idx]); v != "" {
					return v
				}
			}
		}
		return ""
	}

	nowPrefix := time.Now().UnixMilli()
	var drafts []ImportedSessionDraft
	var warnings []string
	identitySet := make(map[string]struct{})

	for rowNum, row := range rows[1:] {
		host := cell(row, "hostname/ip", "hostname", "address", "host", "ip", "ip_address")
		if host == "" {
			continue
		}
		name := cell(row, "label", "name", "alias", "title")
		if name == "" {
			name = host
		}
		proto := strings.ToLower(cell(row, "protocol", "type"))
		if proto == "" || proto == "mosh" || proto == "sftp" {
			proto = "ssh"
		}
		if proto != "ssh" && proto != "rdp" && proto != "vnc" {
			warnings = append(warnings, fmt.Sprintf("Skipped Termius row %d (%q): unsupported protocol %q", rowNum+2, name, proto))
			continue
		}

		port := 22
		if proto == "rdp" {
			port = 3389
		} else if proto == "vnc" {
			port = 5900
		}
		if pStr := cell(row, "port", "ssh_port"); pStr != "" {
			if p, pErr := strconv.Atoi(pStr); pErr == nil && p > 0 && p <= 65535 {
				port = p
			}
		}

		user := cell(row, "username", "user", "login")
		if user == "" {
			user = defaultUser
		}

		folder := cell(row, "groups", "group", "folder")
		if folder == "" {
			folder = defaultFolder
		}
		tags := parseTagsAny(cell(row, "tags"))
		idFile := cell(row, "key", "identity_file", "ssh_key")
		if idFile != "" {
			identitySet[idFile] = struct{}{}
		}

		drafts = append(drafts, ImportedSessionDraft{
			Session: model.Session{
				ID:           fmt.Sprintf("sess_%d_termius_csv_%d_%s", nowPrefix, rowNum, sanitizeID(name)),
				Protocol:     proto,
				Name:         name,
				FolderID:     folder,
				Host:         host,
				Port:         port,
				Username:     user,
				CredentialID: defaultCredentialID,
				Tags:         tags,
			},
			IdentityFile: idFile,
		})
	}

	identityFiles := make([]string, 0, len(identitySet))
	for k := range identitySet {
		identityFiles = append(identityFiles, k)
	}
	return SSHConfigPreview{
		Sessions:      drafts,
		IdentityFiles: identityFiles,
		Warnings:      warnings,
	}
}
