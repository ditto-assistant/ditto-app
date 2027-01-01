package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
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
)

const (
	protocolVersion = 2
	keyringService  = "ai.heyditto.discord"
	keyringAccount  = "default"
)

var (
	errAccountRequired = errors.New("multiple Discord accounts are connected; specify accountId explicitly")
	errAccountNotFound = errors.New("requested Discord account is not connected")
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
	Event     string `json:"event"`
	AccountID string `json:"accountId,omitempty"`
	Data      any    `json:"data,omitempty"`
}

type output struct {
	mu      sync.Mutex
	encoder *json.Encoder
}

func (o *output) write(value any) {
	if o == nil || o.encoder == nil {
		return
	}
	o.mu.Lock()
	defer o.mu.Unlock()
	_ = o.encoder.Encode(value)
}

type discordAccount struct {
	id             string
	session        *discordgo.Session
	self           *discordgo.User
	token          string // never marshaled or logged
	authGeneration uint64
	readStates     map[string]readStateEntry
	guildOrder     map[string]int
	relationships  map[string]*discordgo.Relationship
	readyUsers     map[string]*discordgo.User
	readyCh        chan struct{}
	readyOnce      sync.Once
	readyReceived  bool
	legacy         bool
}

func (a *discordAccount) finishReadyWait() {
	if a == nil || a.readyCh == nil {
		return
	}
	a.readyOnce.Do(func() { close(a.readyCh) })
}

func (a *discordAccount) markReady() {
	if a == nil {
		return
	}
	a.readyReceived = true
	a.finishReadyWait()
}

func (a *discordAccount) accountID() string {
	if a == nil {
		return ""
	}
	if a.id != "" {
		return a.id
	}
	if a.self != nil {
		return a.self.ID
	}
	return ""
}

type sidecar struct {
	ctx       context.Context
	out       *output
	mu        sync.RWMutex
	restoreMu sync.Mutex
	connectMu sync.Mutex
	// credMu orders vault/keyring reads and writes with logout, so a restore or a
	// finishing login can never resurrect a credential logout just removed.
	credMu sync.Mutex
	vault  *sessionVault
	// accounts holds all simultaneously connected Discord sessions keyed by user ID.
	accounts map[string]*discordAccount
	// Legacy single-account fields kept for backward-compatible direct struct
	// setup in unit tests when accounts is empty.
	session        *discordgo.Session
	self           *discordgo.User
	legacyToken    string
	loginEmitMu    sync.Mutex
	loginStop      context.CancelFunc
	loginDetail    string
	pendingCaptcha *pendingCaptchaChallenge
	connectionErr  string
	rateLimits     rateLimitTracker
	// loginBlockedUntil pauses new QR sign-ins after Discord blocks one.
	loginBlockedUntil time.Time
	authGeneration    uint64
	// channelSends holds one *sync.Mutex per channel, see lockChannelSends.
	channelSends sync.Map
	// receiptMu guards receipts and their file. Never hold it over a request.
	receiptMu     sync.Mutex
	receipts      map[string]sendReceipt
	nonceMu       sync.RWMutex
	nonceToKey    map[string]string
	nonceOrder    []string
	receiptPath   string
	readStates    map[string]readStateEntry
	guildOrder    map[string]int
	relationships map[string]*discordgo.Relationship
	readyUsers    map[string]*discordgo.User
	// Test seams (nil in production).
	remoteAuthFactory func() (*remoteAuthClient, error)
	sessionOpener     func(token string) (*discordgo.Session, *discordgo.User, error)
}

type pendingCaptchaReply struct {
	solution  discordCaptchaSolution
	cancelled bool
	reason    string
}

type pendingCaptchaChallenge struct {
	id         string
	generation uint64
	rqtoken    string
	sessionID  string
	replyCh    chan pendingCaptchaReply
}

type sendReceipt struct {
	AccountID string `json:"accountId,omitempty"`
	ChannelID string `json:"channelId"`
	MessageID string `json:"messageId"`
}

type accountStatus struct {
	AccountID string          `json:"accountId"`
	Connected bool            `json:"connected"`
	User      wireParticipant `json:"user"`
	Detail    string          `json:"detail,omitempty"`
}

type statusResult struct {
	ProtocolVersion  int              `json:"protocolVersion"`
	Connected        bool             `json:"connected"`
	LoginPending     bool             `json:"loginPending"`
	User             *wireParticipant `json:"user,omitempty"`
	Accounts         []accountStatus  `json:"accounts"`
	Detail           string           `json:"detail"`
	RateLimitWarning string           `json:"rateLimitWarning,omitempty"`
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
	AccountID         string            `json:"accountId,omitempty"`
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
	ID           string  `json:"id"`
	Filename     string  `json:"filename,omitempty"`
	ContentType  string  `json:"contentType,omitempty"`
	Size         int     `json:"size,omitempty"`
	URL          string  `json:"url,omitempty"`
	ProxyURL     string  `json:"proxyUrl,omitempty"`
	Width        int     `json:"width,omitempty"`
	Height       int     `json:"height,omitempty"`
	Description  string  `json:"description,omitempty"`
	DurationSecs float64 `json:"durationSecs,omitempty"`
	Flags        uint32  `json:"flags,omitempty"`
}

type wireSticker struct {
	ID         string `json:"id"`
	Name       string `json:"name,omitempty"`
	FormatType int    `json:"formatType,omitempty"`
	URL        string `json:"url,omitempty"`
}

type sendAttachmentInput struct {
	Path        string `json:"path"`
	Filename    string `json:"filename,omitempty"`
	ContentType string `json:"contentType,omitempty"`
}

type wireMessage struct {
	ID             string            `json:"id"`
	AccountID      string            `json:"accountId,omitempty"`
	ChannelID      string            `json:"channelId"`
	GuildID        string            `json:"guildId,omitempty"`
	Content        string            `json:"content"`
	Timestamp      string            `json:"timestamp"`
	EditedAt       string            `json:"editedAt,omitempty"`
	Author         wireParticipant   `json:"author"`
	Attachments    []wireAttachment  `json:"attachments"`
	Stickers       []wireSticker     `json:"stickers,omitempty"`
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
	stateDir := flag.String("state-dir", "", "local directory for encrypted sessions and delivery receipts")
	flag.Parse()
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	out := &output{encoder: json.NewEncoder(os.Stdout)}
	app := &sidecar{
		ctx:      ctx,
		out:      out,
		accounts: make(map[string]*discordAccount),
		receipts: make(map[string]sendReceipt),
		vault:    newSessionVault(*stateDir, nil),
	}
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
	app.closeAllSessions()
}

func (s *sidecar) emit(e event) {
	if s.out != nil {
		s.out.write(e)
	}
}

func (s *sidecar) sessionVault() *sessionVault {
	if s.vault == nil {
		s.vault = newSessionVault("", nil)
	}
	return s.vault
}

func (s *sidecar) handle(req request) {
	result, err := s.dispatch(req.Method, req.Params)
	if err != nil {
		s.out.write(response{ID: req.ID, Error: &protocolError{Code: errorCode(err), Message: err.Error()}})
		return
	}
	s.out.write(response{ID: req.ID, Result: result})
}

func decodeOptionalParams(params json.RawMessage, target any) error {
	trimmed := strings.TrimSpace(string(params))
	if trimmed == "" || trimmed == "null" {
		return nil
	}
	return json.Unmarshal(params, target)
}

