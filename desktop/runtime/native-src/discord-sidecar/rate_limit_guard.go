package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/bwmarrin/discordgo"
)

const maxAutoRetryAfter = 15 * time.Second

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
		return fmt.Sprintf("Discord is temporarily rate-limiting this network (HTTP 429 / Cloudflare 1015%s). Wait or switch to a different network (for example, turn off shared Wi-Fi on your phone) and try again.", hint)
	}
	return fmt.Sprintf("Discord is temporarily rate-limiting requests (HTTP 429%s). Wait a moment or switch networks and try again.", hint)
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

type longRateLimitGuard struct {
	next http.RoundTripper
}

func (t longRateLimitGuard) RoundTrip(req *http.Request) (*http.Response, error) {
	next := t.next
	if next == nil {
		next = http.DefaultTransport
	}
	resp, err := next.RoundTrip(req)
	if err != nil || resp == nil || resp.StatusCode != http.StatusTooManyRequests {
		return resp, err
	}

	retryAfter := parseRetryAfterHeader(resp.Header.Get("Retry-After"))
	snippet, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
	trimmed := strings.TrimSpace(string(snippet))
	lower := strings.ToLower(trimmed)
	isCloudflare := strings.Contains(lower, "error code: 1015") ||
		strings.Contains(lower, "cloudflare") ||
		(strings.EqualFold(resp.Header.Get("Server"), "cloudflare") && !strings.HasPrefix(trimmed, "{"))
	isNonJSON := trimmed == "" || !strings.HasPrefix(trimmed, "{")

	if retryAfter > maxAutoRetryAfter || isCloudflare || isNonJSON {
		_ = resp.Body.Close()
		return nil, &discordRateLimitError{
			RetryAfter: retryAfter,
			Cloudflare: isCloudflare,
		}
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
	if client == nil {
		client = &http.Client{Timeout: 20 * time.Second}
	}
	if _, ok := client.Transport.(longRateLimitGuard); ok {
		return client
	}
	guarded := *client
	guarded.Transport = longRateLimitGuard{next: client.Transport}
	return &guarded
}

func isDiscordCaptchaError(err error) bool {
	if err == nil {
		return false
	}
	var apiErr *discordgo.RESTError
	if !errors.As(err, &apiErr) || apiErr.Response == nil || apiErr.Response.StatusCode != http.StatusBadRequest {
		return false
	}
	if len(apiErr.ResponseBody) == 0 {
		return false
	}
	var payload struct {
		CaptchaKey     []string `json:"captcha_key"`
		CaptchaSitekey string   `json:"captcha_sitekey"`
		CaptchaService string   `json:"captcha_service"`
	}
	if json.Unmarshal(apiErr.ResponseBody, &payload) == nil {
		if len(payload.CaptchaKey) > 0 || payload.CaptchaSitekey != "" || payload.CaptchaService != "" {
			return true
		}
	}
	lower := strings.ToLower(string(apiErr.ResponseBody))
	return strings.Contains(lower, "captcha-required") || strings.Contains(lower, `"captcha_key"`)
}
