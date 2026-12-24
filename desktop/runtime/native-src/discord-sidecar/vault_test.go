package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"

	"github.com/zalando/go-keyring"
)

type memoryKeyStore struct {
	mu   sync.Mutex
	data map[string]string
}

func newMemoryKeyStore() *memoryKeyStore {
	return &memoryKeyStore{data: make(map[string]string)}
}

func (m *memoryKeyStore) Get(service, account string) (string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	val, ok := m.data[service+"\x00"+account]
	if !ok {
		return "", keyring.ErrNotFound
	}
	return val, nil
}

func (m *memoryKeyStore) Set(service, account, secret string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.data[service+"\x00"+account] = secret
	return nil
}

func (m *memoryKeyStore) Delete(service, account string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	key := service + "\x00" + account
	if _, ok := m.data[key]; !ok {
		return keyring.ErrNotFound
	}
	delete(m.data, key)
	return nil
}

func TestSessionVaultEncryptsMultipleAccountsAtRestAndRejectsTampering(t *testing.T) {
	dir := t.TempDir()
	keys := newMemoryKeyStore()
	vault := newSessionVault(dir, keys)

	const tokA = "synthetic-secret-token-account-alpha-987654321"
	const tokB = "synthetic-secret-token-account-beta-123456789"

	if err := vault.Save("100001", tokA); err != nil {
		t.Fatalf("save A: %v", err)
	}
	if err := vault.Save("100002", tokB); err != nil {
		t.Fatalf("save B: %v", err)
	}

	vaultFile := filepath.Join(dir, vaultFileName)
	raw, err := os.ReadFile(vaultFile)
	if err != nil {
		t.Fatalf("read vault file: %v", err)
	}
	if strings.Contains(string(raw), tokA) || strings.Contains(string(raw), tokB) {
		t.Fatalf("plaintext session token leaked into vault file on disk!")
	}
	if strings.Contains(string(raw), "100001") || strings.Contains(string(raw), "100002") {
		t.Fatalf("account ids should be inside encrypted ciphertext, not plaintext!")
	}
	info, err := os.Stat(vaultFile)
	if err != nil {
		t.Fatalf("stat vault file: %v", err)
	}
	// Windows reports a writable file as 0666. vault.go skips chmod there
	// because the NTFS ACL, not the Unix mode, is the access control.
	if runtime.GOOS != "windows" && info.Mode().Perm() != 0o600 {
		t.Fatalf("vault file permissions = %o, want 0600", info.Mode().Perm())
	}

	// Reload from disk with same keychain master key.
	reloaded := newSessionVault(dir, keys)
	accounts, legacy, err := reloaded.LoadAll()
	if err != nil {
		t.Fatalf("LoadAll: %v", err)
	}
	if legacy != "" {
		t.Fatalf("unexpected legacy token: %q", legacy)
	}
	if accounts["100001"] != tokA || accounts["100002"] != tokB || len(accounts) != 2 {
		t.Fatalf("loaded accounts mismatch: count=%d", len(accounts))
	}

	// Delete only account A; account B remains intact.
	if err := reloaded.Delete("100001", tokA); err != nil {
		t.Fatalf("delete A: %v", err)
	}
	afterDelete, _, err := reloaded.LoadAll()
	if err != nil {
		t.Fatalf("LoadAll after delete: %v", err)
	}
	if len(afterDelete) != 1 || afterDelete["100002"] != tokB {
		t.Fatalf("expected only account B after deleting A, got %d accounts", len(afterDelete))
	}

	// Tampering with ciphertext must fail GCM authentication cleanly without leaking tokens.
	var env encryptedEnvelope
	rawAfter, _ := os.ReadFile(vaultFile)
	if err := json.Unmarshal(rawAfter, &env); err != nil {
		t.Fatalf("unmarshal envelope: %v", err)
	}
	corrupted := []byte(env.Ciphertext)
	if corrupted[0] == 'A' {
		corrupted[0] = 'B'
	} else {
		corrupted[0] = 'A'
	}
	env.Ciphertext = string(corrupted)
	badBytes, _ := json.Marshal(env)
	if err := os.WriteFile(vaultFile, badBytes, 0o600); err != nil {
		t.Fatal(err)
	}
	_, _, tamperErr := reloaded.LoadAll()
	if tamperErr == nil {
		t.Fatal("expected tampered ciphertext to fail decryption")
	}
	if strings.Contains(tamperErr.Error(), tokB) {
		t.Fatal("error message leaked token material")
	}
}

