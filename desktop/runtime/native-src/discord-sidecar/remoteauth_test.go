package main

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

// fakeGateway plays Discord's side of the remote-auth handshake.
type fakeGateway struct {
	t      *testing.T
	script func(conn *websocket.Conn)
	origin chan string
}

func (g *fakeGateway) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	g.origin <- r.Header.Get("Origin")
	conn, err := (&websocket.Upgrader{CheckOrigin: func(*http.Request) bool { return true }}).Upgrade(w, r, nil)
	if err != nil {
		g.t.Errorf("upgrade: %v", err)
		return
	}
	defer conn.Close()
	g.script(conn)
}

func startFakeGateway(t *testing.T, script func(t *testing.T, conn *websocket.Conn)) (*remoteAuthClient, *httptest.Server, chan string) {
	t.Helper()
	gateway := &fakeGateway{t: t, origin: make(chan string, 1)}
	gateway.script = func(conn *websocket.Conn) { script(t, conn) }
	server := httptest.NewServer(gateway)
	t.Cleanup(server.Close)
	client, err := newRemoteAuthClient()
	if err != nil {
		t.Fatal(err)
	}
	client.gateway = "ws" + strings.TrimPrefix(server.URL, "http")
	return client, server, gateway.origin
}

func readOp(t *testing.T, conn *websocket.Conn, want string) map[string]string {
	t.Helper()
	for {
		var frame map[string]string
		if err := conn.ReadJSON(&frame); err != nil {
			t.Fatalf("read %s: %v", want, err)
		}
		if frame["op"] == "heartbeat" && want != "heartbeat" {
			continue
		}
		if frame["op"] != want {
			t.Fatalf("op = %q, want %q", frame["op"], want)
		}
		return frame
	}
}

func encryptTo(t *testing.T, key *rsa.PublicKey, plaintext string) string {
	t.Helper()
	ciphertext, err := rsa.EncryptOAEP(sha256.New(), rand.Reader, key, []byte(plaintext), nil)
	if err != nil {
		t.Fatal(err)
	}
	return base64.StdEncoding.EncodeToString(ciphertext)
}

// handshake runs hello/init/nonce_proof and returns the client's public key.
func handshake(t *testing.T, conn *websocket.Conn, heartbeatMS int) *rsa.PublicKey {
	t.Helper()
	if err := conn.WriteJSON(map[string]any{"op": "hello", "heartbeat_interval": heartbeatMS, "timeout_ms": 60000}); err != nil {
		t.Fatal(err)
	}
	init := readOp(t, conn, "init")
	if strings.HasSuffix(init["encoded_public_key"], "=") {
		t.Errorf("public key is padded: %q", init["encoded_public_key"])
	}
	der, err := base64.RawStdEncoding.DecodeString(init["encoded_public_key"])
	if err != nil {
		t.Fatalf("public key encoding: %v", err)
	}
	parsed, err := x509.ParsePKIXPublicKey(der)
	if err != nil {
		t.Fatalf("public key is not SPKI: %v", err)
	}
	key := parsed.(*rsa.PublicKey)
	if key.N.BitLen() != 2048 {
		t.Errorf("key size = %d", key.N.BitLen())
	}
	nonce := "fixture-nonce"
	if err := conn.WriteJSON(map[string]string{"op": "nonce_proof", "encrypted_nonce": encryptTo(t, key, nonce)}); err != nil {
		t.Fatal(err)
	}
	proof := readOp(t, conn, "nonce_proof")
	digest := sha256.Sum256([]byte(nonce))
	if want := base64.RawURLEncoding.EncodeToString(digest[:]); proof["proof"] != want {
		t.Errorf("proof = %q, want %q", proof["proof"], want)
	}
	return key
}

func waitResult(t *testing.T, results <-chan remoteAuthResult) (remoteAuthResult, bool) {
	t.Helper()
	select {
	case result, ok := <-results:
		return result, ok
	case <-time.After(5 * time.Second):
		t.Fatal("no remote-auth result")
		return remoteAuthResult{}, false
	}
}

