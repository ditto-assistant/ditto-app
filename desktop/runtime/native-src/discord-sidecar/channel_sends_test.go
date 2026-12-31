package main

import (
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/bwmarrin/discordgo"
)

// One conversation's upload must not hold up a message to another, and a retry
// in the same conversation must wait for the first attempt, not send again.
func TestASlowUploadHoldsUpOnlyItsOwnConversation(t *testing.T) {
	session, err := discordgo.New("fixture")
	if err != nil {
		t.Fatal(err)
	}
	uploading, finishUpload := make(chan struct{}), make(chan struct{})
	var slowSends atomic.Int32
	session.Client = guardWrites(&http.Client{Transport: directoryTransport(func(req *http.Request) (*http.Response, error) {
		path := req.URL.Path
		switch {
		case req.Method == http.MethodPut:
			close(uploading)
			<-finishUpload
			return jsonResponse(req, 200, ``), nil
		case strings.HasSuffix(path, "/channels/slow/attachments"):
			return jsonResponse(req, 200, `{"attachments":[{"id":0,"upload_url":"https://uploads.example/a","upload_filename":"up-a"}]}`), nil
		case strings.HasSuffix(path, "/channels/slow/messages") && req.Method == http.MethodPost:
			slowSends.Add(1)
			return jsonResponse(req, 200, `{"id":"sent-slow","channel_id":"slow","timestamp":"2026-12-27T12:00:00Z","author":{"id":"me"}}`), nil
		case strings.HasSuffix(path, "/channels/slow/messages/sent-slow"):
			return jsonResponse(req, 200, `{"id":"sent-slow","channel_id":"slow","timestamp":"2026-12-27T12:00:00Z","author":{"id":"me"}}`), nil
		case strings.HasSuffix(path, "/channels/quick/messages"):
			return jsonResponse(req, 200, `{"id":"sent-quick","channel_id":"quick","timestamp":"2026-12-27T12:00:00Z","author":{"id":"me"}}`), nil
		}
		return jsonResponse(req, 404, `{"message":"Unknown Channel","code":10003}`), nil
	})})
	s := &sidecar{session: session, receipts: map[string]sendReceipt{}, out: &output{encoder: json.NewEncoder(io.Discard)}}
	file := filepath.Join(t.TempDir(), "clip.mp4")
	if err := os.WriteFile(file, []byte("data"), 0o600); err != nil {
		t.Fatal(err)
	}

	slow := make(chan error, 2)
	send := func() {
		_, sendErr := s.sendMessage("slow", "", "clip", "", "intent-slow", []string{file})
		slow <- sendErr
	}
	go send()
	<-uploading
	go send() // the retry

	quick := make(chan error, 1)
	go func() {
		_, sendErr := s.sendMessage("quick", "", "hi", "", "intent-quick", nil)
		quick <- sendErr
	}()
	select {
	case err := <-quick:
		if err != nil {
			t.Errorf("message to another conversation: %v", err)
		}
	case <-time.After(5 * time.Second):
		t.Error("a message to another conversation waited for the upload")
	}

	close(finishUpload)
	for range 2 {
		if err := <-slow; err != nil {
			t.Errorf("slow send: %v", err)
		}
	}
	if got := slowSends.Load(); got != 1 {
		t.Errorf("the retried message was sent %d times", got)
	}
}
