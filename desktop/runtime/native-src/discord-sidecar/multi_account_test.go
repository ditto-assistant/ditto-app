package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/bwmarrin/discordgo"
	"github.com/gorilla/websocket"
)

func newMockAccountSession(t *testing.T, token string, accountID string, username string, sentLog *[]string, mu *sync.Mutex) (*discordgo.Session, *discordgo.User) {
	t.Helper()
	session, err := discordgo.New(token)
	if err != nil {
		t.Fatal(err)
	}
	session.Client = guardWrites(&http.Client{Transport: directoryTransport(func(req *http.Request) (*http.Response, error) {
		var body []byte
		if req.Body != nil {
			body, _ = io.ReadAll(req.Body)
		}
		switch {
		case req.Method == http.MethodGet && strings.HasSuffix(req.URL.Path, "/users/@me/channels"):
			return jsonResponse(req, 200, `[{"id":"dm-`+accountID+`","type":1,"recipients":[{"id":"peer-`+accountID+`","username":"peer_`+accountID+`"}]}]`), nil
		case req.Method == http.MethodGet && strings.HasSuffix(req.URL.Path, "/users/@me/guilds"):
			return jsonResponse(req, 200, `[]`), nil
		case req.Method == http.MethodGet && strings.Contains(req.URL.Path, "/messages"):
			return jsonResponse(req, 200, `[{"id":"msg-`+accountID+`","channel_id":"chan-shared","content":"hello from `+username+`","timestamp":"2026-11-28T12:00:00Z","author":{"id":"`+accountID+`","username":"`+username+`"}}]`), nil
		case req.Method == http.MethodGet && strings.Contains(req.URL.Path, "/channels/"):
			return jsonResponse(req, 200, `{"id":"chan-shared","type":1}`), nil
		case req.Method == http.MethodPost && strings.Contains(req.URL.Path, "/messages"):
			var payload struct {
				Content   string `json:"content"`
				Reference *struct {
					MessageID string `json:"message_id"`
				} `json:"message_reference"`
			}
			_ = json.Unmarshal(body, &payload)
			mu.Lock()
			entry := accountID + ":" + payload.Content
			if payload.Reference != nil && payload.Reference.MessageID != "" {
				entry += ":reply=" + payload.Reference.MessageID
			}
			*sentLog = append(*sentLog, entry)
			mu.Unlock()
			replyJSON := ""
			if payload.Reference != nil && payload.Reference.MessageID != "" {
				replyJSON = `,"message_reference":{"message_id":"` + payload.Reference.MessageID + `"}`
			}
			return jsonResponse(req, 200, `{"id":"sent-`+accountID+`","channel_id":"chan-shared","content":`+mustJSON(payload.Content)+`,"timestamp":"2026-11-28T12:05:00Z","author":{"id":"`+accountID+`","username":"`+username+`"}`+replyJSON+`}`), nil
		}
		t.Fatalf("unexpected request for %s: %s %s", accountID, req.Method, req.URL.Path)
		return nil, nil
	})})
	return session, &discordgo.User{ID: accountID, Username: username, GlobalName: strings.ToUpper(username[:1]) + username[1:]}
}

func mustJSON(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}

func startFakeRemoteAuthServer(t *testing.T, accountID, username, secretToken string) *httptest.Server {
	t.Helper()
	upgrader := websocket.Upgrader{}
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer conn.Close()
		_ = conn.WriteJSON(map[string]any{"op": "hello", "heartbeat_interval": 30000, "timeout_ms": 60000})
		var initFrame struct {
			Op               string `json:"op"`
			EncodedPublicKey string `json:"encoded_public_key"`
		}
		if err := conn.ReadJSON(&initFrame); err != nil || initFrame.Op != "init" {
			return
		}
		pubBytes, err := base64.RawStdEncoding.DecodeString(initFrame.EncodedPublicKey)
		if err != nil {
			return
		}
		pubAny, err := x509.ParsePKIXPublicKey(pubBytes)
		if err != nil {
			return
		}
		pubKey := pubAny.(*rsa.PublicKey)

		nonce := []byte("qr-nonce-" + accountID)
		encNonce, _ := rsa.EncryptOAEP(sha256.New(), rand.Reader, pubKey, nonce, nil)
		_ = conn.WriteJSON(map[string]any{"op": "nonce_proof", "encrypted_nonce": base64.StdEncoding.EncodeToString(encNonce)})

		var proofFrame struct {
			Op    string `json:"op"`
			Proof string `json:"proof"`
		}
		if err := conn.ReadJSON(&proofFrame); err != nil || proofFrame.Op != "nonce_proof" {
			return
		}
		_ = conn.WriteJSON(map[string]any{"op": "pending_remote_init", "fingerprint": "fp-" + accountID})

		encUser, _ := rsa.EncryptOAEP(sha256.New(), rand.Reader, pubKey, []byte(accountID+":0:avatar:"+username), nil)
		_ = conn.WriteJSON(map[string]any{"op": "pending_ticket", "encrypted_user_payload": base64.StdEncoding.EncodeToString(encUser)})

		encTok, _ := rsa.EncryptOAEP(sha256.New(), rand.Reader, pubKey, []byte(secretToken), nil)
		_ = conn.WriteJSON(map[string]any{"op": "pending_login", "ticket": base64.StdEncoding.EncodeToString(encTok)})
		time.Sleep(100 * time.Millisecond)
	}))
}

type syncBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (b *syncBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(p)
}

func (b *syncBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

func TestMultiAccountQRLoginRoutingNoDefaultAndEncryptedStorage(t *testing.T) {
	stateDir := t.TempDir()
	keys := newMemoryKeyStore()
	vault := newSessionVault(stateDir, keys)

	const tokA = "synthetic-discord-token-acct-A-secret-999"
	const tokB = "synthetic-discord-token-acct-B-secret-888"

	var sentMu sync.Mutex
	var sent []string
	var wireOut syncBuffer

	srvA := startFakeRemoteAuthServer(t, "111111", "alice", tokA)
	defer srvA.Close()
	srvB := startFakeRemoteAuthServer(t, "222222", "bob", tokB)
	defer srvB.Close()

	qrServers := []*httptest.Server{srvA, srvB}
	qrIdx := 0

	app := &sidecar{
		ctx:      context.Background(),
		out:      &output{encoder: json.NewEncoder(&wireOut)},
		accounts: make(map[string]*discordAccount),
		receipts: make(map[string]sendReceipt),
		vault:    vault,
		remoteAuthFactory: func() (*remoteAuthClient, error) {
			key, err := rsa.GenerateKey(rand.Reader, 2048)
			if err != nil {
				return nil, err
			}
			wsURL := "ws" + strings.TrimPrefix(qrServers[qrIdx].URL, "http")
			qrIdx++
			return &remoteAuthClient{
				key:     key,
				gateway: wsURL,
				header:  http.Header{},
				// Fake server places the RSA-encrypted token directly in the ticket field.
				exchange: func(_ context.Context, ticket string) (string, error) { return ticket, nil },
			}, nil
		},
		sessionOpener: func(token string) (*discordgo.Session, *discordgo.User, error) {
			if token == tokA {
				sess, user := newMockAccountSession(t, token, "111111", "alice", &sent, &sentMu)
				return sess, user, nil
			}
			if token == tokB {
				sess, user := newMockAccountSession(t, token, "222222", "bob", &sent, &sentMu)
				return sess, user, nil
			}
			t.Fatalf("unexpected token in sessionOpener")
			return nil, nil, nil
		},
	}

	// 1. QR login Account A (initial login).
	resA, err := app.dispatch("login.start", nil)
	if err != nil {
		t.Fatalf("login.start A: %v", err)
	}
	qrA, _ := resA.(map[string]any)["qrUrl"].(string)
	if !strings.HasPrefix(qrA, remoteAuthQRPrefix+"fp-111111") {
		t.Fatalf("unexpected QR URL for A: %q", qrA)
	}
	waitForAccounts(t, app, 1)

	// Without addAccount:true, login.start stays idempotent/backward-compatible.
	idempotent, err := app.dispatch("login.start", nil)
	if err != nil {
		t.Fatalf("idempotent login.start: %v", err)
	}
	if connected, _ := idempotent.(map[string]any)["connected"].(bool); !connected {
		t.Fatalf("expected connected=true when addAccount is omitted: %#v", idempotent)
	}

	// 2. QR login Account B while Account A stays connected (addAccount:true).
	resB, err := app.dispatch("login.start", json.RawMessage(`{"addAccount":true}`))
	if err != nil {
		t.Fatalf("login.start B: %v", err)
	}
	qrB, _ := resB.(map[string]any)["qrUrl"].(string)
	if !strings.HasPrefix(qrB, remoteAuthQRPrefix+"fp-222222") {
		t.Fatalf("unexpected QR URL for B: %q", qrB)
	}
	waitForAccounts(t, app, 2)

	// Verify both accounts reported by status & accounts.list.
	st := app.status()
	if !st.Connected || len(st.Accounts) != 2 {
		t.Fatalf("expected 2 connected accounts, got %+v", st)
	}
	if st.User != nil {
		t.Fatalf("status.User should be nil when >1 accounts connected (no implicit default), got %+v", st.User)
	}

	// 3. Omitting accountId MUST be rejected with account_required when >1 accounts connected!
	for _, tc := range []struct {
		method string
		params string
	}{
		{"conversations.list", `{}`},
		{"messages.list", `{"channelId":"chan-shared","limit":20}`},
		{"message.send", `{"channelId":"chan-shared","content":"hi","idempotencyKey":"k-omit"}`},
		{"logout", `{}`},
	} {
		_, callErr := app.dispatch(tc.method, json.RawMessage(tc.params))
		if callErr == nil || errorCode(callErr) != "account_required" {
			t.Fatalf("%s without accountId: got err=%v (code=%q), want account_required", tc.method, callErr, errorCode(callErr))
		}
	}

	// Unknown accountId must be rejected cleanly (no silent fallback).
	if _, err := app.dispatch("messages.list", json.RawMessage(`{"accountId":"999999","channelId":"chan-shared","limit":10}`)); errorCode(err) != "account_not_found" {
		t.Fatalf("unknown accountId got err=%v code=%q, want account_not_found", err, errorCode(err))
	}

	// 4. Explicit accountId reads and sends route strictly to the chosen account.
	convsA, err := app.dispatch("conversations.list", json.RawMessage(`{"accountId":"111111"}`))
	if err != nil {
		t.Fatalf("conversations A: %v", err)
	}
	if rows := convsA.([]wireConversation); len(rows) != 1 || rows[0].ID != "dm-111111" || rows[0].AccountID != "111111" {
		t.Fatalf("unexpected conversations A: %+v", rows)
	}
	convsB, err := app.dispatch("conversations.list", json.RawMessage(`{"accountId":"222222"}`))
	if err != nil {
		t.Fatalf("conversations B: %v", err)
	}
	if rows := convsB.([]wireConversation); len(rows) != 1 || rows[0].ID != "dm-222222" || rows[0].AccountID != "222222" {
		t.Fatalf("unexpected conversations B: %+v", rows)
	}

	msgsB, err := app.dispatch("messages.list", json.RawMessage(`{"accountId":"222222","channelId":"chan-shared","limit":10}`))
	if err != nil {
		t.Fatalf("messages B: %v", err)
	}
	if rows := msgsB.([]wireMessage); len(rows) != 1 || rows[0].AccountID != "222222" || !rows[0].Author.IsSelf {
		t.Fatalf("unexpected messages B: %+v", rows)
	}

	// Send as A and Reply as B.
	if _, err := app.dispatch("message.send", json.RawMessage(`{"accountId":"111111","channelId":"chan-shared","content":"from alice","idempotencyKey":"intent-a"}`)); err != nil {
		t.Fatalf("send A: %v", err)
	}
	if _, err := app.dispatch("message.send", json.RawMessage(`{"accountId":"222222","channelId":"chan-shared","content":"reply from bob","replyToId":"msg-111111","idempotencyKey":"intent-b"}`)); err != nil {
		t.Fatalf("reply B: %v", err)
	}
	sentMu.Lock()
	gotSent := append([]string(nil), sent...)
	sentMu.Unlock()
	if len(gotSent) != 2 || gotSent[0] != "111111:from alice" || gotSent[1] != "222222:reply from bob:reply=msg-111111" {
		t.Fatalf("unexpected routed sends: %v", gotSent)
	}

	// 5. Encrypted vault on disk AND stdout wire output must never contain raw tokens.
	vaultRaw, err := os.ReadFile(filepath.Join(stateDir, vaultFileName))
	if err != nil {
		t.Fatalf("vault file missing: %v", err)
	}
	if strings.Contains(string(vaultRaw), tokA) || strings.Contains(string(vaultRaw), tokB) {
		t.Fatal("raw Discord token leaked in encrypted vault file")
	}
	if strings.Contains(wireOut.String(), tokA) || strings.Contains(wireOut.String(), tokB) {
		t.Fatal("raw Discord token leaked in sidecar stdout events")
	}

	// 6. Logout only Account A; Account B remains connected.
	if _, err := app.dispatch("logout", json.RawMessage(`{"accountId":"111111"}`)); err != nil {
		t.Fatalf("logout A: %v", err)
	}
	afterLogout := app.status()
	if !afterLogout.Connected || len(afterLogout.Accounts) != 1 || afterLogout.Accounts[0].AccountID != "222222" {
		t.Fatalf("expected only Account B after logging out A, got %+v", afterLogout)
	}
}

func waitForAccounts(t *testing.T, app *sidecar, want int) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		st := app.status()
		if len(st.Accounts) == want && !st.LoginPending {
			return
		}
		time.Sleep(15 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %d connected accounts; have %+v", want, app.status())
}

type failingDeleteKeyStore struct {
	*memoryKeyStore
	failDelete bool
}

func (f *failingDeleteKeyStore) Delete(service, account string) error {
	if f.failDelete {
		return errors.New("simulated keychain delete error")
	}
	return f.memoryKeyStore.Delete(service, account)
}

func TestLogoutKeepsActiveSessionWhenVaultDeleteFails(t *testing.T) {
	keys := &failingDeleteKeyStore{memoryKeyStore: newMemoryKeyStore(), failDelete: true}
	// Keyring-only vault so Delete hits keys.Delete("account:111111").
	vault := newSessionVault("", keys)
	const tokA = "synthetic-logout-fail-token-A"
	if err := vault.Save("111111", tokA); err != nil {
		t.Fatalf("save A: %v", err)
	}

	var sentMu sync.Mutex
	var sent []string
	var wireOut syncBuffer
	sessA, userA := newMockAccountSession(t, tokA, "111111", "alice", &sent, &sentMu)

	app := &sidecar{
		ctx:      context.Background(),
		out:      &output{encoder: json.NewEncoder(&wireOut)},
		accounts: map[string]*discordAccount{"111111": {id: "111111", session: sessA, self: userA, token: tokA}},
		receipts: make(map[string]sendReceipt),
		vault:    vault,
	}

	// 1. When vault deletion fails, logout returns an error and the active account stays connected.
	if _, err := app.dispatch("logout", json.RawMessage(`{"accountId":"111111"}`)); err == nil {
		t.Fatal("expected logout error when vault deletion fails")
	}
	if !app.isAccountConnected("111111") {
		t.Fatal("active account was closed even though vault deletion failed")
	}

	// 2. Once vault deletion succeeds, logout closes the active session cleanly.
	keys.failDelete = false
	if _, err := app.dispatch("logout", json.RawMessage(`{"accountId":"111111"}`)); err != nil {
		t.Fatalf("retry logout after clearing error: %v", err)
	}
	if app.isAccountConnected("111111") {
		t.Fatal("expected account to be closed after successful vault deletion")
	}
}

func TestSendFailsClosedWhenLegacyReceiptVerificationFails(t *testing.T) {
	const tokA = "synthetic-receipt-fail-token-A"
	sendCalls := 0
	session, err := discordgo.New(tokA)
	if err != nil {
		t.Fatal(err)
	}
	session.Client = guardWrites(&http.Client{Transport: directoryTransport(func(req *http.Request) (*http.Response, error) {
		switch {
		case req.Method == http.MethodGet && strings.Contains(req.URL.Path, "/messages/legacy-msg-1"):
			return jsonResponse(req, 500, `{"message":"internal error"}`), nil
		case req.Method == http.MethodPost && strings.Contains(req.URL.Path, "/messages"):
			sendCalls++
			return jsonResponse(req, 200, `{"id":"dup-msg","channel_id":"chan-1","content":"dup","timestamp":"2026-11-28T12:00:00Z","author":{"id":"111111","username":"alice"}}`), nil
		}
		t.Fatalf("unexpected request: %s %s", req.Method, req.URL.Path)
		return nil, nil
	})})

	app := &sidecar{
		ctx: context.Background(),
		accounts: map[string]*discordAccount{
			"111111": {
				id:      "111111",
				session: session,
				self:    &discordgo.User{ID: "111111", Username: "alice"},
				token:   tokA,
			},
		},
		// Legacy receipt with empty AccountID stored under bare nonce key.
		receipts: map[string]sendReceipt{
			"nonce-legacy-1": {AccountID: "", ChannelID: "chan-1", MessageID: "legacy-msg-1"},
		},
	}

	_, sendErr := app.sendMessageForAccount("111111", "chan-1", "", "hello", "", "nonce-legacy-1", nil)
	if sendErr == nil {
		t.Fatal("expected send to fail closed when legacy receipt verification fails")
	}
	if !strings.Contains(sendErr.Error(), "verify previous Discord send receipt") {
		t.Fatalf("unexpected error: %v", sendErr)
	}
	if sendCalls != 0 {
		t.Fatalf("duplicate POST /messages sent (%d calls) after receipt lookup failed", sendCalls)
	}
}

func TestRestorePrunesRevoked401TokenAndAllowsQRReconnect(t *testing.T) {
	keys := newMemoryKeyStore()
	vault := newSessionVault(t.TempDir(), keys)
	const revokedTok = "synthetic-revoked-token-401"
	const freshTok = "synthetic-fresh-qr-token"
	if err := vault.Save("111111", revokedTok); err != nil {
		t.Fatalf("save revoked token: %v", err)
	}

	srvFresh := startFakeRemoteAuthServer(t, "111111", "alice", freshTok)
	defer srvFresh.Close()

	var sentMu sync.Mutex
	var sent []string
	var wireOut syncBuffer
	sessFresh, userFresh := newMockAccountSession(t, freshTok, "111111", "alice", &sent, &sentMu)

	app := &sidecar{
		ctx:      context.Background(),
		out:      &output{encoder: json.NewEncoder(&wireOut)},
		accounts: make(map[string]*discordAccount),
		receipts: make(map[string]sendReceipt),
		vault:    vault,
		sessionOpener: func(token string) (*discordgo.Session, *discordgo.User, error) {
			if token == revokedTok {
				var restErr error = &discordgo.RESTError{
					Response: &http.Response{StatusCode: http.StatusUnauthorized, Status: "401 Unauthorized"},
					Message:  &discordgo.APIErrorMessage{Message: "401: Unauthorized"},
				}
				return nil, nil, fmt.Errorf("load Discord identity: %w", restErr)
			}
			if token == freshTok {
				return sessFresh, userFresh, nil
			}
			return nil, nil, fmt.Errorf("unexpected token %q", token)
		},
		remoteAuthFactory: func() (*remoteAuthClient, error) {
			key, err := rsa.GenerateKey(rand.Reader, 2048)
			if err != nil {
				return nil, err
			}
			return &remoteAuthClient{
				key:      key,
				gateway:  "ws" + strings.TrimPrefix(srvFresh.URL, "http"),
				header:   http.Header{},
				exchange: func(_ context.Context, ticket string) (string, error) { return ticket, nil },
			}, nil
		},
	}

	// 1. RPC connection.restore prunes the dead 401 credential, returns a friendly
	// expired-session detail, and does NOT emit a connection.error echo event.
	rawRes, err := app.dispatch("connection.restore", nil)
	if err != nil {
		t.Fatalf("connection.restore: %v", err)
	}
	res, ok := rawRes.(statusResult)
	if !ok {
		t.Fatalf("unexpected statusResult type %T", rawRes)
	}
	if res.Connected {
		t.Fatalf("expected disconnected after 401, got %+v", res)
	}
	if res.Detail != discordSessionExpiredMessage {
		t.Fatalf("expected friendly expired detail, got %q", res.Detail)
	}
	if strings.Contains(wireOut.String(), `"connection.error"`) {
		t.Fatalf("RPC connection.restore must not echo connection.error events; got %s", wireOut.String())
	}
	saved, legacy, loadErr := vault.LoadAll()
	if loadErr != nil {
		t.Fatalf("vault LoadAll: %v", loadErr)
	}
	if len(saved) != 0 || legacy != "" {
		t.Fatalf("expected revoked 401 credential to be pruned from vault, got saved=%v legacy=%q", saved, legacy)
	}

	// 2. Starting QR login reconnects cleanly and saves the fresh token.
	loginRaw, err := app.dispatch("login.start", nil)
	if err != nil {
		t.Fatalf("login.start after 401: %v", err)
	}
	loginMap, ok := loginRaw.(map[string]any)
	qrURL, _ := loginMap["qrUrl"].(string)
	if !ok || !strings.HasPrefix(qrURL, remoteAuthQRPrefix+"fp-111111") {
		t.Fatalf("expected QR URL after 401 reconnect, got %#v", loginRaw)
	}
	waitForAccounts(t, app, 1)
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) && !strings.Contains(wireOut.String(), `"login.completed"`) {
		time.Sleep(15 * time.Millisecond)
	}
	if !strings.Contains(wireOut.String(), `"login.completed"`) {
		t.Fatalf("timed out waiting for login.completed event; wireOut=%s", wireOut.String())
	}
	savedAfter, _, loadErr := vault.LoadAll()
	if loadErr != nil || savedAfter["111111"] != freshTok {
		t.Fatalf("expected fresh token persisted after QR reconnect, got %v err=%v", savedAfter, loadErr)
	}
}

