// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"github.com/bwmarrin/discordgo"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestReadSendReceiptUsesOnlyTheOriginalMessageGET(t *testing.T) {
	session, err := discordgo.New("fixture")
	if err != nil {
		t.Fatal(err)
	}
	reads := 0
	session.Client = &http.Client{Transport: directoryTransport(func(req *http.Request) (*http.Response, error) {
		reads++
		if req.Method != "GET" || !strings.HasSuffix(req.URL.Path, "/channels/chat/messages/delivered") {
			t.Fatalf("unexpected request: %s %s", req.Method, req.URL.Path)
		}
		return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": []string{"application/json"}}, Body: io.NopCloser(strings.NewReader(`{"id":"delivered","channel_id":"chat","content":"original","timestamp":"2026-10-28T12:00:00Z","author":{"id":"fixture-peer"}}`)), Request: req}, nil
	})}
	s := &sidecar{session: session, receipts: map[string]sendReceipt{"intent": {ChannelID: "chat", MessageID: "delivered"}}}
	result, err := s.readSendReceipt("chat", "intent")
	if err != nil || result["receipt"].(wireMessage).ID != "delivered" {
		t.Fatalf("receipt = %v, %v", result, err)
	}
	if _, err := s.readSendReceipt("other", "intent"); err == nil {
		t.Fatal("cross-conversation lookup accepted")
	}
	missing, err := s.readSendReceipt("chat", "unknown")
	if err != nil || missing["receipt"] != nil {
		t.Fatalf("unknown receipt = %v, %v", missing, err)
	}
	if reads != 1 {
		t.Fatalf("provider reads = %d", reads)
	}
}
