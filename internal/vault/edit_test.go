package vault

import (
	"errors"
	"testing"

	"github.com/arashforoughi/NedShell/internal/model"
)

func TestUpsertCredentialEditPreservesSecretAndBlocksReadOnly(t *testing.T) {
	dir := t.TempDir()
	store, err := NewStore(dir)
	if err != nil {
		t.Fatalf("NewStore failed: %v", err)
	}
	if err := store.Unlock("test-master-pass"); err != nil {
		t.Fatalf("Unlock failed: %v", err)
	}

	orig := model.Credential{
		ID:       "cred_edit_1",
		Name:     "Prod DB",
		Type:     "password",
		Password: "initial-password-123",
	}
	if err := store.UpsertCredential(orig); err != nil {
		t.Fatalf("create credential failed: %v", err)
	}

	// 1. Rename without passing password must preserve existing password
	if err := store.UpsertCredential(model.Credential{
		ID:   "cred_edit_1",
		Name: "Prod DB Renamed",
		Type: "password",
	}); err != nil {
		t.Fatalf("rename credential failed: %v", err)
	}

	got, ok := store.vault.Credentials["cred_edit_1"]
	if !ok {
		t.Fatalf("credential missing after rename")
	}
	if got.Name != "Prod DB Renamed" || got.Password != "initial-password-123" {
		t.Fatalf("expected preserved password after rename, got %+v", got)
	}

	// 2. Updating password must overwrite it
	if err := store.UpsertCredential(model.Credential{
		ID:       "cred_edit_1",
		Name:     "Prod DB Renamed",
		Type:     "password",
		Password: "rotated-password-456",
	}); err != nil {
		t.Fatalf("update password failed: %v", err)
	}
	if store.vault.Credentials["cred_edit_1"].Password != "rotated-password-456" {
		t.Fatalf("expected rotated password, got %q", store.vault.Credentials["cred_edit_1"].Password)
	}

	// 3. Read-only credential must reject edits
	store.vault.Credentials["cred_ro"] = model.Credential{
		ID:       "cred_ro",
		Name:     "id_ed25519",
		Type:     "key",
		ReadOnly: true,
		Source:   "local_ssh",
	}
	err = store.UpsertCredential(model.Credential{
		ID:   "cred_ro",
		Name: "Tampered",
		Type: "key",
	})
	if !errors.Is(err, ErrReadOnlyCredential) {
		t.Fatalf("expected ErrReadOnlyCredential, got %v", err)
	}
}