func TestMidSession401ClosesAccountAndPrunesRevokedToken(t *testing.T) {
	keys := newMemoryKeyStore()
	vault := newSessionVault(t.TempDir(), keys)
	const revokedTok = "synthetic-mid-session-401-token"
	if err := vault.Save("111111", revokedTok); err != nil {
		t.Fatalf("save token: %v", err)
	}

	session, err := discordgo.New(revokedTok)
	if err != nil {
		t.Fatal(err)
	}
	session.Client = guardWrites(&http.Client{Transport: directoryTransport(func(req *http.Request) (*http.Response, error) {
		return jsonResponse(req, http.StatusUnauthorized, `{"message":"401: Unauthorized","code":0}`), nil
	})})

	var wireOut syncBuffer
	app := &sidecar{
		ctx: context.Background(),
		out: &output{encoder: json.NewEncoder(&wireOut)},
		accounts: map[string]*discordAccount{
			"111111": {
				id:      "111111",
				session: session,
				self:    &discordgo.User{ID: "111111", Username: "alice"},
				token:   revokedTok,
			},
		},
		receipts: make(map[string]sendReceipt),
		vault:    vault,
	}

	_, listErr := app.listConversationsForAccount("111111")
	if listErr == nil {
		t.Fatal("expected 401 error from listConversationsForAccount")
	}
	st := app.status()
	if st.Connected {
		t.Fatalf("expected disconnected after mid-session 401, got %+v", st)
	}
	if st.Detail != discordSessionExpiredMessage {
		t.Fatalf("expected friendly expired detail, got %q", st.Detail)
	}
	if !strings.Contains(wireOut.String(), `"connection.status"`) {
		t.Fatalf("expected connection.status event after mid-session 401, got %s", wireOut.String())
	}
	saved, legacy, loadErr := vault.LoadAll()
	if loadErr != nil || len(saved) != 0 || legacy != "" {
		t.Fatalf("expected mid-session revoked credential pruned, got saved=%v legacy=%q err=%v", saved, legacy, loadErr)
	}
}

