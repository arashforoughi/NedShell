package ssh

import (
	"bufio"
	"bytes"
	"encoding/binary"
	"fmt"
	"strconv"
	"strings"
	"time"
	"unicode/utf16"

	"github.com/arashforoughi/NedShell/internal/model"
)

// ParseImportConfig dispatches to OpenSSH, Tabby, or MobaXterm parsers (with auto-detection).
func ParseImportConfig(format, rawConfig, defaultFolder, defaultUser, defaultCredentialID string) SSHConfigPreview {
	f := strings.ToLower(strings.TrimSpace(format))
	if f == "" || f == "auto" {
		f = detectImportFormat(rawConfig)
	}
	switch f {
	case "tabby":
		return ParseTabbyConfig(rawConfig, defaultFolder, defaultUser, defaultCredentialID)
	case "mobaxterm":
		return ParseMobaXtermConfig(rawConfig, defaultFolder, defaultUser, defaultCredentialID)
	case "putty":
		return ParsePuttyRegConfig(rawConfig, defaultFolder, defaultUser, defaultCredentialID)
	case "termius":
		return ParseTermiusConfig(rawConfig, defaultFolder, defaultUser, defaultCredentialID)
	default:
		return ParseSSHConfig(rawConfig, defaultFolder, defaultUser, defaultCredentialID)
	}
}

func detectImportFormat(raw string) string {
	cleaned := decodeTextWithBOM(raw)
	trimmed := strings.TrimSpace(cleaned)
	if strings.Contains(strings.ToLower(cleaned), `simontatham\putty\sessions`) ||
		strings.HasPrefix(trimmed, "Windows Registry Editor") ||
		strings.HasPrefix(trimmed, "REGEDIT4") {
		return "putty"
	}
	if strings.HasPrefix(trimmed, "{") || strings.HasPrefix(trimmed, "[") {
		if strings.Contains(trimmed, `"hosts"`) || strings.Contains(trimmed, `"address"`) || strings.Contains(trimmed, `"hostname"`) {
			return "termius"
		}
	}
	if nl := strings.IndexByte(trimmed, '\n'); nl > 0 {
		firstLine := strings.ToLower(trimmed[:nl])
		if strings.Contains(firstLine, ",") && (strings.Contains(firstLine, "hostname") || strings.Contains(firstLine, "label")) {
			return "termius"
		}
	}
	if strings.Contains(cleaned, "[Bookmarks") || strings.Contains(cleaned, "SubRep=") {
		return "mobaxterm"
	}
	for _, l := range strings.Split(cleaned, "\n") {
		t := strings.TrimSpace(l)
		if t == "profiles:" || t == "groups:" || strings.HasPrefix(t, "profiles:") {
			return "tabby"
		}
	}
	return "ssh_config"
}

func decodeTextWithBOM(raw string) string {
	b := []byte(raw)
	if len(b) >= 3 && b[0] == 0xEF && b[1] == 0xBB && b[2] == 0xBF {
		return string(b[3:])
	}
	if len(b) >= 2 && b[0] == 0xFF && b[1] == 0xFE {
		u16 := make([]uint16, 0, (len(b)-2)/2)
		for i := 2; i+1 < len(b); i += 2 {
			u16 = append(u16, binary.LittleEndian.Uint16(b[i:i+2]))
		}
		return string(utf16.Decode(u16))
	}
	if len(b) >= 2 && b[0] == 0xFE && b[1] == 0xFF {
		u16 := make([]uint16, 0, (len(b)-2)/2)
		for i := 2; i+1 < len(b); i += 2 {
			u16 = append(u16, binary.BigEndian.Uint16(b[i:i+2]))
		}
		return string(utf16.Decode(u16))
	}
	if bytes.Count(b, []byte{0x00}) > len(b)/4 && len(b) >= 4 {
		u16 := make([]uint16, 0, len(b)/2)
		for i := 0; i+1 < len(b); i += 2 {
			u16 = append(u16, binary.LittleEndian.Uint16(b[i:i+2]))
		}
		return string(utf16.Decode(u16))
	}
	return raw
}

func unquoteYAMLValue(v string) string {
	v = strings.TrimSpace(v)
	if len(v) >= 2 && ((v[0] == '\'' && v[len(v)-1] == '\'') || (v[0] == '"' && v[len(v)-1] == '"')) {
		return v[1 : len(v)-1]
	}
	return v
}

