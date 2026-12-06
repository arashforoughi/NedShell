package ssh

import (
	"bufio"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/arashforoughi/NedShell/internal/model"
)

type ImportedSessionDraft struct {
	model.Session
	IdentityFile string `json:"identity_file,omitempty"`
}

type SSHConfigPreview struct {
	Sessions      []ImportedSessionDraft `json:"sessions"`
	IdentityFiles []string               `json:"identity_files"`
	Warnings      []string               `json:"warnings,omitempty"`
}

type rawHostBlock struct {
	aliases      []string
	hostName     string
	user         string
	port         int
	identityFile string
	proxyJump    string
}

var nonAlnum = regexp.MustCompile(`[^a-zA-Z0-9_-]+`)

func sanitizeID(s string) string {
	clean := nonAlnum.ReplaceAllString(s, "_")
	return strings.Trim(clean, "_")
}

func stripInlineComment(line string) string {
	inQuotes := false
	for i := 0; i < len(line); i++ {
		if line[i] == '"' {
			inQuotes = !inQuotes
		} else if line[i] == '#' && !inQuotes {
			return strings.TrimSpace(line[:i])
		}
	}
	return strings.TrimSpace(line)
}

func splitDirective(line string) (string, string) {
	line = stripInlineComment(line)
	if line == "" {
		return "", ""
	}
	// Support both "Key Value" and "Key=Value" syntax
	idx := strings.IndexAny(line, " \t=")
	if idx == -1 {
		return strings.ToLower(line), ""
	}
	key := strings.ToLower(strings.TrimSpace(line[:idx]))
	val := strings.TrimSpace(line[idx+1:])
	val = strings.TrimPrefix(val, "=")
	val = strings.TrimSpace(val)
	val = strings.Trim(val, `"`)
	return key, val
}

func isWildcardPattern(alias string) bool {
	return strings.ContainsAny(alias, "*?!")
}

// ParseSSHConfig parses OpenSSH client configuration text into NedShell session drafts.
func ParseSSHConfig(rawConfig, defaultFolder, defaultUser, defaultCredentialID string) SSHConfigPreview {
	if defaultUser == "" {
		defaultUser = "root"
	}

	var blocks []*rawHostBlock
	var current *rawHostBlock
	var warnings []string

	scanner := bufio.NewScanner(strings.NewReader(rawConfig))
	for scanner.Scan() {
		key, val := splitDirective(scanner.Text())
		if key == "" || val == "" {
			continue
		}

		if key == "host" {
			var concreteAliases []string
			for _, field := range strings.Fields(val) {
				if !isWildcardPattern(field) {
					concreteAliases = append(concreteAliases, field)
				}
			}
			if len(concreteAliases) == 0 {
				// Skip wildcard-only blocks such as "Host *"
				current = nil
				continue
			}
			current = &rawHostBlock{
				aliases: concreteAliases,
				port:    22,
			}
			blocks = append(blocks, current)
			continue
		}

		if current == nil {
			continue
		}

		switch key {
		case "hostname":
			current.hostName = val
		case "user":
			current.user = val
		case "port":
			if p, err := strconv.Atoi(val); err == nil && p > 0 && p <= 65535 {
				current.port = p
			} else {
				warnings = append(warnings, fmt.Sprintf("invalid port %q on host %s; defaulted to 22", val, current.aliases[0]))
			}
		case "identityfile":
			if current.identityFile == "" {
				current.identityFile = val
			}
		case "proxyjump":
			if !strings.EqualFold(val, "none") {
				current.proxyJump = val
			}
		}
	}

	nowPrefix := time.Now().UnixNano()
	aliasToID := make(map[string]string)
	drafts := make([]ImportedSessionDraft, 0, len(blocks))
	identitySet := make(map[string]bool)

	// Pass 1: Assign session IDs and index all aliases so forward ProxyJump references resolve
	for i, b := range blocks {
		primary := b.aliases[0]
		id := fmt.Sprintf("sess_%d_%d_%s", nowPrefix, i, sanitizeID(primary))
		for _, a := range b.aliases {
			aliasToID[a] = id
		}

		host := b.hostName
		if host == "" {
			host = primary
		}
		user := b.user
		if user == "" {
			user = defaultUser
		}
		if b.identityFile != "" {
			identitySet[b.identityFile] = true
		}

		drafts = append(drafts, ImportedSessionDraft{
			Session: model.Session{
				ID:           id,
				Name:         primary,
				FolderID:     defaultFolder,
				Host:         host,
				Port:         b.port,
				Username:     user,
				CredentialID: defaultCredentialID,
			},
			IdentityFile: b.identityFile,
		})
	}

	// Pass 2: Resolve comma-separated ProxyJump chains (supporting aliases or inline user@host:port)
	var extraJumpSessions []ImportedSessionDraft
	inlineJumpMap := make(map[string]string)

	for i, b := range blocks {
		if b.proxyJump == "" {
			continue
		}
		hops := strings.Split(b.proxyJump, ",")
		for _, rawHop := range hops {
			hopSpec := strings.TrimSpace(rawHop)
			if hopSpec == "" {
				continue
			}

			// Strip optional user@ and :port to check if hop matches a named Host alias
			aliasCandidate := hopSpec
			if at := strings.Index(aliasCandidate, "@"); at != -1 {
				aliasCandidate = aliasCandidate[at+1:]
			}
			if colon := strings.LastIndex(aliasCandidate, ":"); colon != -1 {
				aliasCandidate = aliasCandidate[:colon]
			}

			if targetID, ok := aliasToID[aliasCandidate]; ok {
				drafts[i].JumpHostIDs = append(drafts[i].JumpHostIDs, targetID)
				continue
			}

			// Synthesize a standalone jump host session for inline ProxyJump targets (e.g., ubuntu@10.0.0.1:2222)
			if existingID, ok := inlineJumpMap[hopSpec]; ok {
				drafts[i].JumpHostIDs = append(drafts[i].JumpHostIDs, existingID)
				continue
			}

			jumpUser := defaultUser
			jumpHost := hopSpec
			jumpPort := 22

			if at := strings.Index(jumpHost, "@"); at != -1 {
				jumpUser = jumpHost[:at]
				jumpHost = jumpHost[at+1:]
			}
			if colon := strings.LastIndex(jumpHost, ":"); colon != -1 {
				if p, err := strconv.Atoi(jumpHost[colon+1:]); err == nil && p > 0 {
					jumpPort = p
					jumpHost = jumpHost[:colon]
				}
			}

			synthID := fmt.Sprintf("sess_%d_jump_%d_%s", nowPrefix, len(extraJumpSessions), sanitizeID(jumpHost))
			inlineJumpMap[hopSpec] = synthID
			drafts[i].JumpHostIDs = append(drafts[i].JumpHostIDs, synthID)

			extraJumpSessions = append(extraJumpSessions, ImportedSessionDraft{
				Session: model.Session{
					ID:           synthID,
					Name:         "jump-" + jumpHost,
					FolderID:     defaultFolder,
					Host:         jumpHost,
					Port:         jumpPort,
					Username:     jumpUser,
					CredentialID: defaultCredentialID,
				},
			})
		}
	}

	allDrafts := append(extraJumpSessions, drafts...)
	identityFiles := make([]string, 0, len(identitySet))
	for f := range identitySet {
		identityFiles = append(identityFiles, f)
	}

	return SSHConfigPreview{
		Sessions:      allDrafts,
		IdentityFiles: identityFiles,
		Warnings:      warnings,
	}
}