func TestRemoteAuthApprovedLoginYieldsUserAndToken(t *testing.T) {
	tickets := make(chan string, 1)
	scanned := make(chan remoteAuthUser, 1)
	client, _, origin := startFakeGateway(t, func(t *testing.T, conn *websocket.Conn) {
		key := handshake(t, conn, 20)
		readOp(t, conn, "heartbeat")
		_ = conn.WriteJSON(map[string]string{"op": "heartbeat_ack"})
		_ = conn.WriteJSON(map[string]string{"op": "pending_remote_init", "fingerprint": "fixture-fingerprint"})
		_ = conn.WriteJSON(map[string]string{"op": "pending_ticket", "encrypted_user_payload": encryptTo(t, key, "1234:0001:avatarhash:name:with:colons")})
		_ = conn.WriteJSON(map[string]string{"op": "pending_login", "ticket": "fixture-ticket"})
		_, _, _ = conn.ReadMessage()
	})
	client.onScanned = func(user remoteAuthUser) {
		scanned <- user
	}
	client.exchange = func(_ context.Context, ticket string) (string, error) {
		tickets <- ticket
		return encryptTo(t, &client.key.PublicKey, "fixture-token"), nil
	}

	qr, results, err := client.start(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if got := <-origin; got != "https://discord.com" {
		t.Errorf("Origin = %q", got)
	}
	if url := <-qr; url != "https://discord.com/ra/fixture-fingerprint" {
		t.Errorf("qr = %q", url)
	}
	result, ok := waitResult(t, results)
	if !ok || result.err != nil {
		t.Fatalf("result = %+v, %v", result, ok)
	}
	if got := <-tickets; got != "fixture-ticket" {
		t.Errorf("ticket = %q", got)
	}
	select {
	case scannedUser := <-scanned:
		if scannedUser.ID != "1234" || scannedUser.Username != "name:with:colons" {
			t.Errorf("scanned user = %+v", scannedUser)
		}
	case <-time.After(time.Second):
		t.Error("expected onScanned callback on pending_ticket")
	}
	want := remoteAuthUser{ID: "1234", Discriminator: "0001", AvatarHash: "avatarhash", Username: "name:with:colons", Token: "fixture-token"}
	if result.user != want {
		t.Errorf("user = %+v", result.user)
	}
	if _, open := <-results; open {
		t.Error("result channel delivered a second value")
	}
}

func TestRemoteAuthTerminalFailures(t *testing.T) {
	cases := []struct {
		name  string
		frame map[string]string
		want  string
	}{
		{"declined on phone", map[string]string{"op": "cancel"}, "remote auth was cancelled in Discord"},
		{"unknown op", map[string]string{"op": "surprise"}, `unsupported remote-auth operation "surprise"`},
		{"bad user payload", map[string]string{"op": "pending_ticket", "encrypted_user_payload": "!!"}, "decrypt remote-auth user"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			client, _, _ := startFakeGateway(t, func(t *testing.T, conn *websocket.Conn) {
				handshake(t, conn, 60000)
				_ = conn.WriteJSON(tc.frame)
				_, _, _ = conn.ReadMessage()
			})
			_, results, err := client.start(context.Background())
			if err != nil {
				t.Fatal(err)
			}
			result, ok := waitResult(t, results)
			if !ok || result.err == nil || !strings.Contains(result.err.Error(), tc.want) {
				t.Fatalf("result = %+v, %v; want error containing %q", result, ok, tc.want)
			}
			if errors.Is(result.err, context.Canceled) {
				t.Error("provider failure reported as a context cancellation")
			}
		})
	}
}

func TestRemoteAuthRejectsInvalidTimingAndMalformedFrames(t *testing.T) {
	for name, frame := range map[string]string{
		"invalid timing": `{"op":"hello","heartbeat_interval":0,"timeout_ms":1000}`,
		"not json":       `{`,
	} {
		t.Run(name, func(t *testing.T) {
			client, _, _ := startFakeGateway(t, func(t *testing.T, conn *websocket.Conn) {
				_ = conn.WriteMessage(websocket.TextMessage, []byte(frame))
				_, _, _ = conn.ReadMessage()
			})
			_, results, err := client.start(context.Background())
			if err != nil {
				t.Fatal(err)
			}
			if result, ok := waitResult(t, results); !ok || result.err == nil {
				t.Fatalf("result = %+v, %v", result, ok)
			}
		})
	}
}

func TestRemoteAuthUserIdentityNeedsFourFields(t *testing.T) {
	if _, err := parseRemoteAuthUser("1234:0001:avatar"); err == nil {
		t.Fatal("three-field identity accepted")
	}
}

func TestRemoteAuthCancellationReportsContextError(t *testing.T) {
	client, _, _ := startFakeGateway(t, func(t *testing.T, conn *websocket.Conn) {
		handshake(t, conn, 60000)
		_, _, _ = conn.ReadMessage()
	})
	ctx, cancel := context.WithCancel(context.Background())
	_, results, err := client.start(ctx)
	if err != nil {
		t.Fatal(err)
	}
	time.Sleep(100 * time.Millisecond)
	cancel()
	result, ok := waitResult(t, results)
	// The caller may see the context error or a closed channel, never a read error.
	if ok && !errors.Is(result.err, context.Canceled) {
		t.Fatalf("result after cancel = %+v", result)
	}
}

