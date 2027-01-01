package main

import (
	"bufio"
	"compress/flate"
	"compress/gzip"
	"compress/zlib"
	"context"
	"crypto/tls"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"strings"
	"time"

	"github.com/andybalholm/brotli"
	"github.com/gorilla/websocket"
	"github.com/imroc/req/v3"
	reqhttp2 "github.com/imroc/req/v3/http2"
	"github.com/klauspost/compress/zstd"
	utls "github.com/refraction-networking/utls"
	"golang.org/x/net/publicsuffix"
)

var (
	chromeDialTimeout           = 15 * time.Second
	chromeKeepAliveInterval     = 30 * time.Second
	chromeResponseHeaderTimeout = 30 * time.Second
)

// chromeHTTP2Settings matches modern Chrome's HTTP/2 SETTINGS frame
// (1:65536;2:0;4:6291456;6:262144) without req's extra 3:1000 entry.
var chromeHTTP2Settings = []reqhttp2.Setting{
	{ID: reqhttp2.SettingHeaderTableSize, Val: 65536},
	{ID: reqhttp2.SettingEnablePush, Val: 0},
	{ID: reqhttp2.SettingInitialWindowSize, Val: 6291456},
	{ID: reqhttp2.SettingMaxHeaderListSize, Val: 262144},
}

var chromePseudoHeaderOrder = []string{
	":method",
	":authority",
	":scheme",
	":path",
}

var chromeRequestHeaderOrder = []string{
	"host",
	"connection",
	"content-length",
	"pragma",
	"cache-control",
	"sec-ch-ua-platform",
	"authorization",
	"x-debug-options",
	"sec-ch-ua",
	"sec-ch-ua-mobile",
	"x-discord-locale",
	"x-super-properties",
	"x-discord-timezone",
	"x-fingerprint",
	"x-captcha-key",
	"x-captcha-rqtoken",
	"x-captcha-session-id",
	"user-agent",
	"content-type",
	"accept",
	"origin",
	"sec-fetch-site",
	"sec-fetch-mode",
	"sec-fetch-user",
	"sec-fetch-dest",
	"upgrade-insecure-requests",
	"referer",
	"accept-encoding",
	"accept-language",
	"cookie",
}

var chromeHeaderPriority = reqhttp2.PriorityParam{
	StreamDep: 0,
	Exclusive: true,
	Weight:    255,
}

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