func (s *sidecar) dispatch(method string, params json.RawMessage) (any, error) {
	switch method {
	case "status":
		return s.status(), nil
	case "accounts.list":
		return s.listAccounts(), nil
	case "connection.restore":
		return s.restoreWithEvent(false), nil
	case "login.start":
		var input struct {
			AddAccount bool `json:"addAccount,omitempty"`
		}
		if err := decodeOptionalParams(params, &input); err != nil {
			return nil, fmt.Errorf("invalid login.start parameters: %w", err)
		}
		return s.startLogin(input.AddAccount)
	case "login.cancel":
		s.loginEmitMu.Lock()
		s.mu.Lock()
		s.authGeneration++
		if s.loginStop != nil {
			s.loginStop()
			s.loginStop = nil
		}
		s.cancelPendingCaptchaLocked("cancelled")
		s.loginDetail = ""
		s.mu.Unlock()
		s.loginEmitMu.Unlock()
		return map[string]bool{"cancelled": true}, nil
	case "login.captcha.submit":
		var input struct {
			ChallengeID string `json:"challengeId"`
			CaptchaKey  string `json:"captchaKey,omitempty"`
			RQToken     string `json:"rqtoken,omitempty"`
			SessionID   string `json:"sessionId,omitempty"`
			Cancelled   bool   `json:"cancelled,omitempty"`
			Reason      string `json:"reason,omitempty"`
		}
		if err := json.Unmarshal(params, &input); err != nil || strings.TrimSpace(input.ChallengeID) == "" {
			return nil, invalidRequest("challengeId is required")
		}
		return s.submitLoginCaptcha(
			strings.TrimSpace(input.ChallengeID),
			strings.TrimSpace(input.CaptchaKey),
			strings.TrimSpace(input.RQToken),
			strings.TrimSpace(input.SessionID),
			input.Cancelled,
			strings.TrimSpace(input.Reason),
		)
	case "logout":
		var input struct {
			AccountID string `json:"accountId,omitempty"`
			All       bool   `json:"all,omitempty"`
		}
		if err := decodeOptionalParams(params, &input); err != nil {
			return nil, fmt.Errorf("invalid logout parameters: %w", err)
		}
		return s.logout(strings.TrimSpace(input.AccountID), input.All)
	case "conversations.list":
		var input struct {
			AccountID string `json:"accountId,omitempty"`
		}
		if err := decodeOptionalParams(params, &input); err != nil {
			return nil, fmt.Errorf("invalid conversations.list parameters: %w", err)
		}
		return s.listConversationsForAccount(strings.TrimSpace(input.AccountID))
	case "messages.list":
		var input struct {
			AccountID string `json:"accountId,omitempty"`
			ChannelID string `json:"channelId"`
			Limit     int    `json:"limit"`
			BeforeID  string `json:"beforeId,omitempty"`
		}
		if err := json.Unmarshal(params, &input); err != nil || input.ChannelID == "" {
			return nil, invalidRequest("channelId is required")
		}
		return s.listMessagesForAccount(strings.TrimSpace(input.AccountID), input.ChannelID, input.Limit, input.BeforeID)
	case "message.receipt":
		var input struct {
			AccountID string `json:"accountId,omitempty"`
			ChannelID string `json:"channelId"`
			Key       string `json:"idempotencyKey"`
		}
		if err := json.Unmarshal(params, &input); err != nil {
			return nil, err
		}
		return s.readSendReceiptForAccount(strings.TrimSpace(input.AccountID), input.ChannelID, input.Key)
	case "message.send":
		var input struct {
			AccountID       string                `json:"accountId,omitempty"`
			ChannelID       string                `json:"channelId"`
			GuildID         string                `json:"guildId,omitempty"`
			Content         string                `json:"content"`
			ReplyToID       string                `json:"replyToId,omitempty"`
			AttachmentPaths []string              `json:"attachmentPaths,omitempty"`
			Attachments     []sendAttachmentInput `json:"attachments,omitempty"`
			IdempotencyKey  string                `json:"idempotencyKey"`
		}
		if err := json.Unmarshal(params, &input); err != nil || input.ChannelID == "" || input.IdempotencyKey == "" {
			return nil, invalidRequest("channelId and idempotencyKey are required")
		}
		uploads := input.Attachments
		if len(uploads) == 0 && len(input.AttachmentPaths) > 0 {
			uploads = make([]sendAttachmentInput, len(input.AttachmentPaths))
			for idx, p := range input.AttachmentPaths {
				uploads[idx] = sendAttachmentInput{Path: p}
			}
		}
		if strings.TrimSpace(input.Content) == "" && len(uploads) == 0 {
			return nil, invalidRequest("message content or an attachment is required")
		}
		return s.sendMessageWithAttachmentsForAccount(strings.TrimSpace(input.AccountID), input.ChannelID, input.GuildID, input.Content, input.ReplyToID, input.IdempotencyKey, uploads)
	case "attachments.refresh":
		var input struct {
			AccountID string   `json:"accountId,omitempty"`
			URLs      []string `json:"urls"`
			ChannelID string   `json:"channelId,omitempty"`
			MessageID string   `json:"messageId,omitempty"`
		}
		if err := json.Unmarshal(params, &input); err != nil || len(input.URLs) == 0 {
			return nil, invalidRequest("urls is required")
		}
		return s.refreshAttachmentURLs(strings.TrimSpace(input.AccountID), input.URLs, strings.TrimSpace(input.ChannelID), strings.TrimSpace(input.MessageID))
	case "message.edit":
		var input struct {
			AccountID string `json:"accountId,omitempty"`
			ChannelID string `json:"channelId"`
			GuildID   string `json:"guildId,omitempty"`
			MessageID string `json:"messageId"`
			Content   string `json:"content"`
		}
		if err := json.Unmarshal(params, &input); err != nil || input.ChannelID == "" || input.MessageID == "" || strings.TrimSpace(input.Content) == "" {
			return nil, invalidRequest("channelId, messageId, and content are required")
		}
		return s.editMessage(strings.TrimSpace(input.AccountID), input.ChannelID, input.GuildID, input.MessageID, input.Content)
	case "message.delete":
		var input struct {
			AccountID string `json:"accountId,omitempty"`
			ChannelID string `json:"channelId"`
			GuildID   string `json:"guildId,omitempty"`
			MessageID string `json:"messageId"`
		}
		if err := json.Unmarshal(params, &input); err != nil || input.ChannelID == "" || input.MessageID == "" {
			return nil, invalidRequest("channelId and messageId are required")
		}
		return s.deleteMessage(strings.TrimSpace(input.AccountID), input.ChannelID, input.GuildID, input.MessageID)
	case "message.react":
		var input struct {
			AccountID string `json:"accountId,omitempty"`
			ChannelID string `json:"channelId"`
			GuildID   string `json:"guildId,omitempty"`
			MessageID string `json:"messageId"`
			Emoji     string `json:"emoji"`
		}
		if err := json.Unmarshal(params, &input); err != nil || input.ChannelID == "" || input.MessageID == "" || strings.TrimSpace(input.Emoji) == "" {
			return nil, invalidRequest("channelId, messageId, and emoji are required")
		}
		return s.reactMessage(strings.TrimSpace(input.AccountID), input.ChannelID, input.GuildID, input.MessageID, input.Emoji, false)
	case "message.unreact":
		var input struct {
			AccountID string `json:"accountId,omitempty"`
			ChannelID string `json:"channelId"`
			GuildID   string `json:"guildId,omitempty"`
			MessageID string `json:"messageId"`
			Emoji     string `json:"emoji"`
		}
		if err := json.Unmarshal(params, &input); err != nil || input.ChannelID == "" || input.MessageID == "" || strings.TrimSpace(input.Emoji) == "" {
			return nil, invalidRequest("channelId, messageId, and emoji are required")
		}
		return s.reactMessage(strings.TrimSpace(input.AccountID), input.ChannelID, input.GuildID, input.MessageID, input.Emoji, true)
	case "pins.list":
		var input struct {
			AccountID string `json:"accountId,omitempty"`
			ChannelID string `json:"channelId"`
		}
		if err := json.Unmarshal(params, &input); err != nil || input.ChannelID == "" {
			return nil, invalidRequest("channelId is required")
		}
		return s.listPins(strings.TrimSpace(input.AccountID), input.ChannelID)
	case "message.pin":
		var input struct {
			AccountID string `json:"accountId,omitempty"`
			ChannelID string `json:"channelId"`
			GuildID   string `json:"guildId,omitempty"`
			MessageID string `json:"messageId"`
		}
		if err := json.Unmarshal(params, &input); err != nil || input.ChannelID == "" || input.MessageID == "" {
			return nil, invalidRequest("channelId and messageId are required")
		}
		return s.setPinMessage(strings.TrimSpace(input.AccountID), input.ChannelID, input.GuildID, input.MessageID, true)
	case "message.unpin":
		var input struct {
			AccountID string `json:"accountId,omitempty"`
			ChannelID string `json:"channelId"`
			GuildID   string `json:"guildId,omitempty"`
			MessageID string `json:"messageId"`
		}
		if err := json.Unmarshal(params, &input); err != nil || input.ChannelID == "" || input.MessageID == "" {
			return nil, invalidRequest("channelId and messageId are required")
		}
		return s.setPinMessage(strings.TrimSpace(input.AccountID), input.ChannelID, input.GuildID, input.MessageID, false)
	case "typing.start":
		var input struct {
			AccountID string `json:"accountId,omitempty"`
			ChannelID string `json:"channelId"`
			GuildID   string `json:"guildId,omitempty"`
		}
		if err := json.Unmarshal(params, &input); err != nil || input.ChannelID == "" {
			return nil, invalidRequest("channelId is required")
		}
		return s.sendTyping(strings.TrimSpace(input.AccountID), input.ChannelID, input.GuildID)
	case "channel.ack":
		var input struct {
			AccountID string `json:"accountId,omitempty"`
			ChannelID string `json:"channelId"`
			MessageID string `json:"messageId"`
		}
		if err := json.Unmarshal(params, &input); err != nil || input.ChannelID == "" || input.MessageID == "" {
			return nil, invalidRequest("channelId and messageId are required")
		}
		return s.ackChannel(strings.TrimSpace(input.AccountID), input.ChannelID, input.MessageID)
	case "members.list":
		var input struct {
			AccountID string `json:"accountId,omitempty"`
			ChannelID string `json:"channelId"`
			GuildID   string `json:"guildId,omitempty"`
			Query     string `json:"query,omitempty"`
			Limit     int    `json:"limit,omitempty"`
		}
		if err := json.Unmarshal(params, &input); err != nil || (input.ChannelID == "" && input.GuildID == "") {
			return nil, invalidRequest("channelId or guildId is required")
		}
		return s.listMembers(strings.TrimSpace(input.AccountID), input.ChannelID, input.GuildID, input.Query, input.Limit)
	case "friends.list":
		var input struct {
			AccountID string `json:"accountId,omitempty"`
		}
		if err := decodeOptionalParams(params, &input); err != nil {
			return nil, fmt.Errorf("invalid friends.list parameters: %w", err)
		}
		return s.listFriends(strings.TrimSpace(input.AccountID))
	case "dm.open":
		var input struct {
			AccountID string `json:"accountId,omitempty"`
			UserID    string `json:"userId"`
		}
		if err := json.Unmarshal(params, &input); err != nil || input.UserID == "" {
			return nil, invalidRequest("userId is required")
		}
		return s.openDM(strings.TrimSpace(input.AccountID), input.UserID)
	case "thread.create":
		var input struct {
			AccountID           string `json:"accountId,omitempty"`
			ChannelID           string `json:"channelId"`
			GuildID             string `json:"guildId,omitempty"`
			MessageID           string `json:"messageId,omitempty"`
			Name                string `json:"name"`
			AutoArchiveDuration int    `json:"autoArchiveDuration,omitempty"`
		}
		if err := json.Unmarshal(params, &input); err != nil || input.ChannelID == "" || strings.TrimSpace(input.Name) == "" {
			return nil, invalidRequest("channelId and name are required")
		}
		return s.createThread(strings.TrimSpace(input.AccountID), input.ChannelID, input.GuildID, input.MessageID, input.Name, input.AutoArchiveDuration)
	case "emojis.list":
		var input struct {
			AccountID string `json:"accountId,omitempty"`
			GuildID   string `json:"guildId,omitempty"`
		}
		if err := decodeOptionalParams(params, &input); err != nil {
			return nil, fmt.Errorf("invalid emojis.list parameters: %w", err)
		}
		return s.listGuildEmojis(strings.TrimSpace(input.AccountID), input.GuildID)
	default:
		return nil, fmt.Errorf("unsupported method %q", method)
	}
}

func (s *sidecar) listAccounts() []accountStatus {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.accountsLocked()
}

