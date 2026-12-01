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
	"net"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/bwmarrin/discordgo"
	"github.com/gorilla/websocket"
)

const (
	remoteAuthGateway     = "wss://remote-auth-gateway.discord.gg/?v=2"
	remoteAuthQRPrefix    = "https://discord.com/ra/"
	remoteAuthReadTimeout = 3 * time.Minute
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

// ticketExchanger turns a pending_login ticket into Discord's encrypted token.
type ticketExchanger func(ctx context.Context, ticket string) (string, error)

type remoteAuthClient struct {
	key        *rsa.PrivateKey
	gateway    string
	header     http.Header
	dialer     *websocket.Dialer
	exchange   ticketExchanger
	onScanned  func(remoteAuthUser)
	rateLimits *rateLimitTracker
}

func newRemoteAuthClient() (*remoteAuthClient, error) {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		return nil, fmt.Errorf("generate remote-auth key: %w", err)
	}
	header := http.Header{}
	for name, value := range discordgo.DroidWSHeaders {
		header.Set(name, value)
	}
	client := &remoteAuthClient{
		key:     key,
		gateway: remoteAuthGateway,
		header:  header,
		dialer:  newChromeWebSocketDialer(),
	}
	client.exchange = func(ctx context.Context, ticket string) (string, error) {
		return exchangeRemoteAuthTicketWithTracker(ctx, discordgo.EndpointRemoteAuthLogin, nil, ticket, client.rateLimits)
	}
	return client, nil
}

// exchangeRemoteAuthTicket redeems a QR login ticket using Discord web-client
// browser headers (never the default DiscordBot User-Agent), fails fast on
// Cloudflare 429 / 1015 rate limits, and surfaces CAPTCHA challenges cleanly.
func exchangeRemoteAuthTicket(ctx context.Context, ticket string) (string, error) {
	return exchangeRemoteAuthTicketWithTracker(ctx, discordgo.EndpointRemoteAuthLogin, nil, ticket, nil)
}

func exchangeRemoteAuthTicketAt(ctx context.Context, endpoint string, httpClient *http.Client, ticket string) (string, error) {
	return exchangeRemoteAuthTicketWithTracker(ctx, endpoint, httpClient, ticket, nil)
}

func exchangeRemoteAuthTicketWithTracker(ctx context.Context, endpoint string, httpClient *http.Client, ticket string, tracker *rateLimitTracker) (string, error) {
	session, err := discordgo.New("")
	if err != nil {
		return "", err
	}
	session.UserAgent = discordgo.DroidBrowserUserAgent
	// Let discordgo retry short JSON 429s (<= 15s, honoring retry_after until
	// ctx is cancelled) and bound transient 5xx retries to 1; Cloudflare 1015,
	// non-JSON 429s, and Retry-After > 15s fail fast inside guardLongRateLimits.
	session.ShouldRetryOnRateLimit = true
	session.MaxRestRetries = 1
	if httpClient != nil {
		session.Client = guardLongRateLimitsWithTracker(httpClient, tracker)
	} else {
		session.Client = guardLongRateLimitsWithTracker(newChromeHTTPClient(20*time.Second), tracker)
	}

	opts := []discordgo.RequestOption{
		discordgo.WithContext(ctx),
		func(cfg *discordgo.RequestConfig) {
			for name, value := range discordgo.DroidBaseHeaders {
				cfg.Request.Header.Set(name, value)
			}
			cfg.Request.Header.Set("Referer", "https://discord.com/login")
			cfg.Request.Header.Set("Sec-Fetch-Dest", "empty")
			cfg.Request.Header.Set("Sec-Fetch-Mode", "cors")
			cfg.Request.Header.Set("Sec-Fetch-Site", "same-origin")
			cfg.Request.Header.Set("X-Debug-Options", "bugReporterEnabled")
			cfg.Request.Header.Set("X-Discord-Locale", "en-US")
			cfg.Request.Header.Set("X-Discord-Timezone", "UTC")
		},
	}

	body := map[string]string{"ticket": ticket}
	resp, err := session.RequestWithBucketID(http.MethodPost, endpoint, body, endpoint, opts...)
	if err != nil {
		var rlErr *discordRateLimitError
		if errors.As(err, &rlErr) {
			return "", rlErr
		}
		if isDiscordCaptchaError(err) {
			return "", errDiscordCaptchaRequired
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
		return "", errors.New("Discord did not return an encrypted login token")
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
		encrypted, err := a.client.exchange(ctx, frame.Ticket)
		if err != nil {
			var rlErr *discordRateLimitError
			if errors.As(err, &rlErr) || errors.Is(err, errDiscordCaptchaRequired) {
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
