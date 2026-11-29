package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"mime"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/bwmarrin/discordgo"
	"github.com/zalando/go-keyring"
)

const (
	protocolVersion = 1
	keyringService  = "ai.heyditto.discord"
	keyringAccount  = "default"
)

type request struct {
	ID     string          `json:"id"`
	Method string          `json:"method"`
	Params json.RawMessage `json:"params,omitempty"`
}

type protocolError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

type response struct {
	ID     string         `json:"id"`
	Result any            `json:"result,omitempty"`
	Error  *protocolError `json:"error,omitempty"`
}

type event struct {
	Event string `json:"event"`
	Data  any    `json:"data,omitempty"`
}

type output struct {
	mu      sync.Mutex
	encoder *json.Encoder
}

func (o *output) write(value any) {
	o.mu.Lock()
	defer o.mu.Unlock()
	_ = o.encoder.Encode(value)
}

type sidecar struct {
	ctx       context.Context
	out       *output
	mu        sync.RWMutex
	connectMu sync.Mutex
	// credMu orders keyring reads and writes with logout, so a restore or a
	// finishing login can never resurrect a credential logout just removed.
	credMu         sync.Mutex
	session        *discordgo.Session
	self           *discordgo.User
	loginStop      context.CancelFunc
	connectionErr  string
	authGeneration uint64
	sendMu         sync.Mutex
	receipts       map[string]sendReceipt
	receiptPath    string
	readStates     map[string]readStateEntry
	guildOrder     map[string]int
	relationships  map[string]*discordgo.Relationship
	readyUsers     map[string]*discordgo.User
}

type sendReceipt struct {
	ChannelID string `json:"channelId"`
	MessageID string `json:"messageId"`
}

type statusResult struct {
	ProtocolVersion int              `json:"protocolVersion"`
	Connected       bool             `json:"connected"`
	LoginPending    bool             `json:"loginPending"`
	User            *wireParticipant `json:"user,omitempty"`
	Detail          string           `json:"detail"`
}

type wireParticipant struct {
	ID          string `json:"id"`
	DisplayName string `json:"displayName"`
	Handle      string `json:"handle,omitempty"`
	AvatarURL   string `json:"avatarUrl,omitempty"`
	IsSelf      bool   `json:"isSelf,omitempty"`
	IsBot       bool   `json:"isBot,omitempty"`
}

type wireConversation struct {
	ID                string            `json:"id"`
	Title             string            `json:"title"`
	Kind              string            `json:"kind"`
	Topic             string            `json:"topic,omitempty"`
	AvatarURL         string            `json:"avatarUrl,omitempty"`
	GuildID           string            `json:"guildId,omitempty"`
	GuildName         string            `json:"guildName,omitempty"`
	GuildAvatarURL    string            `json:"guildAvatarUrl,omitempty"`
	GuildPosition     int               `json:"guildPosition,omitempty"`
	GuildMemberCount  int               `json:"guildMemberCount,omitempty"`
	CategoryID        string            `json:"categoryId,omitempty"`
	CategoryName      string            `json:"categoryName,omitempty"`
	CategoryPosition  int               `json:"categoryPosition,omitempty"`
	ParentID          string            `json:"parentId,omitempty"`
	ParentName        string            `json:"parentName,omitempty"`
	Position          int               `json:"position,omitempty"`
	LastMessageID     string            `json:"lastMessageId,omitempty"`
	LatestMessageAt   string            `json:"latestMessageAt,omitempty"`
	LastReadMessageID string            `json:"lastReadMessageId,omitempty"`
	MentionCount      int               `json:"mentionCount,omitempty"`
	HasUnread         bool              `json:"hasUnread,omitempty"`
	NSFW              bool              `json:"nsfw,omitempty"`
	Archived          bool              `json:"archived,omitempty"`
	RateLimitPerUser  int               `json:"rateLimitPerUser,omitempty"`
	Participants      []wireParticipant `json:"participants,omitempty"`
}

type wireAttachment struct {
	ID          string `json:"id"`
	Filename    string `json:"filename,omitempty"`
	ContentType string `json:"contentType,omitempty"`
	Size        int    `json:"size,omitempty"`
	URL         string `json:"url,omitempty"`
	ProxyURL    string `json:"proxyUrl,omitempty"`
}

type wireMessage struct {
	ID             string            `json:"id"`
	ChannelID      string            `json:"channelId"`
	GuildID        string            `json:"guildId,omitempty"`
	Content        string            `json:"content"`
	Timestamp      string            `json:"timestamp"`
	EditedAt       string            `json:"editedAt,omitempty"`
	Author         wireParticipant   `json:"author"`
	Attachments    []wireAttachment  `json:"attachments"`
	Reactions      []wireReaction    `json:"reactions,omitempty"`
	Embeds         []wireEmbed       `json:"embeds,omitempty"`
	Mentions       []wireParticipant `json:"mentions,omitempty"`
	Pinned         bool              `json:"pinned,omitempty"`
	ReplyToID      string            `json:"replyToId,omitempty"`
	ReplyToAuthor  string            `json:"replyToAuthor,omitempty"`
	ReplyToContent string            `json:"replyToContent,omitempty"`
	ThreadID       string            `json:"threadId,omitempty"`
	ThreadName     string            `json:"threadName,omitempty"`
	Nonce          string            `json:"nonce,omitempty"`
}

func main() {
	stateDir := flag.String("state-dir", "", "local directory for non-secret delivery receipts")
	flag.Parse()
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	out := &output{encoder: json.NewEncoder(os.Stdout)}
	app := &sidecar{ctx: ctx, out: out, receipts: make(map[string]sendReceipt)}
	if *stateDir != "" {
		app.receiptPath = filepath.Join(*stateDir, "discord-send-receipts.json")
		app.loadReceipts()
	}
	go app.restore()

	scanner := bufio.NewScanner(os.Stdin)
	scanner.Buffer(make([]byte, 64*1024), 4*1024*1024)
	var requests sync.WaitGroup
	for scanner.Scan() {
		var req request
		if err := json.Unmarshal(scanner.Bytes(), &req); err != nil {
			out.write(response{Error: &protocolError{Code: "invalid_request", Message: "Invalid JSON request."}})
			continue
		}
		requests.Add(1)
		go func() {
			defer requests.Done()
			app.handle(req)
		}()
	}
	requests.Wait()
	app.closeSession()
}

