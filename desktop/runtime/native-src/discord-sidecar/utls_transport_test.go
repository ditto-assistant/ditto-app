package main

import (
	"bufio"
	"bytes"
	"compress/flate"
	"compress/gzip"
	"compress/zlib"
	"context"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/andybalholm/brotli"
	"github.com/bwmarrin/discordgo"
	"github.com/klauspost/compress/zstd"
	utls "github.com/refraction-networking/utls"
)

func TestIsLoopbackHost(t *testing.T) {
	for _, h := range []string{"localhost", "LOCALHOST", "sub.localhost", "127.0.0.1", "::1", "[::1]"} {
		if !isLoopbackHost(h) {
			t.Errorf("expected %q to be loopback", h)
		}
	}
	for _, h := range []string{"", "discord.com", "162.159.130.234", "example.com"} {
		if isLoopbackHost(h) {
			t.Errorf("expected %q not to be loopback", h)
		}
	}
}

func TestChromeRoundTripperBypassesLoopbackHTTP(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("ok"))
	}))
	defer srv.Close()

	client := newChromeHTTPClient(5 * time.Second)
	resp, err := client.Get(srv.URL)
	if err != nil {
		t.Fatalf("GET loopback failed: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status = %d, want 200", resp.StatusCode)
	}
}

func TestRateLimitTrackerCooldownAndExpiry(t *testing.T) {
	now := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	tracker := rateLimitTracker{nowFn: func() time.Time { return now }}

	if tracker.active() != nil {
		t.Fatal("fresh tracker must have no active rate limit")
	}

	tracker.record(&discordRateLimitError{RetryAfter: 2 * time.Hour, Cloudflare: true})
	active := tracker.active()
	if active == nil || !active.Cloudflare {
		t.Fatalf("expected active Cloudflare rate limit, got %+v", active)
	}
	if !strings.Contains(active.Error(), "Stop and wait") {
		t.Fatalf("unexpected error copy: %q", active.Error())
	}

	// Advancing halfway keeps it active with remaining duration.
	now = now.Add(time.Hour)
	active = tracker.active()
	if active == nil || active.RetryAfter != time.Hour {
		t.Fatalf("remaining = %+v, want 1h", active)
	}

	now = now.Add(time.Hour)
	if tracker.active() != nil {
		t.Fatal("cooldown should expire")
	}

	tracker.record(&discordRateLimitError{RetryAfter: 0, Cloudflare: true})
	if tracker.active() == nil {
		t.Fatal("expected minimum cooldown to be active")
	}
	now = now.Add(minRateLimitCooldown + time.Second)
	if tracker.active() != nil {
		t.Fatal("expected cooldown to expire after window")
	}
}

func TestRestoreShortCircuitsDuringActiveRateLimitCooldown(t *testing.T) {
	now := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	openerCalls := 0
	s := &sidecar{
		ctx:        context.Background(),
		accounts:   make(map[string]*discordAccount),
		vault:      newSessionVault(t.TempDir(), nil),
		rateLimits: rateLimitTracker{nowFn: func() time.Time { return now }},
		sessionOpener: func(token string) (*discordgo.Session, *discordgo.User, error) {
			openerCalls++
			return nil, nil, &discordRateLimitError{RetryAfter: time.Hour, Cloudflare: true}
		},
	}
	s.rateLimits.record(&discordRateLimitError{RetryAfter: 3 * time.Hour, Cloudflare: true})

	status := s.restoreWithEvent(false)
	if openerCalls != 0 {
		t.Fatalf("restoreWithEvent called sessionOpener %d times during active cooldown, want 0", openerCalls)
	}
	if status.Connected {
		t.Fatal("expected disconnected status during active rate limit")
	}
	if !strings.Contains(status.Detail, "Cloudflare 1015") {
		t.Fatalf("expected Cloudflare 1015 detail, got %q", status.Detail)
	}
}

