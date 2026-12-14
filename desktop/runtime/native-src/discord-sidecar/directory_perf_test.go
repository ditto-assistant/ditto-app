package main

import (
	"io"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/bwmarrin/discordgo"
)

func TestConcurrentRestoreDeduplicatesSessionOpen(t *testing.T) {
	vault := newSessionVault(t.TempDir(), newMemoryKeyStore())
	if err := vault.Save("self-1", "tok-1"); err != nil {
		t.Fatal(err)
	}
	started := make(chan struct{})
	release := make(chan struct{})
	var openerCalls atomic.Int32
	app := &sidecar{
		accounts: make(map[string]*discordAccount),
		vault:    vault,
		sessionOpener: func(token string) (*discordgo.Session, *discordgo.User, error) {
			if openerCalls.Add(1) == 1 {
				close(started)
				<-release
			}
			sess, err := discordgo.New(token)
			if err != nil {
				return nil, nil, err
			}
			return sess, &discordgo.User{ID: "self-1", Username: "alice"}, nil
		},
	}

	var wg sync.WaitGroup
	wg.Add(2)
	go func() {
		defer wg.Done()
		app.restoreWithEvent(true)
	}()
	<-started
	go func() {
		defer wg.Done()
		app.restoreWithEvent(false)
	}()
	// Give the second restore goroutine a moment to hit restoreMu before releasing.
	time.Sleep(15 * time.Millisecond)
	close(release)
	wg.Wait()

	if got := openerCalls.Load(); got != 1 {
		t.Fatalf("sessionOpener called %d times for concurrent restore, want 1", got)
	}
	if !app.status().Connected {
		t.Fatal("expected connected status after deduplicated restore")
	}
}

func TestMultiAccountRestoreOpensConcurrently(t *testing.T) {
	vault := newSessionVault(t.TempDir(), newMemoryKeyStore())
	if err := vault.Save("self-1", "tok-1"); err != nil {
		t.Fatal(err)
	}
	if err := vault.Save("self-2", "tok-2"); err != nil {
		t.Fatal(err)
	}
	firstStarted := make(chan struct{}, 2)
	secondStarted := make(chan struct{}, 2)
	release := make(chan struct{})

	app := &sidecar{
		accounts: make(map[string]*discordAccount),
		vault:    vault,
		sessionOpener: func(token string) (*discordgo.Session, *discordgo.User, error) {
			if token == "tok-1" {
				firstStarted <- struct{}{}
			} else {
				secondStarted <- struct{}{}
			}
			<-release
			sess, err := discordgo.New(token)
			if err != nil {
				return nil, nil, err
			}
			id := "self-1"
			if token == "tok-2" {
				id = "self-2"
			}
			return sess, &discordgo.User{ID: id, Username: id}, nil
		},
	}

	done := make(chan struct{})
	go func() {
		app.restoreWithEvent(true)
		close(done)
	}()

	timeout := time.After(2 * time.Second)
	select {
	case <-firstStarted:
	case <-timeout:
		t.Fatal("first account restore did not start")
	}
	select {
	case <-secondStarted:
	case <-timeout:
		t.Fatal("second account restore did not run concurrently with first")
	}
	close(release)
	<-done

	status := app.status()
	if len(status.Accounts) != 2 {
		t.Fatalf("restored %d accounts, want 2", len(status.Accounts))
	}
}