func (s *sidecar) handle(req request) {
	result, err := s.dispatch(req.Method, req.Params)
	if err != nil {
		s.out.write(response{ID: req.ID, Error: &protocolError{Code: errorCode(err), Message: err.Error()}})
		return
	}
	s.out.write(response{ID: req.ID, Result: result})
}

func (s *sidecar) dispatch(method string, params json.RawMessage) (any, error) {
	switch method {
	case "status":
		return s.status(), nil
	case "connection.restore":
		return s.restore(), nil
	case "login.start":
		return s.startLogin()
	case "login.cancel":
		s.mu.Lock()
		s.authGeneration++
		if s.loginStop != nil {
			s.loginStop()
			s.loginStop = nil
		}
		s.mu.Unlock()
		return map[string]bool{"cancelled": true}, nil
	case "logout":
		s.credMu.Lock()
		defer s.credMu.Unlock()
		s.closeSession()
		if err := keyring.Delete(keyringService, keyringAccount); err != nil && !errors.Is(err, keyring.ErrNotFound) {
			return nil, fmt.Errorf("remove Discord credential: %w", err)
		}
		return map[string]bool{"loggedOut": true}, nil
	case "conversations.list":
		return s.listConversations()
	case "messages.list":
		var input struct {
			ChannelID string `json:"channelId"`
			Limit     int    `json:"limit"`
			BeforeID  string `json:"beforeId,omitempty"`
		}
		if err := json.Unmarshal(params, &input); err != nil || input.ChannelID == "" {
			return nil, errors.New("channelId is required")
		}
		return s.listMessages(input.ChannelID, input.Limit, input.BeforeID)
	case "message.receipt":
		var input struct {
			ChannelID string `json:"channelId"`
			Key       string `json:"idempotencyKey"`
		}
		if err := json.Unmarshal(params, &input); err != nil {
			return nil, err
		}
		return s.readSendReceipt(input.ChannelID, input.Key)
	case "message.send":
		var input struct {
			ChannelID       string   `json:"channelId"`
			GuildID         string   `json:"guildId,omitempty"`
			Content         string   `json:"content"`
			ReplyToID       string   `json:"replyToId,omitempty"`
			AttachmentPaths []string `json:"attachmentPaths,omitempty"`
			IdempotencyKey  string   `json:"idempotencyKey"`
		}
		if err := json.Unmarshal(params, &input); err != nil || input.ChannelID == "" || input.IdempotencyKey == "" {
			return nil, errors.New("channelId and idempotencyKey are required")
		}
		if strings.TrimSpace(input.Content) == "" && len(input.AttachmentPaths) == 0 {
			return nil, errors.New("message content or an attachment is required")
		}
		return s.sendMessage(input.ChannelID, input.GuildID, input.Content, input.ReplyToID, input.IdempotencyKey, input.AttachmentPaths)
	case "message.edit":
		var input struct {
			ChannelID string `json:"channelId"`
			GuildID   string `json:"guildId,omitempty"`
			MessageID string `json:"messageId"`
			Content   string `json:"content"`
		}
		if err := json.Unmarshal(params, &input); err != nil || input.ChannelID == "" || input.MessageID == "" || strings.TrimSpace(input.Content) == "" {
			return nil, errors.New("channelId, messageId, and content are required")
		}
		return s.editMessage(input.ChannelID, input.GuildID, input.MessageID, input.Content)
	case "message.delete":
		var input struct {
			ChannelID string `json:"channelId"`
			GuildID   string `json:"guildId,omitempty"`
			MessageID string `json:"messageId"`
		}
		if err := json.Unmarshal(params, &input); err != nil || input.ChannelID == "" || input.MessageID == "" {
			return nil, errors.New("channelId and messageId are required")
		}
		return s.deleteMessage(input.ChannelID, input.GuildID, input.MessageID)
	case "message.react":
		var input struct {
			ChannelID string `json:"channelId"`
			GuildID   string `json:"guildId,omitempty"`
			MessageID string `json:"messageId"`
			Emoji     string `json:"emoji"`
		}
		if err := json.Unmarshal(params, &input); err != nil || input.ChannelID == "" || input.MessageID == "" || strings.TrimSpace(input.Emoji) == "" {
			return nil, errors.New("channelId, messageId, and emoji are required")
		}
		return s.reactMessage(input.ChannelID, input.GuildID, input.MessageID, input.Emoji, false)
	case "message.unreact":
		var input struct {
			ChannelID string `json:"channelId"`
			GuildID   string `json:"guildId,omitempty"`
			MessageID string `json:"messageId"`
			Emoji     string `json:"emoji"`
		}
		if err := json.Unmarshal(params, &input); err != nil || input.ChannelID == "" || input.MessageID == "" || strings.TrimSpace(input.Emoji) == "" {
			return nil, errors.New("channelId, messageId, and emoji are required")
		}
		return s.reactMessage(input.ChannelID, input.GuildID, input.MessageID, input.Emoji, true)
	case "pins.list":
		var input struct {
			ChannelID string `json:"channelId"`
		}
		if err := json.Unmarshal(params, &input); err != nil || input.ChannelID == "" {
			return nil, errors.New("channelId is required")
		}
		return s.listPins(input.ChannelID)
	case "message.pin":
		var input struct {
			ChannelID string `json:"channelId"`
			GuildID   string `json:"guildId,omitempty"`
			MessageID string `json:"messageId"`
		}
		if err := json.Unmarshal(params, &input); err != nil || input.ChannelID == "" || input.MessageID == "" {
			return nil, errors.New("channelId and messageId are required")
		}
		return s.setPinMessage(input.ChannelID, input.GuildID, input.MessageID, true)
	case "message.unpin":
		var input struct {
			ChannelID string `json:"channelId"`
			GuildID   string `json:"guildId,omitempty"`
			MessageID string `json:"messageId"`
		}
		if err := json.Unmarshal(params, &input); err != nil || input.ChannelID == "" || input.MessageID == "" {
			return nil, errors.New("channelId and messageId are required")
		}
		return s.setPinMessage(input.ChannelID, input.GuildID, input.MessageID, false)
	case "typing.start":
		var input struct {
			ChannelID string `json:"channelId"`
			GuildID   string `json:"guildId,omitempty"`
		}
		if err := json.Unmarshal(params, &input); err != nil || input.ChannelID == "" {
			return nil, errors.New("channelId is required")
		}
		return s.sendTyping(input.ChannelID, input.GuildID)
	case "channel.ack":
		var input struct {
			ChannelID string `json:"channelId"`
			MessageID string `json:"messageId"`
		}
		if err := json.Unmarshal(params, &input); err != nil || input.ChannelID == "" || input.MessageID == "" {
			return nil, errors.New("channelId and messageId are required")
		}
		return s.ackChannel(input.ChannelID, input.MessageID)
	case "members.list":
		var input struct {
			ChannelID string `json:"channelId"`
			GuildID   string `json:"guildId,omitempty"`
			Query     string `json:"query,omitempty"`
			Limit     int    `json:"limit,omitempty"`
		}
		if err := json.Unmarshal(params, &input); err != nil || (input.ChannelID == "" && input.GuildID == "") {
			return nil, errors.New("channelId or guildId is required")
		}
		return s.listMembers(input.ChannelID, input.GuildID, input.Query, input.Limit)
	case "friends.list":
		return s.listFriends()
	case "dm.open":
		var input struct {
			UserID string `json:"userId"`
		}
		if err := json.Unmarshal(params, &input); err != nil || input.UserID == "" {
			return nil, errors.New("userId is required")
		}
		return s.openDM(input.UserID)
	case "thread.create":
		var input struct {
			ChannelID           string `json:"channelId"`
			GuildID             string `json:"guildId,omitempty"`
			MessageID           string `json:"messageId,omitempty"`
			Name                string `json:"name"`
			AutoArchiveDuration int    `json:"autoArchiveDuration,omitempty"`
		}
		if err := json.Unmarshal(params, &input); err != nil || input.ChannelID == "" || strings.TrimSpace(input.Name) == "" {
			return nil, errors.New("channelId and name are required")
		}
		return s.createThread(input.ChannelID, input.GuildID, input.MessageID, input.Name, input.AutoArchiveDuration)
	case "emojis.list":
		var input struct {
			GuildID string `json:"guildId,omitempty"`
		}
		if trimmed := strings.TrimSpace(string(params)); trimmed != "" && trimmed != "null" {
			if err := json.Unmarshal(params, &input); err != nil {
				return nil, fmt.Errorf("invalid emojis.list parameters: %w", err)
			}
		}
		return s.listGuildEmojis(input.GuildID)
	default:
		return nil, fmt.Errorf("unsupported method %q", method)
	}
}

