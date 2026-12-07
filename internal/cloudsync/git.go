package cloudsync

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/go-git/go-git/v5"
	"github.com/go-git/go-git/v5/config"
	"github.com/go-git/go-git/v5/plumbing"
	"github.com/go-git/go-git/v5/plumbing/object"
	"github.com/go-git/go-git/v5/plumbing/transport/http"
)

type gitRepoClient struct {
	repoURL string
	branch  string
	auth    *http.BasicAuth
}

func newGitRepoClient(cfg SyncConfig) (*gitRepoClient, error) {
	repo := strings.TrimSpace(cfg.GitAddress)
	if repo == "" {
		return nil, fmt.Errorf("git repository address is required")
	}
	branch := strings.TrimSpace(cfg.GitBranch)
	if branch == "" {
		branch = "main"
	}
	var auth *http.BasicAuth
	if tok := strings.TrimSpace(cfg.GitToken); tok != "" {
		auth = &http.BasicAuth{Username: "git", Password: tok}
	}
	return &gitRepoClient{repoURL: repo, branch: branch, auth: auth}, nil
}

func (g *gitRepoClient) Test(ctx context.Context) error {
	rem := git.NewRemote(nil, &config.RemoteConfig{
		Name: "origin",
		URLs: []string{g.repoURL},
	})
	_, err := rem.ListContext(ctx, &git.ListOptions{Auth: g.auth})
	if err != nil {
		return fmt.Errorf("git remote connection failed: %w", err)
	}
	return nil
}

func (g *gitRepoClient) PushDir(ctx context.Context, dataDir string) error {
	tmpDir, err := os.MkdirTemp("", "nedshell-git-push-*")
	if err != nil {
		return err
	}
	defer os.RemoveAll(tmpDir)

	repo, err := git.PlainCloneContext(ctx, tmpDir, false, &git.CloneOptions{
		URL:           g.repoURL,
		Auth:          g.auth,
		ReferenceName: plumbing.NewBranchReferenceName(g.branch),
		SingleBranch:  true,
		Depth:         1,
	})
	if err != nil {
		// Initialize fresh repo if remote is empty
		repo, err = git.PlainInit(tmpDir, false)
		if err != nil {
			return err
		}
		_, _ = repo.CreateRemote(&config.RemoteConfig{Name: "origin", URLs: []string{g.repoURL}})
	}

	wt, err := repo.Worktree()
	if err != nil {
		return err
	}

	for _, name := range syncManagedFiles {
		src := filepath.Join(dataDir, name)
		dst := filepath.Join(tmpDir, name)
		data, err := os.ReadFile(src)
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return err
		}
		if err := os.WriteFile(dst, data, 0600); err != nil {
			return err
		}
		_, _ = wt.Add(name)
	}

	status, err := wt.Status()
	if err == nil && status.IsClean() {
		return nil
	}

	_, err = wt.Commit("chore(sync): update NedShell vault and sessions", &git.CommitOptions{
		Author: &object.Signature{
			Name:  "NedShell Sync",
			Email: "sync@nedshell.local",
			When:  time.Now().UTC(),
		},
	})
	if err != nil {
		return err
	}

	refSpec := config.RefSpec(fmt.Sprintf("HEAD:refs/heads/%s", g.branch))
	return repo.PushContext(ctx, &git.PushOptions{
		RemoteName: "origin",
		Auth:       g.auth,
		RefSpecs:   []config.RefSpec{refSpec},
	})
}

func (g *gitRepoClient) PullDir(ctx context.Context, dataDir string) error {
	tmpDir, err := os.MkdirTemp("", "nedshell-git-pull-*")
	if err != nil {
		return err
	}
	defer os.RemoveAll(tmpDir)

	_, err = git.PlainCloneContext(ctx, tmpDir, false, &git.CloneOptions{
		URL:           g.repoURL,
		Auth:          g.auth,
		ReferenceName: plumbing.NewBranchReferenceName(g.branch),
		SingleBranch:  true,
		Depth:         1,
	})
	if err != nil {
		return fmt.Errorf("git clone failed: %w", err)
	}

	if err := os.MkdirAll(dataDir, 0700); err != nil {
		return err
	}
	for _, name := range syncManagedFiles {
		src := filepath.Join(tmpDir, name)
		data, err := os.ReadFile(src)
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return err
		}
		if err := os.WriteFile(filepath.Join(dataDir, name), data, 0600); err != nil {
			return err
		}
	}
	return nil
}
