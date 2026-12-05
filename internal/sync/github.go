package sync

import (
	"errors"
	"os"
	"time"

	"github.com/go-git/go-git/v5"
	"github.com/go-git/go-git/v5/plumbing/object"
	"github.com/go-git/go-git/v5/plumbing/transport/http"
)

type GitSyncer struct {
	LocalDir string
	RepoURL  string
	Token    string
}

func (g *GitSyncer) auth() *http.BasicAuth {
	return &http.BasicAuth{
		Username: "git",
		Password: g.Token,
	}
}

func (g *GitSyncer) Pull() error {
	if _, err := os.Stat(g.LocalDir + "/.git"); os.IsNotExist(err) {
		_, err := git.PlainClone(g.LocalDir, false, &git.CloneOptions{
			URL:  g.RepoURL,
			Auth: g.auth(),
		})
		return err
	}

	repo, err := git.PlainOpen(g.LocalDir)
	if err != nil {
		return err
	}

	wt, err := repo.Worktree()
	if err != nil {
		return err
	}

	err = wt.Pull(&git.PullOptions{
		RemoteName: "origin",
		Auth:       g.auth(),
	})
	if errors.Is(err, git.NoErrAlreadyUpToDate) {
		return nil
	}
	return err
}

func (g *GitSyncer) Push(message string) error {
	repo, err := git.PlainOpen(g.LocalDir)
	if err != nil {
		return err
	}

	wt, err := repo.Worktree()
	if err != nil {
		return err
	}

	if _, err := wt.Add("."); err != nil {
		return err
	}

	status, err := wt.Status()
	if err != nil || status.IsClean() {
		return err
	}

	_, err = wt.Commit(message, &git.CommitOptions{
		Author: &object.Signature{
			Name:  "NedShell Vault Sync",
			Email: "sync@nedshell.local",
			When:  time.Now(),
		},
	})
	if err != nil {
		return err
	}

	return repo.Push(&git.PushOptions{
		RemoteName: "origin",
		Auth:       g.auth(),
	})
}