func (s *sidecar) status() statusResult {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.statusLocked()
}

// statusLocked returns a snapshot while the caller holds s.mu for reading or
// writing. Keeping this separate lets login.start answer idempotently without
// dropping the lock between checking the session and returning its identity.
func (s *sidecar) statusLocked() statusResult {
	result := statusResult{ProtocolVersion: protocolVersion, Connected: s.session != nil, LoginPending: s.loginStop != nil}
	if s.self != nil {
		participant := participantFromUser(s.self, true)
		result.User = &participant
	}
	if result.Connected {
		result.Detail = "Connected directly to Discord on this device."
	} else if result.LoginPending {
		result.Detail = "Waiting for Discord login approval."
	} else if s.connectionErr != "" {
		result.Detail = s.connectionErr
	} else {
		result.Detail = "Connect Discord to enable live messages and replies."
	}
	return result
}

func (s *sidecar) restore() statusResult {
	if s.status().Connected {
		return s.status()
	}
	// Read the generation and the credential together: a logout either
	// precedes both (no credential) or follows both (stale generation).
	s.credMu.Lock()
	s.mu.RLock()
	generation := s.authGeneration
	s.mu.RUnlock()
	token, err := keyring.Get(keyringService, keyringAccount)
	s.credMu.Unlock()
	if err != nil {
		if !errors.Is(err, keyring.ErrNotFound) {
			s.setConnectionError("Could not read the saved Discord credential.")
			s.out.write(event{Event: "connection.error", Data: map[string]string{"message": s.status().Detail}})
		}
		return s.status()
	}
	if err := s.connect(token, generation); err != nil && !errors.Is(err, context.Canceled) {
		s.setConnectionError(err.Error())
		s.out.write(event{Event: "connection.error", Data: map[string]string{"message": err.Error()}})
	}
	return s.status()
}

func (s *sidecar) startLogin() (any, error) {
	s.mu.Lock()
	if s.session != nil {
		status := s.statusLocked()
		s.mu.Unlock()
		return map[string]any{"connected": true, "status": status}, nil
	}
	if s.loginStop != nil {
		s.mu.Unlock()
		return nil, errors.New("a Discord login is already pending")
	}
	ctx, cancel := context.WithTimeout(s.ctx, 3*time.Minute)
	s.authGeneration++
	generation := s.authGeneration
	s.loginStop = cancel
	s.connectionErr = ""
	s.mu.Unlock()

	client, err := newRemoteAuthClient()
	if err != nil {
		cancel()
		s.clearPendingLogin(generation)
		return nil, err
	}
	qr, result, err := client.start(ctx)
	if err != nil {
		cancel()
		s.clearPendingLogin(generation)
		return nil, err
	}

	select {
	case qrURL, ok := <-qr:
		if !ok || qrURL == "" {
			cancel()
			s.clearPendingLogin(generation)
			return nil, errors.New("Discord did not return a login QR code")
		}
		go s.finishLogin(generation, cancel, result)
		return map[string]any{"connected": false, "qrUrl": qrURL, "expiresInSeconds": 180}, nil
	case <-time.After(15 * time.Second):
		cancel()
		s.clearPendingLogin(generation)
		return nil, errors.New("timed out waiting for Discord login QR code")
	case <-s.ctx.Done():
		cancel()
		s.clearPendingLogin(generation)
		return nil, s.ctx.Err()
	}
}