func TestStartLoginStopsDuringCooldown(t *testing.T) {
	s := &sidecar{remoteAuthFactory: func() (*remoteAuthClient, error) {
		t.Fatal("login must not contact Discord during a pause")
		return nil, nil
	}}
	s.rateLimits.record(&discordRateLimitError{RetryAfter: time.Hour})
	if _, err := s.startLogin(false); err == nil || s.status().LoginPending {
		t.Fatal("expected login to stop before starting a session")
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(req *http.Request) (*http.Response, error) {
	return f(req)
}

func TestLateSuccessDoesNotEraseNewerRateLimitCooldown(t *testing.T) {
	now := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	tracker := &rateLimitTracker{nowFn: func() time.Time { return now }}
	client := guardLongRateLimitsWithTracker(&http.Client{
		Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
			tracker.record(&discordRateLimitError{RetryAfter: 2 * time.Hour, Cloudflare: true})
			return &http.Response{
				StatusCode: http.StatusOK,
				Body:       io.NopCloser(strings.NewReader(`{"ok":true}`)),
				Header:     make(http.Header),
				Request:    req,
			}, nil
		}),
	}, tracker)

	req, err := http.NewRequest(http.MethodGet, "https://discord.com/api/v9/users/@me", nil)
	if err != nil {
		t.Fatalf("new request: %v", err)
	}
	resp, err := client.Do(req)
	if err != nil {
		t.Fatalf("request failed: %v", err)
	}
	_ = resp.Body.Close()

	if active := tracker.active(); active == nil || active.RetryAfter < 2*time.Hour {
		t.Fatalf("expected newer 2h cooldown to survive late 200, got %+v", active)
	}

	if _, err := client.Do(req); err == nil {
		t.Fatal("a later request must respect the pause")
	}
}

func TestRateLimitGuardIgnoresNonDiscordHosts(t *testing.T) {
	now := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	tracker := &rateLimitTracker{nowFn: func() time.Time { return now }}
	tracker.record(&discordRateLimitError{RetryAfter: 3 * time.Hour, Cloudflare: true})

	client := guardLongRateLimitsWithTracker(&http.Client{
		Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
			if req.URL.Hostname() == "storage.googleapis.com" {
				return &http.Response{
					StatusCode: http.StatusOK,
					Body:       io.NopCloser(strings.NewReader("uploaded")),
					Header:     make(http.Header),
					Request:    req,
				}, nil
			}
			return &http.Response{
				StatusCode: http.StatusTooManyRequests,
				Body:       io.NopCloser(strings.NewReader("error code: 1015")),
				Header:     http.Header{"Retry-After": []string{"3600"}},
				Request:    req,
			}, nil
		}),
	}, tracker)

	// A 200 to attachment storage must NOT clear Discord's cooldown.
	reqOK, _ := http.NewRequest(http.MethodPut, "https://storage.googleapis.com/bucket/file.png", strings.NewReader("x"))
	respOK, err := client.Do(reqOK)
	if err != nil {
		t.Fatalf("storage upload failed: %v", err)
	}
	_ = respOK.Body.Close()
	if tracker.active() == nil {
		t.Fatal("non-Discord 200 must not clear Discord rate-limit cooldown")
	}

	// A 429 from a CDN/third-party host must NOT record a Discord cooldown.
	now = now.Add(3 * time.Hour)
	reqCDN, _ := http.NewRequest(http.MethodGet, "https://cdn.discordapp.com/attachments/1/2/a.png", nil)
	respCDN, err := client.Do(reqCDN)
	if err != nil {
		t.Fatalf("CDN 429 should pass through untouched, got err: %v", err)
	}
	_ = respCDN.Body.Close()
	if respCDN.StatusCode != http.StatusTooManyRequests {
		t.Fatalf("status = %d, want 429", respCDN.StatusCode)
	}
	if tracker.active() != nil {
		t.Fatal("non-Discord API host 429 must not poison Discord rate-limit tracker")
	}
}

