package main

// Discord's QR ("remote auth") login, written for Ditto from the behavior spec
// in docs/desktop-migration/discord-sidecar-clean-room-spec.md. The desktop
// generates a one-time RSA key, Discord's gateway proves it can encrypt to that
// key, and the phone app approves a fingerprint shown as a QR code. Discord
// then hands back a ticket that the REST API exchanges for an encrypted token.

import (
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
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/bwmarrin/discordgo"
	"github.com/google/uuid"
	"github.com/gorilla/websocket"
)

const (
	remoteAuthGateway           = "wss://remote-auth-gateway.discord.gg/?v=2"
	remoteAuthQRPrefix          = "https://discord.com/ra/"
	remoteAuthExperimentsURL    = "https://discord.com/api/v9/experiments"
	remoteAuthReadTimeout       = 3 * time.Minute
	maxInteractiveCaptchaRounds = 2
)

// remoteAuthUser is the account Discord reports once the phone approves.
type remoteAuthUser struct {
	ID            string `json:"id"`
	Username      string `json:"username"`
	Discriminator string `json:"discriminator,omitempty"`
	AvatarHash    string `json:"avatarHash,omitempty"`
	Token         string `json:"-"`
}

// remoteAuthResult is the single terminal outcome of one login attempt.
type remoteAuthResult struct {
	user remoteAuthUser
	err  error
}

// discordCaptchaSolution carries a human-solved CAPTCHA token returned by the
// interactive desktop verification window.
type discordCaptchaSolution struct {
	CaptchaKey string
	RQToken    string
	SessionID  string
}

// ticketExchanger turns a pending_login ticket into Discord's encrypted token.
type ticketExchanger func(ctx context.Context, ticket string) (string, error)

// ticketExchangerWithCaptcha redeems a pending_login ticket, optionally with a
// user-solved CAPTCHA response on retry.
type ticketExchangerWithCaptcha func(ctx context.Context, ticket string, sol *discordCaptchaSolution) (string, error)

type remoteAuthClient struct {
	key                 *rsa.PrivateKey
	gateway             string
	header              http.Header
	dialer              *websocket.Dialer
	httpClient          *http.Client
	loginEndpoint       string
	experimentsEndpoint string
	launchID            uuid.UUID
	launchSignature     discordgo.LaunchSignature
	heartbeatSessionID  uuid.UUID
	fingerprintMu       sync.Mutex
	fingerprintLoaded   bool
	fingerprint         string
	exchange            ticketExchanger
	exchangeWithCaptcha ticketExchangerWithCaptcha
	onScanned           func(remoteAuthUser)
	onCaptcha           func(ctx context.Context, challenge discordCaptchaChallenge) (discordCaptchaSolution, error)
	rateLimits          *rateLimitTracker
}

func isSafeIANATimezone(tz string) bool {
	tz = strings.TrimSpace(tz)
	if tz == "" || len(tz) > 64 || strings.HasPrefix(tz, "/") || strings.HasPrefix(tz, ":") || strings.Contains(tz, "..") {
		return false
	}
	slashes := 0
	for i := 0; i < len(tz); i++ {
		c := tz[i]
		if c == '/' {
			slashes++
			if slashes > 2 || i == len(tz)-1 || tz[i+1] == '/' {
				return false
			}
			continue
		}
		if (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_' || c == '+' || c == '-' || c == '.' {
			continue
		}
		return false
	}
	return true
}

func detectLocalTimezone() string {
	if tz := strings.TrimSpace(os.Getenv("TZ")); isSafeIANATimezone(tz) {
		return tz
	}
	if link, err := os.Readlink("/etc/localtime"); err == nil {
		if idx := strings.Index(link, "zoneinfo/"); idx >= 0 {
			cand := strings.TrimPrefix(link[idx+len("zoneinfo/"):], "posix/")
			if isSafeIANATimezone(cand) {
				return cand
			}
		}
	}
	if raw, err := os.ReadFile("/etc/timezone"); err == nil {
		if cand := strings.TrimSpace(string(raw)); isSafeIANATimezone(cand) {
			return cand
		}
	}
	return "UTC"
}

func newRemoteAuthHTTPClient() *http.Client {
	client := newChromeHTTPClient(20 * time.Second)
	client.Jar = newChromeCookieJar()
	return client
}

