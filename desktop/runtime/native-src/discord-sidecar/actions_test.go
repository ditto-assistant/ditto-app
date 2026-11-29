package main

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/bwmarrin/discordgo"
)

func TestBuildGuildChannelConversationsOrganizesCategoriesThreadsAndReadState(t *testing.T) {
	session, err := discordgo.New("fixture")
	if err != nil {
		t.Fatal(err)
	}
	app := &sidecar{
		session: session,
		out:     &output{encoder: json.NewEncoder(io.Discard)},
		readStates: map[string]readStateEntry{
			"ch-general": {LastMessageID: "100", MentionCount: 2},
			"ch-read":    {LastMessageID: "500", MentionCount: 0},
		},
		guildOrder: map[string]int{
			"g-second": 1,
			"g-first":  2,
		},
	}

	catEng := &discordgo.Channel{ID: "cat-eng", Name: "Engineering", Type: discordgo.ChannelTypeGuildCategory, Position: 1}
	catInfo := &discordgo.Channel{ID: "cat-info", Name: "Info", Type: discordgo.ChannelTypeGuildCategory, Position: 0}
	chAnn := &discordgo.Channel{ID: "ch-ann", Name: "announcements", Type: discordgo.ChannelTypeGuildNews, ParentID: "cat-info", Position: 0, Topic: "Release updates"}
	chGen := &discordgo.Channel{ID: "ch-general", Name: "general", Type: discordgo.ChannelTypeGuildText, ParentID: "cat-eng", Position: 0, LastMessageID: "200", Topic: "Main chat"}
	chRead := &discordgo.Channel{ID: "ch-read", Name: "random", Type: discordgo.ChannelTypeGuildText, ParentID: "cat-eng", Position: 1, LastMessageID: "400"}
	chVoice := &discordgo.Channel{ID: "ch-voice", Name: "Lounge", Type: discordgo.ChannelTypeGuildVoice, ParentID: "cat-eng", Position: 2}
	chForum := &discordgo.Channel{ID: "ch-forum", Name: "help-forum", Type: discordgo.ChannelTypeGuildForum, ParentID: "cat-eng", Position: 3}
	thPost := &discordgo.Channel{ID: "th-post", Name: "how-to-setup", Type: discordgo.ChannelTypeGuildPublicThread, ParentID: "ch-forum", GuildID: "g-first"}

	rows := buildGuildChannelConversations(
		[]*discordgo.Channel{catEng, catInfo, chAnn, chGen, chRead, chVoice, chForum},
		[]*discordgo.Channel{thPost},
		"g-first",
		"Ditto HQ",
		"https://cdn.discordapp.com/icons/g-first/hash.png?size=128",
		2,
		42,
		app.applyReadState,
	)

	byID := make(map[string]wireConversation, len(rows))
	for _, r := range rows {
		byID[r.ID] = r
	}
	if _, hasVoice := byID["ch-voice"]; hasVoice {
		t.Fatal("voice channel must be excluded")
	}
	if _, hasForumContainer := byID["ch-forum"]; hasForumContainer {
		t.Fatal("forum container should not appear as a direct text channel")
	}
	if got := byID["ch-ann"]; got.Kind != "announcement" || got.CategoryName != "Info" || got.Topic != "Release updates" {
		t.Fatalf("announcement channel metadata wrong: %+v", got)
	}
	if got := byID["ch-general"]; !got.HasUnread || got.MentionCount != 2 || got.CategoryName != "Engineering" || got.CategoryPosition != 1 {
		t.Fatalf("unread/category metadata wrong: %+v", got)
	}
	if got := byID["ch-read"]; got.HasUnread {
		t.Fatalf("channel with lastMessage <= lastRead should not be unread: %+v", got)
	}
	if got := byID["th-post"]; got.Kind != "thread" || got.ParentID != "ch-forum" || got.ParentName != "help-forum" || got.CategoryName != "Engineering" {
		t.Fatalf("forum thread did not inherit parent/category metadata: %+v", got)
	}
}

