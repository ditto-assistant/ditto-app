package main

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"time"

	"github.com/zalando/go-keyring"
)

const (
	vaultKeyAccount     = "vault-key-v1"
	vaultIndexKey       = "account-index-v1"
	vaultLegacyOwnerKey = "legacy-owner-v1"
	vaultFileName       = "discord-sessions.enc"
	vaultAAD            = "ai.heyditto.discord:sessions:v1"
	vaultVersion        = 1
)

// keyStore abstracts the OS credential store (macOS Keychain, Secret Service,
// Windows Credential Manager) so encrypted storage can be unit-tested without
// mutating the developer's system keychain.
type keyStore interface {
	Get(service, account string) (string, error)
	Set(service, account, secret string) error
	Delete(service, account string) error
}

type osKeyringStore struct{}

func (osKeyringStore) Get(service, account string) (string, error) {
	return keyring.Get(service, account)
}
func (osKeyringStore) Set(service, account, secret string) error {
	return keyring.Set(service, account, secret)
}
func (osKeyringStore) Delete(service, account string) error {
	return keyring.Delete(service, account)
}

type storedSession struct {
	Token   string `json:"token"`
	AddedAt string `json:"addedAt,omitempty"`
}

type legacyAssociation struct {
	AccountID string `json:"accountId"`
	Token     string `json:"token"`
}

type vaultPayload struct {
	Version     int                      `json:"v"`
	Accounts    map[string]storedSession `json:"accounts"`
	LegacyOwner string                   `json:"legacyOwner,omitempty"`
	LegacyToken string                   `json:"legacyToken,omitempty"`
}

type encryptedEnvelope struct {
	Version    int    `json:"v"`
	Algorithm  string `json:"alg"`
	Nonce      string `json:"nonce"`
	Ciphertext string `json:"ciphertext"`
}

// sessionVault persists multiple Discord user tokens locally with AES-256-GCM
// encryption keyed from the OS keychain. No plaintext token is ever written to
// disk, returned in an error, or logged. It also reads legacy single-account
// keychain entries ("default") so existing sign-ins never regress.
type sessionVault struct {
	service   string
	vaultPath string
	keys      keyStore
}

func newSessionVault(stateDir string, keys keyStore) *sessionVault {
	if keys == nil {
		keys = osKeyringStore{}
	}
	vaultPath := ""
	if strings.TrimSpace(stateDir) != "" {
		vaultPath = filepath.Join(stateDir, vaultFileName)
	}
	return &sessionVault{
		service:   keyringService,
		vaultPath: vaultPath,
		keys:      keys,
	}
}

// LoadAll returns all saved multi-account tokens (keyed by accountId) plus any
// legacy single-account token still sitting in the "default" keychain slot.
func (v *sessionVault) LoadAll() (map[string]string, string, error) {
	result := make(map[string]string)
	if v.vaultPath != "" {
		payload, err := v.readEncryptedFile()
		if err != nil {
			return nil, "", err
		}
		for id, entry := range payload.Accounts {
			if strings.TrimSpace(id) != "" && entry.Token != "" {
				result[id] = entry.Token
			}
		}
	} else {
		indexRaw, err := v.keys.Get(v.service, vaultIndexKey)
		if err != nil && !errors.Is(err, keyring.ErrNotFound) {
			return nil, "", errors.New("could not read the saved Discord account index")
		}
		if err == nil && indexRaw != "" {
			var ids []string
			if unmarshalErr := json.Unmarshal([]byte(indexRaw), &ids); unmarshalErr == nil {
				for _, id := range ids {
					if id == "" {
						continue
					}
					tok, tokErr := v.keys.Get(v.service, "account:"+id)
					if tokErr != nil {
						if errors.Is(tokErr, keyring.ErrNotFound) {
							continue
						}
						return nil, "", errors.New("could not read a saved Discord credential from the system credential store")
					}
					if tok != "" {
						result[id] = tok
					}
				}
			}
		}
	}

	legacyToken, legacyErr := v.keys.Get(v.service, keyringAccount)
	if legacyErr != nil && !errors.Is(legacyErr, keyring.ErrNotFound) {
		if len(result) == 0 {
			return nil, "", errors.New("could not read the saved Discord credential")
		}
		legacyToken = ""
	}
	return result, legacyToken, nil
}