func TestRestoreMixed401AndNonAuthFailurePreservesBothDetails(t *testing.T) {
	keys := newMemoryKeyStore()
	vault := newSessionVault(t.TempDir(), keys)
	const revokedTok = "synthetic-mixed-revoked-token"
	const transientTok = "synthetic-mixed-transient-token"
	if err := vault.Save("111111", revokedTok); err != nil {
		t.Fatalf("save revoked token: %v", err)
	}
	if err := vault.Save("222222", transientTok); err != nil {
		t.Fatalf("save transient token: %v", err)
	}

	var wireOut syncBuffer
	app := &sidecar{
		ctx:      context.Background(),
		out:      &output{encoder: json.NewEncoder(&wireOut)},
		accounts: make(map[string]*discordAccount),
		receipts: make(map[string]sendReceipt),
		vault:    vault,
		sessionOpener: func(token string) (*discordgo.Session, *discordgo.User, error) {
			if token == revokedTok {
				var restErr error = &discordgo.RESTError{
					Response: &http.Response{StatusCode: http.StatusUnauthorized, Status: "401 Unauthorized"},
					Message:  &discordgo.APIErrorMessage{Message: "401: Unauthorized"},
				}
				return nil, nil, fmt.Errorf("load Discord identity: %w", restErr)
			}
			return nil, nil, fmt.Errorf("load Discord identity: dial tcp: temporary failure")
		},
	}

	res := app.restore()
	if res.Connected {
		t.Fatalf("expected disconnected on mixed restore failure, got %+v", res)
	}
	if !strings.Contains(res.Detail, discordSessionExpiredMessage) || !strings.Contains(res.Detail, "temporary failure") {
		t.Fatalf("expected both expired guidance and non-auth failure in detail, got %q", res.Detail)
	}
	if !strings.Contains(wireOut.String(), "temporary failure") {
		t.Fatalf("expected connection.error event to include non-auth failure, got %s", wireOut.String())
	}
	saved, _, loadErr := vault.LoadAll()
	if loadErr != nil {
		t.Fatalf("LoadAll: %v", loadErr)
	}
	if _, stillHasRevoked := saved["111111"]; stillHasRevoked {
		t.Fatalf("expected revoked account pruned from vault, got %v", saved)
	}
	if saved["222222"] != transientTok {
		t.Fatalf("expected transient-failure account preserved in vault, got %v", saved)
	}
}