// buildHTTP1ChromeUTLSSpec clones utls.HelloChrome_Auto for HTTP/1.1-only
// handshakes (WebSocket upgrades to Discord's gateway and remote-auth gateway).
// It patches ALPN to advertise only http/1.1 and removes both old (17513) and
// new (17613) ALPS extensions so the ClientHello never offers h2 ALPS alongside
// an http/1.1-only ALPN list.
func buildHTTP1ChromeUTLSSpec() (utls.ClientHelloSpec, error) {
	spec, err := utls.UTLSIdToSpec(utls.HelloChrome_Auto)
	if err != nil {
		return utls.ClientHelloSpec{}, fmt.Errorf("build chrome uTLS spec: %w", err)
	}
	exts := make([]utls.TLSExtension, 0, len(spec.Extensions))
	for _, ext := range spec.Extensions {
		switch e := ext.(type) {
		case *utls.ApplicationSettingsExtension, *utls.ApplicationSettingsExtensionNew:
			continue
		case *utls.ALPNExtension:
			e.AlpnProtocols = []string{"http/1.1"}
		}
		exts = append(exts, ext)
	}
	spec.Extensions = exts
	return spec, nil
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
		// WebSocket upgrades require http/1.1 ALPN without ALPS while
		// retaining Chrome's TLS cipher suites, curves, and GREASE.
		spec, specErr := buildHTTP1ChromeUTLSSpec()
		if specErr != nil {
			_ = rawConn.Close()
			return nil, "", specErr
		}
		uConn = utls.UClient(rawConn, &utls.Config{
			ServerName: host,
			MinVersion: tls.VersionTLS12,
			NextProtos: []string{"http/1.1"},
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

// chromeRoundTripper mimics Chrome's TLS ClientHello (via uTLS) and HTTP/2
// fingerprint (SETTINGS, WINDOW_UPDATE, pseudo-header order, header priority,
// and header order via imroc/req's transport) for real HTTPS hosts while
// falling back to Go's default transport for plain HTTP or loopback servers.
type chromeRoundTripper struct {
	fallback     http.RoundTripper
	reqTransport *req.Transport
}

func newChromeRoundTripper() *chromeRoundTripper {
	rc := req.C()
	rc.DisableAutoDecode()
	rc.SetProxy(http.ProxyFromEnvironment)
	rc.SetTLSFingerprint(utls.HelloChrome_Auto)
	rc.SetHTTP2SettingsFrame(chromeHTTP2Settings...)
	rc.SetHTTP2ConnectionFlow(15663105)
	rc.SetCommonPseudoHeaderOder(chromePseudoHeaderOrder...)
	rc.SetCommonHeaderOrder(chromeRequestHeaderOrder...)
	rc.SetHTTP2HeaderPriority(chromeHeaderPriority)

	tr := rc.GetTransport()
	tr.MaxIdleConns = 32
	tr.MaxIdleConnsPerHost = 8
	tr.IdleConnTimeout = 90 * time.Second
	tr.TLSHandshakeTimeout = chromeDialTimeout
	tr.ResponseHeaderTimeout = chromeResponseHeaderTimeout
	tr.SetHTTP2ReadIdleTimeout(30 * time.Second)
	tr.SetHTTP2PingTimeout(10 * time.Second)
	tr.DialContext = (&net.Dialer{
		Timeout:   chromeDialTimeout,
		KeepAlive: chromeKeepAliveInterval,
	}).DialContext

	return &chromeRoundTripper{
		fallback:     http.DefaultTransport,
		reqTransport: tr,
	}
}

const chromeAcceptEncoding = "gzip, deflate, br, zstd"

func (t *chromeRoundTripper) RoundTrip(origReq *http.Request) (*http.Response, error) {
	if origReq == nil || origReq.URL == nil {
		return nil, errors.New("nil HTTP request")
	}
	if !strings.EqualFold(origReq.URL.Scheme, "https") || isLoopbackHost(origReq.URL.Hostname()) {
		return t.fallback.RoundTrip(origReq)
	}
	// Clone the request header map before req's RoundTrip wrappers attach
	// internal header-ordering keys so caller-owned requests are never mutated.
	cloned := origReq.Clone(origReq.Context())
	addedEncoding := false
	if cloned.Header.Get("Accept-Encoding") == "" && cloned.Header.Get("Range") == "" && cloned.Method != http.MethodHead {
		cloned.Header.Set("Accept-Encoding", chromeAcceptEncoding)
		addedEncoding = true
	}
	resp, err := t.reqTransport.RoundTrip(cloned)
	if err != nil || resp == nil {
		return resp, err
	}
	if addedEncoding {
		maybeDecompressResponse(resp)
	}
	return resp, nil
}

// maybeDecompressResponse transparently decompresses gzip, deflate, brotli, or
// zstd responses when chromeRoundTripper added Accept-Encoding on the caller's
// behalf. Unknown or identity encodings are left untouched (never nil body).
func maybeDecompressResponse(resp *http.Response) {
	if resp == nil || resp.Body == nil || resp.Body == http.NoBody {
		return
	}
	if resp.StatusCode == http.StatusNoContent || resp.StatusCode == http.StatusNotModified {
		return
	}
	enc := strings.ToLower(strings.TrimSpace(resp.Header.Get("Content-Encoding")))
	if enc == "" || enc == "identity" {
		return
	}
	var wrapped io.ReadCloser
	switch enc {
	case "gzip", "x-gzip":
		wrapped = &lazyDecompressReader{body: resp.Body, encoding: "gzip"}
	case "deflate":
		wrapped = &lazyDecompressReader{body: resp.Body, encoding: "deflate"}
	case "br":
		wrapped = &lazyDecompressReader{body: resp.Body, encoding: "br"}
	case "zstd":
		wrapped = &lazyDecompressReader{body: resp.Body, encoding: "zstd"}
	default:
		return
	}
	resp.Header.Del("Content-Encoding")
	resp.Header.Del("Content-Length")
	resp.ContentLength = -1
	resp.Uncompressed = true
	resp.Body = wrapped
}

type lazyDecompressReader struct {
	body     io.ReadCloser
	encoding string
	reader   io.Reader
	closer   func() error
	initErr  error
}

func (r *lazyDecompressReader) Read(p []byte) (int, error) {
	if r.initErr != nil {
		return 0, r.initErr
	}
	if r.reader == nil {
		switch r.encoding {
		case "gzip":
			gr, err := gzip.NewReader(r.body)
			if err != nil {
				r.initErr = err
				return 0, err
			}
			r.reader = gr
			r.closer = gr.Close
		case "deflate":
			br := bufio.NewReader(r.body)
			hdr, err := br.Peek(2)
			if err == nil && (hdr[0]&0x0f) == 8 && ((int(hdr[0])<<8)|int(hdr[1]))%31 == 0 {
				zr, zerr := zlib.NewReader(br)
				if zerr == nil {
					r.reader = zr
					r.closer = zr.Close
					break
				}
			}
			fr := flate.NewReader(br)
			r.reader = fr
			r.closer = fr.Close
		case "br":
			r.reader = brotli.NewReader(r.body)
		case "zstd":
			zr, err := zstd.NewReader(r.body)
			if err != nil {
				r.initErr = err
				return 0, err
			}
			r.reader = zr
			r.closer = func() error {
				zr.Close()
				return nil
			}
		default:
			r.reader = r.body
		}
	}
	return r.reader.Read(p)
}

func (r *lazyDecompressReader) Close() error {
	var firstErr error
	if r.closer != nil {
		firstErr = r.closer()
		r.closer = nil
	}
	if err := r.body.Close(); err != nil && firstErr == nil {
		firstErr = err
	}
	return firstErr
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

func newChromeCookieJar() http.CookieJar {
	jar, err := cookiejar.New(&cookiejar.Options{
		PublicSuffixList: publicsuffix.List,
	})
	if err != nil {
		jar, _ = cookiejar.New(nil)
	}
	return jar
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

func dialChromeHTTP1TLS(ctx context.Context, network, addr string) (net.Conn, error) {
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
}

// newChromeGatewayHTTPClient builds an HTTP/1.1-only Chrome uTLS client for
// discordgo's Gateway WebSocket handshake (coder/websocket), sharing the
// session's cookie jar when provided.
func newChromeGatewayHTTPClient(jar http.CookieJar) *http.Client {
	if jar == nil {
		jar = newChromeCookieJar()
	}
	return &http.Client{
		Jar: jar,
		Transport: &http.Transport{
			Proxy:                 nil,
			ForceAttemptHTTP2:     false,
			TLSHandshakeTimeout:   chromeDialTimeout,
			ResponseHeaderTimeout: chromeResponseHeaderTimeout,
			DialTLSContext:        dialChromeHTTP1TLS,
		},
	}
}

func newChromeWebSocketDialer() *websocket.Dialer {
	return &websocket.Dialer{
		// Proxy tunneling is handled inside NetDialTLSContext via
		// dialTCPMaybeProxy so Gorilla WebSocket never bypasses uTLS when an
		// HTTP/HTTPS proxy is configured in the environment.
		Proxy:             nil,
		HandshakeTimeout:  45 * time.Second,
		NetDialTLSContext: dialChromeHTTP1TLS,
	}
}
