package main

import (
	"encoding/json"
	"fmt"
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

func TestSendWithExplicitAttachmentMetaAndOutOfOrderSlots(t *testing.T) {
	session, err := discordgo.New("tok-meta")
	if err != nil {
		t.Fatal(err)
	}
	var putURLs []string
	var sentBody map[string]any
	session.Client = guardWrites(&http.Client{Transport: directoryTransport(func(req *http.Request) (*http.Response, error) {
		var body []byte
		if req.Body != nil {
			body, _ = io.ReadAll(req.Body)
		}
		switch {
		case req.Method == http.MethodGet && strings.HasSuffix(req.URL.Path, "/channels/c1"):
			return jsonResponse(req, 200, `{"id":"c1","type":0,"guild_id":"g1"}`), nil
		case req.Method == http.MethodPost && strings.HasSuffix(req.URL.Path, "/channels/c1/attachments"):
			// Return upload slots out of order (id 1 before id 0) to verify ID matching.
			return jsonResponse(req, 200, `{"attachments":[{"id":1,"upload_url":"https://uploads.example/slot-1","upload_filename":"up-1"},{"id":0,"upload_url":"https://uploads.example/slot-0","upload_filename":"up-0"}]}`), nil
		case req.Method == http.MethodPut && req.URL.Host == "uploads.example":
			putURLs = append(putURLs, req.URL.String()+"#"+string(body))
			return jsonResponse(req, 200, ``), nil
		case req.Method == http.MethodPost && strings.HasSuffix(req.URL.Path, "/channels/c1/messages"):
			_ = json.Unmarshal(body, &sentBody)
			nonce, _ := sentBody["nonce"].(string)
			return jsonResponse(req, 200, `{"id":"m-meta","channel_id":"c1","content":"","nonce":`+mustJSON(nonce)+`,"timestamp":"2026-11-29T12:00:00Z","author":{"id":"u1","username":"alice"},"attachments":[{"id":"a0","filename":"Quarterly Report.pdf","content_type":"application/pdf","size":4,"url":"https://cdn.discordapp.com/attachments/c1/a0/Quarterly_Report.pdf"},{"id":"a1","filename":"voice.ogg","content_type":"audio/ogg","size":5,"duration_secs":12.5,"url":"https://cdn.discordapp.com/attachments/c1/a1/voice.ogg"}]}`), nil
		}
		t.Fatalf("unexpected request: %s %s", req.Method, req.URL)
		return nil, nil
	})})

	s := &sidecar{
		session:  session,
		self:     &discordgo.User{ID: "u1", Username: "alice"},
		receipts: map[string]sendReceipt{},
		out:      &output{encoder: json.NewEncoder(io.Discard)},
	}
	pdfPath := filepath.Join(t.TempDir(), "staged-0.bin")
	oggPath := filepath.Join(t.TempDir(), "staged-1.bin")
	if err := os.WriteFile(pdfPath, []byte("PDF0"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(oggPath, []byte("OGG11"), 0o600); err != nil {
		t.Fatal(err)
	}

	const uuidKey = "550e8400-e29b-41d4-a716-446655440000"
	params, _ := json.Marshal(map[string]any{
		"channelId":      "c1",
		"guildId":        "g1",
		"content":        "",
		"idempotencyKey": uuidKey,
		"attachments": []map[string]any{
			{"path": pdfPath, "filename": "Quarterly Report.pdf", "contentType": "application/pdf"},
			{"path": oggPath, "filename": "voice.ogg", "contentType": "audio/ogg; codecs=opus"},
		},
	})
	rawRes, err := s.dispatch("message.send", params)
	if err != nil {
		t.Fatalf("dispatch message.send: %v", err)
	}
	msg, ok := rawRes.(wireMessage)
	if !ok {
		t.Fatalf("result type = %T", rawRes)
	}
	if msg.Nonce != uuidKey {
		t.Errorf("returned nonce = %q, want original UUID %q", msg.Nonce, uuidKey)
	}
	if len(putURLs) != 2 || putURLs[0] != "https://uploads.example/slot-0#PDF0" || putURLs[1] != "https://uploads.example/slot-1#OGG11" {
		t.Errorf("PUT order/slot matching = %v", putURLs)
	}
	attachments, _ := sentBody["attachments"].([]any)
	if len(attachments) != 2 {
		t.Fatalf("sent attachments = %v", sentBody["attachments"])
	}
	a0 := attachments[0].(map[string]any)
	a1 := attachments[1].(map[string]any)
	if a0["filename"] != "Quarterly Report.pdf" || a0["uploaded_filename"] != "up-0" || a0["original_content_type"] != "application/pdf" {
		t.Errorf("attachment 0 = %v", a0)
	}
	if a1["filename"] != "voice.ogg" || a1["uploaded_filename"] != "up-1" || a1["original_content_type"] != "audio/ogg" {
		t.Errorf("attachment 1 = %v", a1)
	}
	if len(msg.Attachments) != 2 || msg.Attachments[1].DurationSecs != 12.5 {
		t.Errorf("wire attachments = %+v", msg.Attachments)
	}
}

func TestNonHTTPSUploadURLIsRejected(t *testing.T) {
	session, err := discordgo.New("tok-http")
	if err != nil {
		t.Fatal(err)
	}
	session.Client = guardWrites(&http.Client{Transport: directoryTransport(func(req *http.Request) (*http.Response, error) {
		switch {
		case req.Method == http.MethodGet:
			return jsonResponse(req, 200, `{"id":"c1","type":1}`), nil
		case req.Method == http.MethodPost && strings.HasSuffix(req.URL.Path, "/attachments"):
			return jsonResponse(req, 200, `{"attachments":[{"id":0,"upload_url":"http://insecure.example/slot","upload_filename":"up-0"}]}`), nil
		}
		t.Fatalf("unexpected request after insecure upload URL: %s %s", req.Method, req.URL)
		return nil, nil
	})})
	s := &sidecar{session: session, receipts: map[string]sendReceipt{}, out: &output{encoder: json.NewEncoder(io.Discard)}}
	_, err = s.sendMessage("c1", "", "", "", "intent-insecure", []string{writeFixture(t, "pic.png", 4)})
	if err == nil || !strings.Contains(err.Error(), "incomplete attachment upload plan") {
		t.Fatalf("err = %v, want incomplete attachment upload plan", err)
	}
}

func TestPayloadTooLargeErrorCode(t *testing.T) {
	session, err := discordgo.New("tok-413")
	if err != nil {
		t.Fatal(err)
	}
	session.Client = guardWrites(&http.Client{Transport: directoryTransport(func(req *http.Request) (*http.Response, error) {
		if req.Method == http.MethodGet {
			return jsonResponse(req, 200, `{"id":"c1","type":1}`), nil
		}
		return jsonResponse(req, http.StatusRequestEntityTooLarge, `{"message":"Request entity too large","code":40005}`), nil
	})})
	s := &sidecar{session: session, receipts: map[string]sendReceipt{}, out: &output{encoder: json.NewEncoder(io.Discard)}}
	_, err = s.sendMessage("c1", "", "", "", "intent-413", []string{writeFixture(t, "big.pdf", 8)})
	if err == nil {
		t.Fatal("expected 413 error")
	}
	if code := errorCode(err); code != "payload_too_large" {
		t.Errorf("errorCode = %q, want payload_too_large (err=%v)", code, err)
	}
}

func TestMultiAccountAttachmentSendIsolation(t *testing.T) {
	newAcct := func(id, token, username string, authLog *[]string) *discordAccount {
		sess, err := discordgo.New(token)
		if err != nil {
			t.Fatal(err)
		}
		sess.Client = guardWrites(&http.Client{Transport: directoryTransport(func(req *http.Request) (*http.Response, error) {
			if req.Method == http.MethodPut && req.URL.Host == "uploads.example" {
				if req.Header.Get("Authorization") != "" {
					t.Errorf("storage PUT leaked Authorization header for %s", id)
				}
				return jsonResponse(req, 200, ``), nil
			}
			*authLog = append(*authLog, id+":"+req.Method+":"+req.Header.Get("Authorization"))
			switch {
			case req.Method == http.MethodGet && strings.Contains(req.URL.Path, "/channels/"):
				return jsonResponse(req, 200, `{"id":"chan-shared","type":0,"guild_id":"g1"}`), nil
			case req.Method == http.MethodPost && strings.HasSuffix(req.URL.Path, "/attachments"):
				return jsonResponse(req, 200, `{"attachments":[{"id":0,"upload_url":"https://uploads.example/`+id+`","upload_filename":"up-`+id+`"}]}`), nil
			case req.Method == http.MethodPost && strings.HasSuffix(req.URL.Path, "/messages"):
				return jsonResponse(req, 200, `{"id":"sent-`+id+`","channel_id":"chan-shared","content":"","timestamp":"2026-11-29T12:00:00Z","author":{"id":"`+id+`","username":"`+username+`"},"attachments":[{"id":"att-`+id+`","filename":"doc-`+id+`.pdf","content_type":"application/pdf","size":4,"url":"https://cdn.discordapp.com/attachments/chan-shared/att-`+id+`/doc-`+id+`.pdf"}]}`), nil
			}
			t.Fatalf("unexpected request: %s %s", req.Method, req.URL)
			return nil, nil
		})})
		return &discordAccount{
			id:      id,
			session: sess,
			self:    &discordgo.User{ID: id, Username: username},
		}
	}

	var authLog []string
	acctA := newAcct("111111", "TOK_ALPHA", "alice", &authLog)
	acctB := newAcct("222222", "TOK_BETA", "bob", &authLog)
	s := &sidecar{
		accounts: map[string]*discordAccount{"111111": acctA, "222222": acctB},
		receipts: map[string]sendReceipt{},
		out:      &output{encoder: json.NewEncoder(io.Discard)},
	}
	fA := writeFixture(t, "doc-111111.pdf", 4)
	fB := writeFixture(t, "doc-222222.pdf", 4)

	// Omitted accountId with 2 accounts must fail before any network call.
	omitParams, _ := json.Marshal(map[string]any{
		"channelId":      "chan-shared",
		"idempotencyKey": "k-omit-att",
		"attachments":    []map[string]any{{"path": fA, "filename": "doc-111111.pdf", "contentType": "application/pdf"}},
	})
	if _, err := s.dispatch("message.send", omitParams); err == nil || errorCode(err) != "account_required" {
		t.Fatalf("omitted accountId err = %v", err)
	}
	if len(authLog) != 0 {
		t.Fatalf("unexpected network calls on omitted accountId: %v", authLog)
	}

	// Send attachment-only message as Account A, then reply+attachment as Account B.
	paramsA, _ := json.Marshal(map[string]any{
		"accountId":      "111111",
		"channelId":      "chan-shared",
		"guildId":        "g1",
		"content":        "",
		"idempotencyKey": "k-a-att",
		"attachments":    []map[string]any{{"path": fA, "filename": "doc-111111.pdf", "contentType": "application/pdf"}},
	})
	resA, err := s.dispatch("message.send", paramsA)
	if err != nil {
		t.Fatalf("send A: %v", err)
	}
	if msgA := resA.(wireMessage); msgA.AccountID != "111111" || msgA.ID != "sent-111111" {
		t.Fatalf("msgA = %+v", msgA)
	}

	paramsB, _ := json.Marshal(map[string]any{
		"accountId":      "222222",
		"channelId":      "chan-shared",
		"guildId":        "g1",
		"content":        "see attached",
		"replyToId":      "sent-111111",
		"idempotencyKey": "k-b-att",
		"attachments":    []map[string]any{{"path": fB, "filename": "doc-222222.pdf", "contentType": "application/pdf"}},
	})
	resB, err := s.dispatch("message.send", paramsB)
	if err != nil {
		t.Fatalf("send B: %v", err)
	}
	if msgB := resB.(wireMessage); msgB.AccountID != "222222" || msgB.ID != "sent-222222" {
		t.Fatalf("msgB = %+v", msgB)
	}

	for _, entry := range authLog {
		if strings.HasPrefix(entry, "111111:") && !strings.HasSuffix(entry, ":TOK_ALPHA") {
			t.Errorf("account A used wrong token: %s", entry)
		}
		if strings.HasPrefix(entry, "222222:") && !strings.HasSuffix(entry, ":TOK_BETA") {
			t.Errorf("account B used wrong token: %s", entry)
		}
	}
}

func TestWireMessageAttachmentsStickersAndEmbeds(t *testing.T) {
	s := &sidecar{receipts: map[string]sendReceipt{}, out: &output{encoder: json.NewEncoder(io.Discard)}}
	acct := &discordAccount{id: "u1", self: &discordgo.User{ID: "u1", Username: "me"}}
	msg := &discordgo.Message{
		ID:        "m-rich",
		ChannelID: "c1",
		Author:    &discordgo.User{ID: "u2", Username: "peer"},
		Attachments: []*discordgo.MessageAttachment{
			{
				ID:          "a1",
				Filename:    "photo.webp",
				ContentType: "image/webp",
				Size:        2048,
				Width:       800,
				Height:      600,
				Description: "sunset",
				URL:         "https://cdn.discordapp.com/attachments/c1/a1/photo.webp",
				ProxyURL:    "https://media.discordapp.net/attachments/c1/a1/photo.webp",
			},
			{
				ID:       "a2",
				Filename: "spec.pdf",
				Size:     4096,
				URL:      "https://cdn.discordapp.com/attachments/c1/a2/spec.pdf",
			},
		},
		StickerItems: []*discordgo.StickerItem{
			{ID: "st-png", Name: "Wave", FormatType: discordgo.StickerFormatTypePNG},
			{ID: "st-lottie", Name: "Party", FormatType: discordgo.StickerFormatTypeLottie},
		},
		Embeds: []*discordgo.MessageEmbed{
			{
				Type:      discordgo.EmbedTypeGifv,
				Title:     "Reaction",
				Image:     &discordgo.MessageEmbedImage{URL: "https://cdn.discordapp.com/img.png", ProxyURL: "https://media.discordapp.net/img.png"},
				Thumbnail: &discordgo.MessageEmbedThumbnail{URL: "https://cdn.discordapp.com/thumb.png", ProxyURL: "https://media.discordapp.net/thumb.png"},
				Video:     &discordgo.MessageEmbedVideo{URL: "https://media.tenor.com/clip.mp4", ProxyURL: "https://images-ext-1.discordapp.net/clip.mp4"},
			},
		},
	}
	wire := s.messageForAccount(acct, msg)
	if len(wire.Attachments) != 2 {
		t.Fatalf("attachments = %+v", wire.Attachments)
	}
	if wire.Attachments[0].Width != 800 || wire.Attachments[0].Height != 600 || wire.Attachments[0].Description != "sunset" {
		t.Errorf("image metadata = %+v", wire.Attachments[0])
	}
	if wire.Attachments[1].ContentType != "application/pdf" {
		t.Errorf("inferred pdf contentType = %q", wire.Attachments[1].ContentType)
	}
	if len(wire.Stickers) != 2 || wire.Stickers[0].URL == "" || wire.Stickers[1].URL != "" {
		t.Errorf("stickers = %+v", wire.Stickers)
	}
	if len(wire.Embeds) != 1 || wire.Embeds[0].VideoURL != "https://media.tenor.com/clip.mp4" || wire.Embeds[0].ImageProxyURL != "https://media.discordapp.net/img.png" {
		t.Errorf("embeds = %+v", wire.Embeds)
	}
}

func TestRefreshAttachmentURLsAccountScopedAndFallback(t *testing.T) {
	const expiredA = "https://cdn.discordapp.com/attachments/c1/a1/photo.png?ex=old1"
	const freshA = "https://cdn.discordapp.com/attachments/c1/a1/photo.png?ex=new1&hm=ok"
	const expiredB = "https://cdn.discordapp.com/attachments/c2/b1/report.pdf?ex=old2"
	const freshB = "https://cdn.discordapp.com/attachments/c2/b1/report.pdf?ex=new2&hm=ok"

	sessA, _ := discordgo.New("TOK_A")
	sessA.Client = guardWrites(&http.Client{Transport: directoryTransport(func(req *http.Request) (*http.Response, error) {
		if req.Header.Get("Authorization") != "TOK_A" {
			t.Errorf("sessA auth = %q", req.Header.Get("Authorization"))
		}
		if req.Method == http.MethodPost && strings.HasSuffix(req.URL.Path, "/attachments/refresh-urls") {
			return jsonResponse(req, 200, `{"refreshed_urls":[{"original":`+mustJSON(expiredA)+`,"refreshed":`+mustJSON(freshA)+`}]}`), nil
		}
		t.Fatalf("unexpected sessA request: %s %s", req.Method, req.URL)
		return nil, nil
	})})

	sessB, _ := discordgo.New("TOK_B")
	sessB.Client = guardWrites(&http.Client{Transport: directoryTransport(func(req *http.Request) (*http.Response, error) {
		if req.Header.Get("Authorization") != "TOK_B" {
			t.Errorf("sessB auth = %q", req.Header.Get("Authorization"))
		}
		switch {
		case req.Method == http.MethodPost && strings.HasSuffix(req.URL.Path, "/attachments/refresh-urls"):
			return jsonResponse(req, 404, `{"message":"Not Found"}`), nil
		case req.Method == http.MethodGet && strings.HasSuffix(req.URL.Path, "/channels/c2/messages/m2"):
			return jsonResponse(req, 200, `{"id":"m2","channel_id":"c2","attachments":[{"id":"b1","filename":"report.pdf","url":`+mustJSON(freshB)+`}]}`), nil
		}
		t.Fatalf("unexpected sessB request: %s %s", req.Method, req.URL)
		return nil, nil
	})})

	s := &sidecar{
		accounts: map[string]*discordAccount{
			"111111": {id: "111111", session: sessA, self: &discordgo.User{ID: "111111"}},
			"222222": {id: "222222", session: sessB, self: &discordgo.User{ID: "222222"}},
		},
		receipts: map[string]sendReceipt{},
		out:      &output{encoder: json.NewEncoder(io.Discard)},
	}

	// Omitted accountId with 2 accounts is rejected.
	omitReq, _ := json.Marshal(map[string]any{"urls": []string{expiredA}})
	if _, err := s.dispatch("attachments.refresh", omitReq); err == nil || errorCode(err) != "account_required" {
		t.Fatalf("omitted accountId err = %v", err)
	}

	// Non-Discord CDN host is rejected (SSRF protection).
	badReq, _ := json.Marshal(map[string]any{"accountId": "111111", "urls": []string{"https://evil.example/a.png"}})
	if _, err := s.dispatch("attachments.refresh", badReq); err == nil || !strings.Contains(err.Error(), "Discord CDN") {
		t.Fatalf("non-CDN err = %v", err)
	}

	// Account A succeeds via POST /attachments/refresh-urls.
	reqA, _ := json.Marshal(map[string]any{"accountId": "111111", "urls": []string{expiredA}})
	rawA, err := s.dispatch("attachments.refresh", reqA)
	if err != nil {
		t.Fatalf("refresh A: %v", err)
	}
	mapA := rawA.(map[string]any)
	urlsA := mapA["refreshedUrls"].([]wireRefreshedAttachmentURL)
	if len(urlsA) != 1 || urlsA[0].Refreshed != freshA {
		t.Fatalf("urlsA = %+v", urlsA)
	}

	// Account B falls back to GET /channels/c2/messages/m2.
	reqB, _ := json.Marshal(map[string]any{"accountId": "222222", "urls": []string{expiredB}, "channelId": "c2", "messageId": "m2"})
	rawB, err := s.dispatch("attachments.refresh", reqB)
	if err != nil {
		t.Fatalf("refresh B fallback: %v", err)
	}
	mapB := rawB.(map[string]any)
	urlsB := mapB["refreshedUrls"].([]wireRefreshedAttachmentURL)
	if len(urlsB) != 1 || urlsB[0].Refreshed != freshB {
		t.Fatalf("urlsB = %+v", urlsB)
	}
}

func TestRefreshAttachmentURLsReportsDecodeAndFallbackErrors(t *testing.T) {
	const target = "https://cdn.discordapp.com/attachments/c1/a1/photo.png?ex=old"

	// Malformed JSON response with no fallback IDs must return an error.
	sessBadJSON, _ := discordgo.New("TOK_BAD")
	sessBadJSON.Client = guardWrites(&http.Client{Transport: directoryTransport(func(req *http.Request) (*http.Response, error) {
		return jsonResponse(req, 200, `{not-json`), nil
	})})
	sBad := &sidecar{session: sessBadJSON, out: &output{encoder: json.NewEncoder(io.Discard)}}
	if _, err := sBad.refreshAttachmentURLs("", []string{target}, "", ""); err == nil || !strings.Contains(err.Error(), "decode") {
		t.Fatalf("malformed refresh JSON err = %v, want decode error", err)
	}

	// Empty refresh result + failing ChannelMessage fallback must return an error.
	sessFallbackFail, _ := discordgo.New("TOK_FB")
	sessFallbackFail.Client = guardWrites(&http.Client{Transport: directoryTransport(func(req *http.Request) (*http.Response, error) {
		if req.Method == http.MethodPost {
			return jsonResponse(req, 200, `{"refreshed_urls":[]}`), nil
		}
		return jsonResponse(req, 500, `{"message":"Internal Server Error"}`), nil
	})})
	sFallback := &sidecar{session: sessFallbackFail, out: &output{encoder: json.NewEncoder(io.Discard)}}
	if _, err := sFallback.refreshAttachmentURLs("", []string{target}, "c1", "m1"); err == nil {
		t.Fatal("expected error when refresh omits URL and ChannelMessage fallback fails")
	}

	// Partial refresh (1 of 2 URLs resolved) must still return an error.
	const target2 = "https://cdn.discordapp.com/attachments/c1/a2/second.png?ex=old"
	sessPartial, _ := discordgo.New("TOK_PARTIAL")
	sessPartial.Client = guardWrites(&http.Client{Transport: directoryTransport(func(req *http.Request) (*http.Response, error) {
		return jsonResponse(req, 200, `{"refreshed_urls":[{"original":"`+target+`","refreshed":"https://cdn.discordapp.com/attachments/c1/a1/photo.png?ex=new"}]}`), nil
	})})
	sPartial := &sidecar{session: sessPartial, out: &output{encoder: json.NewEncoder(io.Discard)}}
	if _, err := sPartial.refreshAttachmentURLs("", []string{target, target2}, "", ""); err == nil || !strings.Contains(err.Error(), "could not refresh all") {
		t.Fatalf("partial refresh err = %v, want incomplete refresh error", err)
	}

	// Partial refresh + failing ChannelMessage fallback must preserve the fallback error.
	sessPartialFallbackFail, _ := discordgo.New("TOK_PARTIAL_FB")
	sessPartialFallbackFail.Client = guardWrites(&http.Client{Transport: directoryTransport(func(req *http.Request) (*http.Response, error) {
		if req.Method == http.MethodPost {
			return jsonResponse(req, 200, `{"refreshed_urls":[{"original":"`+target+`","refreshed":"https://cdn.discordapp.com/attachments/c1/a1/photo.png?ex=new"}]}`), nil
		}
		return jsonResponse(req, 403, `{"message":"Missing Access"}`), nil
	})})
	sPartialFB := &sidecar{session: sessPartialFallbackFail, out: &output{encoder: json.NewEncoder(io.Discard)}}
	if _, err := sPartialFB.refreshAttachmentURLs("", []string{target, target2}, "c1", "m1"); err == nil || !strings.Contains(err.Error(), "fetch message for Discord attachment refresh") {
		t.Fatalf("partial refresh + fallback fail err = %v, want fallback fetch error", err)
	}
}

func TestRecordTransportNonceEvictsFIFO(t *testing.T) {
	s := &sidecar{}
	firstAction := "00000000-0000-0000-0000-000000000000"
	firstTransport := s.recordTransportNonce(firstAction)
	var latestAction, latestTransport string
	for i := 1; i <= 1030; i++ {
		latestAction = fmt.Sprintf("00000000-0000-0000-0000-%012d", i)
		latestTransport = s.recordTransportNonce(latestAction)
	}
	if got := s.resolveTransportNonce(firstTransport); got == firstAction {
		t.Fatalf("oldest nonce %q was not evicted after >1024 inserts", firstTransport)
	}
	if got := s.resolveTransportNonce(latestTransport); got != latestAction {
		t.Fatalf("newest nonce %q resolved to %q, want %q", latestTransport, got, latestAction)
	}
}