func (s *sidecar) accountsLocked() []accountStatus {
	if len(s.accounts) > 0 {
		ids := make([]string, 0, len(s.accounts))
		for id := range s.accounts {
			ids = append(ids, id)
		}
		sort.Strings(ids)
		out := make([]accountStatus, 0, len(ids))
		for _, id := range ids {
			acct := s.accounts[id]
			if acct == nil || acct.session == nil {
				continue
			}
			user := participantFromUser(acct.self, true)
			if user.ID == "" {
				user.ID = id
			}
			out = append(out, accountStatus{
				AccountID: id,
				Connected: true,
				User:      user,
				Detail:    "Connected directly to Discord on this device.",
			})
		}
		return out
	}
	if s.session != nil {
		user := participantFromUser(s.self, true)
		return []accountStatus{{
			AccountID: user.ID,
			Connected: true,
			User:      user,
			Detail:    "Connected directly to Discord on this device.",
		}}
	}
	return []accountStatus{}
}

func (s *sidecar) status() statusResult {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.statusLocked()
}

// statusLocked returns a snapshot while the caller holds s.mu for reading or
// writing. Keeping this separate lets login.start answer idempotently without
// dropping the lock between checking sessions and returning their identities.
func (s *sidecar) statusLocked() statusResult {
	accounts := s.accountsLocked()
	result := statusResult{
		ProtocolVersion: protocolVersion,
		Connected:       len(accounts) > 0,
		LoginPending:    s.loginStop != nil,
		Accounts:        accounts,
	}
	if len(accounts) == 1 {
		u := accounts[0].User
		result.User = &u
	} else if len(accounts) == 0 && s.self != nil {
		u := participantFromUser(s.self, true)
		result.User = &u
	}
	if len(accounts) > 1 {
		result.Detail = fmt.Sprintf("Connected to %d Discord accounts on this device.", len(accounts))
	} else if result.Connected {
		result.Detail = "Connected directly to Discord on this device."
	} else if result.LoginPending {
		if s.loginDetail != "" {
			result.Detail = s.loginDetail
		} else {
			result.Detail = "Waiting for Discord login approval."
		}
	} else if blocked := s.loginBlockLocked(); blocked != nil {
		// Read the wait time now, so the message never shows an old one.
		result.Detail = blocked.Error()
	} else if s.connectionErr != "" {
		result.Detail = s.connectionErr
	} else {
		result.Detail = "Connect Discord to enable live messages and replies."
	}
	if result.LoginPending {
		if rl := s.rateLimits.active(); rl != nil {
			result.RateLimitWarning = rl.Error()
		}
	}
	return result
}

func (s *sidecar) isAccountGenerationCurrentLocked(acct *discordAccount, expectedGen uint64) bool {
	if acct == nil {
		return false
	}
	if acct.legacy {
		return s.authGeneration == expectedGen
	}
	current, ok := s.accounts[acct.id]
	return ok && current == acct && acct.authGeneration == expectedGen
}

func (s *sidecar) accountGeneration(acct *discordAccount) uint64 {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if acct == nil || acct.legacy {
		return s.authGeneration
	}
	return acct.authGeneration
}

func (s *sidecar) resolveAccount(accountID string) (*discordAccount, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if len(s.accounts) > 0 {
		if accountID != "" {
			acct, ok := s.accounts[accountID]
			if !ok || acct == nil || acct.session == nil {
				return nil, fmt.Errorf("%w: %s", errAccountNotFound, accountID)
			}
			return acct, nil
		}
		if len(s.accounts) == 1 {
			for _, acct := range s.accounts {
				if acct != nil && acct.session != nil {
					return acct, nil
				}
			}
		}
		return nil, errAccountRequired
	}
	if s.session != nil {
		legacyID := ""
		if s.self != nil {
			legacyID = s.self.ID
		}
		if accountID != "" && legacyID != "" && accountID != legacyID {
			return nil, fmt.Errorf("%w: %s", errAccountNotFound, accountID)
		}
		return &discordAccount{
			id:      legacyID,
			session: s.session,
			self:    s.self,
			token:   s.legacyToken,
			legacy:  true,
		}, nil
	}
	return nil, errNotConnected
}

const discordSessionExpiredMessage = "Your Discord session expired or was signed out. Scan a QR code to reconnect."

// isUnauthorizedError reports that Discord's API refused the account's token.
// A true answer signs the account out and deletes its credential, so it reads
// only the API status: error text also holds file names and other hosts' codes.
func isUnauthorizedError(err error) bool {
	var apiError *discordgo.RESTError
	return errors.As(err, &apiError) && apiError.Response != nil && apiError.Response.StatusCode == http.StatusUnauthorized
}

func (s *sidecar) pruneRevokedCredential(accountID, token string, expectedGen uint64) {
	if token == "" {
		return
	}
	s.credMu.Lock()
	defer s.credMu.Unlock()
	s.mu.RLock()
	stillCurrent := s.authGeneration == expectedGen
	s.mu.RUnlock()
	if !stillCurrent {
		return
	}
	_ = s.sessionVault().Delete(accountID, token)
}

func (s *sidecar) accountTokenSnapshot(acct *discordAccount) string {
	if acct == nil {
		return ""
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	if acct.legacy {
		return s.legacyToken
	}
	return acct.token
}

func (s *sidecar) handleUnauthorizedAccount(acct *discordAccount, requestToken string, err error) {
	if acct == nil || acct.id == "" || !isUnauthorizedError(err) {
		return
	}
	acctID := acct.id
	revokedToken, existed := s.closeMatchingAccountSession(acct, requestToken)
	if !existed {
		return
	}
	s.credMu.Lock()
	saved, legacyTok, loadErr := s.sessionVault().LoadAll()
	if loadErr == nil {
		if revokedToken == "" && acct.legacy && legacyTok != "" {
			// Legacy sessions constructed without a token field still own the
			// default slot; prune only if no newer session has connected.
			s.mu.RLock()
			stillDisconnected := len(s.accounts) == 0 && s.session == nil
			s.mu.RUnlock()
			if stillDisconnected {
				revokedToken = legacyTok
			}
		}
		if revokedToken != "" {
			if saved[acctID] == revokedToken {
				_ = s.sessionVault().Delete(acctID, revokedToken)
			} else if legacyTok == revokedToken {
				// Either a legacy-only session or a concurrent re-login already
				// persisted a newer token under acctID; only remove the matching
				// revoked legacy slot so a newer credential is preserved.
				_ = s.sessionVault().Delete("", revokedToken)
			}
		}
	}
	s.credMu.Unlock()
	s.mu.Lock()
	if len(s.accounts) == 0 && s.session == nil && s.loginStop == nil {
		s.connectionErr = discordSessionExpiredMessage
	}
	status := s.statusLocked()
	s.mu.Unlock()
	s.emit(event{Event: "connection.status", AccountID: acctID, Data: status})
}

func (s *sidecar) restore() statusResult {
	return s.restoreWithEvent(true)
}

func (s *sidecar) restoreWithEvent(emitEvent bool) statusResult {
	s.restoreMu.Lock()
	defer s.restoreMu.Unlock()

	if rl := s.rateLimits.active(); rl != nil && !s.status().Connected {
		s.setConnectionError(rl.Error())
		if emitEvent {
			s.emit(event{Event: "connection.error", Data: map[string]string{"message": rl.Error()}})
		}
		return s.status()
	}
	s.credMu.Lock()
	s.mu.RLock()
	generation := s.authGeneration
	s.mu.RUnlock()
	saved, legacyToken, err := s.sessionVault().LoadAll()
	s.credMu.Unlock()
	if err != nil {
		if !s.status().Connected {
			s.setConnectionError("Could not read the saved Discord credential.")
			if emitEvent {
				s.emit(event{Event: "connection.error", Data: map[string]string{"message": s.status().Detail}})
			}
		}
		return s.status()
	}

	// Connect each saved account independently so one stale credential never
	// prevents other accounts from restoring. Restore multiple saved accounts
	// concurrently so cold start pays one round trip instead of N.
	ids := make([]string, 0, len(saved))
	for id := range saved {
		ids = append(ids, id)
	}
	sort.Strings(ids)

	type restoreTarget struct {
		id  string
		tok string
	}
	seenTokens := make(map[string]bool, len(saved))
	targets := make([]restoreTarget, 0, len(ids))
	for _, id := range ids {
		tok := saved[id]
		if tok == "" {
			continue
		}
		seenTokens[tok] = true
		if s.isAccountConnected(id) {
			continue
		}
		targets = append(targets, restoreTarget{id: id, tok: tok})
	}

	var firstErr error
	revokedCount := 0
	if len(targets) == 1 {
		target := targets[0]
		if _, _, connErr := s.connectAccount(s.ctx, target.tok, generation, true); connErr != nil && !errors.Is(connErr, context.Canceled) {
			if isUnauthorizedError(connErr) {
				s.pruneRevokedCredential(target.id, target.tok, generation)
				revokedCount++
			} else if firstErr == nil {
				firstErr = connErr
			}
		}
	} else if len(targets) > 1 {
		errs := make([]error, len(targets))
		var wg sync.WaitGroup
		wg.Add(len(targets))
		for i, target := range targets {
			go func(idx int, t restoreTarget) {
				defer wg.Done()
				_, _, errs[idx] = s.connectAccount(s.ctx, t.tok, generation, true)
			}(i, target)
		}
		wg.Wait()
		for i, connErr := range errs {
			if connErr != nil && !errors.Is(connErr, context.Canceled) {
				if isUnauthorizedError(connErr) {
					s.pruneRevokedCredential(targets[i].id, targets[i].tok, generation)
					revokedCount++
				} else if firstErr == nil {
					firstErr = connErr
				}
			}
		}
	}

	if legacyToken != "" && !seenTokens[legacyToken] && !s.isTokenConnected(legacyToken) {
		acct, _, connErr := s.connectAccount(s.ctx, legacyToken, generation, true)
		if connErr != nil && !errors.Is(connErr, context.Canceled) {
			if isUnauthorizedError(connErr) {
				s.pruneRevokedCredential("", legacyToken, generation)
				revokedCount++
			} else if firstErr == nil {
				firstErr = connErr
			}
		} else if connErr == nil && acct != nil && acct.id != "" {
			// Best-effort migration of the legacy default entry into the
			// encrypted vault while recording legacy ownership so logout still
			// cleans up the legacy slot even after re-authentication with a new
			// token.
			s.credMu.Lock()
			if saved[acct.id] == "" {
				_ = s.sessionVault().SaveMigratedLegacy(acct.id, legacyToken)
			} else {
				_ = s.sessionVault().RecordLegacyOwner(acct.id, legacyToken)
			}
			s.credMu.Unlock()
		}
	}

	if !s.status().Connected {
		if revokedCount > 0 {
			message := discordSessionExpiredMessage
			if firstErr != nil {
				message = fmt.Sprintf("%s Another account could not be restored: %v", message, firstErr)
			}
			s.setConnectionError(message)
			if emitEvent {
				s.emit(event{Event: "connection.error", Data: map[string]string{"message": message}})
			}
		} else if firstErr != nil {
			s.setConnectionError(firstErr.Error())
			if emitEvent {
				s.emit(event{Event: "connection.error", Data: map[string]string{"message": firstErr.Error()}})
			}
		}
	}
	return s.status()
}

func (s *sidecar) isAccountConnected(accountID string) bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	acct, ok := s.accounts[accountID]
	return ok && acct != nil && acct.session != nil
}