func stripYAMLInlineComment(line string) string {
	inSingle, inDouble := false, false
	for i := 0; i < len(line); i++ {
		c := line[i]
		if c == '\'' && !inDouble {
			inSingle = !inSingle
		} else if c == '"' && !inSingle {
			inDouble = !inDouble
		} else if c == '#' && !inSingle && !inDouble {
			if i == 0 || line[i-1] == ' ' || line[i-1] == '\t' {
				return strings.TrimRight(line[:i], " \t")
			}
		}
	}
	return strings.TrimRight(line, " \t\r")
}

func normalizeTabbyKeyPath(raw string) string {
	p := strings.TrimSpace(raw)
	if strings.HasPrefix(p, "file://") {
		p = strings.TrimPrefix(p, "file://")
		if len(p) >= 3 && p[0] == '/' && p[2] == ':' {
			p = p[1:]
		}
	}
	return p
}

type tabbyProfile struct {
	id, name, profType, group, host, user, jumpHost string
	port                                            int
	privateKeys                                     []string
	agentForward                                    bool
}

// ParseTabbyConfig parses Tabby terminal config.yaml into NedShell session drafts.
func ParseTabbyConfig(rawConfig, defaultFolder, defaultUser, defaultCredentialID string) SSHConfigPreview {
	if strings.TrimSpace(defaultUser) == "" {
		defaultUser = defaultOSUsername()
	}
	if strings.TrimSpace(defaultFolder) == "" {
		defaultFolder = "Imported"
	}

	cleaned := decodeTextWithBOM(rawConfig)
	groupNames := make(map[string]string)
	groupParents := make(map[string]string)
	var profiles []*tabbyProfile

	section, subSection := "", ""
	inPrivateKeys := false
	var curGroupID, curGroupName, curGroupParent string
	var curProf *tabbyProfile

	flushGroup := func() {
		if curGroupID != "" && curGroupName != "" {
			groupNames[curGroupID] = curGroupName
			if curGroupParent != "" {
				groupParents[curGroupID] = curGroupParent
			}
		}
		curGroupID, curGroupName, curGroupParent = "", "", ""
	}
	flushProfile := func() {
		if curProf != nil {
			profiles = append(profiles, curProf)
			curProf = nil
		}
		subSection = ""
		inPrivateKeys = false
	}

	scanner := bufio.NewScanner(strings.NewReader(cleaned))
	for scanner.Scan() {
		line := stripYAMLInlineComment(scanner.Text())
		if strings.TrimSpace(line) == "" {
			continue
		}
		indent := len(line) - len(strings.TrimLeft(line, " \t"))
		trimmed := strings.TrimSpace(line)

		if indent == 0 && strings.HasSuffix(trimmed, ":") && !strings.HasPrefix(trimmed, "-") {
			flushGroup()
			flushProfile()
			section = strings.TrimSuffix(trimmed, ":")
			continue
		}

		if section == "groups" {
			if strings.HasPrefix(trimmed, "- ") {
				flushGroup()
				trimmed = strings.TrimSpace(strings.TrimPrefix(trimmed, "- "))
			}
			if k, v, ok := strings.Cut(trimmed, ":"); ok {
				key, val := strings.TrimSpace(k), unquoteYAMLValue(v)
				switch key {
				case "id":
					curGroupID = val
				case "name":
					curGroupName = val
				case "parent":
					curGroupParent = val
				}
			}
			continue
		}

		if section == "profiles" {
			if indent <= 2 && strings.HasPrefix(trimmed, "- ") {
				flushProfile()
				curProf = &tabbyProfile{port: 22}
				trimmed = strings.TrimSpace(strings.TrimPrefix(trimmed, "- "))
			}
			if curProf == nil {
				continue
			}
			if indent <= 4 && !strings.HasPrefix(trimmed, "-") {
				inPrivateKeys = false
				if trimmed == "options:" {
					subSection = "options"
					continue
				}
				if k, v, ok := strings.Cut(trimmed, ":"); ok {
					subSection = ""
					key, val := strings.TrimSpace(k), unquoteYAMLValue(v)
					switch key {
					case "id":
						curProf.id = val
					case "name":
						curProf.name = val
					case "type":
						curProf.profType = strings.ToLower(val)
					case "group":
						curProf.group = val
					}
				}
				continue
			}

			if subSection == "options" {
				if inPrivateKeys && strings.HasPrefix(trimmed, "-") {
					item := unquoteYAMLValue(strings.TrimSpace(strings.TrimPrefix(trimmed, "-")))
					if norm := normalizeTabbyKeyPath(item); norm != "" {
						curProf.privateKeys = append(curProf.privateKeys, norm)
					}
					continue
				}
				if k, v, ok := strings.Cut(trimmed, ":"); ok {
					key, val := strings.TrimSpace(k), strings.TrimSpace(v)
					inPrivateKeys = false
					switch key {
					case "host":
						curProf.host = unquoteYAMLValue(val)
					case "port":
						if p, err := strconv.Atoi(unquoteYAMLValue(val)); err == nil && p > 0 && p <= 65535 {
							curProf.port = p
						}
					case "user":
						curProf.user = unquoteYAMLValue(val)
					case "jumpHost":
						curProf.jumpHost = unquoteYAMLValue(val)
					case "agentForward":
						curProf.agentForward = strings.EqualFold(unquoteYAMLValue(val), "true")
					case "privateKey":
						if norm := normalizeTabbyKeyPath(unquoteYAMLValue(val)); norm != "" {
							curProf.privateKeys = append(curProf.privateKeys, norm)
						}
					case "privateKeys":
						if val == "" {
							inPrivateKeys = true
						} else if strings.HasPrefix(val, "[") && strings.HasSuffix(val, "]") {
							for _, part := range strings.Split(strings.TrimSuffix(strings.TrimPrefix(val, "["), "]"), ",") {
								if norm := normalizeTabbyKeyPath(unquoteYAMLValue(part)); norm != "" {
									curProf.privateKeys = append(curProf.privateKeys, norm)
								}
							}
						}
					}
				}
			}
		}
	}
	flushGroup()
	flushProfile()

	nowPrefix := time.Now().UnixNano()
	var sshProfiles []*tabbyProfile
	var warnings []string
	skippedNonSSH := 0

	for _, p := range profiles {
		if p.profType != "" && p.profType != "ssh" {
			skippedNonSSH++
			continue
		}
		if strings.TrimSpace(p.host) != "" {
			sshProfiles = append(sshProfiles, p)
		}
	}
	if skippedNonSSH > 0 {
		warnings = append(warnings, fmt.Sprintf("Skipped %d non-SSH Tabby profile(s)", skippedNonSSH))
	}

	drafts := make([]ImportedSessionDraft, 0, len(sshProfiles))
	refToID := make(map[string]string)
	identitySet := make(map[string]bool)

	for i, p := range sshProfiles {
		name := strings.TrimSpace(p.name)
		if name == "" {
			name = p.host
		}
		id := fmt.Sprintf("sess_%d_tabby_%d_%s", nowPrefix, i, sanitizeID(name))
		if p.id != "" {
			refToID[p.id] = id
		}
		refToID[name] = id
		refToID[p.host] = id

		folder := defaultFolder
		if g := strings.TrimSpace(p.group); g != "" {
			var chain []string
			visited := make(map[string]bool)
			cur := g
			for cur != "" && !visited[cur] {
				visited[cur] = true
				if nm, ok := groupNames[cur]; ok && nm != "" {
					chain = append([]string{nm}, chain...)
					cur = strings.TrimSpace(groupParents[cur])
				} else {
					if len(chain) == 0 {
						chain = append(chain, cur)
					}
					break
				}
			}
			if len(chain) > 0 {
				folder = strings.Join(chain, "/")
			}
		}

		user := strings.TrimSpace(p.user)
		if user == "" {
			user = defaultUser
		}
		idFile := ""
		if len(p.privateKeys) > 0 {
			idFile = p.privateKeys[0]
			identitySet[idFile] = true
		}

		drafts = append(drafts, ImportedSessionDraft{
			Session: model.Session{
				ID:           id,
				Protocol:     "ssh",
				Name:         name,
				FolderID:     folder,
				Host:         strings.TrimSpace(p.host),
				Port:         p.port,
				Username:     user,
				AgentForward: p.agentForward,
				CredentialID: defaultCredentialID,
			},
			IdentityFile: idFile,
		})
	}

	for i, p := range sshProfiles {
		if jh := strings.TrimSpace(p.jumpHost); jh != "" {
			if targetID, ok := refToID[jh]; ok && targetID != drafts[i].ID {
				drafts[i].JumpHostIDs = append(drafts[i].JumpHostIDs, targetID)
			}
		}
	}

	identityFiles := make([]string, 0, len(identitySet))
	for k := range identitySet {
		identityFiles = append(identityFiles, k)
	}
	return SSHConfigPreview{Sessions: drafts, IdentityFiles: identityFiles, Warnings: warnings}
}

