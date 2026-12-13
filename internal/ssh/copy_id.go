package ssh

import (
	"bytes"
	"context"
	"fmt"
	"strings"
	"time"

	gossh "golang.org/x/crypto/ssh"
)

const installAuthorizedKeyScript = `umask 077
mkdir -p ~/.ssh
chmod 700 ~/.ssh
touch ~/.ssh/authorized_keys
chmod 600 ~/.ssh/authorized_keys
KEY_LINE=$(cat)
KEY_DATA=$(printf "%s" "$KEY_LINE" | awk "{print \$1\" \"\$2}")
if [ -z "$KEY_DATA" ]; then
  echo "INVALID_KEY" >&2
  exit 1
fi
if grep -Fq "$KEY_DATA" ~/.ssh/authorized_keys 2>/dev/null; then
  echo "ALREADY_EXISTS"
else
  if [ -s ~/.ssh/authorized_keys ] && [ "$(tail -c1 ~/.ssh/authorized_keys | wc -l)" -eq 0 ]; then
    printf "\n" >> ~/.ssh/authorized_keys
  fi
  printf "%s\n" "$KEY_LINE" >> ~/.ssh/authorized_keys
  echo "DEPLOYED"
fi
`

// DeployPublicKey appends an OpenSSH public key line to ~/.ssh/authorized_keys on the target host
// (traversing any configured jump hosts), enforcing 0700/0600 permissions and avoiding duplicates.
func DeployPublicKey(hops []Hop, hostKeyCallback gossh.HostKeyCallback, publicKeyLine string) (bool, error) {
	cleanLine := strings.TrimSpace(publicKeyLine)
	if cleanLine == "" {
		return false, fmt.Errorf("public key is empty")
	}
	if strings.ContainsAny(cleanLine, "\r\n") {
		return false, fmt.Errorf("public key must be a single line")
	}
	if _, _, _, _, err := gossh.ParseAuthorizedKey([]byte(cleanLine)); err != nil {
		return false, fmt.Errorf("invalid OpenSSH public key: %w", err)
	}

	client, cleanup, err := DialChain(hops, hostKeyCallback)
	if err != nil {
		return false, err
	}
	defer cleanup()

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	sess, err := client.NewSession()
	if err != nil {
		return false, fmt.Errorf("open ssh session: %w", err)
	}
	defer sess.Close()

	var stdout, stderr bytes.Buffer
	sess.Stdin = strings.NewReader(cleanLine + "\n")
	sess.Stdout = &stdout
	sess.Stderr = &stderr

	done := make(chan error, 1)
	go func() {
		done <- sess.Run("LC_ALL=C sh -c '" + installAuthorizedKeyScript + "'")
	}()

	select {
	case <-ctx.Done():
		_ = sess.Signal(gossh.SIGKILL)
		_ = sess.Close()
		return false, fmt.Errorf("public key deployment timed out")
	case runErr := <-done:
		if runErr != nil {
			errDetail := strings.TrimSpace(stderr.String())
			if errDetail != "" {
				return false, fmt.Errorf("%s (%w)", errDetail, runErr)
			}
			return false, runErr
		}
	}

	status := strings.TrimSpace(stdout.String())
	return status == "ALREADY_EXISTS", nil
}