func (s *sidecar) isTokenConnected(token string) bool {
	if token == "" {
		return false
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.session != nil && s.legacyToken == token {
		return true
	}
	for _, acct := range s.accounts {
		if acct != nil && acct.session != nil && acct.token == token {
			return true
		}
	}
	return false
}

func (s *sidecar) startLogin(addAccount bool) (any, error) {
	s.mu.Lock()
	if !addAccount && (len(s.accounts) > 0 || s.session != nil) {
		status := s.statusLocked()
		s.mu.Unlock()
		return map[string]any{"connected": true, "status": status}, nil
	}
	if s.loginStop != nil {
		s.mu.Unlock()
		return nil, loginFailed("a Discord login is already pending")
	}
	baseCtx := s.ctx
	if baseCtx == nil {
		baseCtx = context.Background()
	}
	if rl := s.rateLimits.active(); rl != nil {
		s.mu.Unlock()
		return nil, rl
	}
	if blocked := s.loginBlockLocked(); blocked != nil {
		s.mu.Unlock()
		return nil, blocked
	}
	// QR expiry is enforced by Discord's frame.TimeoutMS via expireAfter, and
	// each interactive CAPTCHA round enforces its own 3-minute deadline. A
	// 10-minute parent ceiling ensures a QR scanned near expiry still receives
	// the full 3-minute solving window across up to maxInteractiveCaptchaRounds
	// rounds plus ticket-exchange retries, while explicit cancellation still
	// aborts immediately.
	ctx, cancel := context.WithTimeout(baseCtx, 10*time.Minute)
	s.authGeneration++
	generation := s.authGeneration
	s.loginStop = cancel
	s.cancelPendingCaptchaLocked("superseded")
	s.loginDetail = ""
	s.connectionErr = ""
	factory := s.remoteAuthFactory
	s.mu.Unlock()

	if factory == nil {
		factory = newRemoteAuthClient
	}
	client, err := factory()
	if err != nil {
		cancel()
		s.clearPendingLogin(generation)
		return nil, err
	}
	if client.rateLimits == nil {
		client.rateLimits = &s.rateLimits
	}
	if client.onScanned == nil {
		client.onScanned = func(user remoteAuthUser) {
			label := strings.TrimSpace(user.Username)
			detail := "QR code scanned. Tap \"Yes, log me in\" on your phone to finish."
			if label != "" {
				detail = fmt.Sprintf("QR code scanned for @%s. Tap \"Yes, log me in\" on your phone to finish.", label)
			}
			s.loginEmitMu.Lock()
			defer s.loginEmitMu.Unlock()
			s.mu.Lock()
			if s.authGeneration != generation || s.loginStop == nil {
				s.mu.Unlock()
				return
			}
			s.loginDetail = detail
			status := s.statusLocked()
			s.mu.Unlock()
			s.emit(event{Event: "connection.status", Data: status})
		}
	}
	if client.onCaptcha == nil {
		client.onCaptcha = func(capCtx context.Context, challenge discordCaptchaChallenge) (discordCaptchaSolution, error) {
			return s.requestInteractiveCaptcha(capCtx, generation, challenge)
		}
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
			return nil, loginFailed("Discord did not return a login QR code")
		}
		go s.finishLogin(generation, cancel, result)
		resp := map[string]any{
			"connected":        false,
			"qrUrl":            qrURL,
			"expiresInSeconds": 180,
			"addAccount":       addAccount,
		}
		return resp, nil
	case <-time.After(15 * time.Second):
		cancel()
		s.clearPendingLogin(generation)
		return nil, loginFailed("timed out waiting for Discord login QR code")
	case <-baseCtx.Done():
		cancel()
		s.clearPendingLogin(generation)
		return nil, baseCtx.Err()
	}
}

func (s *sidecar) finishLogin(generation uint64, cancel context.CancelFunc, results <-chan remoteAuthResult) {
	result, ok := <-results
	cancel()
	if !ok || result.err != nil {
		s.clearPendingLogin(generation)
		code := ""
		message := "Discord login ended before approval."
		if errors.Is(result.err, context.DeadlineExceeded) {
			code = "qr_expired"
			message = "QR code expired. Connect again for a new code."
		} else if result.err != nil && !errors.Is(result.err, context.Canceled) {
			failure := s.pauseBlockedLogin(result.err)
			code = errorCode(failure)
			if code == "transport_failed" || code == "login_failed" {
				code = ""
			}
			message = failure.Error()
		}
		s.failLoginWithCode(generation, code, message)
		return
	}

	// Keep loginPending true while connectAccount and vault Save complete so
	// status polling never mistakes the post-QR bootstrap window for a failure.
	// Bind bootstrap to a bounded context stored in s.loginStop so a stalled
	// /users/@me call times out and login.cancel/logout can abort it promptly.
	baseCtx := s.ctx
	if baseCtx == nil {
		baseCtx = context.Background()
	}
	bootCtx, bootCancel := context.WithTimeout(baseCtx, 45*time.Second)
	defer bootCancel()

	s.mu.Lock()
	if s.authGeneration != generation || s.loginStop == nil {
		s.mu.Unlock()
		return
	}
	s.loginStop = bootCancel
	s.cancelPendingCaptchaLocked("completed")
	s.loginDetail = "Connecting your Discord account…"
	s.mu.Unlock()

	acct, acctGen, err := s.connectAccount(bootCtx, result.user.Token, generation, false)
	if err != nil {
		s.clearPendingLogin(generation)
		if !errors.Is(err, context.Canceled) {
			s.failLogin(generation, s.pauseBlockedLogin(err).Error())
		}
		return
	}
	accountID := acct.id

	s.credMu.Lock()
	s.mu.RLock()
	current := s.authGeneration == generation && s.isAccountGenerationCurrentLocked(acct, acctGen)
	s.mu.RUnlock()
	var saveErr error
	if current {
		saveErr = s.sessionVault().Save(accountID, result.user.Token)
	}
	s.credMu.Unlock()
	if !current {
		s.clearPendingLogin(generation)
		s.closeAccountSession(accountID)
		return
	}
	if saveErr != nil {
		s.closeAccountSession(accountID)
		s.clearPendingLogin(generation)
		s.failLogin(generation, "Could not save the Discord credential in the encrypted local store.")
		return
	}
	s.clearPendingLogin(generation)
	s.emit(event{Event: "login.completed", AccountID: accountID, Data: s.status()})
}

func (s *sidecar) logout(accountID string, all bool) (map[string]any, error) {
	s.credMu.Lock()
	defer s.credMu.Unlock()

	if all {
		if err := s.sessionVault().DeleteAll(); err != nil {
			return nil, fmt.Errorf("remove Discord credentials: %w", err)
		}
		s.closeAllSessions()
		return map[string]any{"loggedOut": true, "all": true, "accounts": s.listAccounts()}, nil
	}

	s.mu.RLock()
	count := len(s.accounts)
	var soleID string
	if count == 1 {
		for id := range s.accounts {
			soleID = id
		}
	}
	s.mu.RUnlock()

	explicitRequested := accountID != ""
	if accountID == "" {
		if count > 1 {
			return nil, errAccountRequired
		}
		accountID = soleID
	}

	if accountID == "" {
		// Reject implicit logout if multiple saved accounts exist in the vault.
		if savedMap, _, loadErr := s.sessionVault().LoadAll(); loadErr == nil && len(savedMap) > 1 {
			return nil, errAccountRequired
		}
		// No tracked multi-account entry (either disconnected or legacy single session).
		if err := s.sessionVault().DeleteAll(); err != nil {
			return nil, fmt.Errorf("remove Discord credential: %w", err)
		}
		s.closeAllSessions()
		return map[string]any{"loggedOut": true, "accounts": s.listAccounts()}, nil
	}

	matchingToken, existedActive := s.accountTokenAndStatus(accountID)
	existedSaved := false
	if matchingToken == "" {
		if savedMap, _, loadErr := s.sessionVault().LoadAll(); loadErr == nil {
			if tok, ok := savedMap[accountID]; ok && tok != "" {
				matchingToken = tok
				existedSaved = true
			}
		}
	}
	if explicitRequested && !existedActive && !existedSaved {
		return nil, errAccountNotFound
	}
	if err := s.sessionVault().Delete(accountID, matchingToken); err != nil {
		return nil, fmt.Errorf("remove Discord credential: %w", err)
	}
	s.closeAccountSession(accountID)
	return map[string]any{
		"loggedOut": true,
		"accountId": accountID,
		"accounts":  s.listAccounts(),
	}, nil
}

func (s *sidecar) failLogin(generation uint64, message string) {
	s.failLoginWithCode(generation, "", message)
}

func (s *sidecar) failLoginWithCode(generation uint64, code, message string) {
	s.loginEmitMu.Lock()
	defer s.loginEmitMu.Unlock()
	s.mu.Lock()
	if s.authGeneration != generation {
		s.mu.Unlock()
		return
	}
	// Keep the failure event ordered with scanned-status emissions and cancellations.
	if s.loginBlockLocked() == nil {
		s.connectionErr = message
	}
	s.mu.Unlock()
	data := map[string]string{"message": message}
	if code != "" {
		data["code"] = code
	}
	s.emit(event{Event: "login.failed", Data: data})
}

func (s *sidecar) setConnectionError(message string) {
	s.mu.Lock()
	s.connectionErr = message
	s.mu.Unlock()
}

func (s *sidecar) cancelPendingCaptchaLocked(reason string) {
	if s.pendingCaptcha == nil {
		return
	}
	pending := s.pendingCaptcha
	s.pendingCaptcha = nil
	select {
	case pending.replyCh <- pendingCaptchaReply{cancelled: true, reason: reason}:
	default:
	}
}