// ParseMobaXtermConfig parses MobaXterm .mxtsessions / MobaXterm.ini exports into NedShell session drafts.
func ParseMobaXtermConfig(rawConfig, defaultFolder, defaultUser, defaultCredentialID string) SSHConfigPreview {
	if strings.TrimSpace(defaultUser) == "" {
		defaultUser = defaultOSUsername()
	}
	if strings.TrimSpace(defaultFolder) == "" {
		defaultFolder = "Imported"
	}

	cleaned := decodeTextWithBOM(rawConfig)
	nowPrefix := time.Now().UnixNano()

	inBookmarks := false
	currentSubRep := ""
	var drafts []ImportedSessionDraft
	var extraJumpDrafts []ImportedSessionDraft
	var warnings []string
	identitySet := make(map[string]bool)
	jumpHostToID := make(map[string]string)

	type pendingGateway struct {
		draftIdx int
		gwHost   string
		gwPort   int
		gwUser   string
	}
	var pendingGateways []pendingGateway

	scanner := bufio.NewScanner(strings.NewReader(cleaned))
	lineIdx := 0
	for scanner.Scan() {
		lineIdx++
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, ";") {
			continue
		}
		if strings.HasPrefix(line, "[") && strings.HasSuffix(line, "]") {
			sec := strings.TrimSuffix(strings.TrimPrefix(line, "["), "]")
			inBookmarks = strings.HasPrefix(sec, "Bookmarks")
			currentSubRep = ""
			continue
		}
		if !inBookmarks {
			continue
		}

		eqIdx := strings.Index(line, "=")
		if eqIdx == -1 {
			continue
		}
		key := strings.TrimSpace(line[:eqIdx])
		val := strings.TrimSpace(line[eqIdx+1:])

		if strings.EqualFold(key, "SubRep") {
			currentSubRep = strings.Trim(strings.ReplaceAll(val, `\`, "/"), "/")
			continue
		}
		if strings.EqualFold(key, "ImgNum") {
			continue
		}

		firstHash := strings.Index(val, "#")
		if firstHash == -1 {
			continue
		}
		restAfterFirst := val[firstHash+1:]
		secondHash := strings.Index(restAfterFirst, "#")
		if secondHash == -1 {
			continue
		}
		payload := restAfterFirst[secondHash+1:]
		if thirdHash := strings.Index(payload, "#"); thirdHash != -1 {
			payload = payload[:thirdHash]
		}

		fields := strings.Split(payload, "%")
		if len(fields) < 2 {
			continue
		}
		protoCode := strings.TrimSpace(fields[0])
		host := strings.TrimSpace(fields[1])
		if host == "" {
			continue
		}

		folder := defaultFolder
		if currentSubRep != "" {
			folder = currentSubRep
		}
		sessID := fmt.Sprintf("sess_%d_moba_%d_%s", nowPrefix, lineIdx, sanitizeID(key))

		switch protoCode {
		case "0": // SSH
			port := 22
			if len(fields) > 2 {
				if p, err := strconv.Atoi(strings.TrimSpace(fields[2])); err == nil && p > 0 && p <= 65535 {
					port = p
				}
			}
			user := defaultUser
			if len(fields) > 3 && strings.TrimSpace(fields[3]) != "" {
				user = strings.TrimSpace(fields[3])
			}
			idFile := ""
			if len(fields) > 14 {
				rawKey := strings.TrimSpace(fields[14])
				if rawKey != "" && !strings.HasPrefix(rawKey, "_CurrentDrive_") {
					idFile = rawKey
					identitySet[idFile] = true
				}
			}
			agentForward := len(fields) > 19 && strings.TrimSpace(fields[19]) == "1"

			draftIdx := len(drafts)
			drafts = append(drafts, ImportedSessionDraft{
				Session: model.Session{
					ID:           sessID,
					Protocol:     "ssh",
					Name:         key,
					FolderID:     folder,
					Host:         host,
					Port:         port,
					Username:     user,
					AgentForward: agentForward,
					CredentialID: defaultCredentialID,
				},
				IdentityFile: idFile,
			})

			if len(fields) > 8 && strings.TrimSpace(fields[8]) != "" {
				gwHost := strings.TrimSpace(fields[8])
				gwPort := 22
				if len(fields) > 9 {
					if p, err := strconv.Atoi(strings.TrimSpace(fields[9])); err == nil && p > 0 && p <= 65535 {
						gwPort = p
					}
				}
				gwUser := defaultUser
				if len(fields) > 10 && strings.TrimSpace(fields[10]) != "" {
					gwUser = strings.TrimSpace(fields[10])
				}
				if at := strings.Index(gwHost, "@"); at != -1 {
					gwUser = gwHost[:at]
					gwHost = gwHost[at+1:]
				}
				pendingGateways = append(pendingGateways, pendingGateway{
					draftIdx: draftIdx,
					gwHost:   gwHost,
					gwPort:   gwPort,
					gwUser:   gwUser,
				})
			}

		case "4": // RDP
			port := 3389
			if len(fields) > 2 {
				if p, err := strconv.Atoi(strings.TrimSpace(fields[2])); err == nil && p > 0 && p <= 65535 {
					port = p
				}
			}
			user, domain := "Administrator", ""
			if len(fields) > 3 && strings.TrimSpace(fields[3]) != "" {
				rawUser := strings.TrimSpace(fields[3])
				if slash := strings.Index(rawUser, `\`); slash != -1 {
					domain = rawUser[:slash]
					user = rawUser[slash+1:]
				} else {
					user = rawUser
				}
			}
			drafts = append(drafts, ImportedSessionDraft{
				Session: model.Session{
					ID:           sessID,
					Protocol:     "rdp",
					Name:         key,
					FolderID:     folder,
					Host:         host,
					Port:         port,
					Username:     user,
					Domain:       domain,
					IgnoreCert:   true,
					CredentialID: defaultCredentialID,
				},
			})

		case "5": // VNC
			port := 5900
			if len(fields) > 2 {
				if p, err := strconv.Atoi(strings.TrimSpace(fields[2])); err == nil && p > 0 && p <= 65535 {
					port = p
				}
			}
			user := ""
			if len(fields) > 3 {
				user = strings.TrimSpace(fields[3])
			}
			drafts = append(drafts, ImportedSessionDraft{
				Session: model.Session{
					ID:           sessID,
					Protocol:     "vnc",
					Name:         key,
					FolderID:     folder,
					Host:         host,
					Port:         port,
					Username:     user,
					CredentialID: defaultCredentialID,
				},
			})

		default:
			warnings = append(warnings, fmt.Sprintf("Skipped unsupported MobaXterm session type %q (%s)", protoCode, key))
		}
	}

	hostToDraftID := make(map[string]string)
	for _, d := range drafts {
		if d.Protocol == "ssh" {
			hostToDraftID[d.Host] = d.ID
			hostToDraftID[d.Name] = d.ID
		}
	}

	for _, pg := range pendingGateways {
		if existingID, ok := hostToDraftID[pg.gwHost]; ok && existingID != drafts[pg.draftIdx].ID {
			drafts[pg.draftIdx].JumpHostIDs = append(drafts[pg.draftIdx].JumpHostIDs, existingID)
			continue
		}
		gwKey := fmt.Sprintf("%s@%s:%d", pg.gwUser, pg.gwHost, pg.gwPort)
		if synthID, ok := jumpHostToID[gwKey]; ok {
			drafts[pg.draftIdx].JumpHostIDs = append(drafts[pg.draftIdx].JumpHostIDs, synthID)
			continue
		}
		synthID := fmt.Sprintf("sess_%d_moba_gw_%d_%s", nowPrefix, len(extraJumpDrafts), sanitizeID(pg.gwHost))
		jumpHostToID[gwKey] = synthID
		drafts[pg.draftIdx].JumpHostIDs = append(drafts[pg.draftIdx].JumpHostIDs, synthID)
		extraJumpDrafts = append(extraJumpDrafts, ImportedSessionDraft{
			Session: model.Session{
				ID:           synthID,
				Protocol:     "ssh",
				Name:         "gw-" + pg.gwHost,
				FolderID:     defaultFolder,
				Host:         pg.gwHost,
				Port:         pg.gwPort,
				Username:     pg.gwUser,
				CredentialID: defaultCredentialID,
			},
		})
	}

	allDrafts := append(extraJumpDrafts, drafts...)
	identityFiles := make([]string, 0, len(identitySet))
	for k := range identitySet {
		identityFiles = append(identityFiles, k)
	}
	return SSHConfigPreview{Sessions: allDrafts, IdentityFiles: identityFiles, Warnings: warnings}
}
