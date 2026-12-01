package main

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
	utls "github.com/refraction-networking/utls"
	"golang.org/x/net/http2"
)

const (
	chromeDialTimeout       = 15 * time.Second
	chromeKeepAliveInterval = 30 * time.Second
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

func dialChromeUTLS(ctx context.Context, network, addr string, forceHTTP1 bool) (*utls.UConn, string, error) {
	host, _, err := net.SplitHostPort(addr)
	if err != nil {
		host = addr
	}
	dialer := &net.Dialer{
		Timeout:   chromeDialTimeout,
		KeepAlive: chromeKeepAliveInterval,
	}
	rawConn, err := dialer.DialContext(ctx, network, addr)
	if err != nil {
		return nil, "", err
	}

	uConn := utls.UClient(rawConn, &utls.Config{
		ServerName: host,
		MinVersion: tls.VersionTLS12,
	}, utls.HelloChrome_Auto)

	if forceHTTP1 {
		// WebSocket upgrades require HTTP/1.1 while retaining Chrome's TLS
		// ClientHello cipher suites, curves, GREASE, and extensions.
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
	}

	if err := uConn.HandshakeContext(ctx); err != nil {
		_ = rawConn.Close()
		return nil, "", err
	}
	return uConn, uConn.ConnectionState().NegotiatedProtocol, nil
}

// chromeRoundTripper mimics Chrome's TLS ClientHello (via uTLS) for real HTTPS
// hosts while negotiating HTTP/2 or HTTP/1.1 cleanly, and falls back to Go's
// default transport for plain HTTP or loopback test servers.
type chromeRoundTripper struct {
	fallback http.RoundTripper
	h1       *http.Transport
	h2       *http2.Transport

	mu      sync.Mutex
	h2Conns map[string]*http2.ClientConn
}

func newChromeRoundTripper() *chromeRoundTripper {
	h1 := &http.Transport{
		Proxy:               http.ProxyFromEnvironment,
		MaxIdleConns:        32,
		IdleConnTimeout:     90 * time.Second,
		TLSHandshakeTimeout: chromeDialTimeout,
		ForceAttemptHTTP2:   false,
		DialTLSContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			conn, _, err := dialChromeUTLS(ctx, network, addr, true)
			return conn, err
		},
	}
	return &chromeRoundTripper{
		fallback: http.DefaultTransport,
		h1:       h1,
		h2:       &http2.Transport{},
		h2Conns:  make(map[string]*http2.ClientConn),
	}
}

func (t *chromeRoundTripper) RoundTrip(req *http.Request) (*http.Response, error) {
	if req == nil || req.URL == nil {
		return nil, errors.New("nil HTTP request")
	}
	if !strings.EqualFold(req.URL.Scheme, "https") || isLoopbackHost(req.URL.Hostname()) {
		return t.fallback.RoundTrip(req)
	}
	// If an environment proxy is configured for this request, delegate to h1
	// which handles HTTP CONNECT tunneling.
	if proxyURL, err := http.ProxyFromEnvironment(req); err == nil && proxyURL != nil {
		return t.h1.RoundTrip(req)
	}

	host := req.URL.Hostname()
	port := req.URL.Port()
	if port == "" {
		port = "443"
	}
	authority := net.JoinHostPort(host, port)

	// Reuse a live HTTP/2 connection if available.
	if cc := t.getCachedH2(authority); cc != nil {
		resp, err := cc.RoundTrip(req)
		if err == nil {
			return resp, nil
		}
		t.evictH2(authority, cc)
		// Only retry automatically when the request has no body (safe GET/HEAD)
		// or the connection couldn't accept new requests.
		if req.Body != nil && req.GetBody == nil {
			return nil, err
		}
		if req.Body != nil && req.GetBody != nil {
			body, berr := req.GetBody()
			if berr != nil {
				return nil, err
			}
			clone := req.Clone(req.Context())
			clone.Body = body
			req = clone
		}
	}

	uConn, proto, err := dialChromeUTLS(req.Context(), "tcp", authority, false)
	if err != nil {
		return nil, err
	}

	if proto == "h2" {
		cc, h2Err := t.h2.NewClientConn(uConn)
		if h2Err != nil {
			_ = uConn.Close()
			return nil, h2Err
		}
		t.setCachedH2(authority, cc)
		resp, rtErr := cc.RoundTrip(req)
		if rtErr != nil {
			t.evictH2(authority, cc)
		}
		return resp, rtErr
	}

	// Server negotiated HTTP/1.1: serve this request over the established uTLS
	// connection via a dedicated one-shot transport.
	oneShot := &http.Transport{
		DisableKeepAlives: true,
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

func (t *chromeRoundTripper) getCachedH2(authority string) *http2.ClientConn {
	t.mu.Lock()
	defer t.mu.Unlock()
	cc := t.h2Conns[authority]
	if cc == nil {
		return nil
	}
	if !cc.CanTakeNewRequest() {
		delete(t.h2Conns, authority)
		go func(old *http2.ClientConn) { _ = old.Close() }(cc)
		return nil
	}
	return cc
}

func (t *chromeRoundTripper) setCachedH2(authority string, cc *http2.ClientConn) {
	t.mu.Lock()
	old := t.h2Conns[authority]
	t.h2Conns[authority] = cc
	t.mu.Unlock()
	if old != nil && old != cc {
		go func(c *http2.ClientConn) { _ = c.Close() }(old)
	}
}

func (t *chromeRoundTripper) evictH2(authority string, cc *http2.ClientConn) {
	t.mu.Lock()
	if t.h2Conns[authority] == cc {
		delete(t.h2Conns, authority)
	}
	t.mu.Unlock()
	go func(c *http2.ClientConn) { _ = c.Close() }(cc)
}

func newChromeHTTPClient(timeout time.Duration) *http.Client {
	if timeout <= 0 {
		timeout = 20 * time.Second
	}
	return &http.Client{
		Timeout:   timeout,
		Transport: newChromeRoundTripper(),
	}
}

func newChromeWebSocketDialer() *websocket.Dialer {
	return &websocket.Dialer{
		Proxy:            http.ProxyFromEnvironment,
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
			conn, _, err := dialChromeUTLS(ctx, network, addr, true)
			return conn, err
		},
	}
}