func TestRemoteAuthSessionTimeoutClosesTheAttempt(t *testing.T) {
	client, _, _ := startFakeGateway(t, func(t *testing.T, conn *websocket.Conn) {
		_ = conn.WriteJSON(map[string]any{"op": "hello", "heartbeat_interval": 60000, "timeout_ms": 50})
		readOp(t, conn, "init")
		_, _, _ = conn.ReadMessage()
	})
	_, results, err := client.start(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	result, ok := waitResult(t, results)
	if !ok || result.err == nil || !strings.Contains(result.err.Error(), "read remote auth") {
		t.Fatalf("result = %+v, %v", result, ok)
	}
}

func TestRemoteAuthDialFailureIsSynchronousTransportError(t *testing.T) {
	client, err := newRemoteAuthClient()
	if err != nil {
		t.Fatal(err)
	}
	client.gateway = "ws://127.0.0.1:1/"
	qr, results, err := client.start(context.Background())
	if err == nil || qr != nil || results != nil {
		t.Fatalf("start = %v, %v, %v", qr, results, err)
	}
	if code := errorCode(err); code != "transport_failed" {
		t.Errorf("errorCode = %q", code)
	}
}

func TestExchangeRemoteAuthTicketUsesBrowserHeadersAndParsesToken(t *testing.T) {
	var gotUA, gotOrigin, gotReferer, gotSecChUA string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotUA = r.Header.Get("User-Agent")
		gotOrigin = r.Header.Get("Origin")
		gotReferer = r.Header.Get("Referer")
		gotSecChUA = r.Header.Get("Sec-Ch-Ua")
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"encrypted_token":"synthetic-enc-token"}`))
	}))
	defer srv.Close()

	tok, err := exchangeRemoteAuthTicketAt(context.Background(), srv.URL, srv.Client(), "fixture-ticket")
	if err != nil {
		t.Fatalf("exchangeRemoteAuthTicketAt: %v", err)
	}
	if tok != "synthetic-enc-token" {
		t.Fatalf("token = %q", tok)
	}
	if strings.Contains(gotUA, "DiscordBot") || !strings.Contains(gotUA, "Chrome/") {
		t.Errorf("expected Chrome browser User-Agent, got %q", gotUA)
	}
	if gotOrigin != "https://discord.com" {
		t.Errorf("Origin = %q", gotOrigin)
	}
	if gotReferer != "https://discord.com/login" {
		t.Errorf("Referer = %q", gotReferer)
	}
	if gotSecChUA == "" {
		t.Error("expected Sec-Ch-Ua header")
	}
}

func TestExchangeRemoteAuthTicketFailsFastOnCloudflare429(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Server", "cloudflare")
		w.Header().Set("Retry-After", "81705")
		w.Header().Set("Content-Type", "text/plain; charset=UTF-8")
		w.WriteHeader(http.StatusTooManyRequests)
		_, _ = w.Write([]byte("error code: 1015"))
	}))
	defer srv.Close()

	start := time.Now()
	_, err := exchangeRemoteAuthTicketAt(context.Background(), srv.URL, srv.Client(), "fixture-ticket")
	elapsed := time.Since(start)
	if err == nil {
		t.Fatal("expected Cloudflare 429 error")
	}
	if elapsed > 2*time.Second {
		t.Fatalf("expected fail-fast on Cloudflare 429, took %v", elapsed)
	}
	if code := errorCode(err); code != "rate_limited" {
		t.Errorf("errorCode = %q, want rate_limited (err=%v)", code, err)
	}
	if !strings.Contains(err.Error(), "Cloudflare 1015") || !strings.Contains(err.Error(), "~23h") {
		t.Errorf("unexpected error message: %v", err)
	}
}

func TestExchangeRemoteAuthTicketSurfacesCaptchaError(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte(`{"captcha_key":["captcha-required"],"captcha_sitekey":"site-123","captcha_service":"hcaptcha"}`))
	}))
	defer srv.Close()

	_, err := exchangeRemoteAuthTicketAt(context.Background(), srv.URL, srv.Client(), "fixture-ticket")
	if !errors.Is(err, errDiscordCaptchaRequired) {
		t.Fatalf("expected errDiscordCaptchaRequired, got %v", err)
	}
	if code := errorCode(err); code != "captcha_required" {
		t.Errorf("errorCode = %q, want captcha_required", code)
	}
}

func TestLongRateLimitGuardAllowsShortJSON429AndBlocksLongRetryAfter(t *testing.T) {
	shortSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Server", "cloudflare")
		w.Header().Set("Retry-After", "1")
		w.WriteHeader(http.StatusTooManyRequests)
		_, _ = w.Write([]byte(`{"message":"You are being rate limited via cloudflare.","retry_after":1.0,"global":false}`))
	}))
	defer shortSrv.Close()

	client := guardLongRateLimits(shortSrv.Client())
	resp, err := client.Get(shortSrv.URL)
	if err != nil {
		t.Fatalf("expected short JSON 429 to pass through, got err=%v", err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusTooManyRequests {
		t.Fatalf("status = %d, want 429", resp.StatusCode)
	}

	longSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Retry-After", "3600")
		w.WriteHeader(http.StatusTooManyRequests)
		_, _ = w.Write([]byte(`{"message":"You are being rate limited.","retry_after":3600,"global":true}`))
	}))
	defer longSrv.Close()

	longClient := guardLongRateLimits(longSrv.Client())
	_, err = longClient.Get(longSrv.URL)
	var rlErr *discordRateLimitError
	if !errors.As(err, &rlErr) {
		t.Fatalf("expected discordRateLimitError for 3600s Retry-After, got %v", err)
	}
}