func TestDiscordMessageActionsThroughWriteGuard(t *testing.T) {
	session, err := discordgo.New("fixture")
	if err != nil {
		t.Fatal(err)
	}
	var seen []recordedRequest
	session.Client = guardWrites(&http.Client{Transport: directoryTransport(func(req *http.Request) (*http.Response, error) {
		var body []byte
		if req.Body != nil {
			body, _ = io.ReadAll(req.Body)
		}
		seen = append(seen, recordedRequest{method: req.Method, url: req.URL.String(), header: req.Header.Clone(), body: body})
		switch {
		case req.Method == http.MethodGet && strings.HasSuffix(req.URL.Path, "/channels/c1"):
			return jsonResponse(req, 200, `{"id":"c1","type":0,"guild_id":"g1","name":"general"}`), nil
		case req.Method == http.MethodPatch && strings.HasSuffix(req.URL.Path, "/channels/c1/messages/m1"):
			return jsonResponse(req, 200, `{"id":"m1","channel_id":"c1","guild_id":"g1","content":"updated","timestamp":"2026-11-24T12:00:00Z","edited_timestamp":"2026-11-24T12:01:00Z","author":{"id":"me","username":"peyton"}}`), nil
		case req.Method == http.MethodDelete && strings.HasSuffix(req.URL.Path, "/channels/c1/messages/m1"):
			return jsonResponse(req, 204, ``), nil
		case req.Method == http.MethodPut && strings.Contains(req.URL.Path, "/channels/c1/messages/m1/reactions/") && strings.HasSuffix(req.URL.Path, "/@me"):
			return jsonResponse(req, 204, ``), nil
		case req.Method == http.MethodDelete && strings.Contains(req.URL.Path, "/channels/c1/messages/m1/reactions/") && strings.HasSuffix(req.URL.Path, "/@me"):
			return jsonResponse(req, 204, ``), nil
		case req.Method == http.MethodGet && strings.Contains(req.URL.Path, "/channels/c1/messages/pins"):
			return jsonResponse(req, 200, `{"items":[{"pinned_at":"2026-11-24T12:00:00Z","message":{"id":"m1","channel_id":"c1","content":"pinned!","timestamp":"2026-11-24T12:00:00Z","pinned":true,"author":{"id":"u2","username":"alice"}}}],"has_more":false}`), nil
		case req.Method == http.MethodPut && strings.HasSuffix(req.URL.Path, "/channels/c1/messages/pins/m1"):
			return jsonResponse(req, 204, ``), nil
		case req.Method == http.MethodDelete && strings.HasSuffix(req.URL.Path, "/channels/c1/messages/pins/m1"):
			return jsonResponse(req, 204, ``), nil
		case req.Method == http.MethodPost && strings.HasSuffix(req.URL.Path, "/channels/c1/typing"):
			return jsonResponse(req, 204, ``), nil
		case req.Method == http.MethodPost && strings.HasSuffix(req.URL.Path, "/channels/c1/messages/m1/ack"):
			return jsonResponse(req, 200, `{"token":null}`), nil
		case req.Method == http.MethodPost && strings.HasSuffix(req.URL.Path, "/users/@me/channels"):
			return jsonResponse(req, 200, `{"id":"dm99","type":1,"recipients":[{"id":"1234567890","username":"bob","global_name":"Bob"}]}`), nil
		case req.Method == http.MethodPost && strings.HasSuffix(req.URL.Path, "/channels/c1/messages/m1/threads"):
			return jsonResponse(req, 201, `{"id":"th1","type":11,"guild_id":"g1","parent_id":"c1","name":"bug triage"}`), nil
		}
		t.Fatalf("unexpected request: %s %s", req.Method, req.URL.String())
		return nil, nil
	})})

	var events bytes.Buffer
	app := &sidecar{
		session:    session,
		self:       &discordgo.User{ID: "me", Username: "peyton"},
		out:        &output{encoder: json.NewEncoder(&events)},
		readStates: map[string]readStateEntry{},
	}

	// Edit
	edited, err := app.dispatch("message.edit", json.RawMessage(`{"channelId":"c1","guildId":"g1","messageId":"m1","content":"updated"}`))
	if err != nil {
		t.Fatalf("message.edit: %v", err)
	}
	if wm := edited.(wireMessage); wm.Content != "updated" || wm.EditedAt == "" || !wm.Author.IsSelf {
		t.Fatalf("unexpected edited message: %+v", wm)
	}

	// React + Unreact (unicode & custom)
	if _, err := app.dispatch("message.react", json.RawMessage(`{"channelId":"c1","guildId":"g1","messageId":"m1","emoji":"👍"}`)); err != nil {
		t.Fatalf("message.react unicode: %v", err)
	}
	if _, err := app.dispatch("message.unreact", json.RawMessage(`{"channelId":"c1","guildId":"g1","messageId":"m1","emoji":"discord:party:123456789012345678"}`)); err != nil {
		t.Fatalf("message.unreact custom: %v", err)
	}

	// Pins list, pin, unpin
	pins, err := app.dispatch("pins.list", json.RawMessage(`{"channelId":"c1"}`))
	if err != nil {
		t.Fatalf("pins.list: %v", err)
	}
	if list := pins.([]wireMessage); len(list) != 1 || !list[0].Pinned || list[0].Content != "pinned!" {
		t.Fatalf("unexpected pins: %+v", list)
	}
	if _, err := app.dispatch("message.pin", json.RawMessage(`{"channelId":"c1","guildId":"g1","messageId":"m1"}`)); err != nil {
		t.Fatalf("message.pin: %v", err)
	}
	if _, err := app.dispatch("message.unpin", json.RawMessage(`{"channelId":"c1","guildId":"g1","messageId":"m1"}`)); err != nil {
		t.Fatalf("message.unpin: %v", err)
	}

	// Typing + Ack
	if _, err := app.dispatch("typing.start", json.RawMessage(`{"channelId":"c1","guildId":"g1"}`)); err != nil {
		t.Fatalf("typing.start: %v", err)
	}
	if _, err := app.dispatch("channel.ack", json.RawMessage(`{"channelId":"c1","messageId":"m1"}`)); err != nil {
		t.Fatalf("channel.ack: %v", err)
	}
	if rs, ok := app.readStateFor("c1"); !ok || rs.LastMessageID != "m1" {
		t.Fatalf("ack did not update read state: %+v %v", rs, ok)
	}

	// Open DM + Create Thread + Delete
	dm, err := app.dispatch("dm.open", json.RawMessage(`{"userId":"1234567890"}`))
	if err != nil {
		t.Fatalf("dm.open: %v", err)
	}
	if conv := dm.(wireConversation); conv.ID != "dm99" || conv.Kind != "direct" || conv.Title != "Bob" {
		t.Fatalf("unexpected opened DM: %+v", conv)
	}
	th, err := app.dispatch("thread.create", json.RawMessage(`{"channelId":"c1","guildId":"g1","messageId":"m1","name":"bug triage"}`))
	if err != nil {
		t.Fatalf("thread.create: %v", err)
	}
	if conv := th.(wireConversation); conv.ID != "th1" || conv.Kind != "thread" || conv.ParentID != "c1" {
		t.Fatalf("unexpected thread: %+v", conv)
	}
	if _, err := app.dispatch("message.delete", json.RawMessage(`{"channelId":"c1","guildId":"g1","messageId":"m1"}`)); err != nil {
		t.Fatalf("message.delete: %v", err)
	}

	if len(seen) < 11 {
		t.Fatalf("expected at least 11 requests, got %d", len(seen))
	}
}

