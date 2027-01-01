package main

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/bwmarrin/discordgo"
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
	var gotUA, gotOrigin, gotReferer, gotSecChUA, gotSuperProps string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotUA = r.Header.Get("User-Agent")
		gotOrigin = r.Header.Get("Origin")
		gotReferer = r.Header.Get("Referer")
		gotSecChUA = r.Header.Get("Sec-Ch-Ua")
		gotSuperProps = r.Header.Get("X-Super-Properties")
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
	if gotSuperProps == "" {
		t.Error("expected X-Super-Properties header")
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

func TestRateLimitGuardBlocksShortAndLong429(t *testing.T) {
	shortSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Server", "cloudflare")
		w.Header().Set("Retry-After", "1")
		w.WriteHeader(http.StatusTooManyRequests)
		_, _ = w.Write([]byte(`{"message":"You are being rate limited via cloudflare.","retry_after":1.0,"global":false}`))
	}))
	defer shortSrv.Close()

	client := guardLongRateLimits(shortSrv.Client())
	_, err := client.Get(shortSrv.URL)
	var short *discordRateLimitError
	if !errors.As(err, &short) || short.RetryAfter != time.Minute {
		t.Fatalf("expected a pause for short 429, got %v", err)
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

func TestDetectLocalTimezoneValidatesEnv(t *testing.T) {
	t.Setenv("TZ", "America/New_York")
	if got := detectLocalTimezone(); got != "America/New_York" {
		t.Fatalf("detectLocalTimezone() = %q, want America/New_York", got)
	}
	if isSafeIANATimezone("../etc/passwd") {
		t.Error("path traversal timezone accepted")
	}
	if isSafeIANATimezone(":UTC") {
		t.Error("colon-prefixed timezone accepted")
	}
	if !isSafeIANATimezone("America/Argentina/Buenos_Aires") {
		t.Error("three-segment IANA timezone rejected")
	}
}

func TestRemoteAuthLoginBootstrapSendsCookiesFingerprintAndTimezone(t *testing.T) {
	t.Setenv("TZ", "America/New_York")

	var mu sync.Mutex
	var gotCookie, gotFingerprint, gotOrigin, gotTimezone string
	var gotExpSuperProps, gotLoginSuperProps string
	var expCalls int
	var clientKey *rsa.PublicKey

	apiSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v9/experiments":
			mu.Lock()
			expCalls++
			gotExpSuperProps = r.Header.Get("X-Super-Properties")
			mu.Unlock()
			http.SetCookie(w, &http.Cookie{Name: "__dcfduid", Value: "cookie-abc", Path: "/"})
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"fingerprint":"123456.fp-xyz"}`))
		case "/api/v9/users/@me/remote-auth/login":
			mu.Lock()
			gotCookie = r.Header.Get("Cookie")
			gotFingerprint = r.Header.Get("X-Fingerprint")
			gotOrigin = r.Header.Get("Origin")
			gotTimezone = r.Header.Get("X-Discord-Timezone")
			gotLoginSuperProps = r.Header.Get("X-Super-Properties")
			pub := clientKey
			mu.Unlock()
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]string{
				"encrypted_token": encryptTo(t, pub, "bootstrapped-token"),
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer apiSrv.Close()

	client, _, _ := startFakeGateway(t, func(t *testing.T, conn *websocket.Conn) {
		key := handshake(t, conn, 60000)
		_ = conn.WriteJSON(map[string]string{"op": "pending_remote_init", "fingerprint": "fp-bootstrap"})
		_ = conn.WriteJSON(map[string]string{"op": "pending_ticket", "encrypted_user_payload": encryptTo(t, key, "4242:0:av:alice")})
		_ = conn.WriteJSON(map[string]string{"op": "pending_login", "ticket": "ticket-bootstrap"})
		_, _, _ = conn.ReadMessage()
	})
	mu.Lock()
	clientKey = &client.key.PublicKey
	mu.Unlock()

	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatal(err)
	}
	httpClient := apiSrv.Client()
	httpClient.Jar = jar
	client.httpClient = httpClient
	client.experimentsEndpoint = apiSrv.URL + "/api/v9/experiments"
	client.loginEndpoint = apiSrv.URL + "/api/v9/users/@me/remote-auth/login"

	qr, results, err := client.start(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if url := <-qr; url != "https://discord.com/ra/fp-bootstrap" {
		t.Fatalf("qr = %q", url)
	}
	result, ok := waitResult(t, results)
	if !ok || result.err != nil {
		t.Fatalf("result = %+v, %v", result, ok)
	}
	if result.user.Token != "bootstrapped-token" {
		t.Fatalf("token = %q, want bootstrapped-token", result.user.Token)
	}

	mu.Lock()
	defer mu.Unlock()
	if expCalls != 1 {
		t.Errorf("experiments calls = %d, want 1", expCalls)
	}
	if !strings.Contains(gotCookie, "__dcfduid=cookie-abc") {
		t.Errorf("Cookie = %q, want __dcfduid=cookie-abc", gotCookie)
	}
	if gotFingerprint != "123456.fp-xyz" {
		t.Errorf("X-Fingerprint = %q, want 123456.fp-xyz", gotFingerprint)
	}
	if gotOrigin != "https://discord.com" {
		t.Errorf("Origin = %q, want https://discord.com", gotOrigin)
	}
	if gotTimezone != "America/New_York" {
		t.Errorf("X-Discord-Timezone = %q, want America/New_York", gotTimezone)
	}
	if gotExpSuperProps == "" || gotLoginSuperProps == "" {
		t.Fatalf("expected X-Super-Properties on both /experiments (%q) and /remote-auth/login (%q)", gotExpSuperProps, gotLoginSuperProps)
	}
	decodeSuperProps := func(raw string) map[string]any {
		t.Helper()
		b, err := base64.StdEncoding.DecodeString(raw)
		if err != nil {
			t.Fatalf("decode X-Super-Properties: %v", err)
		}
		var out map[string]any
		if err := json.Unmarshal(b, &out); err != nil {
			t.Fatalf("unmarshal X-Super-Properties: %v", err)
		}
		return out
	}
	expProps := decodeSuperProps(gotExpSuperProps)
	loginProps := decodeSuperProps(gotLoginSuperProps)
	if loginProps["browser_version"] != discordgo.DroidBrowserVersion {
		t.Errorf("browser_version = %v, want %q", loginProps["browser_version"], discordgo.DroidBrowserVersion)
	}
	if loginProps["browser_user_agent"] != discordgo.DroidBrowserUserAgent {
		t.Errorf("browser_user_agent = %v, want %q", loginProps["browser_user_agent"], discordgo.DroidBrowserUserAgent)
	}
	if int(loginProps["client_build_number"].(float64)) != discordgo.DroidClientBuildNumber() {
		t.Errorf("client_build_number = %v, want %d", loginProps["client_build_number"], discordgo.DroidClientBuildNumber())
	}
	if loginProps["client_launch_id"] == "" || loginProps["client_launch_id"] != expProps["client_launch_id"] {
		t.Errorf("client_launch_id mismatch between /experiments (%v) and /login (%v)", expProps["client_launch_id"], loginProps["client_launch_id"])
	}
	if loginProps["launch_signature"] == "" || loginProps["client_heartbeat_session_id"] == "" {
		t.Errorf("expected launch_signature and client_heartbeat_session_id in %+v", loginProps)
	}
	if loginProps["client_app_state"] != "focused" {
		t.Errorf("client_app_state = %v, want focused", loginProps["client_app_state"])
	}
}

func newTestEventSink(t *testing.T) (*output, <-chan event) {
	t.Helper()
	pr, pw := io.Pipe()
	t.Cleanup(func() {
		_ = pw.Close()
		_ = pr.Close()
	})
	events := make(chan event, 32)
	go func() {
		dec := json.NewDecoder(pr)
		for {
			var ev event
			if err := dec.Decode(&ev); err != nil {
				close(events)
				return
			}
			events <- ev
		}
	}()
	return &output{encoder: json.NewEncoder(pw)}, events
}

func waitEvent(t *testing.T, events <-chan event, want string) event {
	t.Helper()
	deadline := time.After(5 * time.Second)
	for {
		select {
		case ev, ok := <-events:
			if !ok {
				t.Fatalf("event stream closed before %q", want)
			}
			if ev.Event == want {
				return ev
			}
		case <-deadline:
			t.Fatalf("timed out waiting for event %q", want)
		}
	}
}

func TestRemoteAuthInteractiveCaptchaRetrySucceedsViaSidecarRPC(t *testing.T) {
	var attempts atomic.Int32
	var mu sync.Mutex
	var gotKeyHeader, gotRQTokenHeader, gotSessionHeader string
	var gotBody map[string]string
	var clientKey *rsa.PublicKey

	apiSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/v9/experiments" {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"fingerprint":"fp-cap"}`))
			return
		}
		if r.URL.Path != "/api/v9/users/@me/remote-auth/login" {
			http.NotFound(w, r)
			return
		}
		n := attempts.Add(1)
		if n == 1 {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte(`{"captcha_key":["captcha-required"],"captcha_service":"hcaptcha","captcha_sitekey":"a9b5fb07-92ff-493f-86fe-352a2803b3df","captcha_rqdata":"rq-secret","captcha_rqtoken":"rqt-123","captcha_session_id":"sess-456"}`))
			return
		}
		mu.Lock()
		gotKeyHeader = r.Header.Get("X-Captcha-Key")
		gotRQTokenHeader = r.Header.Get("X-Captcha-Rqtoken")
		gotSessionHeader = r.Header.Get("X-Captcha-Session-Id")
		_ = json.NewDecoder(r.Body).Decode(&gotBody)
		pub := clientKey
		mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]string{
			"encrypted_token": encryptTo(t, pub, "captcha-verified-token"),
		})
	}))
	defer apiSrv.Close()

	out, events := newTestEventSink(t)
	s := &sidecar{
		ctx:      context.Background(),
		out:      out,
		accounts: make(map[string]*discordAccount),
		receipts: make(map[string]sendReceipt),
		vault:    newSessionVault(t.TempDir(), newMemoryKeyStore()),
	}
	s.sessionOpener = func(token string) (*discordgo.Session, *discordgo.User, error) {
		if token != "captcha-verified-token" {
			return nil, nil, errors.New("unexpected token: " + token)
		}
		return &discordgo.Session{}, &discordgo.User{ID: "5555", Username: "peyton"}, nil
	}
	s.remoteAuthFactory = func() (*remoteAuthClient, error) {
		client, _, _ := startFakeGateway(t, func(t *testing.T, conn *websocket.Conn) {
			key := handshake(t, conn, 60000)
			_ = conn.WriteJSON(map[string]string{"op": "pending_remote_init", "fingerprint": "fp-cap-qr"})
			_ = conn.WriteJSON(map[string]string{"op": "pending_ticket", "encrypted_user_payload": encryptTo(t, key, "5555:0:av:peyton")})
			_ = conn.WriteJSON(map[string]string{"op": "pending_login", "ticket": "ticket-cap"})
			_, _, _ = conn.ReadMessage()
		})
		mu.Lock()
		clientKey = &client.key.PublicKey
		mu.Unlock()
		client.httpClient = apiSrv.Client()
		client.experimentsEndpoint = apiSrv.URL + "/api/v9/experiments"
		client.loginEndpoint = apiSrv.URL + "/api/v9/users/@me/remote-auth/login"
		return client, nil
	}

	if _, err := s.dispatch("login.start", nil); err != nil {
		t.Fatalf("login.start: %v", err)
	}

	capEvent := waitEvent(t, events, "login.captcha")
	data, ok := capEvent.Data.(map[string]any)
	if !ok {
		t.Fatalf("login.captcha data = %#v", capEvent.Data)
	}
	challengeID, _ := data["challengeId"].(string)
	if challengeID == "" {
		t.Fatalf("missing challengeId in %+v", data)
	}
	if data["service"] != "hcaptcha" || data["sitekey"] != "a9b5fb07-92ff-493f-86fe-352a2803b3df" || data["rqdata"] != "rq-secret" {
		t.Fatalf("unexpected captcha payload: %+v", data)
	}
	expiresAtRaw, _ := data["expiresAt"].(string)
	expiresAt, err := time.Parse(time.RFC3339, expiresAtRaw)
	if err != nil {
		t.Fatalf("invalid login.captcha expiresAt %q: %v", expiresAtRaw, err)
	}
	if remaining := time.Until(expiresAt); remaining < 2*time.Minute || remaining > 4*time.Minute {
		t.Fatalf("login.captcha expiresAt remaining = %v, want ~3m", remaining)
	}

	submitParams, _ := json.Marshal(map[string]any{
		"challengeId": challengeID,
		"captchaKey":  "P1_solved_token",
	})
	if _, err := s.dispatch("login.captcha.submit", submitParams); err != nil {
		t.Fatalf("login.captcha.submit: %v", err)
	}

	completed := waitEvent(t, events, "login.completed")
	if completed.AccountID != "5555" {
		t.Fatalf("login.completed accountId = %q, want 5555", completed.AccountID)
	}

	mu.Lock()
	defer mu.Unlock()
	if gotKeyHeader != "P1_solved_token" {
		t.Errorf("X-Captcha-Key = %q", gotKeyHeader)
	}
	if gotRQTokenHeader != "rqt-123" {
		t.Errorf("X-Captcha-Rqtoken = %q", gotRQTokenHeader)
	}
	if gotSessionHeader != "sess-456" {
		t.Errorf("X-Captcha-Session-Id = %q", gotSessionHeader)
	}
	if gotBody["ticket"] != "ticket-cap" || gotBody["captcha_key"] != "P1_solved_token" || gotBody["captcha_rqtoken"] != "rqt-123" {
		t.Errorf("retry body = %+v", gotBody)
	}
}

