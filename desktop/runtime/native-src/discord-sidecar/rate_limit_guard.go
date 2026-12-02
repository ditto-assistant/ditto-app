package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/bwmarrin/discordgo"
)

const (
	maxAutoRetryAfter    = 15 * time.Second
	minRateLimitCooldown = 60 * time.Second
	maxRateLimitCooldown = 48 * time.Hour
)

// errDiscordCaptchaRequired is returned when Discord challenges the QR login
// ticket exchange with an interactive CAPTCHA.
var errDiscordCaptchaRequired = errors.New("Discord asked for a CAPTCHA to finish QR sign-in. Sign in on discord.com in your browser on this network, then retry QR sign-in.")

// discordRateLimitError fails fast on Cloudflare 1015 IP rate-limit bans or
// long Retry-After windows so discordgo never sleeps for hours inside an RPC.
type discordRateLimitError struct {
	RetryAfter time.Duration
	Cloudflare bool
}

func (e *discordRateLimitError) Error() string {
	hint := ""
	if e.RetryAfter > 0 {
		hint = fmt.Sprintf(" (retry after %s)", formatRetryAfterDuration(e.RetryAfter))
	}
	if e.Cloudflare {
		return fmt.Sprintf("Discord is temporarily rate-limiting this network (HTTP 429 / Cloudflare 1015%s). Wait or switch this computer to a different network (for example, a mobile hotspot or VPN — and keep your phone off the same Wi-Fi) and try again.", hint)
	}
	return fmt.Sprintf("Discord is temporarily rate-limiting requests (HTTP 429%s). Wait a moment or switch this computer to a different network and try again.", hint)
}

// rateLimitTracker records an active Cloudflare 1015 / long-429 network block
// in memory so background restores never re-hammer a blocked IP, while
// automatically clearing the moment any Discord REST call succeeds (e.g. after
// switching to a hotspot or VPN).
type rateLimitTracker struct {
	mu         sync.RWMutex
	until      time.Time
	cloudflare bool
	gen        uint64
	nowFn      func() time.Time
}

func (r *rateLimitTracker) now() time.Time {
	if r != nil && r.nowFn != nil {
		return r.nowFn()
	}
	return time.Now()
}

func (r *rateLimitTracker) generation() uint64 {
	if r == nil {
		return 0
	}
	r.mu.RLock()
	g := r.gen
	r.mu.RUnlock()
	return g
}

func (r *rateLimitTracker) record(err *discordRateLimitError) {
	if r == nil || err == nil {
		return
	}
	d := err.RetryAfter
	if d < minRateLimitCooldown {
		d = minRateLimitCooldown
	}
	if d > maxRateLimitCooldown {
		d = maxRateLimitCooldown
	}
	until := r.now().Add(d)
	r.mu.Lock()
	r.gen++
	if until.After(r.until) {
		r.until = until
	}
	if err.Cloudflare {
		r.cloudflare = true
	}
	r.mu.Unlock()
}

func (r *rateLimitTracker) clear() {
	if r == nil {
		return
	}
	r.mu.Lock()
	r.gen++
	r.until = time.Time{}
	r.cloudflare = false
	r.mu.Unlock()
}

// clearIfUnchanged clears an active cooldown only if no newer rate-limit event
// was recorded after expectedGen was captured before the request started.
func (r *rateLimitTracker) clearIfUnchanged(expectedGen uint64) {
	if r == nil {
		return
	}
	r.mu.Lock()
	if r.gen == expectedGen && !r.until.IsZero() {
		r.gen++
		r.until = time.Time{}
		r.cloudflare = false
	}
	r.mu.Unlock()
}

func (r *rateLimitTracker) active() *discordRateLimitError {
	if r == nil {
		return nil
	}
	now := r.now()
	r.mu.RLock()
	until := r.until
	cf := r.cloudflare
	r.mu.RUnlock()
	if until.IsZero() || !now.Before(until) {
		return nil
	}
	return &discordRateLimitError{
		RetryAfter: until.Sub(now),
		Cloudflare: cf,
	}
}