func TestMidSession401PrunesLegacyCredential(t *testing.T) {
	keys := newMemoryKeyStore()
	const legacyTok = "synthetic-legacy-revoked-token"
	if err := keys.Set(keyringService, keyringAccount, legacyTok); err != nil {
		t.Fatalf("seed legacy keyring: %v", err)
	}
	vault := newSessionVault(t.TempDir(), keys)

	session, err := discordgo.New(legacyTok)
	if err != nil {
		t.Fatal(err)
	}
	session.Client = guardWrites(&http.Client{Transport: directoryTransport(func(req *http.Request) (*http.Response, error) {
		return jsonResponse(req, http.StatusUnauthorized, `{"message":"401: Unauthorized","code":0}`), nil
	})})

	var wireOut syncBuffer
	app := &sidecar{
		ctx:      context.Background(),
		out:      &output{encoder: json.NewEncoder(&wireOut)},
		session:  session,
		self:     &discordgo.User{ID: "111111", Username: "alice"},
		receipts: make(map[string]sendReceipt),
		vault:    vault,
	}

	if _, err := app.listMessages("chan-1", 10, ""); err == nil {
		t.Fatal("expected 401 from listMessages on legacy session")
	}
	if app.status().Connected {
		t.Fatalf("expected legacy session closed after 401")
	}
	_, legacyAfter, loadErr := vault.LoadAll()
	if loadErr != nil || legacyAfter != "" {
		t.Fatalf("expected legacy credential pruned after mid-session 401, got legacy=%q err=%v", legacyAfter, loadErr)
	}
}