func TestIsSafeRetryableRequest(t *testing.T) {
	getReq, _ := http.NewRequest(http.MethodGet, "https://discord.com/api/v9/users/@me", nil)
	headReq, _ := http.NewRequest(http.MethodHead, "https://discord.com/api/v9/users/@me", nil)
	postEmpty, _ := http.NewRequest(http.MethodPost, "https://discord.com/api/v9/channels/1/messages", nil)
	postBody, _ := http.NewRequest(http.MethodPost, "https://discord.com/api/v9/channels/1/messages", strings.NewReader(`{"content":"hi"}`))
	getBody, _ := http.NewRequest(http.MethodGet, "https://discord.com/api/v9/users/@me", strings.NewReader("x"))

	if !isSafeRetryableRequest(getReq) || !isSafeRetryableRequest(headReq) {
		t.Fatal("expected bodyless GET and HEAD to be safely retryable")
	}
	if isSafeRetryableRequest(postEmpty) || isSafeRetryableRequest(postBody) || isSafeRetryableRequest(getBody) {
		t.Fatal("expected POST or requests with bodies not to be retried automatically")
	}
}

func TestDialTCPMaybeProxyConnectAndSharedTransport(t *testing.T) {
	if newChromeHTTPClient(5*time.Second).Transport != newChromeHTTPClient(10*time.Second).Transport {
		t.Fatal("expected newChromeHTTPClient to share the underlying chromeRoundTripper")
	}

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	defer ln.Close()

	gotConnect := make(chan string, 1)
	go func() {
		conn, err := ln.Accept()
		if err != nil {
			return
		}
		defer conn.Close()
		req, err := http.ReadRequest(bufio.NewReader(conn))
		if err != nil {
			return
		}
		gotConnect <- req.Method + " " + req.Host + " " + req.Header.Get("Proxy-Authorization")
		_, _ = io.WriteString(conn, "HTTP/1.1 200 Connection Established\r\n\r\nPING")
	}()

	proxyURL, _ := url.Parse("http://user:pass@" + ln.Addr().String())
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	tun, err := dialTCPMaybeProxy(ctx, "tcp", "discord.com:443", proxyURL)
	if err != nil {
		t.Fatalf("dialTCPMaybeProxy failed: %v", err)
	}
	defer tun.Close()

	buf := make([]byte, 4)
	if _, err := io.ReadFull(tun, buf); err != nil {
		t.Fatalf("read tunnel payload: %v", err)
	}
	if string(buf) != "PING" {
		t.Fatalf("got %q, want PING", string(buf))
	}
	seen := <-gotConnect
	if !strings.HasPrefix(seen, "CONNECT discord.com:443 Basic ") {
		t.Fatalf("unexpected proxy CONNECT request: %q", seen)
	}
}

func TestDialChromeUTLSBoundsSilentPeerHandshakeWithoutDeadline(t *testing.T) {
	origTimeout := chromeDialTimeout
	chromeDialTimeout = 150 * time.Millisecond
	t.Cleanup(func() { chromeDialTimeout = origTimeout })

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	defer ln.Close()

	accepted := make(chan net.Conn, 1)
	go func() {
		conn, err := ln.Accept()
		if err != nil {
			return
		}
		accepted <- conn
	}()

	start := time.Now()
	_, _, err = dialChromeUTLS(context.Background(), "tcp", ln.Addr().String(), false, nil)
	elapsed := time.Since(start)
	if err == nil {
		t.Fatal("expected silent TLS peer handshake to fail with timeout")
	}
	if elapsed > 2*time.Second {
		t.Fatalf("expected bounded handshake timeout, took %v", elapsed)
	}
	select {
	case c := <-accepted:
		_ = c.Close()
	default:
	}
}