// Save stores or updates one account's token encrypted at rest.
func (v *sessionVault) Save(accountID, token string) error {
	accountID = strings.TrimSpace(accountID)
	if accountID == "" || token == "" {
		return invalidRequest("accountId and credential are required")
	}
	if v.vaultPath != "" {
		payload, err := v.readEncryptedFile()
		if err != nil {
			return err
		}
		if payload.Accounts == nil {
			payload.Accounts = make(map[string]storedSession)
		}
		addedAt := time.Now().UTC().Format(time.RFC3339)
		if existing, ok := payload.Accounts[accountID]; ok && existing.AddedAt != "" {
			addedAt = existing.AddedAt
		}
		payload.Accounts[accountID] = storedSession{Token: token, AddedAt: addedAt}
		return v.writeEncryptedFile(payload)
	}
	if err := v.keys.Set(v.service, "account:"+accountID, token); err != nil {
		return errors.New("could not save the Discord credential in the system credential store")
	}
	ids := v.loadKeyringIndex()
	if !containsString(ids, accountID) {
		ids = append(ids, accountID)
		sort.Strings(ids)
		if err := v.saveKeyringIndex(ids); err != nil {
			return errors.New("could not update the Discord account index in the system credential store")
		}
	}
	return nil
}

// SaveMigratedLegacy stores a migrated legacy token in the encrypted vault and
// records which account owns the legacy "default" keychain slot so logging out
// that account still removes the legacy slot even after re-authentication with
// a new token.
func (v *sessionVault) SaveMigratedLegacy(accountID, legacyToken string) error {
	accountID = strings.TrimSpace(accountID)
	if accountID == "" || legacyToken == "" {
		return invalidRequest("accountId and credential are required")
	}
	if v.vaultPath != "" {
		payload, err := v.readEncryptedFile()
		if err != nil {
			return err
		}
		if payload.Accounts == nil {
			payload.Accounts = make(map[string]storedSession)
		}
		addedAt := time.Now().UTC().Format(time.RFC3339)
		if existing, ok := payload.Accounts[accountID]; ok && existing.AddedAt != "" {
			addedAt = existing.AddedAt
		}
		payload.Accounts[accountID] = storedSession{Token: legacyToken, AddedAt: addedAt}
		payload.LegacyOwner = accountID
		payload.LegacyToken = legacyToken
		return v.writeEncryptedFile(payload)
	}
	if err := v.Save(accountID, legacyToken); err != nil {
		return err
	}
	return v.saveLegacyAssociation(legacyAssociation{AccountID: accountID, Token: legacyToken})
}

// RecordLegacyOwner records which account owns the legacy "default" keychain
// slot without overwriting a newer saved credential for that account.
func (v *sessionVault) RecordLegacyOwner(accountID, legacyToken string) error {
	accountID = strings.TrimSpace(accountID)
	if accountID == "" || legacyToken == "" {
		return invalidRequest("accountId and credential are required")
	}
	if v.vaultPath != "" {
		payload, err := v.readEncryptedFile()
		if err != nil {
			return err
		}
		if payload.LegacyOwner == accountID && payload.LegacyToken == legacyToken {
			return nil
		}
		payload.LegacyOwner = accountID
		payload.LegacyToken = legacyToken
		return v.writeEncryptedFile(payload)
	}
	return v.saveLegacyAssociation(legacyAssociation{AccountID: accountID, Token: legacyToken})
}

