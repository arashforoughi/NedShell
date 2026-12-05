package ssh

import (
	"fmt"
	"net"
	"time"

	gossh "golang.org/x/crypto/ssh"
)

type Hop struct {
	Host       string
	Port       int
	Username   string
	Password   string
	PrivateKey []byte
	Passphrase []byte
}

func buildClientConfig(h Hop) (*gossh.ClientConfig, error) {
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
			return nil, fmt.Errorf("parse key for %s: %w", h.Host, err)
		}
		authMethods = append(authMethods, gossh.PublicKeys(signer))
	}

	if h.Password != "" {
		authMethods = append(authMethods, gossh.Password(h.Password))
	}

	return &gossh.ClientConfig{
		User:            h.Username,
		Auth:            authMethods,
		HostKeyCallback: gossh.InsecureIgnoreHostKey(),
		Timeout:         15 * time.Second,
	}, nil
}

func DialChain(hops []Hop) (*gossh.Client, func(), error) {
	if len(hops) == 0 {
		return nil, nil, fmt.Errorf("at least one target host is required")
	}

	var clients []*gossh.Client
	cleanup := func() {
		for i := len(clients) - 1; i >= 0; i-- {
			_ = clients[i].Close()
		}
	}

	for i, hop := range hops {
		cfg, err := buildClientConfig(hop)
		if err != nil {
			cleanup()
			return nil, nil, err
		}

		addr := net.JoinHostPort(hop.Host, fmt.Sprintf("%d", hop.Port))
		var client *gossh.Client

		if i == 0 {
			client, err = gossh.Dial("tcp", addr, cfg)
			if err != nil {
				cleanup()
				return nil, nil, fmt.Errorf("dial hop %s: %w", addr, err)
			}
		} else {
			conn, err := clients[i-1].Dial("tcp", addr)
			if err != nil {
				cleanup()
				return nil, nil, fmt.Errorf("jump to %s: %w", addr, err)
			}
			ncc, chans, reqs, err := gossh.NewClientConn(conn, addr, cfg)
			if err != nil {
				_ = conn.Close()
				cleanup()
				return nil, nil, fmt.Errorf("ssh handshake %s: %w", addr, err)
			}
			client = gossh.NewClient(ncc, chans, reqs)
		}

		clients = append(clients, client)
	}

	return clients[len(clients)-1], cleanup, nil
}