func TestChromeRoundTripperResponseHeaderTimeoutAllowsSlowUpload(t *testing.T) {
	origRespTimeout := chromeResponseHeaderTimeout
	chromeResponseHeaderTimeout = 120 * time.Millisecond
	t.Cleanup(func() { chromeResponseHeaderTimeout = origRespTimeout })

	rt := newChromeRoundTripper()
	if rt.reqTransport.ResponseHeaderTimeout != 120*time.Millisecond {
		t.Fatalf("reqTransport ResponseHeaderTimeout = %v, want 120ms", rt.reqTransport.ResponseHeaderTimeout)
	}

	// Verify ResponseHeaderTimeout fires when the server stalls before headers,
	// while a slow-streaming upload body that takes > ResponseHeaderTimeout
	// succeeds as long as headers arrive promptly after upload finishes.
	stalled := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		select {
		case <-time.After(500 * time.Millisecond):
		case <-r.Context().Done():
		}
	}))
	defer stalled.Close()

	h1 := &http.Transport{ResponseHeaderTimeout: chromeResponseHeaderTimeout}
	client := &http.Client{Timeout: 0, Transport: h1}
	_, err := client.Get(stalled.URL)
	if err == nil {
		t.Fatal("expected stalled HTTP/1.1 response to time out waiting for headers")
	}

	uploadSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		w.WriteHeader(http.StatusOK)
	}))
	defer uploadSrv.Close()

	pr, pw := io.Pipe()
	go func() {
		_, _ = pw.Write([]byte("chunk-1"))
		time.Sleep(180 * time.Millisecond) // longer than ResponseHeaderTimeout
		_, _ = pw.Write([]byte("chunk-2"))
		_ = pw.Close()
	}()
	req, _ := http.NewRequest(http.MethodPost, uploadSrv.URL, pr)
	resp, err := client.Do(req)
	if err != nil {
		t.Fatalf("slow upload should not be aborted by ResponseHeaderTimeout: %v", err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status = %d, want 200", resp.StatusCode)
	}
}

func TestBuildHTTP1ChromeUTLSSpecStripsALPSAndForcesHTTP1(t *testing.T) {
	spec, err := buildHTTP1ChromeUTLSSpec()
	if err != nil {
		t.Fatalf("buildHTTP1ChromeUTLSSpec: %v", err)
	}
	sawALPN := false
	for _, ext := range spec.Extensions {
		switch e := ext.(type) {
		case *utls.ApplicationSettingsExtension:
			t.Fatal("legacy ALPS extension (17513) must be stripped for HTTP/1.1 WebSocket handshakes")
		case *utls.ApplicationSettingsExtensionNew:
			t.Fatal("new ALPS extension (17613) must be stripped for HTTP/1.1 WebSocket handshakes")
		case *utls.ALPNExtension:
			sawALPN = true
			if len(e.AlpnProtocols) != 1 || e.AlpnProtocols[0] != "http/1.1" {
				t.Fatalf("ALPN = %v, want [http/1.1]", e.AlpnProtocols)
			}
		}
	}
	if !sawALPN {
		t.Fatal("expected ALPN extension to remain present")
	}
}

func TestChromeClientIdentityMatchesUTLSVersion(t *testing.T) {
	wantMajor, err := strconv.Atoi(utls.HelloChrome_Auto.Version)
	if err != nil {
		t.Fatalf("parse HelloChrome_Auto.Version %q: %v", utls.HelloChrome_Auto.Version, err)
	}
	if wantMajor < 155 {
		t.Fatalf("HelloChrome_Auto.Version = %d, want >= 155", wantMajor)
	}
	if discordgo.DroidBrowserMajorVersion != utls.HelloChrome_Auto.Version {
		t.Fatalf("DroidBrowserMajorVersion = %q, want %q to match uTLS ClientHello", discordgo.DroidBrowserMajorVersion, utls.HelloChrome_Auto.Version)
	}
	wantChromeToken := "Chrome/" + utls.HelloChrome_Auto.Version + ".0.0.0"
	if !strings.Contains(discordgo.DroidBrowserUserAgent, wantChromeToken) {
		t.Fatalf("DroidBrowserUserAgent = %q, want %q", discordgo.DroidBrowserUserAgent, wantChromeToken)
	}
	if !strings.Contains(discordgo.DroidBaseHeaders["Sec-Ch-Ua"], `v="`+utls.HelloChrome_Auto.Version+`"`) {
		t.Fatalf("Sec-Ch-Ua = %q, want major version %s", discordgo.DroidBaseHeaders["Sec-Ch-Ua"], utls.HelloChrome_Auto.Version)
	}
	if discordgo.DroidClientBuildNumber() < 600000 {
		t.Fatalf("DroidClientBuildNumber() = %d, want modern fallback >= 600000", discordgo.DroidClientBuildNumber())
	}
}

