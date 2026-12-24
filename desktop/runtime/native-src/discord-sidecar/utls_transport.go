package main

import (
	"bufio"
	"context"
	"crypto/tls"
	"encoding/base64"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
	utls "github.com/refraction-networking/utls"
	"golang.org/x/net/http2"
)

var (
	chromeDialTimeout           = 15 * time.Second
	chromeKeepAliveInterval     = 30 * time.Second
	chromeResponseHeaderTimeout = 30 * time.Second
)

func isLoopbackHost(host string) bool {
	h := strings.TrimSpace(strings.Trim(host, "[]"))
	if h == "" {
		return false
	}
	if strings.EqualFold(h, "localhost") || strings.HasSuffix(strings.ToLower(h), ".localhost") {
		return true
	}
	if ip := net.ParseIP(h); ip != nil {
		return ip.IsLoopback()
	}
	return false
}

// dialTCPMaybeProxy opens a TCP connection to targetAddr, tunneling through an
// HTTP/HTTPS CONNECT proxy when proxyURL is non-nil so the subsequent uTLS
// handshake still runs end-to-end with Chrome's ClientHello fingerprint.
func dialTCPMaybeProxy(ctx context.Context, network, targetAddr string, proxyURL *url.URL) (net.Conn, error) {
	dialer := &net.Dialer{
		Timeout:   chromeDialTimeout,
		KeepAlive: chromeKeepAliveInterval,
	}
	if proxyURL == nil {
		return dialer.DialContext(ctx, network, targetAddr)
	}
	if !strings.EqualFold(proxyURL.Scheme, "http") && !strings.EqualFold(proxyURL.Scheme, "https") {
		return nil, fmt.Errorf("unsupported proxy scheme %q", proxyURL.Scheme)
	}
	proxyAddr := proxyURL.Host
	if proxyURL.Port() == "" {
		if strings.EqualFold(proxyURL.Scheme, "https") {
			proxyAddr = net.JoinHostPort(proxyURL.Hostname(), "443")
		} else {
			proxyAddr = net.JoinHostPort(proxyURL.Hostname(), "80")
		}
	}
	var conn net.Conn
	var err error
	if strings.EqualFold(proxyURL.Scheme, "https") {
		tlsDialer := &tls.Dialer{
			NetDialer: dialer,
			Config:    &tls.Config{ServerName: proxyURL.Hostname(), MinVersion: tls.VersionTLS12},
		}
		conn, err = tlsDialer.DialContext(ctx, "tcp", proxyAddr)
	} else {
		conn, err = dialer.DialContext(ctx, "tcp", proxyAddr)
	}
	if err != nil {
		return nil, err
	}

	if deadline, ok := ctx.Deadline(); ok {
		_ = conn.SetDeadline(deadline)
	} else {
		_ = conn.SetDeadline(time.Now().Add(chromeDialTimeout))
	}
	connectReq := &http.Request{
		Method: http.MethodConnect,
		URL:    &url.URL{Opaque: targetAddr},
		Host:   targetAddr,
		Header: make(http.Header),
	}
	if proxyURL.User != nil {
		user := proxyURL.User.Username()
		pass, _ := proxyURL.User.Password()
		cred := base64.StdEncoding.EncodeToString([]byte(user + ":" + pass))
		connectReq.Header.Set("Proxy-Authorization", "Basic "+cred)
	}
	if err := connectReq.Write(conn); err != nil {
		_ = conn.Close()
		return nil, fmt.Errorf("write proxy CONNECT: %w", err)
	}
	br := bufio.NewReader(conn)
	resp, err := http.ReadResponse(br, connectReq)
	if err != nil {
		_ = conn.Close()
		return nil, fmt.Errorf("read proxy CONNECT response: %w", err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		_ = conn.Close()
		return nil, fmt.Errorf("proxy CONNECT rejected with %s", resp.Status)
	}
	_ = conn.SetDeadline(time.Time{})
	if br.Buffered() > 0 {
		return &bufferedConn{Conn: conn, br: br}, nil
	}
	return conn, nil
}

type bufferedConn struct {
	net.Conn
	br *bufio.Reader
}

func (c *bufferedConn) Read(p []byte) (int, error) {
	return c.br.Read(p)
}

func dialChromeUTLS(ctx context.Context, network, addr string, forceHTTP1 bool, proxyURL *url.URL) (*utls.UConn, string, error) {
	host, _, err := net.SplitHostPort(addr)
	if err != nil {
		host = addr
	}
	rawConn, err := dialTCPMaybeProxy(ctx, network, addr, proxyURL)
	if err != nil {
		return nil, "", err
	}

	var uConn *utls.UConn
	if forceHTTP1 {
		// WebSocket upgrades and HTTP/1.1 keep-alive pools require http/1.1
		// ALPN while retaining Chrome's TLS cipher suites, curves, and GREASE.
		spec, specErr := utls.UTLSIdToSpec(utls.HelloChrome_Auto)
		if specErr != nil {
			_ = rawConn.Close()
			return nil, "", fmt.Errorf("build chrome uTLS spec: %w", specErr)
		}
		for _, ext := range spec.Extensions {
			if alpn, ok := ext.(*utls.ALPNExtension); ok {
				alpn.AlpnProtocols = []string{"http/1.1"}
			}
		}
		uConn = utls.UClient(rawConn, &utls.Config{
			ServerName: host,
			MinVersion: tls.VersionTLS12,
		}, utls.HelloCustom)
		if applyErr := uConn.ApplyPreset(&spec); applyErr != nil {
			_ = rawConn.Close()
			return nil, "", fmt.Errorf("apply chrome HTTP/1.1 uTLS preset: %w", applyErr)
		}
	} else {
		uConn = utls.UClient(rawConn, &utls.Config{
			ServerName: host,
			MinVersion: tls.VersionTLS12,
		}, utls.HelloChrome_Auto)
	}

	hsCtx := ctx
	if _, ok := hsCtx.Deadline(); !ok {
		var cancel context.CancelFunc
		hsCtx, cancel = context.WithTimeout(hsCtx, chromeDialTimeout)
		defer cancel()
	}
	if err := uConn.HandshakeContext(hsCtx); err != nil {
		_ = rawConn.Close()
		return nil, "", err
	}
	return uConn, uConn.ConnectionState().NegotiatedProtocol, nil
}

// chromeRoundTripper mimics Chrome's TLS ClientHello (via uTLS) for real HTTPS
// hosts (including through HTTP/HTTPS environment proxies) while negotiating
// HTTP/2 or pooled HTTP/1.1 cleanly, and falls back to Go's default transport
// for plain HTTP or loopback test servers.
type chromeRoundTripper struct {
	fallback http.RoundTripper
	h1       *http.Transport
	h2       *http2.Transport

	mu       sync.Mutex
	h2Conns  map[string]*http2.ClientConn
	h1Hosts  map[string]bool
}

func newChromeRoundTripper() *chromeRoundTripper {
	h1 := &http.Transport{
		// Proxy tunneling is handled inside DialTLSContext via dialTCPMaybeProxy
		// so proxied HTTPS still receives Chrome's uTLS ClientHello.
		Proxy:               nil,
		MaxIdleConns:        32,
		MaxIdleConnsPerHost: 8,
		IdleConnTimeout:       90 * time.Second,
		TLSHandshakeTimeout:   chromeDialTimeout,
		ResponseHeaderTimeout: chromeResponseHeaderTimeout,
		ForceAttemptHTTP2:     false,
		DialTLSContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			proxyURL, _ := http.ProxyFromEnvironment(&http.Request{URL: &url.URL{Scheme: "https", Host: addr}})
			conn, _, err := dialChromeUTLS(ctx, network, addr, true, proxyURL)
			return conn, err
		},
	}
	return &chromeRoundTripper{
		fallback: http.DefaultTransport,
		h1:       h1,
		h2: &http2.Transport{
			ReadIdleTimeout: 30 * time.Second,
			PingTimeout:     10 * time.Second,
		},
		h2Conns: make(map[string]*http2.ClientConn),
		h1Hosts: make(map[string]bool),
	}
}