func (s *sidecar) requestInteractiveCaptcha(ctx context.Context, generation uint64, challenge discordCaptchaChallenge) (discordCaptchaSolution, error) {
	idBytes := make([]byte, 16)
	if _, err := rand.Read(idBytes); err != nil {
		return discordCaptchaSolution{}, err
	}
	challengeID := hex.EncodeToString(idBytes)
	deadline := time.Now().Add(3 * time.Minute)
	if parentDeadline, ok := ctx.Deadline(); ok && parentDeadline.Before(deadline) {
		deadline = parentDeadline
	}
	challenge.ChallengeID = challengeID
	challenge.ExpiresAt = deadline.UTC().Format(time.RFC3339)

	pending := &pendingCaptchaChallenge{
		id:         challengeID,
		generation: generation,
		rqtoken:    challenge.RQToken,
		sessionID:  challenge.SessionID,
		replyCh:    make(chan pendingCaptchaReply, 1),
	}

	s.loginEmitMu.Lock()
	s.mu.Lock()
	if s.authGeneration != generation || s.loginStop == nil {
		s.mu.Unlock()
		s.loginEmitMu.Unlock()
		return discordCaptchaSolution{}, context.Canceled
	}
	s.cancelPendingCaptchaLocked("superseded")
	s.pendingCaptcha = pending
	s.loginDetail = "Complete the Discord verification window to finish signing in."
	status := s.statusLocked()
	s.mu.Unlock()
	s.emit(event{Event: "connection.status", Data: status})
	s.emit(event{Event: "login.captcha", Data: challenge})
	s.loginEmitMu.Unlock()

	defer func() {
		s.mu.Lock()
		if s.pendingCaptcha == pending {
			s.pendingCaptcha = nil
		}
		s.mu.Unlock()
	}()

	waitCtx, cancelWait := context.WithDeadline(ctx, deadline)
	defer cancelWait()
	select {
	case reply := <-pending.replyCh:
		if reply.cancelled || strings.TrimSpace(reply.solution.CaptchaKey) == "" {
			return discordCaptchaSolution{}, errDiscordCaptchaRequired
		}
		return reply.solution, nil
	case <-waitCtx.Done():
		if ctx.Err() != nil {
			return discordCaptchaSolution{}, ctx.Err()
		}
		return discordCaptchaSolution{}, errDiscordCaptchaRequired
	}
}

func (s *sidecar) submitLoginCaptcha(challengeID, captchaKey, rqtoken, sessionID string, cancelled bool, reason string) (map[string]bool, error) {
	s.mu.Lock()
	pending := s.pendingCaptcha
	if pending == nil || pending.id != challengeID {
		s.mu.Unlock()
		return map[string]bool{"accepted": false}, nil
	}
	s.pendingCaptcha = nil
	if rqtoken == "" {
		rqtoken = pending.rqtoken
	}
	if sessionID == "" {
		sessionID = pending.sessionID
	}
	s.mu.Unlock()

	reply := pendingCaptchaReply{
		cancelled: cancelled || captchaKey == "",
		reason:    reason,
		solution: discordCaptchaSolution{
			CaptchaKey: captchaKey,
			RQToken:    rqtoken,
			SessionID:  sessionID,
		},
	}
	select {
	case pending.replyCh <- reply:
	default:
	}
	return map[string]bool{"accepted": true}, nil
}

func (s *sidecar) clearPendingLogin(generation uint64) {
	s.mu.Lock()
	if s.authGeneration == generation {
		s.loginStop = nil
		s.cancelPendingCaptchaLocked("ended")
		s.loginDetail = ""
	}
	s.mu.Unlock()
}

func (s *sidecar) prepareDiscordSession(ctx context.Context, token string) (*discordgo.Session, *discordgo.User, bool, error) {
	if s.sessionOpener != nil {
		session, self, err := s.sessionOpener(token)
		return session, self, false, err
	}
	session, err := discordgo.New(token)
	if err != nil {
		return nil, nil, false, fmt.Errorf("create Discord session: %w", err)
	}
	// Share a public-suffix cookie jar between REST and Gateway clients so
	// Cloudflare cookies persist across page load, API calls, and WebSocket upgrades.
	jar := newChromeCookieJar()
	restClient := newChromeHTTPClient(0)
	restClient.Jar = jar
	// Preserve zero client-wide Timeout so large attachment uploads rely on
	// per-request contexts rather than getting aborted at 20s.
	session.Client = guardWrites(guardLongRateLimitsWithTracker(restClient, &s.rateLimits))
	session.GatewayHTTPClient = newChromeGatewayHTTPClient(jar)
	baseCtx := ctx
	if baseCtx == nil {
		baseCtx = s.ctx
	}
	if baseCtx == nil {
		baseCtx = context.Background()
	}
	bootCtx, bootCancel := context.WithTimeout(baseCtx, 45*time.Second)
	defer bootCancel()
	if err := session.LoadMainPage(bootCtx); err != nil {
		var rlErr *discordRateLimitError
		if errors.As(err, &rlErr) || bootCtx.Err() != nil {
			return nil, nil, false, fmt.Errorf("load Discord client metadata: %w", err)
		}
		// Fall back to the compiled-in Discord web build number if the
		// main-page HTML/JS layout drifts.
	}
	self, err := session.User("@me", discordgo.WithContext(bootCtx))
	if err != nil {
		return nil, nil, false, fmt.Errorf("load Discord identity: %w", err)
	}
	return session, self, true, nil
}

func (s *sidecar) connectAccount(ctx context.Context, token string, expectedLoginGen uint64, isRestore bool) (*discordAccount, uint64, error) {
	s.mu.RLock()
	if s.authGeneration != expectedLoginGen {
		s.mu.RUnlock()
		return nil, 0, context.Canceled
	}
	s.mu.RUnlock()

	session, self, needsOpen, err := s.prepareDiscordSession(ctx, token)
	if err != nil {
		return nil, 0, err
	}
	if self == nil || strings.TrimSpace(self.ID) == "" {
		_ = session.Close()
		return nil, 0, errors.New("Discord returned an empty user identity")
	}
	acctID := self.ID

	s.connectMu.Lock()
	defer s.connectMu.Unlock()

	s.mu.Lock()
	if s.authGeneration != expectedLoginGen {
		s.mu.Unlock()
		_ = session.Close()
		return nil, 0, context.Canceled
	}
	if s.accounts == nil {
		s.accounts = make(map[string]*discordAccount)
	}
	if isRestore {
		if existing, ok := s.accounts[acctID]; ok && existing.session != nil {
			existingGen := existing.authGeneration
			s.mu.Unlock()
			_ = session.Close()
			return existing, existingGen, nil
		}
	}
	previous := s.accounts[acctID]
	nextGen := uint64(1)
	if previous != nil {
		nextGen = previous.authGeneration + 1
	}
	acct := &discordAccount{
		id:             acctID,
		session:        session,
		self:           self,
		token:          token,
		authGeneration: nextGen,
		readStates:     make(map[string]readStateEntry),
		guildOrder:     make(map[string]int),
		relationships:  make(map[string]*discordgo.Relationship),
		readyUsers:     make(map[string]*discordgo.User),
	}
	if needsOpen {
		acct.readyCh = make(chan struct{})
	}
	// Register gateway handlers BEFORE session.Open() so READY is never missed.
	s.attachAccountHandlers(acct, nextGen)
	s.accounts[acctID] = acct
	s.syncLegacyFieldsLocked()
	s.connectionErr = ""
	s.mu.Unlock()

	if needsOpen {
		if openErr := session.Open(); openErr != nil {
			s.mu.Lock()
			if s.accounts[acctID] == acct {
				acct.authGeneration++
				if previous != nil {
					s.accounts[acctID] = previous
				} else {
					delete(s.accounts, acctID)
				}
				s.syncLegacyFieldsLocked()
			}
			s.mu.Unlock()
			_ = session.Close()
			return nil, 0, fmt.Errorf("open Discord gateway: %w", openErr)
		}
	}

	if previous != nil && previous.session != nil {
		_ = previous.session.Close()
	}
	s.emit(event{Event: "connection.ready", AccountID: acctID, Data: s.status()})
	return acct, nextGen, nil
}