func (s *sidecar) finishLogin(generation uint64, cancel context.CancelFunc, results <-chan remoteAuthResult) {
	result, ok := <-results
	cancel()
	s.clearPendingLogin(generation)
	if !ok || result.err != nil {
		message := "Discord login ended before approval."
		if errors.Is(result.err, context.DeadlineExceeded) {
			message = "QR code expired. Connect again for a new code."
		} else if result.err != nil && !errors.Is(result.err, context.Canceled) {
			message = result.err.Error()
		}
		s.failLogin(generation, message)
		return
	}
	s.credMu.Lock()
	s.mu.RLock()
	current := s.authGeneration == generation
	s.mu.RUnlock()
	var saveErr error
	if current {
		saveErr = keyring.Set(keyringService, keyringAccount, result.user.Token)
	}
	s.credMu.Unlock()
	if !current {
		return
	}
	if err := saveErr; err != nil {
		message := "Could not save the Discord credential in the system credential store."
		s.failLogin(generation, message)
		return
	}
	if err := s.connect(result.user.Token, generation); err != nil {
		s.failLogin(generation, err.Error())
		return
	}
	s.out.write(event{Event: "login.completed", Data: s.status()})
}

func (s *sidecar) failLogin(generation uint64, message string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.authGeneration != generation {
		return
	}
	// Keep the failure event ordered before a newer attempt can replace this state.
	s.connectionErr = message
	s.out.write(event{Event: "login.failed", Data: map[string]string{"message": message}})
}

func (s *sidecar) setConnectionError(message string) {
	s.mu.Lock()
	s.connectionErr = message
	s.mu.Unlock()
}

func (s *sidecar) clearPendingLogin(generation uint64) {
	s.mu.Lock()
	if s.authGeneration == generation {
		s.loginStop = nil
	}
	s.mu.Unlock()
}

func (s *sidecar) connect(token string, generation uint64) error {
	s.connectMu.Lock()
	defer s.connectMu.Unlock()
	if s.status().Connected {
		return nil
	}
	session, err := discordgo.New(token)
	if err != nil {
		return fmt.Errorf("create Discord session: %w", err)
	}
	session.Client = guardWrites(session.Client)
	if err := session.LoadMainPage(s.ctx); err != nil {
		return fmt.Errorf("load Discord client metadata: %w", err)
	}
	s.mu.Lock()
	if s.authGeneration != generation {
		s.mu.Unlock()
		return context.Canceled
	}
	gen := generation
	s.mu.Unlock()
	isCurrentGen := func() bool {
		s.mu.RLock()
		defer s.mu.RUnlock()
		return s.authGeneration == gen
	}
	session.AddHandler(func(_ *discordgo.Session, ready *discordgo.Ready) {
		if !isCurrentGen() {
			return
		}
		s.recordReadyState(ready, gen)
	})
	session.AddHandler(func(_ *discordgo.Session, message *discordgo.MessageCreate) {
		if !isCurrentGen() {
			return
		}
		s.out.write(event{Event: "message.created", Data: s.message(message.Message)})
	})
	session.AddHandler(func(_ *discordgo.Session, message *discordgo.MessageUpdate) {
		if !isCurrentGen() {
			return
		}
		s.out.write(event{Event: "message.updated", Data: s.message(message.Message)})
	})
	session.AddHandler(func(_ *discordgo.Session, message *discordgo.MessageDelete) {
		if !isCurrentGen() {
			return
		}
		s.out.write(event{Event: "message.deleted", Data: map[string]string{"id": message.ID, "channelId": message.ChannelID, "guildId": message.GuildID}})
	})
	session.AddHandler(func(_ *discordgo.Session, reaction *discordgo.MessageReactionAdd) {
		if !isCurrentGen() || reaction == nil || reaction.MessageReaction == nil {
			return
		}
		emitReactionEvent(s, "message.reaction.added", reaction.ChannelID, reaction.MessageID, reaction.GuildID, reaction.UserID, reaction.Emoji)
	})
	session.AddHandler(func(_ *discordgo.Session, reaction *discordgo.MessageReactionRemove) {
		if !isCurrentGen() || reaction == nil || reaction.MessageReaction == nil {
			return
		}
		emitReactionEvent(s, "message.reaction.removed", reaction.ChannelID, reaction.MessageID, reaction.GuildID, reaction.UserID, reaction.Emoji)
	})
	session.AddHandler(func(_ *discordgo.Session, reaction *discordgo.MessageReactionRemoveAll) {
		if !isCurrentGen() || reaction == nil || reaction.MessageReaction == nil {
			return
		}
		s.out.write(event{Event: "message.reactions.cleared", Data: map[string]string{"channelId": reaction.ChannelID, "messageId": reaction.MessageID, "guildId": reaction.GuildID}})
	})
	session.AddHandler(func(_ *discordgo.Session, reaction *discordgo.MessageReactionRemoveEmoji) {
		if !isCurrentGen() || reaction == nil || reaction.MessageReaction == nil {
			return
		}
		wire := wireReactionFromEmoji(&reaction.Emoji, 0, false)
		s.out.write(event{Event: "message.reactions.cleared", Data: map[string]string{"channelId": reaction.ChannelID, "messageId": reaction.MessageID, "guildId": reaction.GuildID, "emoji": wire.Emoji, "customEmojiId": wire.CustomEmojiID}})
	})
	session.AddHandler(func(sess *discordgo.Session, typing *discordgo.TypingStart) {
		if !isCurrentGen() || typing == nil || s.isSelfID(typing.UserID) {
			return
		}
		s.out.write(event{
			Event: "typing.started",
			Data: map[string]any{
				"channelId":   typing.ChannelID,
				"guildId":     typing.GuildID,
				"userId":      typing.UserID,
				"displayName": s.resolveTypingDisplayName(sess, typing),
				"timestamp":   typing.Timestamp,
			},
		})
	})
	session.AddHandler(func(_ *discordgo.Session, ack *discordgo.MessageAck) {
		if !isCurrentGen() || ack == nil || ack.ChannelID == "" {
			return
		}
		if s.recordAck(ack.ChannelID, ack.MessageID, gen) {
			s.out.write(event{Event: "channel.ack", Data: map[string]string{"channelId": ack.ChannelID, "messageId": ack.MessageID}})
		}
	})
	session.AddHandler(func(_ *discordgo.Session, pins *discordgo.ChannelPinsUpdate) {
		if !isCurrentGen() || pins == nil {
			return
		}
		s.out.write(event{Event: "pins.updated", Data: map[string]string{"channelId": pins.ChannelID, "guildId": pins.GuildID}})
	})
	notifyDirectory := func(reason string) {
		if !isCurrentGen() {
			return
		}
		s.out.write(event{Event: "directory.changed", Data: map[string]string{"reason": reason}})
	}
	session.AddHandler(func(_ *discordgo.Session, _ *discordgo.ChannelCreate) { notifyDirectory("channel.create") })
	session.AddHandler(func(_ *discordgo.Session, _ *discordgo.ChannelUpdate) { notifyDirectory("channel.update") })
	session.AddHandler(func(_ *discordgo.Session, _ *discordgo.ChannelDelete) { notifyDirectory("channel.delete") })
	session.AddHandler(func(_ *discordgo.Session, _ *discordgo.ThreadCreate) { notifyDirectory("thread.create") })
	session.AddHandler(func(_ *discordgo.Session, _ *discordgo.ThreadUpdate) { notifyDirectory("thread.update") })
	session.AddHandler(func(_ *discordgo.Session, _ *discordgo.ThreadDelete) { notifyDirectory("thread.delete") })
	session.AddHandler(func(_ *discordgo.Session, _ *discordgo.GuildCreate) { notifyDirectory("guild.create") })
	session.AddHandler(func(_ *discordgo.Session, _ *discordgo.GuildUpdate) { notifyDirectory("guild.update") })
	session.AddHandler(func(_ *discordgo.Session, _ *discordgo.GuildDelete) { notifyDirectory("guild.delete") })
	session.AddHandler(func(_ *discordgo.Session, rel *discordgo.RelationshipAdd) {
		if !isCurrentGen() {
			return
		}
		if rel != nil && rel.Relationship != nil && rel.ID != "" {
			s.mu.Lock()
			if s.authGeneration == gen {
				if s.relationships == nil {
					s.relationships = make(map[string]*discordgo.Relationship)
				}
				s.relationships[rel.ID] = rel.Relationship
			}
			s.mu.Unlock()
		}
	})
	session.AddHandler(func(_ *discordgo.Session, rel *discordgo.RelationshipRemove) {
		if !isCurrentGen() {
			return
		}
		if rel != nil && rel.Relationship != nil && rel.ID != "" {
			s.mu.Lock()
			if s.authGeneration == gen {
				delete(s.relationships, rel.ID)
			}
			s.mu.Unlock()
		}
	})
	if err := session.Open(); err != nil {
		return fmt.Errorf("open Discord gateway: %w", err)
	}
	self, err := session.User("@me")
	if err != nil {
		_ = session.Close()
		return fmt.Errorf("load Discord identity: %w", err)
	}

	s.mu.Lock()
	if s.authGeneration != generation {
		s.mu.Unlock()
		_ = session.Close()
		return context.Canceled
	}
	previous := s.session
	s.session = session
	s.self = self
	s.connectionErr = ""
	s.mu.Unlock()
	if previous != nil {
		_ = previous.Close()
	}
	s.out.write(event{Event: "connection.ready", Data: s.status()})
	return nil
}

