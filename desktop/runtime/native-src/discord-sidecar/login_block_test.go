package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestBlockedSignInPausesNewQRCodes(t *testing.T) {
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusForbidden)
		_, _ = w.Write([]byte(`{"message":"PRIVATE","code":40333}`))
	}))
	defer provider.Close()
	_, blockErr := exchangeRemoteAuthTicketAt(context.Background(), provider.URL, provider.Client(), "ticket")
	if blockErr == nil {
		t.Fatal("expected the ticket exchange to be blocked")
	}

	now := time.Date(2026, 12, 30, 12, 0, 0, 0, time.UTC)
	dials := 0
	errReached := errors.New("reached Discord")
	var out bytes.Buffer
	s := &sidecar{
		out:        &output{encoder: json.NewEncoder(&out)},
		rateLimits: rateLimitTracker{nowFn: func() time.Time { return now }},
		remoteAuthFactory: func() (*remoteAuthClient, error) {
			dials++
			return nil, errReached
		},
	}
	results := make(chan remoteAuthResult, 1)
	results <- remoteAuthResult{err: blockErr}
	s.finishLogin(0, func() {}, results)

	detail := s.status().Detail
	if !strings.Contains(detail, "Discord blocked this sign-in (Cloudflare 40333, retry after ~15m)") {
		t.Fatalf("unexpected detail %q", detail)
	}
	if strings.Contains(out.String()+detail, "PRIVATE") {
		t.Fatal("the provider response must not leave the sidecar")
	}
	if !strings.Contains(out.String(), `"code":"discord_blocked_40333"`) {
		t.Fatalf("missing block code in %s", out.String())
	}

	now = now.Add(5 * time.Minute)
	_, err := s.startLogin(true)
	if err == nil || !strings.Contains(err.Error(), "retry after ~10m") || errorCode(err) != "discord_blocked_40333" {
		t.Fatalf("expected the remaining wait, got %v", err)
	}
	if detail := s.status().Detail; !strings.Contains(detail, "retry after ~10m") {
		t.Fatalf("status shows an old wait: %q", detail)
	}
	if dials != 0 {
		t.Fatal("a paused sign-in must not contact Discord")
	}
	if s.rateLimits.active() != nil {
		t.Fatal("a blocked sign-in must not pause connected accounts")
	}

	now = now.Add(10 * time.Minute)
	if detail := s.status().Detail; strings.Contains(detail, "blocked") {
		t.Fatalf("status still shows a finished pause: %q", detail)
	}
	if _, err := s.startLogin(false); !errors.Is(err, errReached) {
		t.Fatalf("expected a new sign-in after the pause, got %v", err)
	}
}

func TestOtherSignInFailuresDoNotPause(t *testing.T) {
	s := &sidecar{}
	failure := errors.New("HTTP 403 Forbidden")
	if got := s.pauseBlockedLogin(failure); got != failure || s.loginBlockLocked() != nil {
		t.Fatalf("unrelated failure started a pause: %v", got)
	}
}