func encodeRemoteAuthSuperProperties(launchID uuid.UUID, sig discordgo.LaunchSignature, heartbeatSessionID uuid.UUID) (string, error) {
	if launchID == uuid.Nil {
		launchID = uuid.New()
	}
	if heartbeatSessionID == uuid.Nil {
		heartbeatSessionID = discordgo.NewHeartbeatSession().ID
	}
	if sig == (discordgo.LaunchSignature{}) {
		var err error
		sig, err = discordgo.NewVanillaSignature()
		if err != nil {
			return "", err
		}
	}
	props := discordgo.SuperProperties{
		BaseProperties: discordgo.BaseProperties{
			OS:                "Windows",
			OSVersion:         "10",
			Browser:           "Chrome",
			BrowserVersion:    discordgo.DroidBrowserVersion,
			BrowserUserAgent:  discordgo.DroidBrowserUserAgent,
			ClientBuildNumber: discordgo.DroidClientBuildNumber(),
			ReleaseChannel:    "stable",
			SystemLocale:      "en-US",
			ClientLaunchID:    launchID,
		},
		LaunchSignature:          sig,
		ClientAppState:           "focused",
		ClientHeartbeatSessionID: heartbeatSessionID,
	}
	raw, err := json.Marshal(props)
	if err != nil {
		return "", err
	}
	return base64.StdEncoding.EncodeToString(raw), nil
}

func (c *remoteAuthClient) encodedSuperProperties() string {
	encoded, err := encodeRemoteAuthSuperProperties(c.launchID, c.launchSignature, c.heartbeatSessionID)
	if err != nil {
		return ""
	}
	return encoded
}

func newRemoteAuthClient() (*remoteAuthClient, error) {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		return nil, fmt.Errorf("generate remote-auth key: %w", err)
	}
	sig, err := discordgo.NewVanillaSignature()
	if err != nil {
		return nil, fmt.Errorf("generate remote-auth launch signature: %w", err)
	}
	header := http.Header{}
	for name, value := range discordgo.DroidWSHeaders {
		header.Set(name, value)
	}
	httpClient := newRemoteAuthHTTPClient()
	client := &remoteAuthClient{
		key:                 key,
		gateway:             remoteAuthGateway,
		header:              header,
		dialer:              newChromeWebSocketDialer(),
		httpClient:          httpClient,
		loginEndpoint:       discordgo.EndpointRemoteAuthLogin,
		experimentsEndpoint: remoteAuthExperimentsURL,
		launchID:            uuid.New(),
		launchSignature:     sig,
		heartbeatSessionID:  discordgo.NewHeartbeatSession().ID,
	}
	return client, nil
}

func (c *remoteAuthClient) defaultExchangeWithCaptcha(ctx context.Context, ticket string, sol *discordCaptchaSolution) (string, error) {
	endpoint := strings.TrimSpace(c.loginEndpoint)
	if endpoint == "" {
		endpoint = discordgo.EndpointRemoteAuthLogin
	}
	fp := c.ensureLoginBootstrap(ctx, endpoint)
	superProps := c.encodedSuperProperties()
	return exchangeRemoteAuthTicketWithSession(ctx, endpoint, c.httpClient, ticket, c.rateLimits, fp, superProps, sol)
}

// loadDiscordMainPageBestEffort warms the login cookie jar and updates
// discordgo's live client_build_number once per process before QR auth calls.
func loadDiscordMainPageBestEffort(ctx context.Context, httpClient *http.Client) {
	if httpClient == nil {
		return
	}
	sess, err := discordgo.New("")
	if err != nil {
		return
	}
	sess.Client = httpClient
	sess.HeartbeatSession = discordgo.NewHeartbeatSession()
	loadCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	_ = sess.LoadMainPage(loadCtx)
}

