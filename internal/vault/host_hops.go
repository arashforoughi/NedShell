package vault

import (
	"errors"
	"sort"

	"github.com/arashforoughi/NedShell/internal/ssh"
)

// BuildHostMachineHops returns candidate SSH hops (keys first, then passwords) from unlocked Vault credentials.
func (s *Store) BuildHostMachineHops(name, host string, port int, username string) ([]ssh.Hop, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	if !s.unlocked {
		return nil, errors.New("vault is locked")
	}

	ids := make([]string, 0, len(s.vault.Credentials))
	for id := range s.vault.Credentials {
		ids = append(ids, id)
	}
	sort.Strings(ids)

	var keyHops []ssh.Hop
	var passHops []ssh.Hop

	for _, id := range ids {
		c := s.vault.Credentials[id]
		h := ssh.Hop{
			Name:     name,
			Host:     host,
			Port:     port,
			Username: username,
		}
		if c.PrivateKey != "" {
			h.PrivateKey = []byte(c.PrivateKey)
			if c.Passphrase != "" {
				h.Passphrase = []byte(c.Passphrase)
			}
			keyHops = append(keyHops, h)
		} else if c.Password != "" {
			h.Password = c.Password
			passHops = append(passHops, h)
		}
	}

	out := append(keyHops, passHops...)
	if len(out) == 0 {
		return nil, errors.New("no unlocked SSH keys or passwords found in Vault")
	}
	return out, nil
}