func (s *sidecar) closeSession() {
	s.mu.Lock()
	s.authGeneration++
	session := s.session
	s.session = nil
	s.self = nil
	s.readStates = nil
	s.guildOrder = nil
	s.relationships = nil
	s.readyUsers = nil
	if s.loginStop != nil {
		s.loginStop()
		s.loginStop = nil
	}
	s.mu.Unlock()
	if session != nil {
		_ = session.Close()
	}
}

func (s *sidecar) currentSession() (*discordgo.Session, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.session == nil {
		return nil, errors.New("Discord is not connected")
	}
	return s.session, nil
}

func (s *sidecar) listConversations() ([]wireConversation, error) {
	session, err := s.currentSession()
	if err != nil {
		return nil, err
	}
	privateChannels, err := session.UserChannels()
	if err != nil {
		return nil, fmt.Errorf("list Discord direct messages: %w", err)
	}
	seenPrivate := make(map[string]bool, len(privateChannels))
	conversations := make([]wireConversation, 0, len(privateChannels))
	for _, channel := range privateChannels {
		if channel == nil || seenPrivate[channel.ID] {
			continue
		}
		seenPrivate[channel.ID] = true
		conv := conversationFromChannel(channel, "", "", "")
		s.applyReadState(&conv)
		conversations = append(conversations, conv)
	}
	if session.StateEnabled && session.State != nil {
		session.State.RLock()
		for _, channel := range session.State.PrivateChannels {
			if channel == nil || seenPrivate[channel.ID] {
				continue
			}
			seenPrivate[channel.ID] = true
			conv := conversationFromChannel(channel, "", "", "")
			s.applyReadState(&conv)
			conversations = append(conversations, conv)
		}
		session.State.RUnlock()
	}

	var guilds []*discordgo.UserGuild
	afterID := ""
	for page := 0; page < 5; page++ {
		batch, guildErr := session.UserGuilds(200, "", afterID, true)
		if guildErr != nil {
			return nil, fmt.Errorf("list Discord servers: %w", guildErr)
		}
		guilds = append(guilds, batch...)
		if len(batch) < 200 {
			break
		}
		afterID = batch[len(batch)-1].ID
	}
	// Guild channel requests are independent. A small worker bound prevents a
	// large account from making the inbox wait on hundreds of serial round trips.
	sem := make(chan struct{}, 8)
	var group sync.WaitGroup
	var conversationsMu sync.Mutex
	for _, guild := range guilds {
		guildPos := s.guildPositionFor(guild.ID)
		if cached, ok := cachedGuildConversations(session, guild, guildPos, s.applyReadState); ok {
			conversationsMu.Lock()
			conversations = append(conversations, cached...)
			conversationsMu.Unlock()
			continue
		}
		group.Add(1)
		sem <- struct{}{}
		go func(guild *discordgo.UserGuild, guildPos int) {
			defer group.Done()
			defer func() { <-sem }()
			channels, channelErr := session.GuildChannels(guild.ID)
			if channelErr != nil {
				return
			}
			local := buildGuildChannelConversations(
				channels,
				nil,
				guild.ID,
				guild.Name,
				guildIconURL(guild),
				guildPos,
				guild.ApproximateMemberCount,
				s.applyReadState,
			)
			conversationsMu.Lock()
			conversations = append(conversations, local...)
			conversationsMu.Unlock()
		}(guild, guildPos)
	}
	group.Wait()
	sort.SliceStable(conversations, func(i, j int) bool {
		a, b := conversations[i], conversations[j]
		aDM := a.GuildID == ""
		bDM := b.GuildID == ""
		if aDM != bDM {
			return aDM
		}
		if aDM && bDM {
			if a.LastMessageID != b.LastMessageID {
				return compareSnowflakes(a.LastMessageID, b.LastMessageID) > 0
			}
			return strings.ToLower(a.Title) < strings.ToLower(b.Title)
		}
		if a.GuildID != b.GuildID {
			if a.GuildPosition != b.GuildPosition && (a.GuildPosition > 0 || b.GuildPosition > 0) {
				if a.GuildPosition == 0 {
					return false
				}
				if b.GuildPosition == 0 {
					return true
				}
				return a.GuildPosition < b.GuildPosition
			}
			return strings.ToLower(a.GuildName) < strings.ToLower(b.GuildName)
		}
		aHasCat := a.CategoryID != ""
		bHasCat := b.CategoryID != ""
		if aHasCat != bHasCat {
			return !aHasCat
		}
		if a.CategoryPosition != b.CategoryPosition {
			return a.CategoryPosition < b.CategoryPosition
		}
		if a.CategoryName != b.CategoryName {
			return strings.ToLower(a.CategoryName) < strings.ToLower(b.CategoryName)
		}
		return a.Position < b.Position
	})
	return conversations, nil
}