func TestListConversationsUsesReadyStateWithoutREST(t *testing.T) {
	sess, err := discordgo.New("synthetic-token")
	if err != nil {
		t.Fatal(err)
	}
	sess.StateEnabled = true
	sess.State = discordgo.NewState()
	sess.State.PrivateChannels = []*discordgo.Channel{
		{
			ID:            "dm-1",
			Type:          discordgo.ChannelTypeDM,
			LastMessageID: "200",
			RecipientIDs:  []string{"user-2"},
		},
	}
	sess.State.Guilds = []*discordgo.Guild{
		{
			ID:          "guild-1",
			Name:        "Engineering",
			MemberCount: 42,
			Channels: []*discordgo.Channel{
				{
					ID:            "chan-1",
					GuildID:       "guild-1",
					Name:          "general",
					Type:          discordgo.ChannelTypeGuildText,
					LastMessageID: "300",
				},
			},
		},
	}
	var restCalls atomic.Int32
	sess.Client = &http.Client{
		Transport: directoryTransport(func(req *http.Request) (*http.Response, error) {
			restCalls.Add(1)
			t.Errorf("unexpected REST call when READY state is populated: %s %s", req.Method, req.URL.Path)
			return &http.Response{
				StatusCode: http.StatusInternalServerError,
				Header:     http.Header{"Content-Type": []string{"application/json"}},
				Body:       io.NopCloser(strings.NewReader(`{}`)),
				Request:    req,
			}, nil
		}),
	}

	acct := &discordAccount{
		id:            "self-1",
		session:       sess,
		self:          &discordgo.User{ID: "self-1", Username: "me"},
		readyReceived: true,
		readyUsers: map[string]*discordgo.User{
			"user-2": {ID: "user-2", Username: "bob", GlobalName: "Bob"},
		},
		readStates: map[string]readStateEntry{
			"dm-1": {LastMessageID: "100", MentionCount: 1},
		},
		guildOrder: map[string]int{"guild-1": 1},
	}
	app := &sidecar{accounts: map[string]*discordAccount{"self-1": acct}}

	convs, err := app.listConversationsForAccount("self-1")
	if err != nil {
		t.Fatalf("listConversationsForAccount failed: %v", err)
	}
	if restCalls.Load() != 0 {
		t.Fatalf("expected 0 REST calls, got %d", restCalls.Load())
	}
	if len(convs) != 2 {
		t.Fatalf("got %d conversations, want 2: %+v", len(convs), convs)
	}
	if convs[0].ID != "dm-1" || convs[0].Title != "Bob" || !convs[0].HasUnread || convs[0].MentionCount != 1 {
		t.Fatalf("unexpected DM conversation: %+v", convs[0])
	}
	if convs[1].ID != "chan-1" || convs[1].GuildPosition != 1 || convs[1].GuildMemberCount != 42 {
		t.Fatalf("unexpected guild conversation: %+v", convs[1])
	}
}

func TestListConversationsWaitsForImminentReadyBeforeRESTFallback(t *testing.T) {
	sess, err := discordgo.New("synthetic-token")
	if err != nil {
		t.Fatal(err)
	}
	sess.StateEnabled = true
	sess.State = discordgo.NewState()
	var restCalls atomic.Int32
	sess.Client = &http.Client{
		Transport: directoryTransport(func(req *http.Request) (*http.Response, error) {
			restCalls.Add(1)
			return &http.Response{
				StatusCode: http.StatusInternalServerError,
				Header:     http.Header{"Content-Type": []string{"application/json"}},
				Body:       io.NopCloser(strings.NewReader(`{}`)),
				Request:    req,
			}, nil
		}),
	}

	acct := &discordAccount{
		id:      "self-1",
		session: sess,
		self:    &discordgo.User{ID: "self-1", Username: "me"},
		readyCh: make(chan struct{}),
	}
	app := &sidecar{accounts: map[string]*discordAccount{"self-1": acct}}

	go func() {
		time.Sleep(25 * time.Millisecond)
		sess.State.Lock()
		sess.State.PrivateChannels = []*discordgo.Channel{
			{
				ID:            "dm-ready",
				Type:          discordgo.ChannelTypeDM,
				LastMessageID: "500",
				Recipients:    []*discordgo.User{{ID: "u-3", Username: "carol", GlobalName: "Carol"}},
			},
		}
		sess.State.Unlock()
		app.recordReadyStateForAccount(acct, &discordgo.Ready{User: &discordgo.User{ID: "self-1"}}, 0)
	}()

	convs, err := app.listConversationsForAccount("self-1")
	if err != nil {
		t.Fatalf("listConversationsForAccount failed: %v", err)
	}
	if restCalls.Load() != 0 {
		t.Fatalf("expected 0 REST calls after READY arrived, got %d", restCalls.Load())
	}
	if len(convs) != 1 || convs[0].ID != "dm-ready" || convs[0].Title != "Carol" {
		t.Fatalf("unexpected conversations: %+v", convs)
	}
}