// Delete removes one account's stored credential and clears the legacy
// "default" slot if it holds the matching token or belongs to this account via
// an earlier migration.
func (v *sessionVault) Delete(accountID, matchingToken string) error {
	accountID = strings.TrimSpace(accountID)
	var payload vaultPayload
	var legacyOwner string
	var legacyAssocToken string
	if v.vaultPath != "" {
		var err error
		payload, err = v.readEncryptedFile()
		if err != nil {
			return err
		}
		legacyOwner = payload.LegacyOwner
		legacyAssocToken = payload.LegacyToken
	} else {
		assoc := v.loadLegacyAssociation()
		legacyOwner = assoc.AccountID
		legacyAssocToken = assoc.Token
	}

	// Clean up legacy single-account credential when its token matches the
	// account being logged out OR when this account owns the migrated legacy
	// slot (even if the account was later re-authenticated with a new token).
	// Delete the legacy slot before removing vault metadata so a keychain
	// deletion error leaves ownership intact for retry.
	legacy, legacyErr := v.keys.Get(v.service, keyringAccount)
	if legacyErr != nil && !errors.Is(legacyErr, keyring.ErrNotFound) {
		return errors.New("could not inspect the legacy Discord credential")
	}
	matchesDirect := matchingToken != "" && legacy == matchingToken
	matchesMigrated := accountID != "" && legacyOwner == accountID && legacyAssocToken != "" && legacy == legacyAssocToken
	if legacyErr == nil && legacy != "" && (matchesDirect || matchesMigrated) {
		if delErr := v.keys.Delete(v.service, keyringAccount); delErr != nil && !errors.Is(delErr, keyring.ErrNotFound) {
			return errors.New("could not remove the legacy Discord credential")
		}
	}

	if v.vaultPath != "" {
		if accountID != "" {
			delete(payload.Accounts, accountID)
			if payload.LegacyOwner == accountID {
				payload.LegacyOwner = ""
				payload.LegacyToken = ""
			}
		}
		if len(payload.Accounts) == 0 && payload.LegacyOwner == "" {
			if rmErr := os.Remove(v.vaultPath); rmErr != nil && !errors.Is(rmErr, os.ErrNotExist) {
				return errors.New("could not remove the local Discord session vault")
			}
		} else if err := v.writeEncryptedFile(payload); err != nil {
			return err
		}
	} else if accountID != "" {
		if err := v.keys.Delete(v.service, "account:"+accountID); err != nil && !errors.Is(err, keyring.ErrNotFound) {
			return errors.New("could not remove the Discord credential from the system credential store")
		}
		ids := removeString(v.loadKeyringIndex(), accountID)
		if len(ids) == 0 {
			_ = v.keys.Delete(v.service, vaultIndexKey)
		} else {
			_ = v.saveKeyringIndex(ids)
		}
		if legacyOwner == accountID {
			_ = v.keys.Delete(v.service, vaultLegacyOwnerKey)
		}
	}
	return nil
}

// DeleteAll removes every saved Discord session from the vault and legacy slot.
func (v *sessionVault) DeleteAll() error {
	if err := v.keys.Delete(v.service, keyringAccount); err != nil && !errors.Is(err, keyring.ErrNotFound) {
		return errors.New("could not remove the legacy Discord credential")
	}
	if v.vaultPath != "" {
		if err := os.Remove(v.vaultPath); err != nil && !errors.Is(err, os.ErrNotExist) {
			return errors.New("could not remove the local Discord session vault")
		}
	} else {
		for _, id := range v.loadKeyringIndex() {
			_ = v.keys.Delete(v.service, "account:"+id)
		}
		_ = v.keys.Delete(v.service, vaultIndexKey)
		_ = v.keys.Delete(v.service, vaultLegacyOwnerKey)
	}
	return nil
}

func (v *sessionVault) loadLegacyAssociation() legacyAssociation {
	raw, err := v.keys.Get(v.service, vaultLegacyOwnerKey)
	if err != nil || raw == "" {
		return legacyAssociation{}
	}
	var assoc legacyAssociation
	if err := json.Unmarshal([]byte(raw), &assoc); err != nil {
		return legacyAssociation{}
	}
	return assoc
}

func (v *sessionVault) saveLegacyAssociation(assoc legacyAssociation) error {
	raw, err := json.Marshal(assoc)
	if err != nil {
		return err
	}
	if err := v.keys.Set(v.service, vaultLegacyOwnerKey, string(raw)); err != nil {
		return errors.New("could not record legacy Discord credential ownership")
	}
	return nil
}

func (v *sessionVault) loadKeyringIndex() []string {
	raw, err := v.keys.Get(v.service, vaultIndexKey)
	if err != nil || raw == "" {
		return nil
	}
	var ids []string
	if err := json.Unmarshal([]byte(raw), &ids); err != nil {
		return nil
	}
	return ids
}

func (v *sessionVault) saveKeyringIndex(ids []string) error {
	raw, err := json.Marshal(ids)
	if err != nil {
		return err
	}
	return v.keys.Set(v.service, vaultIndexKey, string(raw))
}

func (v *sessionVault) getOrCreateMasterKey(create bool) ([]byte, error) {
	encoded, err := v.keys.Get(v.service, vaultKeyAccount)
	if err == nil && encoded != "" {
		key, decErr := base64.StdEncoding.DecodeString(encoded)
		if decErr != nil || len(key) != 32 {
			return nil, errors.New("saved Discord vault key is malformed")
		}
		return key, nil
	}
	if err != nil && !errors.Is(err, keyring.ErrNotFound) {
		return nil, errors.New("could not access the system credential store")
	}
	if !create {
		return nil, keyring.ErrNotFound
	}
	key := make([]byte, 32)
	if _, randErr := io.ReadFull(rand.Reader, key); randErr != nil {
		return nil, fmt.Errorf("generate Discord vault key: %w", randErr)
	}
	if setErr := v.keys.Set(v.service, vaultKeyAccount, base64.StdEncoding.EncodeToString(key)); setErr != nil {
		return nil, errors.New("could not store the Discord vault key in the system credential store")
	}
	return key, nil
}