func formatRetryAfterDuration(d time.Duration) string {
	if d >= time.Hour {
		hours := int((d + 30*time.Minute) / time.Hour)
		if hours < 1 {
			hours = 1
		}
		return fmt.Sprintf("~%dh", hours)
	}
	if d >= time.Minute {
		mins := int((d + 30*time.Second) / time.Minute)
		if mins < 1 {
			mins = 1
		}
		return fmt.Sprintf("~%dm", mins)
	}
	secs := int((d + 500*time.Millisecond) / time.Second)
	if secs < 1 {
		secs = 1
	}
	return fmt.Sprintf("%ds", secs)
}

func parseRetryAfterHeader(raw string) time.Duration {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return 0
	}
	if seconds, err := strconv.ParseFloat(raw, 64); err == nil && seconds > 0 {
		return time.Duration(seconds * float64(time.Second))
	}
	if when, err := http.ParseTime(raw); err == nil {
		if delta := time.Until(when); delta > 0 {
			return delta
		}
	}
	return 0
}

type restorableBody struct {
	io.Reader
	io.Closer
}

// isDiscordAPIHost returns true for Discord API hosts (and loopback test
// servers), excluding third-party attachment storage and CDN hosts so uploads
// or downloads cannot clear or poison the Discord API rate-limit tracker.
func isDiscordAPIHost(u *url.URL) bool {
	if u == nil {
		return false
	}
	host := strings.ToLower(strings.TrimSpace(u.Hostname()))
	if host == "" {
		return false
	}
	if isLoopbackHost(host) {
		return true
	}
	switch host {
	case "discord.com", "canary.discord.com", "ptb.discord.com",
		"discordapp.com", "canary.discordapp.com", "ptb.discordapp.com":
		return true
	default:
		return false
	}
}

type longRateLimitGuard struct {
	next    http.RoundTripper
	tracker *rateLimitTracker
}

func (t longRateLimitGuard) RoundTrip(req *http.Request) (*http.Response, error) {
	next := t.next
	if next == nil {
		next = http.DefaultTransport
	}
	isDiscord := req != nil && isDiscordAPIHost(req.URL)
	var startGen uint64
	if isDiscord && t.tracker != nil {
		startGen = t.tracker.generation()
	}
	resp, err := next.RoundTrip(req)
	if err != nil || resp == nil || !isDiscord {
		return resp, err
	}
	if resp.StatusCode != http.StatusTooManyRequests {
		isAuthoritativeDiscordResponse := (resp.StatusCode >= 200 && resp.StatusCode < 300) ||
			(resp.StatusCode >= 400 && resp.StatusCode < 500 &&
				(resp.StatusCode == http.StatusUnauthorized ||
					resp.StatusCode == http.StatusBadRequest ||
					resp.StatusCode == http.StatusNotFound ||
					strings.Contains(strings.ToLower(resp.Header.Get("Content-Type")), "application/json")))
		if isAuthoritativeDiscordResponse && t.tracker != nil {
			t.tracker.clearIfUnchanged(startGen)
		}
		return resp, nil
	}

	retryAfter := parseRetryAfterHeader(resp.Header.Get("Retry-After"))
	snippet, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
	trimmed := strings.TrimSpace(string(snippet))
	lower := strings.ToLower(trimmed)
	isNonJSON := trimmed == "" || !strings.HasPrefix(trimmed, "{")
	isCloudflare := isNonJSON && (strings.Contains(lower, "error code: 1015") ||
		strings.Contains(lower, "cloudflare") ||
		strings.EqualFold(resp.Header.Get("Server"), "cloudflare"))

	if retryAfter > maxAutoRetryAfter || isCloudflare || isNonJSON {
		_ = resp.Body.Close()
		rlErr := &discordRateLimitError{
			RetryAfter: retryAfter,
			Cloudflare: isCloudflare,
		}
		if t.tracker != nil {
			t.tracker.record(rlErr)
		}
		return nil, rlErr
	}

	// Short Discord JSON rate limit (<= 15s): restore the response body so
	// discordgo's normal bucket retry can proceed cleanly.
	resp.Body = restorableBody{
		Reader: io.MultiReader(bytes.NewReader(snippet), resp.Body),
		Closer: resp.Body,
	}
	return resp, nil
}