func TestMidSession401OnSendClosesAccountAndPrunesRevokedToken(t *testing.T) {
	keys := newMemoryKeyStore()
	vault := newSessionVault(t.TempDir(), keys)
	const revokedTok = "synthetic-send-401-token"
	if err := vault.Save("111111", revokedTok); err != nil {
		t.Fatalf("save token: %v", err)
	}

	session, err := discordgo.New(revokedTok)
	if err != nil {
		t.Fatal(err)
	}
	session.Client = guardWrites(&http.Client{Transport: directoryTransport(func(req *http.Request) (*http.Response, error) {
		return jsonResponse(req, http.StatusUnauthorized, `{"message":"401: Unauthorized","code":0}`), nil
	})})

	var wireOut syncBuffer
	app := &sidecar{
		ctx: context.Background(),
		out: &output{encoder: json.NewEncoder(&wireOut)},
		accounts: map[string]*discordAccount{
			"111111": {
				id:      "111111",
				session: session,
				self:    &discordgo.User{ID: "111111", Username: "alice"},
				token:   revokedTok,
			},
		},
		receipts: make(map[string]sendReceipt),
		vault:    vault,
	}

	if _, err := app.sendMessageForAccount("111111", "chan-1", "guild-1", "hello", "", "nonce-1", nil); err == nil {
		t.Fatal("expected 401 error from sendMessageForAccount")
	}
	if app.status().Connected {
		t.Fatalf("expected account closed after send 401")
	}
	saved, legacy, loadErr := vault.LoadAll()
	if loadErr != nil || len(saved) != 0 || legacy != "" {
		t.Fatalf("expected credential pruned after send 401, got saved=%v legacy=%q err=%v", saved, legacy, loadErr)
	}
	if !strings.Contains(wireOut.String(), `"connection.status"`) {
		t.Fatalf("expected connection.status event after send 401, got %s", wireOut.String())
	}
}