// ensureLoginBootstrap performs a best-effort main-page load (when targeting
// discord.com) plus GET /api/v9/experiments on the login client's cookie jar so
// Discord sets __dcfduid/__sdcfduid/_cfuvid/__cf_bm and issues an X-Fingerprint
// header and live client_build_number before remote-auth/login is posted.
func (c *remoteAuthClient) ensureLoginBootstrap(ctx context.Context, targetEndpoint string) string {
	c.fingerprintMu.Lock()
	if c.fingerprintLoaded {
		fp := c.fingerprint
		c.fingerprintMu.Unlock()
		return fp
	}
	c.fingerprintLoaded = true
	c.fingerprintMu.Unlock()
	defer func() {
		c.fingerprintMu.Lock()
		if c.fingerprint == "" {
			c.fingerprintLoaded = false
		}
		c.fingerprintMu.Unlock()
	}()

	expURL := strings.TrimSpace(c.experimentsEndpoint)
	if expURL == "" || c.httpClient == nil {
		return ""
	}
	isLiveDiscord := false
	if expURL == remoteAuthExperimentsURL {
		if parsed, err := url.Parse(targetEndpoint); err != nil || !strings.EqualFold(parsed.Hostname(), "discord.com") {
			return ""
		}
		isLiveDiscord = true
	}

	guarded := guardLongRateLimitsWithTracker(c.httpClient, c.rateLimits)
	if isLiveDiscord {
		loadDiscordMainPageBestEffort(ctx, guarded)
	}

	reqCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, expURL, nil)
	if err != nil {
		return ""
	}
	for name, value := range discordgo.DroidBaseHeaders {
		req.Header.Set(name, value)
	}
	req.Header.Set("User-Agent", discordgo.DroidBrowserUserAgent)
	req.Header.Set("Origin", "https://discord.com")
	req.Header.Set("Referer", "https://discord.com/login")
	req.Header.Set("Sec-Fetch-Dest", "empty")
	req.Header.Set("Sec-Fetch-Mode", "cors")
	req.Header.Set("Sec-Fetch-Site", "same-origin")
	req.Header.Set("X-Debug-Options", "bugReporterEnabled")
	req.Header.Set("X-Discord-Locale", "en-US")
	req.Header.Set("X-Discord-Timezone", detectLocalTimezone())
	if superProps := c.encodedSuperProperties(); superProps != "" {
		req.Header.Set("X-Super-Properties", superProps)
	}

	resp, err := guarded.Do(req)
	if err != nil {
		return ""
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		return ""
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 64*1024))
	if err != nil {
		return ""
	}
	var payload struct {
		Fingerprint string `json:"fingerprint"`
	}
	if json.Unmarshal(raw, &payload) != nil {
		return ""
	}
	fp := strings.TrimSpace(payload.Fingerprint)
	if fp != "" {
		c.fingerprintMu.Lock()
		c.fingerprint = fp
		c.fingerprintMu.Unlock()
	}
	return fp
}

// exchangeRemoteAuthTicket redeems a QR login ticket using Discord web-client
// browser headers (never the default DiscordBot User-Agent), fails fast on
// Cloudflare 429 / 1015 rate limits, and surfaces CAPTCHA challenges cleanly.
func exchangeRemoteAuthTicket(ctx context.Context, ticket string) (string, error) {
	return exchangeRemoteAuthTicketWithSession(ctx, discordgo.EndpointRemoteAuthLogin, nil, ticket, nil, "", "", nil)
}

func exchangeRemoteAuthTicketAt(ctx context.Context, endpoint string, httpClient *http.Client, ticket string) (string, error) {
	return exchangeRemoteAuthTicketWithSession(ctx, endpoint, httpClient, ticket, nil, "", "", nil)
}

func exchangeRemoteAuthTicketWithTracker(ctx context.Context, endpoint string, httpClient *http.Client, ticket string, tracker *rateLimitTracker) (string, error) {
	return exchangeRemoteAuthTicketWithSession(ctx, endpoint, httpClient, ticket, tracker, "", "", nil)
}

