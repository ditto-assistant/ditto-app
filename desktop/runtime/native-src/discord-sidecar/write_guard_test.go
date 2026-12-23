package main

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"sync"
	"testing"

	"github.com/bwmarrin/discordgo"
)

func TestWriteGuardRefusesEveryWriteWithoutSendIntent(t *testing.T) {
	reached := 0
	client := guardWrites(&http.Client{Transport: directoryTransport(func(req *http.Request) (*http.Response, error) {
		reached++
		return jsonResponse(req, 200, `{}`), nil
	})})
	for _, method := range []string{http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete} {
		req, _ := http.NewRequestWithContext(t.Context(), method, "https://discord.com/api/v9/channels/c/messages", strings.NewReader(`{"content":"x"}`))
		if _, err := client.Do(req); !errors.Is(err, errWriteOutsideSend) {
			t.Fatalf("%s without send intent: err = %v", method, err)
		}
	}
	if reached != 0 {
		t.Fatalf("%d unmarked writes reached the transport", reached)
	}
	for _, method := range []string{http.MethodGet, http.MethodHead} {
		req, _ := http.NewRequestWithContext(t.Context(), method, "https://discord.com/api/v9/channels/c/messages", nil)
		if _, err := client.Do(req); err != nil {
			t.Fatalf("%s refused: %v", method, err)
		}
	}
	req, _ := http.NewRequestWithContext(withSendIntent(t.Context()), http.MethodPost, "https://discord.com/api/v9/channels/c/messages", strings.NewReader(`{}`))
	if _, err := client.Do(req); err != nil {
		t.Fatalf("explicit send refused: %v", err)
	}
	if reached != 3 {
		t.Fatalf("reached = %d, want 2 reads and 1 explicit send", reached)
	}
	if guardWrites(client) != client {
		t.Fatal("guarding twice should keep the same client")
	}
}

func TestWriteGuardAttachmentRefreshIntentOnlyAllowsRefreshEndpoint(t *testing.T) {
	reached := 0
	client := guardWrites(&http.Client{Transport: directoryTransport(func(req *http.Request) (*http.Response, error) {
		reached++
		return jsonResponse(req, 200, `{}`), nil
	})})

	// Unmarked POST to refresh-urls is still blocked.
	unmarked, _ := http.NewRequestWithContext(t.Context(), http.MethodPost, "https://discord.com/api/v9/attachments/refresh-urls", strings.NewReader(`{"attachment_urls":[]}`))
	if _, err := client.Do(unmarked); !errors.Is(err, errWriteOutsideSend) {
		t.Fatalf("unmarked refresh-urls: err = %v", err)
	}

	// Refresh intent allows POST /attachments/refresh-urls.
	allowed, _ := http.NewRequestWithContext(withAttachmentRefreshIntent(t.Context()), http.MethodPost, "https://discord.com/api/v9/attachments/refresh-urls", strings.NewReader(`{"attachment_urls":[]}`))
	if _, err := client.Do(allowed); err != nil {
		t.Fatalf("refresh intent refused refresh-urls: %v", err)
	}

	// Refresh intent must NEVER allow message/attachment write endpoints or non-discord.com hosts/schemes.
	for _, target := range []struct {
		method string
		url    string
	}{
		{http.MethodPost, "https://discord.com/api/v9/channels/c/messages"},
		{http.MethodPost, "https://discord.com/api/v9/channels/c/attachments"},
		{http.MethodDelete, "https://discord.com/api/v9/attachments/refresh-urls"},
		{http.MethodPost, "https://evil.example/api/v9/attachments/refresh-urls"},
		{http.MethodPost, "https://sub.discord.com/api/v9/attachments/refresh-urls"},
		{http.MethodPost, "http://discord.com/api/v9/attachments/refresh-urls"},
		{http.MethodPost, "https://discord.com:8443/api/v9/attachments/refresh-urls"},
	} {
		req, _ := http.NewRequestWithContext(withAttachmentRefreshIntent(t.Context()), target.method, target.url, strings.NewReader(`{}`))
		if _, err := client.Do(req); !errors.Is(err, errWriteOutsideSend) {
			t.Fatalf("%s %s with refresh intent: err = %v", target.method, target.url, err)
		}
	}
	if reached != 1 {
		t.Fatalf("reached = %d, want 1", reached)
	}
}