func (s *sidecar) attachAccountHandlers(acct *discordAccount, gen uint64) {
	session := acct.session
	acctID := acct.id
	isCurrentGen := func() bool {
		s.mu.RLock()
		defer s.mu.RUnlock()
		return s.isAccountGenerationCurrentLocked(acct, gen)
	}
	session.AddHandler(func(_ *discordgo.Session, ready *discordgo.Ready) {
		if !isCurrentGen() {
			return
		}
		s.recordReadyStateForAccount(acct, ready, gen)
	})
	session.AddHandler(func(_ *discordgo.Session, message *discordgo.MessageCreate) {
		if !isCurrentGen() {
			return
		}
		s.emit(event{Event: "message.created", AccountID: acctID, Data: s.messageForAccount(acct, message.Message)})
	})
	session.AddHandler(func(_ *discordgo.Session, message *discordgo.MessageUpdate) {
		if !isCurrentGen() {
			return
		}
		s.emit(event{Event: "message.updated", AccountID: acctID, Data: s.messageForAccount(acct, message.Message)})
	})
	session.AddHandler(func(_ *discordgo.Session, message *discordgo.MessageDelete) {
		if !isCurrentGen() {
			return
		}
		s.emit(event{Event: "message.deleted", AccountID: acctID, Data: map[string]string{
			"accountId": acctID,
			"id":        message.ID,
			"channelId": message.ChannelID,
			"guildId":   message.GuildID,
		}})
	})
	session.AddHandler(func(_ *discordgo.Session, reaction *discordgo.MessageReactionAdd) {
		if !isCurrentGen() || reaction == nil || reaction.MessageReaction == nil {
			return
		}
		emitReactionEvent(s, acct, "message.reaction.added", reaction.ChannelID, reaction.MessageID, reaction.GuildID, reaction.UserID, reaction.Emoji)
	})
	session.AddHandler(func(_ *discordgo.Session, reaction *discordgo.MessageReactionRemove) {
		if !isCurrentGen() || reaction == nil || reaction.MessageReaction == nil {
			return
		}
		emitReactionEvent(s, acct, "message.reaction.removed", reaction.ChannelID, reaction.MessageID, reaction.GuildID, reaction.UserID, reaction.Emoji)
	})
	session.AddHandler(func(_ *discordgo.Session, reaction *discordgo.MessageReactionRemoveAll) {
		if !isCurrentGen() || reaction == nil || reaction.MessageReaction == nil {
			return
		}
		s.emit(event{Event: "message.reactions.cleared", AccountID: acctID, Data: map[string]string{
			"accountId": acctID,
			"channelId": reaction.ChannelID,
			"messageId": reaction.MessageID,
			"guildId":   reaction.GuildID,
		}})
	})
	session.AddHandler(func(_ *discordgo.Session, reaction *discordgo.MessageReactionRemoveEmoji) {
		if !isCurrentGen() || reaction == nil || reaction.MessageReaction == nil {
			return
		}
		wire := wireReactionFromEmoji(&reaction.Emoji, 0, false)
		s.emit(event{Event: "message.reactions.cleared", AccountID: acctID, Data: map[string]string{
			"accountId":     acctID,
			"channelId":     reaction.ChannelID,
			"messageId":     reaction.MessageID,
			"guildId":       reaction.GuildID,
			"emoji":         wire.Emoji,
			"customEmojiId": wire.CustomEmojiID,
		}})
	})
	session.AddHandler(func(sess *discordgo.Session, typing *discordgo.TypingStart) {
		if !isCurrentGen() || typing == nil || s.isSelfIDForAccount(acct, typing.UserID) {
			return
		}
		s.emit(event{
			Event:     "typing.started",
			AccountID: acctID,
			Data: map[string]any{
				"accountId":   acctID,
				"channelId":   typing.ChannelID,
				"guildId":     typing.GuildID,
				"userId":      typing.UserID,
				"displayName": s.resolveTypingDisplayName(acct, sess, typing),
				"timestamp":   typing.Timestamp,
			},
		})
	})
	session.AddHandler(func(_ *discordgo.Session, ack *discordgo.MessageAck) {
		if !isCurrentGen() || ack == nil || ack.ChannelID == "" {
			return
		}
		if s.recordAckForAccount(acct, ack.ChannelID, ack.MessageID, gen) {
			s.emit(event{Event: "channel.ack", AccountID: acctID, Data: map[string]string{
				"accountId": acctID,
				"channelId": ack.ChannelID,
				"messageId": ack.MessageID,
			}})
		}
	})
	session.AddHandler(func(_ *discordgo.Session, pins *discordgo.ChannelPinsUpdate) {
		if !isCurrentGen() || pins == nil {
			return
		}
		s.emit(event{Event: "pins.updated", AccountID: acctID, Data: map[string]string{
			"accountId": acctID,
			"channelId": pins.ChannelID,
			"guildId":   pins.GuildID,
		}})
	})
	notifyDirectory := func(reason string) {
		if !isCurrentGen() {
			return
		}
		s.emit(event{Event: "directory.changed", AccountID: acctID, Data: map[string]string{
			"accountId": acctID,
			"reason":    reason,
		}})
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
			if s.isAccountGenerationCurrentLocked(acct, gen) {
				if acct.relationships == nil {
					acct.relationships = make(map[string]*discordgo.Relationship)
				}
				acct.relationships[rel.ID] = rel.Relationship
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
			if s.isAccountGenerationCurrentLocked(acct, gen) {
				delete(acct.relationships, rel.ID)
			}
			s.mu.Unlock()
		}
	})
}

func (s *sidecar) syncLegacyFieldsLocked() {
	if len(s.accounts) == 1 {
		for _, acct := range s.accounts {
			s.session = acct.session
			s.self = acct.self
			return
		}
	}
	s.session = nil
	s.self = nil
	s.legacyToken = ""
	s.readStates = nil
	s.guildOrder = nil
	s.relationships = nil
	s.readyUsers = nil
}

func (s *sidecar) accountTokenAndStatus(accountID string) (string, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if acct, ok := s.accounts[accountID]; ok && acct != nil {
		return acct.token, true
	}
	if len(s.accounts) == 0 && s.session != nil && (accountID == "" || (s.self != nil && s.self.ID == accountID)) {
		return "", true
	}
	return "", false
}

func (s *sidecar) closeAccountSession(accountID string) string {
	token, _ := s.closeAccountSessionWithStatus(accountID)
	return token
}

func (s *sidecar) closeMatchingAccountSession(acct *discordAccount, expectedToken string) (string, bool) {
	if acct == nil {
		return "", false
	}
	s.mu.Lock()
	var session *discordgo.Session
	var token string
	var existed bool
	if acct.legacy {
		if len(s.accounts) == 0 && s.session != nil && s.session == acct.session && s.legacyToken == expectedToken {
			existed = true
			s.authGeneration++
			session = s.session
			token = s.legacyToken
			s.session = nil
			s.self = nil
			s.legacyToken = ""
			s.readStates = nil
			s.guildOrder = nil
			s.relationships = nil
			s.readyUsers = nil
		}
	} else if current, ok := s.accounts[acct.id]; ok && current == acct && current.token == expectedToken {
		existed = true
		acct.authGeneration++
		session = acct.session
		token = acct.token
		delete(s.accounts, acct.id)
		s.syncLegacyFieldsLocked()
	}
	s.mu.Unlock()
	if session != nil {
		_ = session.Close()
	}
	return token, existed
}

func (s *sidecar) closeAccountSessionWithStatus(accountID string) (string, bool) {
	s.mu.Lock()
	var session *discordgo.Session
	var token string
	var existed bool
	if acct, ok := s.accounts[accountID]; ok && acct != nil {
		existed = true
		acct.authGeneration++
		session = acct.session
		token = acct.token
		delete(s.accounts, accountID)
		s.syncLegacyFieldsLocked()
	} else if len(s.accounts) == 0 && s.session != nil && (accountID == "" || (s.self != nil && s.self.ID == accountID)) {
		existed = true
		s.authGeneration++
		session = s.session
		token = s.legacyToken
		s.session = nil
		s.self = nil
		s.legacyToken = ""
		s.readStates = nil
		s.guildOrder = nil
		s.relationships = nil
		s.readyUsers = nil
	}
	s.mu.Unlock()
	if session != nil {
		_ = session.Close()
	}
	return token, existed
}

func (s *sidecar) closeAllSessions() {
	s.mu.Lock()
	s.authGeneration++
	sessions := make([]*discordgo.Session, 0, len(s.accounts)+1)
	for id, acct := range s.accounts {
		if acct != nil {
			acct.authGeneration++
			if acct.session != nil {
				sessions = append(sessions, acct.session)
			}
		}
		delete(s.accounts, id)
	}
	if s.session != nil {
		alreadyClosing := false
		for _, sess := range sessions {
			if sess == s.session {
				alreadyClosing = true
				break
			}
		}
		if !alreadyClosing {
			sessions = append(sessions, s.session)
		}
	}
	s.session = nil
	s.self = nil
	s.legacyToken = ""
	s.readStates = nil
	s.guildOrder = nil
	s.relationships = nil
	s.readyUsers = nil
	if s.loginStop != nil {
		s.loginStop()
		s.loginStop = nil
	}
	s.cancelPendingCaptchaLocked("closed")
	s.loginDetail = ""
	s.mu.Unlock()
	for _, sess := range sessions {
		_ = sess.Close()
	}
}

func (s *sidecar) listConversations() ([]wireConversation, error) {
	return s.listConversationsForAccount("")
}

const readyWaitTimeout = 1500 * time.Millisecond

func (s *sidecar) waitForAccountReady(acct *discordAccount, timeout time.Duration) {
	if acct == nil || acct.readyCh == nil {
		return
	}
	select {
	case <-acct.readyCh:
		return
	default:
	}
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	if s.ctx != nil {
		select {
		case <-acct.readyCh:
		case <-s.ctx.Done():
		case <-timer.C:
			acct.finishReadyWait()
		}
		return
	}
	select {
	case <-acct.readyCh:
	case <-timer.C:
		acct.finishReadyWait()
	}
}

type accountDirectorySnapshot struct {
	accountID  string
	ready      bool
	readyUsers map[string]*discordgo.User
	readStates map[string]readStateEntry
	guildOrder map[string]int
}

func (s *sidecar) snapshotAccountDirectory(acct *discordAccount) accountDirectorySnapshot {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if acct == nil {
		return accountDirectorySnapshot{}
	}
	snap := accountDirectorySnapshot{
		accountID: acct.accountID(),
		ready:     acct.readyReceived,
	}
	srcUsers := acct.readyUsers
	srcReadStates := acct.readStates
	srcGuildOrder := acct.guildOrder
	if acct.legacy {
		srcUsers = s.readyUsers
		srcReadStates = s.readStates
		srcGuildOrder = s.guildOrder
	}
	if len(srcUsers) > 0 {
		snap.readyUsers = make(map[string]*discordgo.User, len(srcUsers))
		for id, u := range srcUsers {
			snap.readyUsers[id] = u
		}
	}
	if len(srcReadStates) > 0 {
		snap.readStates = make(map[string]readStateEntry, len(srcReadStates))
		for id, rs := range srcReadStates {
			snap.readStates[id] = rs
		}
	}
	if len(srcGuildOrder) > 0 {
		snap.guildOrder = make(map[string]int, len(srcGuildOrder))
		for id, pos := range srcGuildOrder {
			snap.guildOrder[id] = pos
		}
	}
	return snap
}

func (snap *accountDirectorySnapshot) applyReadState(conv *wireConversation) {
	if conv == nil || conv.ID == "" {
		return
	}
	if snap.accountID != "" && conv.AccountID == "" {
		conv.AccountID = snap.accountID
	}
	entry, ok := snap.readStates[conv.ID]
	if !ok {
		return
	}
	conv.LastReadMessageID = entry.LastMessageID
	conv.MentionCount = entry.MentionCount
	if conv.LastMessageID != "" && entry.LastMessageID != "" {
		conv.HasUnread = compareSnowflakes(conv.LastMessageID, entry.LastMessageID) > 0
	} else if conv.MentionCount > 0 {
		conv.HasUnread = true
	}
}