// guardLongRateLimits returns a copy of client whose transport fails fast on
// Cloudflare 1015 / non-JSON 429s and long Retry-After windows (> 15s).
func guardLongRateLimits(client *http.Client) *http.Client {
	return guardLongRateLimitsWithTracker(client, nil)
}

func guardLongRateLimitsWithTracker(client *http.Client, tracker *rateLimitTracker) *http.Client {
	if client == nil {
		client = &http.Client{Timeout: 20 * time.Second}
	}
	if existing, ok := client.Transport.(longRateLimitGuard); ok {
		if existing.tracker == nil && tracker != nil {
			guarded := *client
			existing.tracker = tracker
			guarded.Transport = existing
			return &guarded
		}
		return client
	}
	guarded := *client
	guarded.Transport = longRateLimitGuard{
		next:    client.Transport,
		tracker: tracker,
	}
	return &guarded
}

type discordCaptchaChallenge struct {
	ChallengeID string `json:"challengeId,omitempty"`
	Service     string `json:"service"`
	Sitekey     string `json:"sitekey"`
	RQData      string `json:"rqdata,omitempty"`
	RQToken     string `json:"rqtoken,omitempty"`
	SessionID   string `json:"sessionId,omitempty"`
	ExpiresAt   string `json:"expiresAt,omitempty"`
}

type discordCaptchaError struct {
	challenge discordCaptchaChallenge
}

func (e *discordCaptchaError) Error() string {
	return errDiscordCaptchaRequired.Error()
}

func (e *discordCaptchaError) Unwrap() error {
	return errDiscordCaptchaRequired
}

func parseDiscordCaptchaChallenge(err error) (*discordCaptchaChallenge, bool) {
	if err == nil {
		return nil, false
	}
	var capErr *discordCaptchaError
	if errors.As(err, &capErr) {
		ch := capErr.challenge
		return &ch, true
	}
	var apiErr *discordgo.RESTError
	if !errors.As(err, &apiErr) || apiErr.Response == nil || apiErr.Response.StatusCode != http.StatusBadRequest {
		return nil, false
	}
	if len(apiErr.ResponseBody) == 0 {
		return nil, false
	}
	var payload struct {
		CaptchaKey       []string `json:"captcha_key"`
		CaptchaSitekey   string   `json:"captcha_sitekey"`
		CaptchaService   string   `json:"captcha_service"`
		CaptchaRqdata    string   `json:"captcha_rqdata"`
		CaptchaRqtoken   string   `json:"captcha_rqtoken"`
		CaptchaSessionID string   `json:"captcha_session_id"`
	}
	if json.Unmarshal(apiErr.ResponseBody, &payload) == nil {
		if len(payload.CaptchaKey) > 0 || payload.CaptchaSitekey != "" || payload.CaptchaService != "" {
			service := strings.ToLower(strings.TrimSpace(payload.CaptchaService))
			sitekey := strings.TrimSpace(payload.CaptchaSitekey)
			if service == "" && sitekey != "" {
				service = "hcaptcha"
			}
			return &discordCaptchaChallenge{
				Service:   service,
				Sitekey:   sitekey,
				RQData:    payload.CaptchaRqdata,
				RQToken:   payload.CaptchaRqtoken,
				SessionID: payload.CaptchaSessionID,
			}, true
		}
	}
	lower := strings.ToLower(string(apiErr.ResponseBody))
	if strings.Contains(lower, "captcha-required") || strings.Contains(lower, `"captcha_key"`) {
		return &discordCaptchaChallenge{}, true
	}
	return nil, false
}

func isDiscordCaptchaError(err error) bool {
	_, ok := parseDiscordCaptchaChallenge(err)
	return ok
}
