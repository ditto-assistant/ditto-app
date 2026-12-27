package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/bwmarrin/discordgo"
)

// Product safety ceilings, shared by all accounts and callers in the sidecar.
// They do not imply that personal account automation is permitted.
const (
	minRateLimitCooldown = time.Minute
	requestLimit         = 60
	messageLimit         = 5
)

// errDiscordCaptchaRequired is returned when Discord challenges the QR login
// ticket exchange with an interactive CAPTCHA.
var errDiscordCaptchaRequired = errors.New("Discord asked for a CAPTCHA to finish QR sign-in. Sign in on discord.com in your browser on this network, then retry QR sign-in.")

type discordRateLimitError struct {
	RetryAfter time.Duration
	Cloudflare bool
	Local      bool
}

func (e *discordRateLimitError) Error() string {
	reason := "HTTP 429"
	if e.Local {
		reason = "Ditto activity limit"
	} else if e.Cloudflare {
		reason = "HTTP 429 / Cloudflare 1015"
	}
	return fmt.Sprintf("Discord requests paused (%s, retry after %s). Stop and wait. Do not retry automatically.", reason, formatRetryAfterDuration(e.RetryAfter))
}

type rateLimitTracker struct {
	mu         sync.Mutex
	until      time.Time
	cloudflare bool
	local      bool
	requests   []time.Time
	messages   []time.Time
	nowFn      func() time.Time
}

func (r *rateLimitTracker) now() time.Time {
	if r != nil && r.nowFn != nil {
		return r.nowFn()
	}
	return time.Now()
}

// Bound implausible waits from malformed or overflowing response values.
// Expiry only permits a new request. No pending operation is replayed.
func boundedCooldown(wait time.Duration) time.Duration {
	return min(48*time.Hour, max(minRateLimitCooldown, wait))
}

func (r *rateLimitTracker) record(err *discordRateLimitError) {
	if r == nil || err == nil {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	until := r.now().Add(boundedCooldown(err.RetryAfter))
	// A provider warning takes precedence even if a local pause expires
	// at the same instant. Never shorten an existing pause.
	if r.local || until.After(r.until) {
		r.cloudflare = err.Cloudflare
		r.local = false
	}
	if until.After(r.until) {
		r.until = until
	}
}

func (r *rateLimitTracker) active() *discordRateLimitError {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.activeLocked(r.now())
}

func (r *rateLimitTracker) activeLocked(now time.Time) *discordRateLimitError {
	if !now.Before(r.until) {
		return nil
	}
	return &discordRateLimitError{RetryAfter: r.until.Sub(now), Cloudflare: r.cloudflare, Local: r.local}
}

func recentActivity(times []time.Time, now time.Time) []time.Time {
	for len(times) > 0 && now.Sub(times[0]) >= time.Minute {
		times = times[1:]
	}
	return times
}

// Reserve before network I/O. Never queue a delayed write. Denied requests
// neither reach the provider nor extend a pause.
func (r *rateLimitTracker) admit(req *http.Request) *discordRateLimitError {
	r.mu.Lock()
	defer r.mu.Unlock()
	now := r.now()
	if pause := r.activeLocked(now); pause != nil {
		return pause
	}
	path := strings.TrimRight(req.URL.Path, "/")
	message := req.Method != http.MethodGet && req.Method != http.MethodHead &&
		(strings.HasSuffix(path, "/messages") || strings.Contains(path, "/messages/")) &&
		!strings.HasSuffix(path, "/ack")
	r.requests = recentActivity(r.requests, now)
	r.messages = recentActivity(r.messages, now)
	if len(r.requests) >= requestLimit || (message && len(r.messages) >= messageLimit) {
		r.until = now.Add(minRateLimitCooldown)
		r.local = true
		r.cloudflare = false
		return r.activeLocked(now)
	}
	r.requests = append(r.requests, now)
	if message {
		r.messages = append(r.messages, now)
	}
	return nil
}

func formatRetryAfterDuration(d time.Duration) string {
	if d >= time.Hour {
		hours := int(1 + (d-1)/time.Hour)
		if hours < 1 {
			hours = 1
		}
		return fmt.Sprintf("~%dh", hours)
	}
	if d >= time.Minute {
		mins := int(1 + (d-1)/time.Minute)
		if mins < 1 {
			mins = 1
		}
		return fmt.Sprintf("~%dm", mins)
	}
	secs := int(1 + (d-1)/time.Second)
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
		return retrySeconds(seconds)
	}
	if when, err := http.ParseTime(raw); err == nil {
		if delta := time.Until(when); delta > 0 {
			return delta
		}
	}
	return 0
}

// Only provider API traffic shares the budget. CDN transfers are separate.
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
	if isDiscord && t.tracker != nil {
		if pause := t.tracker.admit(req); pause != nil {
			if req.Body != nil {
				_ = req.Body.Close()
			}
			return nil, pause
		}
	}
	resp, err := next.RoundTrip(req)
	if err != nil || resp == nil || !isDiscord || resp.StatusCode != http.StatusTooManyRequests {
		return resp, err
	}

	retryAfter := parseRetryAfterHeader(resp.Header.Get("Retry-After"))
	snippet, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
	trimmed := strings.TrimSpace(string(snippet))
	lower := strings.ToLower(trimmed)
	isNonJSON := trimmed == "" || !strings.HasPrefix(trimmed, "{")
	isCloudflare := isNonJSON && (strings.Contains(lower, "error code: 1015") ||
		strings.Contains(lower, "cloudflare") ||
		strings.EqualFold(resp.Header.Get("Server"), "cloudflare"))

	_ = resp.Body.Close()
	var payload struct {
		RetryAfter float64 `json:"retry_after"`
	}
	if json.Unmarshal(snippet, &payload) == nil {
		retryAfter = max(retryAfter, retrySeconds(payload.RetryAfter))
	}
	pause := &discordRateLimitError{RetryAfter: boundedCooldown(retryAfter), Cloudflare: isCloudflare}
	t.tracker.record(pause)
	return nil, pause
}

func retrySeconds(seconds float64) time.Duration {
	if !(seconds > 0) {
		return 0
	}
	if seconds >= float64(math.MaxInt64)/float64(time.Second) {
		return time.Duration(math.MaxInt64)
	}
	return time.Duration(math.Ceil(seconds * float64(time.Second)))
}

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