func (s *sidecar) tryListConversationsFromReadyState(acct *discordAccount, snap *accountDirectorySnapshot) ([]wireConversation, bool) {
	if acct == nil || acct.session == nil || !acct.session.StateEnabled || acct.session.State == nil || snap == nil || !snap.ready {
		return nil, false
	}

	session := acct.session
	session.State.RLock()
	defer session.State.RUnlock()
	if len(session.State.Guilds) == 0 && len(session.State.PrivateChannels) == 0 {
		return nil, false
	}
	// If any guild is still unavailable or unloaded, let the REST path fill the gaps.
	for _, g := range session.State.Guilds {
		if g == nil || g.Unavailable || g.Channels == nil || g.Name == "" {
			return nil, false
		}
	}

	seenPrivate := make(map[string]bool, len(session.State.PrivateChannels))
	conversations := make([]wireConversation, 0, len(session.State.PrivateChannels)+len(session.State.Guilds)*8)
	for _, channel := range session.State.PrivateChannels {
		if channel == nil || seenPrivate[channel.ID] {
			continue
		}
		resolved := channel
		if len(channel.Recipients) == 0 && len(channel.RecipientIDs) > 0 && len(snap.readyUsers) > 0 {
			recipients := make([]*discordgo.User, 0, len(channel.RecipientIDs))
			for _, rid := range channel.RecipientIDs {
				if u := snap.readyUsers[rid]; u != nil {
					recipients = append(recipients, u)
				}
			}
			if len(recipients) == len(channel.RecipientIDs) {
				cloned := *channel
				cloned.Recipients = recipients
				resolved = &cloned
			}
		}
		if len(resolved.Recipients) == 0 && strings.TrimSpace(resolved.Name) == "" {
			return nil, false
		}
		seenPrivate[channel.ID] = true
		conv := conversationFromChannel(resolved, "", "", "")
		snap.applyReadState(&conv)
		conversations = append(conversations, conv)
	}

	for _, g := range session.State.Guilds {
		guildPos := snap.guildOrder[g.ID]
		memberCount := g.MemberCount
		if memberCount == 0 {
			memberCount = len(g.Members)
		}
		rows := buildGuildChannelConversations(
			g.Channels,
			g.Threads,
			g.ID,
			g.Name,
			guildIconURL(&discordgo.UserGuild{ID: g.ID, Icon: g.Icon}),
			guildPos,
			memberCount,
			snap.applyReadState,
		)
		conversations = append(conversations, rows...)
	}
	return conversations, true
}

func sortWireConversations(conversations []wireConversation) {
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
}

func (s *sidecar) listConversationsForAccount(accountID string) ([]wireConversation, error) {
	acct, err := s.resolveAccount(accountID)
	if err != nil {
		return nil, err
	}
	session := acct.session

	// On a freshly opened gateway, give READY a bounded window to arrive so
	// the entire directory is served from Gateway state with zero REST calls.
	s.waitForAccountReady(acct, readyWaitTimeout)
	snap := s.snapshotAccountDirectory(acct)
	if readyRows, ok := s.tryListConversationsFromReadyState(acct, &snap); ok {
		sortWireConversations(readyRows)
		return readyRows, nil
	}

	// REST fallback: fetch direct messages and guilds concurrently so cold or
	// partially loaded accounts pay one REST RTT instead of two sequential RTTs.
	var (
		privateChannels []*discordgo.Channel
		dmErr           error
		dmReqToken      string
		guilds          []*discordgo.UserGuild
		guildErr        error
		guildReqToken   string
		fetchWG         sync.WaitGroup
	)
	fetchWG.Add(2)
	go func() {
		defer fetchWG.Done()
		dmReqToken = s.accountTokenSnapshot(acct)
		privateChannels, dmErr = session.UserChannels()
	}()
	go func() {
		defer fetchWG.Done()
		afterID := ""
		for page := 0; page < 5; page++ {
			guildReqToken = s.accountTokenSnapshot(acct)
			batch, batchErr := session.UserGuilds(200, "", afterID, true)
			if batchErr != nil {
				guildErr = batchErr
				return
			}
			guilds = append(guilds, batch...)
			if len(batch) < 200 {
				break
			}
			afterID = batch[len(batch)-1].ID
		}
	}()
	fetchWG.Wait()

	if dmErr != nil {
		s.handleUnauthorizedAccount(acct, dmReqToken, dmErr)
		return nil, fmt.Errorf("list Discord direct messages: %w", dmErr)
	}
	if guildErr != nil {
		s.handleUnauthorizedAccount(acct, guildReqToken, guildErr)
		return nil, fmt.Errorf("list Discord servers: %w", guildErr)
	}

	// Refresh read-state and guild-order snapshot once before scanning state
	// so we never acquire s.mu while holding session.State.RLock().
	snap = s.snapshotAccountDirectory(acct)
	applyState := snap.applyReadState

	seenPrivate := make(map[string]bool, len(privateChannels))
	conversations := make([]wireConversation, 0, len(privateChannels))
	for _, channel := range privateChannels {
		if channel == nil || seenPrivate[channel.ID] {
			continue
		}
		seenPrivate[channel.ID] = true
		conv := conversationFromChannel(channel, "", "", "")
		applyState(&conv)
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
			applyState(&conv)
			conversations = append(conversations, conv)
		}
		session.State.RUnlock()
	}

	// Build an O(1) guild-cache snapshot under one State read lock before
	// fetching any remaining uncached guilds over REST.
	var uncachedGuilds []struct {
		guild *discordgo.UserGuild
		pos   int
	}
	if session.StateEnabled && session.State != nil {
		session.State.RLock()
		stateByID := make(map[string]*discordgo.Guild, len(session.State.Guilds))
		for _, cached := range session.State.Guilds {
			if cached != nil && !cached.Unavailable && cached.Channels != nil {
				stateByID[cached.ID] = cached
			}
		}
		for _, guild := range guilds {
			guildPos := snap.guildOrder[guild.ID]
			if cached, ok := stateByID[guild.ID]; ok {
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
				conversations = append(conversations, rows...)
				continue
			}
			uncachedGuilds = append(uncachedGuilds, struct {
				guild *discordgo.UserGuild
				pos   int
			}{guild: guild, pos: guildPos})
		}
		session.State.RUnlock()
	} else {
		for _, guild := range guilds {
			uncachedGuilds = append(uncachedGuilds, struct {
				guild *discordgo.UserGuild
				pos   int
			}{guild: guild, pos: snap.guildOrder[guild.ID]})
		}
	}

	// Guild channel requests are independent. A small worker bound prevents a
	// large account from making the inbox wait on hundreds of serial round trips.
	sem := make(chan struct{}, 8)
	var group sync.WaitGroup
	var conversationsMu sync.Mutex
	for _, item := range uncachedGuilds {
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
				applyState,
			)
			conversationsMu.Lock()
			conversations = append(conversations, local...)
			conversationsMu.Unlock()
		}(item.guild, item.pos)
	}
	group.Wait()
	sortWireConversations(conversations)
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
	return s.listMessagesForAccount("", channelID, limit, beforeID)
}

func (s *sidecar) listMessagesForAccount(accountID, channelID string, limit int, beforeID string) ([]wireMessage, error) {
	acct, err := s.resolveAccount(accountID)
	if err != nil {
		return nil, err
	}
	if limit <= 0 {
		limit = 50
	} else if limit > 100 {
		limit = 100
	}
	reqToken := s.accountTokenSnapshot(acct)
	messages, err := acct.session.ChannelMessages(channelID, limit, beforeID, "", "")
	if err != nil {
		s.handleUnauthorizedAccount(acct, reqToken, err)
		return nil, fmt.Errorf("list Discord messages: %w", err)
	}
	result := make([]wireMessage, 0, len(messages))
	for index := len(messages) - 1; index >= 0; index-- {
		result = append(result, s.messageForAccount(acct, messages[index]))
	}
	return result, nil
}

func (s *sidecar) sendMessage(channelID, guildID, content, replyToID, nonce string, paths []string) (wireMessage, error) {
	return s.sendMessageForAccount("", channelID, guildID, content, replyToID, nonce, paths)
}

func (s *sidecar) sendMessageForAccount(accountID, channelID, guildID, content, replyToID, nonce string, paths []string) (wireMessage, error) {
	uploads := make([]sendAttachmentInput, len(paths))
	for idx, p := range paths {
		uploads[idx] = sendAttachmentInput{Path: p}
	}
	return s.sendMessageWithAttachmentsForAccount(accountID, channelID, guildID, content, replyToID, nonce, uploads)
}

func (s *sidecar) recordTransportNonce(actionID string) string {
	transport := discordTransportNonce(actionID)
	if transport == "" || transport == actionID {
		return transport
	}
	s.nonceMu.Lock()
	defer s.nonceMu.Unlock()
	if s.nonceToKey == nil {
		s.nonceToKey = make(map[string]string)
	}
	if _, exists := s.nonceToKey[transport]; !exists {
		for len(s.nonceToKey) >= 1024 && len(s.nonceOrder) > 0 {
			oldest := s.nonceOrder[0]
			s.nonceOrder[0] = ""
			s.nonceOrder = s.nonceOrder[1:]
			delete(s.nonceToKey, oldest)
		}
		if cap(s.nonceOrder) > 2048 {
			s.nonceOrder = append([]string(nil), s.nonceOrder...)
		}
		s.nonceOrder = append(s.nonceOrder, transport)
	}
	s.nonceToKey[transport] = actionID
	return transport
}

func (s *sidecar) resolveTransportNonce(raw string) string {
	if raw == "" {
		return ""
	}
	s.nonceMu.RLock()
	defer s.nonceMu.RUnlock()
	if original, ok := s.nonceToKey[raw]; ok && original != "" {
		return original
	}
	return raw
}