func (t *chromeRoundTripper) RoundTrip(req *http.Request) (*http.Response, error) {
	if req == nil || req.URL == nil {
		return nil, errors.New("nil HTTP request")
	}
	if !strings.EqualFold(req.URL.Scheme, "https") || isLoopbackHost(req.URL.Hostname()) {
		return t.fallback.RoundTrip(req)
	}

	host := req.URL.Hostname()
	port := req.URL.Port()
	if port == "" {
		port = "443"
	}
	authority := net.JoinHostPort(host, port)
	proxyURL, err := http.ProxyFromEnvironment(req)
	if err != nil {
		return nil, err
	}
	cacheKey := authority
	if proxyURL != nil {
		cacheKey = proxyURL.Host + "->" + authority
	}

	// If this authority previously negotiated HTTP/1.1, reuse the pooled h1
	// uTLS transport instead of performing a fresh TLS handshake per request.
	if t.isH1Preferred(cacheKey) {
		return t.h1.RoundTrip(req)
	}

	// Reuse a live HTTP/2 connection if available.
	if cc := t.getCachedH2(cacheKey); cc != nil {
		resp, err := cc.RoundTrip(req)
		if err == nil {
			return resp, nil
		}
		t.evictH2(cacheKey, cc)
		// A RoundTrip error does not prove the server never processed the
		// request. Retry only bodyless GET/HEAD requests to avoid duplicating
		// side effects (e.g. sending a message twice).
		if !isSafeRetryableRequest(req) {
			return nil, err
		}
	}

	uConn, proto, err := dialChromeUTLS(req.Context(), "tcp", authority, false, proxyURL)
	if err != nil {
		return nil, err
	}

	if proto == "h2" {
		cc, h2Err := t.h2.NewClientConn(uConn)
		if h2Err != nil {
			_ = uConn.Close()
			return nil, h2Err
		}
		active := t.cacheOrReuseH2(cacheKey, cc)
		resp, rtErr := active.RoundTrip(req)
		if rtErr != nil {
			t.evictH2(cacheKey, active)
		}
		return resp, rtErr
	}

	// Server negotiated HTTP/1.1: remember this so subsequent requests reuse
	// the pooled keep-alive uTLS HTTP/1.1 transport, and serve the current
	// request over the already-established uTLS connection.
	t.markH1Preferred(cacheKey)
	oneShot := &http.Transport{
		DisableKeepAlives:     true,
		ResponseHeaderTimeout: chromeResponseHeaderTimeout,
		DialTLSContext: func(context.Context, string, string) (net.Conn, error) {
			return uConn, nil
		},
	}
	resp, rtErr := oneShot.RoundTrip(req)
	if rtErr != nil {
		_ = uConn.Close()
	}
	return resp, rtErr
}

