package main

import (
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/bwmarrin/discordgo"
)

type recordedRequest struct {
	method string
	url    string
	header http.Header
	body   []byte
}

func jsonResponse(req *http.Request, status int, body string) *http.Response {
	return &http.Response{StatusCode: status, Header: http.Header{"Content-Type": []string{"application/json"}}, Body: io.NopCloser(strings.NewReader(body)), Request: req}
}

// fakeDiscord serves a thread lookup, upload slots, the storage PUT and the
// message POST, recording every request in order.
func fakeDiscord(t *testing.T, uploadStatus int, slotCount int) (*sidecar, *[]recordedRequest) {
	t.Helper()
	session, err := discordgo.New("fixture")
	if err != nil {
		t.Fatal(err)
	}
	var requests []recordedRequest
	// Sends go through the same write guard connect installs, so these tests
	// also prove an explicit send still reaches Discord past it.
	session.Client = guardWrites(&http.Client{Transport: directoryTransport(func(req *http.Request) (*http.Response, error) {
		var body []byte
		if req.Body != nil {
			body, _ = io.ReadAll(req.Body)
		}
		requests = append(requests, recordedRequest{method: req.Method, url: req.URL.String(), header: req.Header.Clone(), body: body})
		switch {
		case req.Method == "GET" && strings.HasSuffix(req.URL.Path, "/channels/thread"):
			return jsonResponse(req, 200, `{"id":"thread","type":11,"guild_id":"guild","parent_id":"parent"}`), nil
		case req.Method == "POST" && strings.HasSuffix(req.URL.Path, "/channels/thread/attachments"):
			slots := make([]string, 0, slotCount)
			for index := 0; index < slotCount; index++ {
				slots = append(slots, `{"id":`+string(rune('0'+index))+`,"upload_url":"https://uploads.example/`+string(rune('a'+index))+`","upload_filename":"uploaded-`+string(rune('a'+index))+`"}`)
			}
			return jsonResponse(req, 200, `{"attachments":[`+strings.Join(slots, ",")+`]}`), nil
		case req.Method == "PUT" && req.URL.Host == "uploads.example":
			return jsonResponse(req, uploadStatus, ``), nil
		case req.Method == "POST" && strings.HasSuffix(req.URL.Path, "/channels/thread/messages"):
			return jsonResponse(req, 200, `{"id":"sent","channel_id":"thread","content":"hi","timestamp":"2026-10-29T12:00:00Z","author":{"id":"me"}}`), nil
		}
		t.Fatalf("unexpected request: %s %s", req.Method, req.URL)
		return nil, nil
	})})
	return &sidecar{session: session, receipts: map[string]sendReceipt{}, out: &output{encoder: json.NewEncoder(io.Discard)}}, &requests
}

