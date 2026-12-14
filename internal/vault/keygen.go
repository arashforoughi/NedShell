package vault

import (
	"crypto/ed25519"
	"crypto/rand"
	"crypto/rsa"
	"encoding/pem"
	"fmt"
	"strings"
	"time"

	"github.com/arashforoughi/NedShell/internal/model"
	gossh "golang.org/x/crypto/ssh"
)

// GenerateSSHKeypair generates a new Ed25519 or RSA-4096 OpenSSH keypair and returns a ready-to-store Credential.
func GenerateSSHKeypair(name, algorithm, passphrase, comment string) (model.Credential, error) {
	cleanName := strings.TrimSpace(name)
	if cleanName == "" {
		return model.Credential{}, fmt.Errorf("credential name is required")
	}
	cleanComment := strings.TrimSpace(comment)
	if cleanComment == "" {
		cleanComment = strings.ToLower(strings.ReplaceAll(cleanName, " ", "-")) + "@nedshell"
	}

	algo := strings.ToLower(strings.TrimSpace(algorithm))
	if algo == "" {
		algo = "ed25519"
	}

	var privAny any
	var pubAny any

	switch algo {
	case "ed25519":
		pub, priv, err := ed25519.GenerateKey(rand.Reader)
		if err != nil {
			return model.Credential{}, fmt.Errorf("generate ed25519 key: %w", err)
		}
		privAny = priv
		pubAny = pub
	case "rsa", "rsa-4096":
		priv, err := rsa.GenerateKey(rand.Reader, 4096)
		if err != nil {
			return model.Credential{}, fmt.Errorf("generate rsa-4096 key: %w", err)
		}
		privAny = priv
		pubAny = &priv.PublicKey
	default:
		return model.Credential{}, fmt.Errorf("unsupported algorithm %q (supported: ed25519, rsa)", algorithm)
	}

	var pemBlock *pem.Block
	var err error
	if passphrase != "" {
		pemBlock, err = gossh.MarshalPrivateKeyWithPassphrase(privAny, cleanComment, []byte(passphrase))
	} else {
		pemBlock, err = gossh.MarshalPrivateKey(privAny, cleanComment)
	}
	if err != nil {
		return model.Credential{}, fmt.Errorf("marshal openssh private key: %w", err)
	}

	sshPub, err := gossh.NewPublicKey(pubAny)
	if err != nil {
		return model.Credential{}, fmt.Errorf("derive openssh public key: %w", err)
	}

	pubLine := strings.TrimSpace(string(gossh.MarshalAuthorizedKey(sshPub)))
	if cleanComment != "" {
		pubLine = pubLine + " " + cleanComment
	}

	return model.Credential{
		ID:          fmt.Sprintf("cred_%d", time.Now().UnixNano()),
		Name:        cleanName,
		Type:        "key",
		PrivateKey:  string(pem.EncodeToMemory(pemBlock)),
		Passphrase:  passphrase,
		PublicKey:   pubLine,
		Fingerprint: gossh.FingerprintSHA256(sshPub),
	}, nil
}

// DerivePublicKeyInfo parses an existing private key PEM to extract its OpenSSH authorized_keys line and SHA256 fingerprint.
func DerivePublicKeyInfo(privateKeyPEM, passphrase string) (string, string) {
	raw := []byte(strings.TrimSpace(privateKeyPEM))
	if len(raw) == 0 {
		return "", ""
	}
	var signer gossh.Signer
	var err error
	if passphrase != "" {
		signer, err = gossh.ParsePrivateKeyWithPassphrase(raw, []byte(passphrase))
	} else {
		signer, err = gossh.ParsePrivateKey(raw)
	}
	if err != nil || signer == nil {
		return "", ""
	}
	pub := signer.PublicKey()
	return strings.TrimSpace(string(gossh.MarshalAuthorizedKey(pub))), gossh.FingerprintSHA256(pub)
}

// PublicKeyInfoFromAuthorizedKey parses an OpenSSH .pub file line to extract its canonical line and SHA256 fingerprint.
func PublicKeyInfoFromAuthorizedKey(pubLine string) (string, string) {
	trimmed := strings.TrimSpace(pubLine)
	if trimmed == "" {
		return "", ""
	}
	pub, _, _, _, err := gossh.ParseAuthorizedKey([]byte(trimmed))
	if err != nil || pub == nil {
		return trimmed, ""
	}
	return trimmed, gossh.FingerprintSHA256(pub)
}
