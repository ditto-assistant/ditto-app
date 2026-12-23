package main

import (
	"io"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestActivityTimeout(t *testing.T) {
	for _, tc := range []struct {
		method string
		path   string
		limit  int
	}{
		{"GET", "/api/v10/channels/1/messages", 60},
		{"POST", "/api/v10/channels/1/messages", 5},
		{"PUT", "/api/v10/channels/1/messages/2/reactions/x/@me", 5},
	} {
		t.Run(tc.method, func(t *testing.T) {
			now := time.Unix(0, 0)
			tracker := &rateLimitTracker{nowFn: func() time.Time { return now }}
			var calls atomic.Int32
			transport := roundTripFunc(func(req *http.Request) (*http.Response, error) {
				calls.Add(1)
				return &http.Response{StatusCode: 200, Body: http.NoBody, Request: req}, nil
			})
			request := func() error {
				client := guardLongRateLimitsWithTracker(&http.Client{Transport: transport}, tracker)
				req, _ := http.NewRequest(tc.method, "https://discord.com"+tc.path, nil)
				res, err := client.Do(req)
				if res != nil {
					_ = res.Body.Close()
				}
				return err
			}
			var wg sync.WaitGroup
			for range tc.limit + 12 {
				wg.Go(func() { _ = request() })
			}
			wg.Wait()
			if n := int(calls.Load()); n != tc.limit {
				t.Fatalf("got %d provider calls, want %d", n, tc.limit)
			}
			now = now.Add(59 * time.Second)
			if err := request(); err == nil || !strings.Contains(err.Error(), "paused") {
				t.Fatalf("expected local pause, got %v", err)
			}
			now = now.Add(time.Second)
			if err := request(); err != nil {
				t.Fatalf("pause did not expire: %v", err)
			}
		})
	}
}

func TestTracked429StopsTransport(t *testing.T) {
	now := time.Unix(0, 0)
	tracker := &rateLimitTracker{nowFn: func() time.Time { return now }}
	calls := 0
	client := guardLongRateLimitsWithTracker(&http.Client{Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
		calls++
		return &http.Response{StatusCode: 429, Header: http.Header{"Retry-After": {"2"}},
			Body: io.NopCloser(strings.NewReader(`{"retry_after":120.5}`)), Request: req}, nil
	})}, tracker)
	for _, advance := range []time.Duration{0, 120 * time.Second} {
		now = now.Add(advance)
		resp, err := client.Get("https://discord.com/api/v10/users/@me")
		if resp != nil {
			_ = resp.Body.Close()
		}
		if err == nil || calls != 1 {
			t.Fatalf("expected no retry, got %v after %d calls", err, calls)
		}
	}
}

func TestExcessiveProviderWaitIsBounded(t *testing.T) {
	now := time.Unix(0, 0)
	tracker := &rateLimitTracker{nowFn: func() time.Time { return now }}
	client := guardLongRateLimitsWithTracker(&http.Client{Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 429, Header: http.Header{"Retry-After": {"Inf"}},
			Body: http.NoBody, Request: req}, nil
	})}, tracker)
	_, err := client.Get("https://discord.com/api/v10/users/@me")
	if err == nil || !strings.Contains(err.Error(), "~48h") {
		t.Fatalf("expected a bounded wait, got %v", err)
	}
	tracker.record(&discordRateLimitError{RetryAfter: 365 * 24 * time.Hour})
	if pause := tracker.active(); pause == nil || pause.RetryAfter != 48*time.Hour {
		t.Fatalf("unexpected stored pause: %v", pause)
	}
}

func TestProviderWarningSupersedesLocalPauseAtSameDeadline(t *testing.T) {
	now := time.Unix(0, 0)
	tracker := &rateLimitTracker{nowFn: func() time.Time { return now }, local: true, until: now.Add(time.Minute)}
	tracker.record(&discordRateLimitError{RetryAfter: time.Second, Cloudflare: true})
	if pause := tracker.active(); pause == nil || pause.Local || !pause.Cloudflare || pause.RetryAfter != time.Minute {
		t.Fatalf("expected provider reason with original deadline, got %v", pause)
	}
}