func exchangeRemoteAuthTicketWithSession(ctx context.Context, endpoint string, httpClient *http.Client, ticket string, tracker *rateLimitTracker, fingerprint string, superProps string, sol *discordCaptchaSolution) (string, error) {
	session, err := discordgo.New("")
	if err != nil {
		return "", err
	}
	session.UserAgent = discordgo.DroidBrowserUserAgent
	// The transport pauses on every 429, including short JSON responses.
	session.ShouldRetryOnRateLimit = false
	session.MaxRestRetries = 1
	if httpClient != nil {
		session.Client = guardLongRateLimitsWithTracker(httpClient, tracker)
	} else {
		session.Client = guardLongRateLimitsWithTracker(newRemoteAuthHTTPClient(), tracker)
	}

	if superProps == "" {
		if encoded, spErr := encodeRemoteAuthSuperProperties(uuid.Nil, discordgo.LaunchSignature{}, uuid.Nil); spErr == nil {
			superProps = encoded
		}
	}

	localTZ := detectLocalTimezone()
	opts := []discordgo.RequestOption{
		discordgo.WithContext(ctx),
		func(cfg *discordgo.RequestConfig) {
			for name, value := range discordgo.DroidBaseHeaders {
				cfg.Request.Header.Set(name, value)
			}
			cfg.Request.Header.Set("Origin", "https://discord.com")
			cfg.Request.Header.Set("Referer", "https://discord.com/login")
			cfg.Request.Header.Set("Sec-Fetch-Dest", "empty")
			cfg.Request.Header.Set("Sec-Fetch-Mode", "cors")
			cfg.Request.Header.Set("Sec-Fetch-Site", "same-origin")
			cfg.Request.Header.Set("X-Debug-Options", "bugReporterEnabled")
			cfg.Request.Header.Set("X-Discord-Locale", "en-US")
			cfg.Request.Header.Set("X-Discord-Timezone", localTZ)
			if superProps != "" {
				cfg.Request.Header.Set("X-Super-Properties", superProps)
			}
			if fingerprint != "" {
				cfg.Request.Header.Set("X-Fingerprint", fingerprint)
			}
			if sol != nil && sol.CaptchaKey != "" {
				cfg.Request.Header.Set("X-Captcha-Key", sol.CaptchaKey)
				if sol.RQToken != "" {
					cfg.Request.Header.Set("X-Captcha-Rqtoken", sol.RQToken)
				}
				if sol.SessionID != "" {
					cfg.Request.Header.Set("X-Captcha-Session-Id", sol.SessionID)
				}
			}
		},
	}

	body := map[string]string{"ticket": ticket}
	if sol != nil && sol.CaptchaKey != "" {
		body["captcha_key"] = sol.CaptchaKey
		if sol.RQToken != "" {
			body["captcha_rqtoken"] = sol.RQToken
		}
	}
	resp, err := session.RequestWithBucketID(http.MethodPost, endpoint, body, endpoint, opts...)
	if err != nil {
		var rlErr *discordRateLimitError
		if errors.As(err, &rlErr) {
			return "", rlErr
		}
		if challenge, ok := parseDiscordCaptchaChallenge(err); ok {
			return "", &discordCaptchaError{challenge: *challenge}
		}
		return "", err
	}
	var payload struct {
		EncryptedToken string `json:"encrypted_token"`
	}
	if err := json.Unmarshal(resp, &payload); err != nil {
		return "", fmt.Errorf("decode remote-auth token response: %w", err)
	}
	if payload.EncryptedToken == "" {
		return "", loginFailed("Discord did not return an encrypted login token")
	}
	return payload.EncryptedToken, nil
}

// start dials the gateway and returns once the socket is open. The QR channel
// yields the approval URL; the result channel yields at most one outcome and
// is closed when the attempt ends.
func (c *remoteAuthClient) start(ctx context.Context) (<-chan string, <-chan remoteAuthResult, error) {
	dialer := c.dialer
	if dialer == nil {
		dialer = websocket.DefaultDialer
	}
	conn, _, err := dialer.DialContext(ctx, c.gateway, c.header)
	if err != nil {
		return nil, nil, fmt.Errorf("connect remote auth: %w", err)
	}
	attempt := &remoteAuthAttempt{client: c, conn: conn, qr: make(chan string, 1), results: make(chan remoteAuthResult, 1), stop: make(chan struct{})}
	go attempt.run(ctx)
	return attempt.qr, attempt.results, nil
}

type remoteAuthAttempt struct {
	client   *remoteAuthClient
	conn     *websocket.Conn
	writeMu  sync.Mutex
	qr       chan string
	results  chan remoteAuthResult
	stop     chan struct{}
	stopOnce sync.Once
	expired  atomic.Bool
	user     remoteAuthUser
}

type remoteAuthFrame struct {
	Op                   string `json:"op"`
	HeartbeatInterval    int64  `json:"heartbeat_interval,omitempty"`
	TimeoutMS            int64  `json:"timeout_ms,omitempty"`
	EncryptedNonce       string `json:"encrypted_nonce,omitempty"`
	Fingerprint          string `json:"fingerprint,omitempty"`
	EncryptedUserPayload string `json:"encrypted_user_payload,omitempty"`
	Ticket               string `json:"ticket,omitempty"`
}