func (s *sidecar) sendMessageWithAttachmentsForAccount(accountID, channelID, guildID, content, replyToID, nonce string, inputs []sendAttachmentInput) (wireMessage, error) {
	defer s.lockChannelSends(channelID)()
	acct, err := s.resolveAccount(accountID)
	if err != nil {
		return wireMessage{}, err
	}
	resolvedID := acct.accountID()
	if receipt, ok := s.lookupReceipt(resolvedID, nonce); ok {
		receiptReqToken := s.accountTokenSnapshot(acct)
		message, fetchErr := acct.session.ChannelMessage(receipt.ChannelID, receipt.MessageID)
		if fetchErr == nil {
			if receipt.AccountID == "" && resolvedID != "" {
				if message != nil && message.Author != nil && message.Author.ID == resolvedID {
					s.adoptLegacyReceipt(resolvedID, nonce, receipt)
					wire := s.messageForAccount(acct, message)
					if wire.Nonce == "" {
						wire.Nonce = nonce
					}
					return wire, nil
				}
				// Legacy receipt belongs to a different account; proceed to send for resolvedID.
			} else {
				wire := s.messageForAccount(acct, message)
				if wire.Nonce == "" {
					wire.Nonce = nonce
				}
				return wire, nil
			}
		} else {
			s.handleUnauthorizedAccount(acct, receiptReqToken, fetchErr)
			return wireMessage{}, fmt.Errorf("verify previous Discord send receipt: %w", fetchErr)
		}
	}
	// The send intent is the only way a request may write to Discord; see
	// write_guard.go. Read paths never carry it.
	intent := withSendIntent(s.ctx)
	options := []discordgo.RequestOption{sendReferer(acct.session, channelID, guildID), discordgo.WithContext(intent)}
	uploadReqToken := s.accountTokenSnapshot(acct)
	attachments, err := uploadAttachmentsWithMeta(intent, acct.session, channelID, inputs, options)
	if err != nil {
		s.handleUnauthorizedAccount(acct, uploadReqToken, err)
		return wireMessage{}, err
	}
	transportNonce := s.recordTransportNonce(nonce)
	payload := &discordgo.MessageSend{Content: content, Nonce: transportNonce, Attachments: attachments}
	if replyToID != "" {
		keepIfMissing := false
		payload.Reference = &discordgo.MessageReference{MessageID: replyToID, ChannelID: channelID, GuildID: guildID, FailIfNotExists: &keepIfMissing}
	}
	sendReqToken := s.accountTokenSnapshot(acct)
	message, err := acct.session.ChannelMessageSendComplex(channelID, payload, options...)
	if err != nil {
		s.handleUnauthorizedAccount(acct, sendReqToken, err)
		return wireMessage{}, fmt.Errorf("send Discord message: %w", err)
	}
	if err := s.recordReceipt(resolvedID, nonce, sendReceipt{AccountID: resolvedID, ChannelID: message.ChannelID, MessageID: message.ID}); err != nil {
		s.emit(event{Event: "receipt.persistence_failed", AccountID: resolvedID, Data: map[string]string{"message": "The delivery receipt could not be saved across restarts."}})
	}
	wire := s.messageForAccount(acct, message)
	if wire.Nonce == "" {
		wire.Nonce = nonce
	}
	return wire, nil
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

var wellKnownAttachmentMIME = map[string]string{
	".png":  "image/png",
	".jpg":  "image/jpeg",
	".jpeg": "image/jpeg",
	".gif":  "image/gif",
	".webp": "image/webp",
	".avif": "image/avif",
	".bmp":  "image/bmp",
	".mp4":  "video/mp4",
	".mov":  "video/quicktime",
	".webm": "video/webm",
	".m4v":  "video/x-m4v",
	".mkv":  "video/x-matroska",
	".mp3":  "audio/mpeg",
	".wav":  "audio/wav",
	".ogg":  "audio/ogg",
	".oga":  "audio/ogg",
	".opus": "audio/opus",
	".m4a":  "audio/mp4",
	".flac": "audio/flac",
	".aac":  "audio/aac",
	".pdf":  "application/pdf",
	".zip":  "application/zip",
	".gz":   "application/gzip",
	".tar":  "application/x-tar",
	".7z":   "application/x-7z-compressed",
	".json": "application/json",
	".csv":  "text/csv",
	".md":   "text/markdown",
	".txt":  "text/plain",
	".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
	".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
	".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
}

func sanitizeMIME(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	mediaType, _, err := mime.ParseMediaType(trimmed)
	if err != nil || !strings.Contains(mediaType, "/") {
		return ""
	}
	return mediaType
}

func attachmentContentType(filename, explicit string) string {
	if clean := sanitizeMIME(explicit); clean != "" {
		return clean
	}
	ext := strings.ToLower(filepath.Ext(filename))
	if ext == "" {
		return ""
	}
	if byExt := sanitizeMIME(mime.TypeByExtension(ext)); byExt != "" {
		return byExt
	}
	return wellKnownAttachmentMIME[ext]
}

// uploadAttachments uses the web client's three-step flow: ask Discord for
// upload slots, PUT each file to its slot, then reference the uploaded
// objects from the message body instead of sending multipart file parts.
func uploadAttachments(ctx context.Context, session *discordgo.Session, channelID string, paths []string, options []discordgo.RequestOption) ([]*discordgo.MessageAttachment, error) {
	inputs := make([]sendAttachmentInput, len(paths))
	for idx, p := range paths {
		inputs[idx] = sendAttachmentInput{Path: p}
	}
	return uploadAttachmentsWithMeta(ctx, session, channelID, inputs, options)
}

func uploadAttachmentsWithMeta(ctx context.Context, session *discordgo.Session, channelID string, inputs []sendAttachmentInput, options []discordgo.RequestOption) ([]*discordgo.MessageAttachment, error) {
	if len(inputs) == 0 {
		return nil, nil
	}
	if len(inputs) > maxAttachmentCount {
		return nil, fmt.Errorf("Discord messages support at most %d attachments", maxAttachmentCount)
	}
	uploads := make([]pendingUpload, 0, len(inputs))
	total := 0
	for _, input := range inputs {
		name := filepath.Base(input.Path)
		if explicitName := filepath.Base(strings.TrimSpace(input.Filename)); explicitName != "" && explicitName != "." && explicitName != string(filepath.Separator) {
			name = explicitName
		}
		data, err := os.ReadFile(input.Path)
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
		uploads = append(uploads, pendingUpload{
			name:        name,
			contentType: attachmentContentType(name, input.ContentType),
			data:        data,
		})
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

	slotsByID := make(map[int64]*discordgo.FilePrepareResult, len(slots.Attachments))
	for _, slot := range slots.Attachments {
		if slot != nil {
			slotsByID[slot.ID] = slot
		}
	}

	attachments := make([]*discordgo.MessageAttachment, len(uploads))
	for index, upload := range uploads {
		slot := slotsByID[int64(index)]
		if slot == nil {
			slot = slots.Attachments[index]
		}
		if slot == nil || !strings.HasPrefix(strings.ToLower(slot.UploadURL), "https://") || slot.UploadFilename == "" {
			return nil, errors.New("Discord returned an incomplete attachment upload plan")
		}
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
	s.receiptMu.Lock()
	defer s.receiptMu.Unlock()
	_ = json.Unmarshal(data, &s.receipts)
}

func (s *sidecar) saveReceiptsLocked() error {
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
	return s.messageForAccount(nil, message)
}

func (s *sidecar) messageForAccount(acct *discordAccount, message *discordgo.Message) wireMessage {
	wire := s.buildWireMessage(acct, message)
	if wire.Nonce != "" {
		wire.Nonce = s.resolveTransportNonce(wire.Nonce)
	}
	return wire
}

func (s *sidecar) buildWireMessage(acct *discordAccount, message *discordgo.Message) wireMessage {
	if message == nil {
		return wireMessage{}
	}
	s.mu.RLock()
	selfID := ""
	if acct != nil && !acct.legacy {
		if acct.self != nil {
			selfID = acct.self.ID
		} else {
			selfID = acct.id
		}
	} else if s.self != nil {
		selfID = s.self.ID
	}
	s.mu.RUnlock()
	isSelfUser := func(user *discordgo.User) bool {
		return user != nil && selfID != "" && user.ID == selfID
	}
	attachments := make([]wireAttachment, 0, len(message.Attachments))
	for _, attachment := range message.Attachments {
		if attachment == nil {
			continue
		}
		ct := attachment.ContentType
		if ct == "" {
			ct = attachmentContentType(attachment.Filename, "")
		}
		attachments = append(attachments, wireAttachment{
			ID:           attachment.ID,
			Filename:     attachment.Filename,
			ContentType:  ct,
			Size:         attachment.Size,
			URL:          attachment.URL,
			ProxyURL:     attachment.ProxyURL,
			Width:        attachment.Width,
			Height:       attachment.Height,
			Description:  attachment.Description,
			DurationSecs: attachment.DurationSeconds,
			Flags:        uint32(attachment.Flags),
		})
	}
	var stickers []wireSticker
	if len(message.StickerItems) > 0 {
		stickers = make([]wireSticker, 0, len(message.StickerItems))
		for _, sticker := range message.StickerItems {
			if sticker == nil || sticker.ID == "" {
				continue
			}
			stickerURL := ""
			if sticker.FormatType != discordgo.StickerFormatTypeLottie {
				stickerURL = sticker.URL()
			}
			stickers = append(stickers, wireSticker{
				ID:         sticker.ID,
				Name:       sticker.Name,
				FormatType: int(sticker.FormatType),
				URL:        stickerURL,
			})
		}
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
		AccountID:   selfID,
		ChannelID:   message.ChannelID,
		GuildID:     message.GuildID,
		Content:     message.Content,
		Timestamp:   safeTimestamp(message.Timestamp),
		Author:      participantFromUser(message.Author, isSelfUser(message.Author)),
		Attachments: attachments,
		Stickers:    stickers,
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
	if errors.Is(err, errAccountRequired) {
		return "account_required"
	}
	if errors.Is(err, errAccountNotFound) {
		return "account_not_found"
	}
	var rlErr *discordRateLimitError
	if errors.As(err, &rlErr) {
		return "rate_limited"
	}
	if errors.Is(err, errDiscordCaptchaRequired) {
		return "captcha_required"
	}
	var blocked *discordLoginBlockedError
	if errors.As(err, &blocked) {
		return "discord_blocked_40333"
	}
	var apiError *discordgo.RESTError
	if errors.As(err, &apiError) && apiError.Response != nil {
		switch apiError.Response.StatusCode {
		case http.StatusForbidden:
			return "permission_denied"
		case http.StatusNotFound:
			return "not_found"
		case http.StatusUnauthorized:
			return "authentication_failed"
		case http.StatusTooManyRequests:
			return "rate_limited"
		case http.StatusBadRequest:
			return "invalid_request"
		case http.StatusRequestEntityTooLarge:
			return "payload_too_large"
		}
	}
	var coded *codedError
	if errors.As(err, &coded) {
		return coded.code
	}
	return "transport_failed"
}