func cachedGuildConversations(session *discordgo.Session, guild *discordgo.UserGuild, guildPos int, applyState func(*wireConversation)) ([]wireConversation, bool) {
	if !session.StateEnabled || session.State == nil {
		return nil, false
	}
	// READY and subsequent gateway events already maintain this directory.
	// Convert under the state lock so channel updates cannot race our snapshot.
	session.State.RLock()
	defer session.State.RUnlock()
	for _, cached := range session.State.Guilds {
		if cached.ID != guild.ID {
			continue
		}
		if cached.Unavailable || cached.Channels == nil {
			return nil, false
		}
		memberCount := cached.MemberCount
		if memberCount == 0 {
			memberCount = len(cached.Members)
		}
		rows := buildGuildChannelConversations(
			cached.Channels,
			cached.Threads,
			guild.ID,
			guild.Name,
			guildIconURL(guild),
			guildPos,
			memberCount,
			applyState,
		)
		return rows, true
	}
	return nil, false
}

func (s *sidecar) listMessages(channelID string, limit int, beforeID string) ([]wireMessage, error) {
	session, err := s.currentSession()
	if err != nil {
		return nil, err
	}
	if limit <= 0 {
		limit = 50
	} else if limit > 100 {
		limit = 100
	}
	messages, err := session.ChannelMessages(channelID, limit, beforeID, "", "")
	if err != nil {
		return nil, fmt.Errorf("list Discord messages: %w", err)
	}
	result := make([]wireMessage, 0, len(messages))
	for index := len(messages) - 1; index >= 0; index-- {
		result = append(result, s.message(messages[index]))
	}
	return result, nil
}

func (s *sidecar) sendMessage(channelID, guildID, content, replyToID, nonce string, paths []string) (wireMessage, error) {
	s.sendMu.Lock()
	defer s.sendMu.Unlock()
	session, err := s.currentSession()
	if err != nil {
		return wireMessage{}, err
	}
	if receipt, ok := s.receipts[nonce]; ok {
		message, fetchErr := session.ChannelMessage(receipt.ChannelID, receipt.MessageID)
		if fetchErr == nil {
			return s.message(message), nil
		}
		return wireMessage{}, fmt.Errorf("verify previous Discord send receipt: %w", fetchErr)
	}
	// The send intent is the only way a request may write to Discord; see
	// write_guard.go. Read paths never carry it.
	intent := withSendIntent(s.ctx)
	options := []discordgo.RequestOption{sendReferer(session, channelID, guildID), discordgo.WithContext(intent)}
	attachments, err := uploadAttachments(intent, session, channelID, paths, options)
	if err != nil {
		return wireMessage{}, err
	}
	payload := &discordgo.MessageSend{Content: content, Nonce: discordTransportNonce(nonce), Attachments: attachments}
	if replyToID != "" {
		keepIfMissing := false
		payload.Reference = &discordgo.MessageReference{MessageID: replyToID, ChannelID: channelID, GuildID: guildID, FailIfNotExists: &keepIfMissing}
	}
	message, err := session.ChannelMessageSendComplex(channelID, payload, options...)
	if err != nil {
		return wireMessage{}, fmt.Errorf("send Discord message: %w", err)
	}
	if len(s.receipts) >= 1024 {
		for key := range s.receipts {
			delete(s.receipts, key)
			break
		}
	}
	s.receipts[nonce] = sendReceipt{ChannelID: message.ChannelID, MessageID: message.ID}
	if err := s.saveReceipts(); err != nil {
		s.out.write(event{Event: "receipt.persistence_failed", Data: map[string]string{"message": "The delivery receipt could not be saved across restarts."}})
	}
	return s.message(message), nil
}