// errRemoteAuthPending marks a frame that was handled without ending the attempt.
var errRemoteAuthPending = errors.New("remote auth pending")

func (a *remoteAuthAttempt) run(ctx context.Context) {
	defer close(a.results)
	defer close(a.qr)
	defer a.halt()
	// Close the socket promptly on cancellation so a blocked read returns; the
	// context error is reported in place of the resulting read failure.
	go func() {
		select {
		case <-ctx.Done():
			a.halt()
		case <-a.stop:
		}
	}()
	for {
		user, err := a.next(ctx)
		if errors.Is(err, errRemoteAuthPending) {
			continue
		}
		if ctx.Err() != nil && err != nil {
			err = ctx.Err()
		}
		select {
		case a.results <- remoteAuthResult{user: user, err: err}:
		case <-ctx.Done():
		}
		return
	}
}

func (a *remoteAuthAttempt) halt() {
	a.haltWithReason(false)
}

func (a *remoteAuthAttempt) haltWithReason(expired bool) {
	a.stopOnce.Do(func() {
		if expired {
			a.expired.Store(true)
		}
		close(a.stop)
		_ = a.conn.Close()
	})
}

// next reads and handles one frame. It returns errRemoteAuthPending while the
// flow continues, and a user or a terminal error once it is finished.
func (a *remoteAuthAttempt) next(ctx context.Context) (remoteAuthUser, error) {
	_ = a.conn.SetReadDeadline(time.Now().Add(remoteAuthReadTimeout))
	_, data, err := a.conn.ReadMessage()
	if err != nil {
		if ctx.Err() != nil {
			return remoteAuthUser{}, ctx.Err()
		}
		// Only classify as QR expiry when expireAfter itself closed the local
		// socket; a peer transport error racing expiry keeps its real error.
		if a.expired.Load() && errors.Is(err, net.ErrClosed) {
			return remoteAuthUser{}, fmt.Errorf("read remote auth: %w", context.DeadlineExceeded)
		}
		return remoteAuthUser{}, fmt.Errorf("read remote auth: %w", err)
	}
	var frame remoteAuthFrame
	if err := json.Unmarshal(data, &frame); err != nil {
		return remoteAuthUser{}, fmt.Errorf("decode remote-auth packet: %w", err)
	}
	switch frame.Op {
	case "hello":
		if frame.HeartbeatInterval <= 0 || frame.TimeoutMS <= 0 {
			return remoteAuthUser{}, errors.New("Discord sent invalid remote-auth timing")
		}
		publicKey, err := x509.MarshalPKIXPublicKey(&a.client.key.PublicKey)
		if err != nil {
			return remoteAuthUser{}, fmt.Errorf("encode remote-auth key: %w", err)
		}
		if err := a.send(map[string]string{"op": "init", "encoded_public_key": base64.RawStdEncoding.EncodeToString(publicKey)}); err != nil {
			return remoteAuthUser{}, fmt.Errorf("write remote auth: %w", err)
		}
		go a.heartbeat(time.Duration(frame.HeartbeatInterval) * time.Millisecond)
		go a.expireAfter(time.Duration(frame.TimeoutMS) * time.Millisecond)
		return remoteAuthUser{}, errRemoteAuthPending
	case "nonce_proof":
		nonce, err := a.decrypt(frame.EncryptedNonce)
		if err != nil {
			return remoteAuthUser{}, fmt.Errorf("decrypt remote-auth nonce: %w", err)
		}
		digest := sha256.Sum256(nonce)
		if err := a.send(map[string]string{"op": "nonce_proof", "proof": base64.RawURLEncoding.EncodeToString(digest[:])}); err != nil {
			return remoteAuthUser{}, fmt.Errorf("write remote auth: %w", err)
		}
		return remoteAuthUser{}, errRemoteAuthPending
	case "pending_remote_init":
		select {
		case a.qr <- remoteAuthQRPrefix + frame.Fingerprint:
		case <-ctx.Done():
			return remoteAuthUser{}, ctx.Err()
		}
		return remoteAuthUser{}, errRemoteAuthPending
	case "pending_ticket":
		payload, err := a.decrypt(frame.EncryptedUserPayload)
		if err != nil {
			return remoteAuthUser{}, fmt.Errorf("decrypt remote-auth user: %w", err)
		}
		user, err := parseRemoteAuthUser(string(payload))
		if err != nil {
			return remoteAuthUser{}, err
		}
		a.user = user
		if a.client.onScanned != nil {
			a.client.onScanned(user)
		}
		return remoteAuthUser{}, errRemoteAuthPending
	case "pending_login":
		encrypted, err := a.redeemTicket(ctx, frame.Ticket)
		if err != nil {
			var rlErr *discordRateLimitError
			if errors.As(err, &rlErr) || errors.Is(err, errDiscordCaptchaRequired) {
				return remoteAuthUser{}, err
			}
			if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
				return remoteAuthUser{}, err
			}
			return remoteAuthUser{}, fmt.Errorf("exchange remote-auth ticket: %w", err)
		}
		token, err := a.decrypt(encrypted)
		if err != nil {
			return remoteAuthUser{}, fmt.Errorf("decrypt remote-auth token: %w", err)
		}
		user := a.user
		user.Token = string(token)
		return user, nil
	case "cancel":
		return remoteAuthUser{}, errors.New("remote auth was cancelled in Discord")
	case "heartbeat_ack":
		return remoteAuthUser{}, errRemoteAuthPending
	default:
		return remoteAuthUser{}, fmt.Errorf("unsupported remote-auth operation %q", frame.Op)
	}
}