func TestRemoteAuthInteractiveCaptchaCancelFailsWithCaptchaRequired(t *testing.T) {
	apiSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/v9/experiments" {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"fingerprint":"fp-cap"}`))
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte(`{"captcha_key":["captcha-required"],"captcha_service":"hcaptcha","captcha_sitekey":"a9b5fb07-92ff-493f-86fe-352a2803b3df","captcha_rqdata":"rq-secret","captcha_rqtoken":"rqt-cancel"}`))
	}))
	defer apiSrv.Close()

	out, events := newTestEventSink(t)
	s := &sidecar{
		ctx:      context.Background(),
		out:      out,
		accounts: make(map[string]*discordAccount),
		receipts: make(map[string]sendReceipt),
		vault:    newSessionVault(t.TempDir(), newMemoryKeyStore()),
	}
	s.remoteAuthFactory = func() (*remoteAuthClient, error) {
		client, _, _ := startFakeGateway(t, func(t *testing.T, conn *websocket.Conn) {
			key := handshake(t, conn, 60000)
			_ = conn.WriteJSON(map[string]string{"op": "pending_remote_init", "fingerprint": "fp-cap-cancel"})
			_ = conn.WriteJSON(map[string]string{"op": "pending_ticket", "encrypted_user_payload": encryptTo(t, key, "5555:0:av:peyton")})
			_ = conn.WriteJSON(map[string]string{"op": "pending_login", "ticket": "ticket-cancel"})
			_, _, _ = conn.ReadMessage()
		})
		client.httpClient = apiSrv.Client()
		client.experimentsEndpoint = apiSrv.URL + "/api/v9/experiments"
		client.loginEndpoint = apiSrv.URL + "/api/v9/users/@me/remote-auth/login"
		return client, nil
	}

	if _, err := s.dispatch("login.start", nil); err != nil {
		t.Fatalf("login.start: %v", err)
	}

	capEvent := waitEvent(t, events, "login.captcha")
	data := capEvent.Data.(map[string]any)
	submitParams, _ := json.Marshal(map[string]any{
		"challengeId": data["challengeId"],
		"cancelled":   true,
		"reason":      "closed",
	})
	if _, err := s.dispatch("login.captcha.submit", submitParams); err != nil {
		t.Fatalf("login.captcha.submit cancel: %v", err)
	}

	failed := waitEvent(t, events, "login.failed")
	failData := failed.Data.(map[string]any)
	if failData["code"] != "captcha_required" {
		t.Fatalf("login.failed code = %v, want captcha_required", failData["code"])
	}
}