// sendReferer makes the request look like it came from the conversation's own
// page in the web client. Threads live under their parent channel's URL. The
// lookup prefers the gateway cache and is best-effort: an unknown channel
// falls back to the plain channel page.
func sendReferer(session *discordgo.Session, channelID, guildID string) discordgo.RequestOption {
	var channel *discordgo.Channel
	if session.State != nil {
		channel, _ = session.State.Channel(channelID)
	}
	if channel == nil {
		channel, _ = session.Channel(channelID)
	}
	if channel != nil {
		if guildID == "" {
			guildID = channel.GuildID
		}
		if channel.IsThread() && channel.ParentID != "" && guildID != "" {
			return discordgo.WithThreadReferer(guildID, channel.ParentID, channelID)
		}
	}
	return discordgo.WithChannelReferer(guildID, channelID)
}

// Discord limits a message nonce to 25 characters, while Ditto action IDs are
// UUIDs (and may be up to 128 characters). Keep the original action ID as the
// durable local receipt key, but use a deterministic compact value on the wire
// so retrying the same action produces the same Discord nonce.
func discordTransportNonce(actionID string) string {
	if len(actionID) <= 25 {
		return actionID
	}
	digest := sha256.Sum256([]byte(actionID))
	return fmt.Sprintf("%x", digest[:12])
}

// Local limits applied before any upload so a bad selection fails without
// network traffic.
const (
	maxAttachmentCount = 10
	maxAttachmentBytes = 25 << 20
	maxUploadBytes     = 100 << 20
)

type pendingUpload struct {
	name        string
	contentType string
	data        []byte
}

// uploadAttachments uses the web client's three-step flow: ask Discord for
// upload slots, PUT each file to its slot, then reference the uploaded
// objects from the message body instead of sending multipart file parts.
func uploadAttachments(ctx context.Context, session *discordgo.Session, channelID string, paths []string, options []discordgo.RequestOption) ([]*discordgo.MessageAttachment, error) {
	if len(paths) == 0 {
		return nil, nil
	}
	if len(paths) > maxAttachmentCount {
		return nil, fmt.Errorf("Discord messages support at most %d attachments", maxAttachmentCount)
	}
	uploads := make([]pendingUpload, 0, len(paths))
	total := 0
	for _, path := range paths {
		name := filepath.Base(path)
		data, err := os.ReadFile(path)
		if err != nil {
			return nil, fmt.Errorf("open attachment %q: %w", name, err)
		}
		if len(data) > maxAttachmentBytes {
			return nil, fmt.Errorf("attachment %q exceeds the 25 MB local safety limit", name)
		}
		total += len(data)
		if total > maxUploadBytes {
			return nil, errors.New("attachments exceed the 100 MB local safety limit")
		}
		uploads = append(uploads, pendingUpload{name: name, contentType: mime.TypeByExtension(filepath.Ext(name)), data: data})
	}

	request := &discordgo.ReqPrepareAttachments{Files: make([]*discordgo.FilePrepare, len(uploads))}
	notClip := false
	for index, upload := range uploads {
		request.Files[index] = &discordgo.FilePrepare{ID: strconv.Itoa(index), Name: upload.name, Size: len(upload.data), IsClip: &notClip, OriginalContentType: upload.contentType}
	}
	slots, err := session.ChannelAttachmentCreate(channelID, request, options...)
	if err != nil {
		return nil, fmt.Errorf("prepare Discord attachments: %w", err)
	}
	if slots == nil || len(slots.Attachments) != len(uploads) {
		return nil, errors.New("Discord returned an incomplete attachment upload plan")
	}

	attachments := make([]*discordgo.MessageAttachment, len(uploads))
	for index, upload := range uploads {
		slot := slots.Attachments[index]
		if err := putAttachment(ctx, session.Client, slot.UploadURL, upload.data); err != nil {
			return nil, fmt.Errorf("upload Discord attachment %q: %w", upload.name, err)
		}
		attachments[index] = &discordgo.MessageAttachment{ID: strconv.Itoa(index), Filename: upload.name, UploadedFilename: slot.UploadFilename, OriginalContentType: upload.contentType}
	}
	return attachments, nil
}

// putAttachment stores bytes in Discord's upload bucket. The slot URL is
// pre-signed, so it carries no Discord authorization.
func putAttachment(ctx context.Context, client *http.Client, url string, data []byte) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, url, bytes.NewReader(data))
	if err != nil {
		return err
	}
	for name, value := range discordgo.DroidBaseHeaders {
		req.Header.Set(name, value)
	}
	req.Header.Set("Content-Type", "application/octet-stream")
	req.Header.Set("Referer", "https://discord.com/")
	req.Header.Set("Sec-Fetch-Dest", "empty")
	req.Header.Set("Sec-Fetch-Mode", "cors")
	req.Header.Set("Sec-Fetch-Site", "cross-site")
	if client == nil {
		client = http.DefaultClient
	}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	_ = resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		return fmt.Errorf("upload returned HTTP %d", resp.StatusCode)
	}
	return nil
}

func (s *sidecar) loadReceipts() {
	if s.receiptPath == "" {
		return
	}
	data, err := os.ReadFile(s.receiptPath)
	if err != nil {
		return
	}
	s.sendMu.Lock()
	defer s.sendMu.Unlock()
	_ = json.Unmarshal(data, &s.receipts)
}

func (s *sidecar) saveReceipts() error {
	if s.receiptPath == "" {
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(s.receiptPath), 0o700); err != nil {
		return err
	}
	data, err := json.Marshal(s.receipts)
	if err != nil {
		return err
	}
	temporary := s.receiptPath + ".tmp"
	if err := os.WriteFile(temporary, data, 0o600); err != nil {
		return err
	}
	return os.Rename(temporary, s.receiptPath)
}