// DITTO-2701 regression: an agent looking for a person posted its search
// terms into a server channel. Drive every read method the sidecar exposes
// with search-shaped input, plus a direct discordgo send from a read context,
// and record what reaches Discord. Nothing may be written, and no search term
// may appear in any request.
func TestSearchTermsNeverBecomeDiscordMessages(t *testing.T) {
	session, err := discordgo.New("fixture")
	if err != nil {
		t.Fatal(err)
	}
	var mu sync.Mutex
	var seen []recordedRequest
	session.Client = guardWrites(&http.Client{Transport: directoryTransport(func(req *http.Request) (*http.Response, error) {
		var body []byte
		if req.Body != nil {
			body, _ = io.ReadAll(req.Body)
		}
		mu.Lock()
		seen = append(seen, recordedRequest{method: req.Method, url: req.URL.String(), body: body})
		mu.Unlock()
		switch {
		case strings.HasSuffix(req.URL.Path, "/users/@me/guilds"):
			return jsonResponse(req, 200, `[{"id":"g1","name":"Synthetic server"}]`), nil
		case strings.HasSuffix(req.URL.Path, "/users/@me/channels"):
			return jsonResponse(req, 200, `[{"id":"dm1","type":1,"recipients":[{"id":"u1","username":"quillmint"}]}]`), nil
		case strings.HasSuffix(req.URL.Path, "/guilds/g1/channels"):
			return jsonResponse(req, 200, `[{"id":"mining","name":"mining","type":0}]`), nil
		case strings.Contains(req.URL.Path, "/messages"):
			return jsonResponse(req, 200, `[{"id":"m1","channel_id":"mining","content":"synthetic: can we move the call?","timestamp":"2026-11-09T15:00:00Z","author":{"id":"u1","username":"quillmint"}}]`), nil
		}
		return jsonResponse(req, 404, `{}`), nil
	})})
	s := &sidecar{session: session, receipts: map[string]sendReceipt{}, out: &output{encoder: json.NewEncoder(io.Discard)}}

	terms := []string{"Avery Quill", "quillmint", "avery", "quill", "reschedule", "client call", "move the call", "@everyone hello"}
	for _, term := range terms {
		params, _ := json.Marshal(map[string]any{"channelId": "mining", "limit": 50, "query": term})
		if _, err := s.dispatch("messages.list", params); err != nil {
			t.Fatalf("messages.list: %v", err)
		}
		if _, err := s.dispatch("conversations.list", params); err != nil {
			t.Fatalf("conversations.list: %v", err)
		}
		receipt, _ := json.Marshal(map[string]any{"channelId": "mining", "idempotencyKey": term})
		if _, err := s.dispatch("message.receipt", receipt); err != nil {
			t.Fatalf("message.receipt: %v", err)
		}
		// There is no search method; a caller inventing one is refused before
		// any network request.
		if _, err := s.dispatch("messages.search", params); err == nil {
			t.Fatal("messages.search should not exist")
		}
		// A read path that called the send API by mistake is still stopped.
		if _, err := session.ChannelMessageSend("mining", term); !errors.Is(err, errWriteOutsideSend) {
			t.Fatalf("unmarked ChannelMessageSend: err = %v", err)
		}
	}

	if len(seen) == 0 {
		t.Fatal("no reads were recorded; the regression inspected nothing")
	}
	for _, r := range seen {
		if r.method != http.MethodGet {
			t.Fatalf("read path sent %s %s body=%q", r.method, r.url, r.body)
		}
		for _, term := range terms {
			if strings.Contains(strings.ToLower(r.url+string(r.body)), strings.ToLower(term)) {
				t.Fatalf("search term %q reached Discord: %s %s", term, r.method, r.url)
			}
		}
	}
	t.Logf("inspected %d Discord requests across %d search terms", len(seen), len(terms))
}