func TestSessionVaultPreservesLegacyDefaultKeychainEntry(t *testing.T) {
	dir := t.TempDir()
	keys := newMemoryKeyStore()
	const legacyTok = "synthetic-legacy-single-account-token"
	_ = keys.Set(keyringService, keyringAccount, legacyTok)

	vault := newSessionVault(dir, keys)
	accounts, legacy, err := vault.LoadAll()
	if err != nil {
		t.Fatalf("LoadAll: %v", err)
	}
	if len(accounts) != 0 || legacy != legacyTok {
		t.Fatalf("expected legacy token restored without regression; len=%d legacyMatch=%v", len(accounts), legacy == legacyTok)
	}

	// Logging out the legacy account cleans up the default keychain slot.
	if err := vault.Delete("legacy-user", legacyTok); err != nil {
		t.Fatalf("Delete legacy: %v", err)
	}
	if _, err := keys.Get(keyringService, keyringAccount); err != keyring.ErrNotFound {
		t.Fatalf("expected legacy keychain slot deleted, got err=%v", err)
	}
}

func TestSessionVaultLogoutClearsMigratedLegacyAfterReauthAndPreservesUnrelatedLegacy(t *testing.T) {
	for _, mode := range []struct {
		name   string
		useDir bool
	}{
		{name: "encrypted-file-vault", useDir: true},
		{name: "keyring-only", useDir: false},
	} {
		t.Run(mode.name, func(t *testing.T) {
			dir := ""
			if mode.useDir {
				dir = t.TempDir()
			}
			keys := newMemoryKeyStore()
			const legacyTokA = "synthetic-legacy-token-acct-A-old"
			const newTokA = "synthetic-new-token-acct-A-reauthed"
			const tokB = "synthetic-token-acct-B"

			// Seed legacy "default" keychain slot for account A.
			_ = keys.Set(keyringService, keyringAccount, legacyTokA)
			vault := newSessionVault(dir, keys)

			// 1. Migrate legacy token into vault for account A, add account B.
			if err := vault.SaveMigratedLegacy("acct-A", legacyTokA); err != nil {
				t.Fatalf("SaveMigratedLegacy: %v", err)
			}
			if err := vault.Save("acct-B", tokB); err != nil {
				t.Fatalf("Save B: %v", err)
			}

			// 2. Re-authenticate account A with a brand new token.
			if err := vault.Save("acct-A", newTokA); err != nil {
				t.Fatalf("Save re-auth A: %v", err)
			}

			// 3. Logging out unrelated account B MUST preserve A's legacy slot.
			if err := vault.Delete("acct-B", tokB); err != nil {
				t.Fatalf("Delete B: %v", err)
			}
			if got, err := keys.Get(keyringService, keyringAccount); err != nil || got != legacyTokA {
				t.Fatalf("logging out unrelated account B modified legacy slot: err=%v match=%v", err, got == legacyTokA)
			}

			// 4. Logging out account A with newTokA MUST ALSO remove the migrated legacy slot.
			if err := vault.Delete("acct-A", newTokA); err != nil {
				t.Fatalf("Delete A: %v", err)
			}
			if _, err := keys.Get(keyringService, keyringAccount); err != keyring.ErrNotFound {
				t.Fatalf("expected migrated legacy slot removed after re-authed logout, got err=%v", err)
			}

			// 5. Reloading from a fresh vault instance must NOT restore account A.
			reloaded := newSessionVault(dir, keys)
			accounts, legacy, err := reloaded.LoadAll()
			if err != nil {
				t.Fatalf("LoadAll after logout: %v", err)
			}
			if len(accounts) != 0 || legacy != "" {
				t.Fatalf("expected empty vault and empty legacy after logout, got accounts=%d legacyEmpty=%v", len(accounts), legacy == "")
			}

			// 6. Unrelated legacy token belonging to another account is NOT deleted when logging out acct-X.
			const unrelatedLegacy = "synthetic-unrelated-legacy-other-user"
			_ = keys.Set(keyringService, keyringAccount, unrelatedLegacy)
			if err := reloaded.Save("acct-X", "synthetic-token-X"); err != nil {
				t.Fatalf("Save X: %v", err)
			}
			if err := reloaded.Delete("acct-X", "synthetic-token-X"); err != nil {
				t.Fatalf("Delete X: %v", err)
			}
			if got, err := keys.Get(keyringService, keyringAccount); err != nil || got != unrelatedLegacy {
				t.Fatalf("unrelated legacy slot should be preserved, got err=%v match=%v", err, got == unrelatedLegacy)
			}
		})
	}
}