func (s *sidecar) message(message *discordgo.Message) wireMessage {
	if message == nil {
		return wireMessage{}
	}
	s.mu.RLock()
	selfID := ""
	if s.self != nil {
		selfID = s.self.ID
	}
	s.mu.RUnlock()
	isSelfUser := func(user *discordgo.User) bool {
		return user != nil && selfID != "" && user.ID == selfID
	}
	attachments := make([]wireAttachment, 0, len(message.Attachments))
	for _, attachment := range message.Attachments {
		attachments = append(attachments, wireAttachment{ID: attachment.ID, Filename: attachment.Filename, ContentType: attachment.ContentType, Size: attachment.Size, URL: attachment.URL, ProxyURL: attachment.ProxyURL})
	}
	reactions := make([]wireReaction, 0, len(message.Reactions))
	for _, reaction := range message.Reactions {
		if reaction == nil || reaction.Count <= 0 {
			continue
		}
		reactions = append(reactions, wireReactionFromEmoji(reaction.Emoji, reaction.Count, reaction.Me))
	}
	mentions := make([]wireParticipant, 0, len(message.Mentions))
	for _, mentioned := range message.Mentions {
		if mentioned == nil {
			continue
		}
		mentions = append(mentions, participantFromUser(mentioned, isSelfUser(mentioned)))
	}
	result := wireMessage{
		ID:          message.ID,
		ChannelID:   message.ChannelID,
		GuildID:     message.GuildID,
		Content:     message.Content,
		Timestamp:   safeTimestamp(message.Timestamp),
		Author:      participantFromUser(message.Author, isSelfUser(message.Author)),
		Attachments: attachments,
		Reactions:   reactions,
		Embeds:      embedsFromMessage(message.Embeds),
		Mentions:    mentions,
		Pinned:      message.Pinned,
		Nonce:       string(message.Nonce),
	}
	if message.EditedTimestamp != nil {
		result.EditedAt = safeTimestamp(*message.EditedTimestamp)
	}
	if message.MessageReference != nil {
		result.ReplyToID = message.MessageReference.MessageID
	}
	if message.ReferencedMessage != nil {
		if message.ReferencedMessage.Author != nil {
			result.ReplyToAuthor = participantFromUser(message.ReferencedMessage.Author, isSelfUser(message.ReferencedMessage.Author)).DisplayName
		}
		result.ReplyToContent = message.ReferencedMessage.Content
	}
	if message.Thread != nil {
		result.ThreadID = message.Thread.ID
		result.ThreadName = message.Thread.Name
	}
	return result
}

func (s *sidecar) isSelf(user *discordgo.User) bool {
	return user != nil && s.isSelfID(user.ID)
}

func participantFromUser(user *discordgo.User, self bool) wireParticipant {
	if user == nil {
		return wireParticipant{DisplayName: "Unknown"}
	}
	displayName := user.GlobalName
	if displayName == "" {
		displayName = user.Username
	}
	return wireParticipant{ID: user.ID, DisplayName: displayName, Handle: user.Username, AvatarURL: user.AvatarURL("128"), IsSelf: self, IsBot: user.Bot}
}

func conversationFromChannel(channel *discordgo.Channel, guildID, guildName, guildAvatar string) wireConversation {
	kind := "channel"
	title := channel.Name
	participants := make([]wireParticipant, 0, len(channel.Recipients))
	if channel.Type == discordgo.ChannelTypeDM || channel.Type == discordgo.ChannelTypeGroupDM {
		if channel.Type == discordgo.ChannelTypeDM {
			kind = "direct"
		} else {
			kind = "group"
		}
		for _, recipient := range channel.Recipients {
			participants = append(participants, participantFromUser(recipient, false))
		}
		if title == "" {
			names := make([]string, 0, len(participants))
			for _, participant := range participants {
				names = append(names, participant.DisplayName)
			}
			title = strings.Join(names, ", ")
		}
	} else if channel.IsThread() {
		kind = "thread"
	} else if channel.Type == discordgo.ChannelTypeGuildNews {
		kind = "announcement"
	}
	return wireConversation{
		ID:               channel.ID,
		Title:            title,
		Kind:             kind,
		Topic:            channel.Topic,
		AvatarURL:        channelAvatarURL(channel),
		GuildID:          guildID,
		GuildName:        guildName,
		GuildAvatarURL:   guildAvatar,
		ParentID:         channel.ParentID,
		Position:         channel.Position,
		LastMessageID:    channel.LastMessageID,
		LatestMessageAt:  snowflakeTimestamp(channel.LastMessageID),
		NSFW:             channel.NSFW,
		RateLimitPerUser: channel.RateLimitPerUser,
		Participants:     participants,
	}
}

func snowflakeTimestamp(id string) string {
	if id == "" {
		return ""
	}
	value, err := discordgo.SnowflakeTimestamp(id)
	if err != nil {
		return ""
	}
	return value.UTC().Format(time.RFC3339Nano)
}

func guildIconURL(guild *discordgo.UserGuild) string {
	if guild == nil || guild.Icon == "" {
		return ""
	}
	endpoint := discordgo.EndpointGuildIcon(guild.ID, guild.Icon)
	if strings.HasPrefix(guild.Icon, "a_") {
		endpoint = discordgo.EndpointGuildIconAnimated(guild.ID, guild.Icon)
	}
	separator := "?"
	if strings.Contains(endpoint, "?") {
		separator = "&"
	}
	return endpoint + separator + "size=128"
}

func errorCode(err error) string {
	var apiError *discordgo.RESTError
	if errors.As(err, &apiError) && apiError.Response != nil {
		switch apiError.Response.StatusCode {
		case http.StatusForbidden:
			return "permission_denied"
		case http.StatusNotFound:
			return "not_found"
		case http.StatusUnauthorized:
			return "authentication_failed"
		case http.StatusBadRequest:
			return "invalid_request"
		}
	}
	message := err.Error()
	switch {
	case strings.Contains(message, "not connected"):
		return "not_connected"
	case strings.Contains(message, "required"):
		return "invalid_request"
	case strings.Contains(message, "login"):
		return "login_failed"
	default:
		return "transport_failed"
	}
}