func TestStale401DoesNotCloseOrDeleteReplacementAccount(t *testing.T) {
	keys := newMemoryKeyStore()
	vault := newSessionVault(t.TempDir(), keys)
	const oldTok = "synthetic-old-revoked-token"
	const newTok = "synthetic-replacement-fresh-token"
	if err := vault.Save("111111", newTok); err != nil {
		t.Fatalf("save replacement token: %v", err)
	}

	oldSess, err := discordgo.New(oldTok)
	if err != nil {
		t.Fatal(err)
	}
	newSess, err := discordgo.New(newTok)
	if err != nil {
		t.Fatal(err)
	}

	oldAcct := &discordAccount{
		id:             "111111",
		session:        oldSess,
		self:           &discordgo.User{ID: "111111", Username: "alice"},
		token:          oldTok,
		authGeneration: 1,
	}
	newAcct := &discordAccount{
		id:             "111111",
		session:        newSess,
		self:           &discordgo.User{ID: "111111", Username: "alice"},
		token:          newTok,
		authGeneration: 2,
	}

	var wireOut syncBuffer
	app := &sidecar{
		ctx: context.Background(),
		out: &output{encoder: json.NewEncoder(&wireOut)},
		accounts: map[string]*discordAccount{
			"111111": newAcct,
		},
		receipts: make(map[string]sendReceipt),
		vault:    vault,
	}

	stale401 := &discordgo.RESTError{
		Response: &http.Response{StatusCode: http.StatusUnauthorized, Status: "401 Unauthorized"},
		Message:  &discordgo.APIErrorMessage{Message: "401: Unauthorized"},
	}
	app.handleUnauthorizedAccount(oldAcct, oldTok, stale401)

	st := app.status()
	if !st.Connected || len(st.Accounts) != 1 || st.Accounts[0].AccountID != "111111" {
		t.Fatalf("expected replacement session to remain connected, got %+v", st)
	}
	if app.accounts["111111"] != newAcct {
		t.Fatalf("expected replacement account instance to remain active")
	}
	saved, _, loadErr := vault.LoadAll()
	if loadErr != nil || saved["111111"] != newTok {
		t.Fatalf("expected replacement credential preserved in vault, got saved=%v err=%v", saved, loadErr)
	}
	if wireOut.String() != "" {
		t.Fatalf("expected no stale connection.status event emitted, got %s", wireOut.String())
	}

	// Even if oldAcct was still mapped when closed while the vault already
	// contains a newer replacement token, the newer vault token must be kept.
	app.accounts["111111"] = oldAcct
	app.handleUnauthorizedAccount(oldAcct, oldTok, stale401)
	savedAfter, _, loadErr := vault.LoadAll()
	if loadErr != nil || savedAfter["111111"] != newTok {
		t.Fatalf("expected newer vault token preserved when closing mismatched token, got saved=%v err=%v", savedAfter, loadErr)
	}
}