func TestMessageConversionIncludesReactionsEmbedsMentionsAndReplyPreview(t *testing.T) {
	now := time.Date(2026, 11, 24, 15, 0, 0, 0, time.UTC)
	app := &sidecar{self: &discordgo.User{ID: "me", Username: "peyton"}}
	msg := app.message(&discordgo.Message{
		ID:        "m2",
		ChannelID: "c1",
		GuildID:   "g1",
		Content:   "Hey <@u2>",
		Timestamp: now,
		Pinned:    true,
		Author:    &discordgo.User{ID: "me", Username: "peyton", GlobalName: "Peyton"},
		Mentions:  []*discordgo.User{{ID: "u2", Username: "alice", GlobalName: "Alice"}},
		Reactions: []*discordgo.MessageReactions{
			{Count: 3, Me: true, Emoji: &discordgo.Emoji{Name: "🔥"}},
			{Count: 1, Me: false, Emoji: &discordgo.Emoji{ID: "987654321012345678", Name: "ditto", Animated: true}},
		},
		Embeds: []*discordgo.MessageEmbed{
			{Title: "Deploy", Description: "Build succeeded", URL: "https://example.com"},
		},
		MessageReference: &discordgo.MessageReference{MessageID: "m1"},
		ReferencedMessage: &discordgo.Message{
			ID:      "m1",
			Content: "Original question",
			Author:  &discordgo.User{ID: "u2", Username: "alice", GlobalName: "Alice"},
		},
	})
	if !msg.Pinned || len(msg.Reactions) != 2 || len(msg.Embeds) != 1 || len(msg.Mentions) != 1 {
		t.Fatalf("missing rich message fields: %+v", msg)
	}
	if msg.Reactions[0].Emoji != "🔥" || !msg.Reactions[0].ByMe || msg.Reactions[0].Count != 3 {
		t.Fatalf("unexpected unicode reaction: %+v", msg.Reactions[0])
	}
	if msg.Reactions[1].CustomEmojiID != "discord:a:ditto:987654321012345678" || !strings.HasSuffix(msg.Reactions[1].EmojiURL, ".gif?size=48") {
		t.Fatalf("unexpected custom reaction: %+v", msg.Reactions[1])
	}
	if msg.ReplyToID != "m1" || msg.ReplyToAuthor != "Alice" || msg.ReplyToContent != "Original question" {
		t.Fatalf("unexpected reply preview: %+v", msg)
	}
}

func TestDiscordEmojiParamValidation(t *testing.T) {
	if got, err := discordEmojiParam("👍"); err != nil || got == "" {
		t.Fatalf("unicode emoji failed: %q %v", got, err)
	}
	if got, err := discordEmojiParam("discord:party:123456789012345678"); err != nil || got != "party:123456789012345678" {
		t.Fatalf("custom emoji failed: %q %v", got, err)
	}
	if _, err := discordEmojiParam("discord:bad:not-a-snowflake"); err == nil {
		t.Fatal("expected invalid custom emoji error")
	}
	if _, err := discordEmojiParam(""); err == nil {
		t.Fatal("expected empty emoji error")
	}
}