func TestRemoteAuthLoginRemainsPendingDuringAccountBootstrap(t *testing.T) {
	inBootstrap := make(chan struct{})
	releaseBootstrap := make(chan struct{})

	out, events := newTestEventSink(t)
	s := &sidecar{
		ctx:      context.Background(),
		out:      out,
		accounts: make(map[string]*discordAccount),
		receipts: make(map[string]sendReceipt),
		vault:    newSessionVault(t.TempDir(), newMemoryKeyStore()),
	}
	s.sessionOpener = func(token string) (*discordgo.Session, *discordgo.User, error) {
		close(inBootstrap)
		<-releaseBootstrap
		return &discordgo.Session{}, &discordgo.User{ID: "7777", Username: "bootstrapper"}, nil
	}
	s.remoteAuthFactory = func() (*remoteAuthClient, error) {
		client, _, _ := startFakeGateway(t, func(t *testing.T, conn *websocket.Conn) {
			key := handshake(t, conn, 60000)
			_ = conn.WriteJSON(map[string]string{"op": "pending_remote_init", "fingerprint": "fp-bootstrap-wait"})
			_ = conn.WriteJSON(map[string]string{"op": "pending_ticket", "encrypted_user_payload": encryptTo(t, key, "7777:0:av:bootstrapper")})
			_ = conn.WriteJSON(map[string]string{"op": "pending_login", "ticket": "ticket-wait"})
			_, _, _ = conn.ReadMessage()
		})
		client.exchange = func(_ context.Context, _ string) (string, error) {
			return encryptTo(t, &client.key.PublicKey, "bootstrap-token"), nil
		}
		return client, nil
	}

	if _, err := s.dispatch("login.start", nil); err != nil {
		t.Fatalf("login.start: %v", err)
	}
	select {
	case <-inBootstrap:
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for connectAccount bootstrap")
	}

	// During post-QR connection bootstrap, loginPending must stay true so polling
	// does not misclassify the in-flight connection as a failed login.
	midStatus := s.status()
	if !midStatus.LoginPending {
		t.Fatalf("mid-bootstrap LoginPending = false, want true (status=%+v)", midStatus)
	}

	close(releaseBootstrap)
	completed := waitEvent(t, events, "login.completed")
	if completed.AccountID != "7777" {
		t.Fatalf("login.completed accountId = %q, want 7777", completed.AccountID)
	}
	finalStatus := s.status()
	if !finalStatus.Connected || finalStatus.LoginPending {
		t.Fatalf("final status = %+v, want connected=true loginPending=false", finalStatus)
	}
}

func TestRemoteAuthLoginBootstrapRetriesAfterTransientFailure(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v9/experiments" {
			http.NotFound(w, r)
			return
		}
		if calls.Add(1) == 1 {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"fingerprint":"retried-123.fp"}`))
	}))
	defer srv.Close()

	client, err := newRemoteAuthClient()
	if err != nil {
		t.Fatal(err)
	}
	client.httpClient = srv.Client()
	client.experimentsEndpoint = srv.URL + "/api/v9/experiments"

	if fp := client.ensureLoginBootstrap(context.Background(), srv.URL+"/login"); fp != "" {
		t.Fatalf("first bootstrap fp = %q, want empty on 503", fp)
	}
	if fp := client.ensureLoginBootstrap(context.Background(), srv.URL+"/login"); fp != "retried-123.fp" {
		t.Fatalf("second bootstrap fp = %q, want retried-123.fp", fp)
	}
	if fp := client.ensureLoginBootstrap(context.Background(), srv.URL+"/login"); fp != "retried-123.fp" {
		t.Fatalf("cached bootstrap fp = %q, want retried-123.fp", fp)
	}
	if got := calls.Load(); got != 2 {
		t.Fatalf("experiments calls = %d, want 2 (retry once then cache)", got)
	}
}
