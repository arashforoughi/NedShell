package ssh

import (
	"errors"
	"fmt"
	"net"
	"time"

	gossh "golang.org/x/crypto/ssh"
)

type AgentKey struct {
	Name       string
	PrivateKey []byte
	Passphrase []byte
}

type Hop struct {
	Name         string
	Host         string
	Port         int
	Username     string
	Password     string
	PrivateKey   []byte
	Passphrase   []byte
	AgentForward bool
	AgentKeys    []AgentKey
}

func formatHopLabel(h Hop) string {
	addr := net.JoinHostPort(h.Host, fmt.Sprintf("%d", h.Port))
	if h.Name != "" && h.Name != h.Host {
		return fmt.Sprintf("%s (%s)", h.Name, addr)
	}
	return addr
}

func buildClientConfig(h Hop, hostKeyCallback gossh.HostKeyCallback) (*gossh.ClientConfig, error) {
	if hostKeyCallback == nil {
		return nil, errors.New("host key verification callback is required")
	}

	var authMethods []gossh.AuthMethod

	if len(h.PrivateKey) > 0 {
		var signer gossh.Signer
		var err error
		if len(h.Passphrase) > 0 {
			signer, err = gossh.ParsePrivateKeyWithPassphrase(h.PrivateKey, h.Passphrase)
		} else {
			signer, err = gossh.ParsePrivateKey(h.PrivateKey)
		}
		if err != nil {
			return nil, fmt.Errorf("parse key for %s: %w", formatHopLabel(h), err)
		}
		authMethods = append(authMethods, gossh.PublicKeys(signer))
	}

	if h.Password != "" {
		authMethods = append(authMethods, gossh.Password(h.Password))
	}

	return &gossh.ClientConfig{
		User:            h.Username,
		Auth:            authMethods,
		HostKeyCallback: hostKeyCallback,
		Timeout:         15 * time.Second,
	}, nil
}

// DialChain connects through 0..N jump hosts, verifying every hop's host key via hostKeyCallback.
func DialChain(hops []Hop, hostKeyCallback gossh.HostKeyCallback) (*gossh.Client, func(), error) {
	if len(hops) == 0 {
		return nil, nil, fmt.Errorf("at least one target host is required")
	}

	var clients []*gossh.Client
	cleanup := func() {
		for i := len(clients) - 1; i >= 0; i-- {
			_ = clients[i].Close()
		}
	}

	total := len(hops)
	for i, hop := range hops {
		label := formatHopLabel(hop)
		cfg, err := buildClientConfig(hop, hostKeyCallback)
		if err != nil {
			cleanup()
			return nil, nil, fmt.Errorf("hop %d/%d (%s): %w", i+1, total, label, err)
		}

		addr := net.JoinHostPort(hop.Host, fmt.Sprintf("%d", hop.Port))
		var client *gossh.Client

		if i == 0 {
			client, err = gossh.Dial("tcp", addr, cfg)
			if err != nil {
				cleanup()
				return nil, nil, fmt.Errorf("hop 1/%d (%s): %w", total, label, err)
			}
		} else {
			prevLabel := formatHopLabel(hops[i-1])
			conn, err := clients[i-1].Dial("tcp", addr)
			if err != nil {
				cleanup()
				return nil, nil, fmt.Errorf("hop %d/%d (%s) via %s: %w", i+1, total, label, prevLabel, err)
			}
			ncc, chans, reqs, err := gossh.NewClientConn(conn, addr, cfg)
			if err != nil {
				_ = conn.Close()
				cleanup()
				return nil, nil, fmt.Errorf("hop %d/%d (%s) ssh handshake: %w", i+1, total, label, err)
			}
			client = gossh.NewClient(ncc, chans, reqs)
		}

		clients = append(clients, client)
	}

	return clients[len(clients)-1], cleanup, nil
}