func writeFixture(t *testing.T, name string, size int) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), name)
	if err := os.WriteFile(path, []byte(strings.Repeat("x", size)), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestSendWithAttachmentsUsesPreparedUploads(t *testing.T) {
	s, requests := fakeDiscord(t, 200, 2)
	paths := []string{writeFixture(t, "photo.png", 4), writeFixture(t, "notes.unknownext", 3)}
	message, err := s.sendMessage("thread", "", "hi", "parent-message", "intent", paths)
	if err != nil || message.ID != "sent" {
		t.Fatalf("send = %+v, %v", message, err)
	}
	var methods []string
	for _, request := range *requests {
		methods = append(methods, request.method)
	}
	if got := strings.Join(methods, ","); got != "GET,POST,PUT,PUT,POST" {
		t.Fatalf("request sequence = %s", got)
	}
	threadReferer := "https://discord.com/channels/guild/parent/threads/thread"

	plan := (*requests)[1]
	if plan.header.Get("Referer") != threadReferer {
		t.Errorf("slot referer = %q", plan.header.Get("Referer"))
	}
	var slotRequest struct {
		Files []map[string]any `json:"files"`
	}
	if err := json.Unmarshal(plan.body, &slotRequest); err != nil || len(slotRequest.Files) != 2 {
		t.Fatalf("slot request = %s", plan.body)
	}
	first, second := slotRequest.Files[0], slotRequest.Files[1]
	if first["id"] != "0" || first["filename"] != "photo.png" || first["file_size"] != float64(4) || first["is_clip"] != false || first["original_content_type"] != "image/png" {
		t.Errorf("first slot = %v", first)
	}
	if _, ok := second["original_content_type"]; ok || second["id"] != "1" {
		t.Errorf("second slot = %v", second)
	}

	for index, request := range (*requests)[2:4] {
		if request.header.Get("Authorization") != "" {
			t.Error("storage PUT carried the Discord token")
		}
		if request.header.Get("Content-Type") != "application/octet-stream" || request.header.Get("Referer") != "https://discord.com/" || request.header.Get("Sec-Fetch-Site") != "cross-site" || request.header.Get("Origin") != "https://discord.com" {
			t.Errorf("PUT headers = %v", request.header)
		}
		if want := []int{4, 3}[index]; len(request.body) != want {
			t.Errorf("PUT %d body = %d bytes", index, len(request.body))
		}
	}
	if (*requests)[2].url != "https://uploads.example/a" || (*requests)[3].url != "https://uploads.example/b" {
		t.Errorf("uploads matched by position: %s, %s", (*requests)[2].url, (*requests)[3].url)
	}

	send := (*requests)[4]
	if send.header.Get("Referer") != threadReferer || strings.Contains(send.header.Get("Content-Type"), "multipart") {
		t.Errorf("message headers = %v", send.header)
	}
	var body struct {
		Content     string           `json:"content"`
		Nonce       string           `json:"nonce"`
		Attachments []map[string]any `json:"attachments"`
		Reference   map[string]any   `json:"message_reference"`
	}
	if err := json.Unmarshal(send.body, &body); err != nil {
		t.Fatal(err)
	}
	if body.Content != "hi" || body.Nonce != "intent" || len(body.Attachments) != 2 {
		t.Fatalf("message body = %s", send.body)
	}
	if a := body.Attachments[0]; a["id"] != "0" || a["filename"] != "photo.png" || a["uploaded_filename"] != "uploaded-a" || a["original_content_type"] != "image/png" {
		t.Errorf("attachment = %v", a)
	}
	if body.Reference["message_id"] != "parent-message" || body.Reference["fail_if_not_exists"] != false {
		t.Errorf("reference = %v", body.Reference)
	}
	if s.receipts["intent"].MessageID != "sent" {
		t.Errorf("receipt = %+v", s.receipts["intent"])
	}
}

func TestFailedUploadSendsNoMessageAndRecordsNoReceipt(t *testing.T) {
	s, requests := fakeDiscord(t, 403, 1)
	_, err := s.sendMessage("thread", "guild", "", "", "intent", []string{writeFixture(t, "photo.png", 4)})
	if err == nil || !strings.Contains(err.Error(), `upload Discord attachment "photo.png": upload returned HTTP 403`) {
		t.Fatalf("err = %v", err)
	}
	if code := errorCode(err); code != "transport_failed" {
		t.Errorf("errorCode = %q", code)
	}
	for _, request := range *requests {
		if strings.HasSuffix(request.url, "/messages") {
			t.Fatal("message posted after a failed upload")
		}
	}
	if len(s.receipts) != 0 {
		t.Errorf("receipts = %v", s.receipts)
	}
}

func TestIncompleteUploadPlanIsRejected(t *testing.T) {
	s, _ := fakeDiscord(t, 200, 1)
	paths := []string{writeFixture(t, "a.png", 1), writeFixture(t, "b.png", 1)}
	if _, err := s.sendMessage("thread", "guild", "", "", "intent", paths); err == nil || err.Error() != "Discord returned an incomplete attachment upload plan" {
		t.Fatalf("err = %v", err)
	}
}

func TestAttachmentLimitsFailBeforeNetwork(t *testing.T) {
	dir := t.TempDir()
	eleven := make([]string, 11)
	for index := range eleven {
		eleven[index] = filepath.Join(dir, "unused")
	}
	exact := writeFixture(t, "exact.bin", maxAttachmentBytes)
	cases := map[string]struct {
		paths []string
		want  string
	}{
		"too many":  {eleven, "Discord messages support at most 10 attachments"},
		"missing":   {[]string{filepath.Join(dir, "gone.png")}, `open attachment "gone.png"`},
		"too large": {[]string{writeFixture(t, "big.bin", maxAttachmentBytes+1)}, `attachment "big.bin" exceeds the 25 MB local safety limit`},
		"total":     {[]string{exact, exact, exact, exact, exact}, "attachments exceed the 100 MB local safety limit"},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			s, requests := fakeDiscord(t, 200, 1)
			_, err := uploadAttachments(withSendIntent(t.Context()), s.session, "thread", tc.paths, nil)
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("err = %v, want %q", err, tc.want)
			}
			if len(*requests) != 0 {
				t.Errorf("network requests = %d", len(*requests))
			}
		})
	}
	if attachments, err := uploadAttachments(t.Context(), nil, "thread", nil, nil); attachments != nil || err != nil {
		t.Fatalf("no paths = %v, %v", attachments, err)
	}
}

func TestSendRefererFallsBackToChannelPage(t *testing.T) {
	session, err := discordgo.New("fixture")
	if err != nil {
		t.Fatal(err)
	}
	var referer string
	session.Client = &http.Client{Transport: directoryTransport(func(req *http.Request) (*http.Response, error) {
		if req.Method == "GET" {
			return jsonResponse(req, 404, `{"message":"Unknown Channel","code":10003}`), nil
		}
		referer = req.Header.Get("Referer")
		return jsonResponse(req, 200, `{"id":"sent","channel_id":"dm","timestamp":"2026-10-29T12:00:00Z","author":{"id":"me"}}`), nil
	})}
	s := &sidecar{session: session, receipts: map[string]sendReceipt{}, out: &output{encoder: json.NewEncoder(io.Discard)}}
	if _, err := s.sendMessage("dm", "", "hi", "", "intent", nil); err != nil {
		t.Fatal(err)
	}
	if referer != "https://discord.com/channels/@me/dm" {
		t.Errorf("referer = %q", referer)
	}
}