func TestReadyAuthTokenRotationPersistsToVault(t *testing.T) {
	keys := newMemoryKeyStore()
	vault := newSessionVault(t.TempDir(), keys)
	const initialTok = "synthetic-initial-token"
	const rotatedTok = "synthetic-rotated-token-from-ready"
	const staleTok = "synthetic-stale-generation-token"
	if err := vault.Save("111111", initialTok); err != nil {
		t.Fatalf("save initial token: %v", err)
	}

	sess, err := discordgo.New(initialTok)
	if err != nil {
		t.Fatal(err)
	}
	acct := &discordAccount{
		id:             "111111",
		session:        sess,
		self:           &discordgo.User{ID: "111111", Username: "alice"},
		token:          initialTok,
		authGeneration: 2,
	}
	var wireOut syncBuffer
	app := &sidecar{
		ctx:      context.Background(),
		out:      &output{encoder: json.NewEncoder(&wireOut)},
		accounts: map[string]*discordAccount{"111111": acct},
		receipts: make(map[string]sendReceipt),
		vault:    vault,
	}

	// Stale generation READY must be ignored.
	app.recordReadyStateForAccount(acct, &discordgo.Ready{AuthToken: staleTok}, 1)
	saved, _, loadErr := vault.LoadAll()
	if loadErr != nil || saved["111111"] != initialTok {
		t.Fatalf("stale READY should not rotate vault token, got %v err=%v", saved, loadErr)
	}

	// Snapshot token before an in-flight REST call, then READY rotates the token.
	preRotationReqToken := app.accountTokenSnapshot(acct)
	app.recordReadyStateForAccount(acct, &discordgo.Ready{AuthToken: rotatedTok}, 2)
	if app.accountTokenSnapshot(acct) != rotatedTok {
		t.Fatalf("acct.token = %q, want %q", app.accountTokenSnapshot(acct), rotatedTok)
	}
	saved, _, loadErr = vault.LoadAll()
	if loadErr != nil || saved["111111"] != rotatedTok {
		t.Fatalf("expected rotated READY token persisted in vault, got %v err=%v", saved, loadErr)
	}

	// A late 401 from the pre-rotation request must NOT close the rotated session
	// or delete the rotated token from the vault.
	late401 := &discordgo.RESTError{
		Response: &http.Response{StatusCode: http.StatusUnauthorized, Status: "401 Unauthorized"},
		Message:  &discordgo.APIErrorMessage{Message: "401: Unauthorized"},
	}
	app.handleUnauthorizedAccount(acct, preRotationReqToken, late401)
	if !app.status().Connected || app.accounts["111111"] != acct {
		t.Fatalf("expected rotated session to stay connected after pre-rotation 401, got %+v", app.status())
	}
	saved, _, loadErr = vault.LoadAll()
	if loadErr != nil || saved["111111"] != rotatedTok {
		t.Fatalf("expected rotated vault token preserved after late pre-rotation 401, got %v err=%v", saved, loadErr)
	}
	if wireOut.String() != "" {
		t.Fatalf("expected no disconnected status event after late pre-rotation 401, got %s", wireOut.String())
	}
}