func (v *sessionVault) readEncryptedFile() (vaultPayload, error) {
	empty := vaultPayload{Version: vaultVersion, Accounts: make(map[string]storedSession)}
	data, err := os.ReadFile(v.vaultPath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return empty, nil
		}
		return empty, errors.New("could not read the encrypted Discord session vault")
	}
	var env encryptedEnvelope
	if err := json.Unmarshal(data, &env); err != nil || env.Version != vaultVersion || env.Algorithm != "aes-256-gcm" {
		return empty, errors.New("encrypted Discord session vault is malformed")
	}
	key, err := v.getOrCreateMasterKey(false)
	if err != nil {
		return empty, errors.New("could not unlock the encrypted Discord session vault")
	}
	nonce, err := base64.StdEncoding.DecodeString(env.Nonce)
	if err != nil {
		return empty, errors.New("encrypted Discord session vault nonce is malformed")
	}
	ciphertext, err := base64.StdEncoding.DecodeString(env.Ciphertext)
	if err != nil {
		return empty, errors.New("encrypted Discord session vault payload is malformed")
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return empty, errors.New("could not initialize Discord session vault cipher")
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return empty, errors.New("could not initialize Discord session vault AEAD")
	}
	if len(nonce) != gcm.NonceSize() {
		return empty, errors.New("encrypted Discord session vault nonce size is invalid")
	}
	plaintext, err := gcm.Open(nil, nonce, ciphertext, []byte(vaultAAD))
	if err != nil {
		return empty, errors.New("could not decrypt the local Discord session vault")
	}
	var payload vaultPayload
	if err := json.Unmarshal(plaintext, &payload); err != nil {
		return empty, errors.New("decrypted Discord session vault is malformed")
	}
	if payload.Accounts == nil {
		payload.Accounts = make(map[string]storedSession)
	}
	return payload, nil
}

func (v *sessionVault) writeEncryptedFile(payload vaultPayload) error {
	payload.Version = vaultVersion
	if payload.Accounts == nil {
		payload.Accounts = make(map[string]storedSession)
	}
	plaintext, err := json.Marshal(payload)
	if err != nil {
		return errors.New("could not serialize the Discord session vault")
	}
	key, err := v.getOrCreateMasterKey(true)
	if err != nil {
		return err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return errors.New("could not initialize Discord session vault cipher")
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return errors.New("could not initialize Discord session vault AEAD")
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return errors.New("could not generate Discord session vault nonce")
	}
	ciphertext := gcm.Seal(nil, nonce, plaintext, []byte(vaultAAD))
	env := encryptedEnvelope{
		Version:    vaultVersion,
		Algorithm:  "aes-256-gcm",
		Nonce:      base64.StdEncoding.EncodeToString(nonce),
		Ciphertext: base64.StdEncoding.EncodeToString(ciphertext),
	}
	encoded, err := json.Marshal(env)
	if err != nil {
		return errors.New("could not encode the encrypted Discord session vault")
	}
	dir := filepath.Dir(v.vaultPath)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return errors.New("could not create local Discord state directory")
	}
	tmpFile, err := os.CreateTemp(dir, ".discord-sessions-*.tmp")
	if err != nil {
		return errors.New("could not write encrypted Discord session vault")
	}
	tmpPath := tmpFile.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpPath)
		}
	}()
	if runtime.GOOS != "windows" {
		if err := tmpFile.Chmod(0o600); err != nil {
			_ = tmpFile.Close()
			return errors.New("could not secure encrypted Discord session vault permissions")
		}
	}
	if _, err := tmpFile.Write(encoded); err != nil {
		_ = tmpFile.Close()
		return errors.New("could not write encrypted Discord session vault")
	}
	if err := tmpFile.Sync(); err != nil {
		_ = tmpFile.Close()
		return errors.New("could not flush encrypted Discord session vault")
	}
	if err := tmpFile.Close(); err != nil {
		return errors.New("could not finalize encrypted Discord session vault")
	}
	if err := os.Rename(tmpPath, v.vaultPath); err != nil {
		return errors.New("could not commit encrypted Discord session vault")
	}
	cleanup = false
	return nil
}

func containsString(items []string, needle string) bool {
	for _, item := range items {
		if item == needle {
			return true
		}
	}
	return false
}

func removeString(items []string, needle string) []string {
	out := make([]string, 0, len(items))
	for _, item := range items {
		if item != needle {
			out = append(out, item)
		}
	}
	return out
}