func isSafeRetryableRequest(req *http.Request) bool {
	if req == nil {
		return false
	}
	if req.Method != http.MethodGet && req.Method != http.MethodHead {
		return false
	}
	return req.Body == nil || req.Body == http.NoBody
}

func (t *chromeRoundTripper) isH1Preferred(key string) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.h1Hosts[key]
}

func (t *chromeRoundTripper) markH1Preferred(key string) {
	t.mu.Lock()
	if len(t.h1Hosts) > 64 {
		clear(t.h1Hosts)
	}
	t.h1Hosts[key] = true
	t.mu.Unlock()
}

func (t *chromeRoundTripper) getCachedH2(key string) *http2.ClientConn {
	t.mu.Lock()
	defer t.mu.Unlock()
	cc := t.h2Conns[key]
	if cc == nil {
		return nil
	}
	if !cc.CanTakeNewRequest() {
		delete(t.h2Conns, key)
		go shutdownH2Gracefully(cc)
		return nil
	}
	return cc
}

// cacheOrReuseH2 stores cc if no live connection is cached for key. If a
// concurrent dial already installed a live connection, keep the incumbent so
// its in-flight streams are never aborted, and close the redundant new one.
func (t *chromeRoundTripper) cacheOrReuseH2(key string, cc *http2.ClientConn) *http2.ClientConn {
	t.mu.Lock()
	old := t.h2Conns[key]
	if old != nil && old != cc && old.CanTakeNewRequest() {
		t.mu.Unlock()
		go func(redundant *http2.ClientConn) { _ = redundant.Close() }(cc)
		return old
	}
	t.h2Conns[key] = cc
	t.mu.Unlock()
	if old != nil && old != cc {
		go shutdownH2Gracefully(old)
	}
	return cc
}

// evictH2 removes an unusable HTTP/2 connection from the cache without
// aborting sibling streams that may still be in flight on a healthy connection.
func (t *chromeRoundTripper) evictH2(key string, cc *http2.ClientConn) {
	if cc == nil || cc.CanTakeNewRequest() {
		return
	}
	t.mu.Lock()
	if t.h2Conns[key] == cc {
		delete(t.h2Conns, key)
	}
	t.mu.Unlock()
	go shutdownH2Gracefully(cc)
}

func shutdownH2Gracefully(cc *http2.ClientConn) {
	if cc == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = cc.Shutdown(ctx)
}

var sharedChromeTransport = newChromeRoundTripper()

func newChromeHTTPClient(timeout time.Duration) *http.Client {
	if timeout < 0 {
		timeout = 0
	}
	return &http.Client{
		Timeout:   timeout,
		Transport: sharedChromeTransport,
	}
}

func newChromeWebSocketDialer() *websocket.Dialer {
	return &websocket.Dialer{
		// Proxy tunneling is handled inside NetDialTLSContext via
		// dialTCPMaybeProxy so Gorilla WebSocket never bypasses uTLS when an
		// HTTP/HTTPS proxy is configured in the environment.
		Proxy:            nil,
		HandshakeTimeout: 45 * time.Second,
		NetDialTLSContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			host, _, err := net.SplitHostPort(addr)
			if err != nil {
				host = addr
			}
			if isLoopbackHost(host) {
				d := &tls.Dialer{
					NetDialer: &net.Dialer{Timeout: chromeDialTimeout},
					Config:    &tls.Config{ServerName: host, MinVersion: tls.VersionTLS12},
				}
				return d.DialContext(ctx, network, addr)
			}
			proxyURL, err := http.ProxyFromEnvironment(&http.Request{URL: &url.URL{Scheme: "https", Host: addr}})
			if err != nil {
				return nil, err
			}
			conn, _, err := dialChromeUTLS(ctx, network, addr, true, proxyURL)
			return conn, err
		},
	}
}
