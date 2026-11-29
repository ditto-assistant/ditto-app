package main

import (
	"encoding/json"
	"os"
	"path/filepath"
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
	if info.Mode().Perm() != 0o600 {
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