func (a *remoteAuthAttempt) redeemTicket(ctx context.Context, ticket string) (string, error) {
	exchange := func(sol *discordCaptchaSolution) (string, error) {
		if a.client.exchangeWithCaptcha != nil {
			return a.client.exchangeWithCaptcha(ctx, ticket, sol)
		}
		if a.client.exchange != nil && sol == nil {
			return a.client.exchange(ctx, ticket)
		}
		return a.client.defaultExchangeWithCaptcha(ctx, ticket, sol)
	}

	encrypted, err := exchange(nil)
	if err == nil {
		return encrypted, nil
	}
	if a.client.onCaptcha == nil {
		return "", err
	}

	for attempt := 0; attempt < maxInteractiveCaptchaRounds; attempt++ {
		var capErr *discordCaptchaError
		if !errors.As(err, &capErr) || capErr.challenge.Sitekey == "" {
			return "", err
		}
		sol, capResolveErr := a.client.onCaptcha(ctx, capErr.challenge)
		if capResolveErr != nil {
			if ctx.Err() != nil {
				return "", ctx.Err()
			}
			return "", errDiscordCaptchaRequired
		}
		if strings.TrimSpace(sol.CaptchaKey) == "" {
			return "", errDiscordCaptchaRequired
		}
		if sol.RQToken == "" {
			sol.RQToken = capErr.challenge.RQToken
		}
		if sol.SessionID == "" {
			sol.SessionID = capErr.challenge.SessionID
		}
		encrypted, err = exchange(&sol)
		if err == nil {
			return encrypted, nil
		}
	}
	return "", err
}

// parseRemoteAuthUser reads "id:discriminator:avatar:username". The username
// is last so that a colon inside it survives.
func parseRemoteAuthUser(payload string) (remoteAuthUser, error) {
	parts := strings.SplitN(payload, ":", 4)
	if len(parts) != 4 {
		return remoteAuthUser{}, errors.New("Discord sent a malformed user identity")
	}
	return remoteAuthUser{ID: parts[0], Discriminator: parts[1], AvatarHash: parts[2], Username: parts[3]}, nil
}

func (a *remoteAuthAttempt) decrypt(encoded string) ([]byte, error) {
	ciphertext, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return nil, err
	}
	return rsa.DecryptOAEP(sha256.New(), nil, a.client.key, ciphertext, nil)
}

// send serializes writes; heartbeats and protocol replies share the socket.
func (a *remoteAuthAttempt) send(value any) error {
	a.writeMu.Lock()
	defer a.writeMu.Unlock()
	return a.conn.WriteJSON(value)
}

func (a *remoteAuthAttempt) heartbeat(interval time.Duration) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-a.stop:
			return
		case <-ticker.C:
			if err := a.send(map[string]string{"op": "heartbeat"}); err != nil {
				a.halt()
				return
			}
		}
	}
}

// expireAfter enforces Discord's advertised session lifetime by marking the
// attempt expired and closing the socket so the reader returns a deadline error.
func (a *remoteAuthAttempt) expireAfter(timeout time.Duration) {
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	select {
	case <-a.stop:
	case <-timer.C:
		a.haltWithReason(true)
	}
}
