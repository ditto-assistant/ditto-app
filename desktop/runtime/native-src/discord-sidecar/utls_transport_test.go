package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/bwmarrin/discordgo"
	"github.com/gorilla/websocket"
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

func TestRateLimitTrackerCooldownAndClear(t *testing.T) {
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
	if !strings.Contains(active.Error(), "switch this computer to a different network") {
		t.Fatalf("unexpected error copy: %q", active.Error())
	}

	// Advancing halfway keeps it active with remaining duration.
	now = now.Add(time.Hour)
	active = tracker.active()
	if active == nil || active.RetryAfter != time.Hour {
		t.Fatalf("remaining = %+v, want 1h", active)
	}

	// Clearing (e.g. after a 2xx response on a hotspot/VPN) immediately drops cooldown.
	tracker.clear()
	if tracker.active() != nil {
		t.Fatal("expected clear() to drop active cooldown")
	}

	// Recording a zero RetryAfter still enforces the minimum 60s cooldown,
	// and expires cleanly after advancing past the window.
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
	s.recordRateLimit(&discordRateLimitError{RetryAfter: 3 * time.Hour, Cloudflare: true})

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

func TestStartLoginSurfacesActiveRateLimitWarningWithoutBlocking(t *testing.T) {
	now := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	client, _, _ := startFakeGateway(t, func(t *testing.T, conn *websocket.Conn) {
		handshake(t, conn, 60000)
		_ = conn.WriteJSON(map[string]string{"op": "pending_remote_init", "fingerprint": "warn-fp"})
		_, _, _ = conn.ReadMessage()
	})

	s := &sidecar{
		ctx:        context.Background(),
		accounts:   make(map[string]*discordAccount),
		rateLimits: rateLimitTracker{nowFn: func() time.Time { return now }},
		remoteAuthFactory: func() (*remoteAuthClient, error) {
			return client, nil
		},
	}
	s.recordRateLimit(&discordRateLimitError{RetryAfter: 5 * time.Hour, Cloudflare: true})

	raw, err := s.startLogin(false)
	if err != nil {
		t.Fatalf("startLogin failed during cooldown: %v", err)
	}
	defer func() {
		_, _ = s.dispatch("login.cancel", nil)
	}()

	res, ok := raw.(map[string]any)
	if !ok {
		t.Fatalf("unexpected startLogin response: %T", raw)
	}
	warn, _ := res["rateLimitWarning"].(string)
	if !strings.Contains(warn, "Cloudflare 1015") {
		t.Fatalf("expected rateLimitWarning in startLogin result, got %q", warn)
	}
	st := s.status()
	if !st.LoginPending || !strings.Contains(st.RateLimitWarning, "Cloudflare 1015") {
		t.Fatalf("expected status to preserve rateLimitWarning while loginPending, got %+v", st)
	}
	// A successful REST call clears the warning immediately.
	s.clearRateLimit()
	if st2 := s.status(); st2.RateLimitWarning != "" {
		t.Fatalf("expected clearRateLimit to clear warning, got %q", st2.RateLimitWarning)
	}
}