func TestListConversationsRESTFallbackParallelizesDMsAndGuilds(t *testing.T) {
	sess, err := discordgo.New("synthetic-token")
	if err != nil {
		t.Fatal(err)
	}
	sess.StateEnabled = true
	sess.State = discordgo.NewState()
	sess.State.Guilds = []*discordgo.Guild{
		{
			ID:   "g-1",
			Name: "Guild One",
			Channels: []*discordgo.Channel{
				{ID: "c-1", GuildID: "g-1", Name: "chat", Type: discordgo.ChannelTypeGuildText},
			},
		},
	}

	dmStarted := make(chan struct{}, 1)
	guildsStarted := make(chan struct{}, 1)
	release := make(chan struct{})

	sess.Client = &http.Client{
		Transport: directoryTransport(func(req *http.Request) (*http.Response, error) {
			var body string
			switch {
			case strings.HasSuffix(req.URL.Path, "/users/@me/channels"):
				dmStarted <- struct{}{}
				<-release
				body = `[{"id":"dm-rest","type":1,"last_message_id":"10","recipients":[{"id":"u-9","username":"dan","global_name":"Dan"}]}]`
			case strings.HasSuffix(req.URL.Path, "/users/@me/guilds"):
				guildsStarted <- struct{}{}
				<-release
				body = `[{"id":"g-1","name":"Guild One"}]`
			default:
				t.Fatalf("unexpected REST call: %s %s", req.Method, req.URL.Path)
			}
			return &http.Response{
				StatusCode: http.StatusOK,
				Header:     http.Header{"Content-Type": []string{"application/json"}},
				Body:       io.NopCloser(strings.NewReader(body)),
				Request:    req,
			}, nil
		}),
	}

	// readyCh is nil and readyReceived is false, forcing immediate REST fallback.
	acct := &discordAccount{
		id:      "self-1",
		session: sess,
		self:    &discordgo.User{ID: "self-1", Username: "me"},
	}
	app := &sidecar{accounts: map[string]*discordAccount{"self-1": acct}}

	type res struct {
		convs []wireConversation
		err   error
	}
	done := make(chan res, 1)
	go func() {
		convs, err := app.listConversationsForAccount("self-1")
		done <- res{convs: convs, err: err}
	}()

	timeout := time.After(2 * time.Second)
	select {
	case <-dmStarted:
	case <-timeout:
		t.Fatal("UserChannels did not start")
	}
	select {
	case <-guildsStarted:
	case <-timeout:
		t.Fatal("UserGuilds did not run concurrently with UserChannels")
	}
	close(release)

	got := <-done
	if got.err != nil {
		t.Fatalf("listConversationsForAccount failed: %v", got.err)
	}
	if len(got.convs) != 2 {
		t.Fatalf("got %d conversations, want 2: %+v", len(got.convs), got.convs)
	}
}

func TestWaitForAccountReadyTimesOutOnlyOnce(t *testing.T) {
	acct := &discordAccount{
		id:      "self-1",
		readyCh: make(chan struct{}),
	}
	app := &sidecar{}

	app.waitForAccountReady(acct, 15*time.Millisecond)
	if acct.readyReceived {
		t.Fatal("readyReceived must remain false after wait timeout")
	}

	// Second wait must return immediately instead of sleeping another full timeout.
	start := time.Now()
	app.waitForAccountReady(acct, 2*time.Second)
	if elapsed := time.Since(start); elapsed > 100*time.Millisecond {
		t.Fatalf("second waitForAccountReady blocked for %v after prior timeout", elapsed)
	}

	// Late READY arrival must still mark readyReceived safely without panicking.
	acct.markReady()
	if !acct.readyReceived {
		t.Fatal("late markReady must still set readyReceived")
	}
}