func TestNewChromeGatewayHTTPClientUsesSharedJarAndHTTP1(t *testing.T) {
	jar := newChromeCookieJar()
	client := newChromeGatewayHTTPClient(jar)
	if client.Jar != jar {
		t.Fatal("expected gateway HTTP client to share the session cookie jar")
	}
	tr, ok := client.Transport.(*http.Transport)
	if !ok {
		t.Fatalf("gateway transport type = %T, want *http.Transport", client.Transport)
	}
	if tr.ForceAttemptHTTP2 {
		t.Fatal("gateway HTTP client must force HTTP/1.1 for WebSocket upgrades")
	}
	if tr.DialTLSContext == nil {
		t.Fatal("gateway HTTP client must use custom Chrome uTLS DialTLSContext")
	}
	if tr.ResponseHeaderTimeout != chromeResponseHeaderTimeout {
		t.Fatalf("gateway ResponseHeaderTimeout = %v, want %v", tr.ResponseHeaderTimeout, chromeResponseHeaderTimeout)
	}
}

func TestMaybeDecompressResponseHandlesAllEncodingsAndUnknown(t *testing.T) {
	const payload = `{"fingerprint":"123.abc","ok":true}`

	encode := func(enc string) []byte {
		var buf bytes.Buffer
		switch enc {
		case "gzip":
			w := gzip.NewWriter(&buf)
			_, _ = w.Write([]byte(payload))
			_ = w.Close()
		case "deflate-zlib":
			w := zlib.NewWriter(&buf)
			_, _ = w.Write([]byte(payload))
			_ = w.Close()
		case "deflate-raw":
			w, _ := flate.NewWriter(&buf, flate.DefaultCompression)
			_, _ = w.Write([]byte(payload))
			_ = w.Close()
		case "br":
			w := brotli.NewWriter(&buf)
			_, _ = w.Write([]byte(payload))
			_ = w.Close()
		case "zstd":
			w, _ := zstd.NewWriter(&buf)
			_, _ = w.Write([]byte(payload))
			_ = w.Close()
		default:
			buf.WriteString(payload)
		}
		return buf.Bytes()
	}

	cases := []struct {
		name           string
		headerEncoding string
		encodeKind     string
		wantUncomp     bool
	}{
		{"gzip", "gzip", "gzip", true},
		{"uppercase gzip", "GZIP", "gzip", true},
		{"deflate zlib", "deflate", "deflate-zlib", true},
		{"deflate raw", "deflate", "deflate-raw", true},
		{"brotli", "br", "br", true},
		{"zstd", "zstd", "zstd", true},
		{"identity", "identity", "plain", false},
		{"unknown encoding", "weird-codec", "plain", false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			resp := &http.Response{
				StatusCode: http.StatusOK,
				Header:     http.Header{"Content-Encoding": []string{tc.headerEncoding}},
				Body:       io.NopCloser(bytes.NewReader(encode(tc.encodeKind))),
			}
			maybeDecompressResponse(resp)
			if resp.Body == nil {
				t.Fatal("resp.Body became nil")
			}
			got, err := io.ReadAll(resp.Body)
			_ = resp.Body.Close()
			if err != nil {
				t.Fatalf("read body: %v", err)
			}
			if string(got) != payload {
				t.Fatalf("body = %q, want %q", string(got), payload)
			}
			if resp.Uncompressed != tc.wantUncomp {
				t.Fatalf("Uncompressed = %v, want %v", resp.Uncompressed, tc.wantUncomp)
			}
		})
	}
}

func TestLoadDiscordMainPageBestEffortHandlesUnauthenticatedSession(t *testing.T) {
	// Cancelled context ensures no outbound network call while verifying that
	// unauthenticated discordgo.New("") + HeartbeatSession init never panics.
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	loadDiscordMainPageBestEffort(ctx, &http.Client{
		Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
			return nil, context.Canceled
		}),
	})
}
