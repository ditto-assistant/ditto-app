package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/bwmarrin/discordgo"
)

type readStateEntry struct {
	LastMessageID string
	MentionCount  int
}

type wireReaction struct {
	Emoji           string `json:"emoji,omitempty"`
	CustomEmojiID   string `json:"customEmojiId,omitempty"`
	CustomEmojiName string `json:"customEmojiName,omitempty"`
	Animated        bool   `json:"animated,omitempty"`
	EmojiURL        string `json:"emojiUrl,omitempty"`
	Count           int    `json:"count"`
	ByMe            bool   `json:"byMe"`
}

type wireEmbedField struct {
	Name   string `json:"name,omitempty"`
	Value  string `json:"value,omitempty"`
	Inline bool   `json:"inline,omitempty"`
}

type wireEmbed struct {
	Type              string           `json:"type,omitempty"`
	Title             string           `json:"title,omitempty"`
	Description       string           `json:"description,omitempty"`
	URL               string           `json:"url,omitempty"`
	AuthorName        string           `json:"authorName,omitempty"`
	FooterText        string           `json:"footerText,omitempty"`
	ImageURL          string           `json:"imageUrl,omitempty"`
	ImageProxyURL     string           `json:"imageProxyUrl,omitempty"`
	ThumbnailURL      string           `json:"thumbnailUrl,omitempty"`
	ThumbnailProxyURL string           `json:"thumbnailProxyUrl,omitempty"`
	VideoURL          string           `json:"videoUrl,omitempty"`
	VideoProxyURL     string           `json:"videoProxyUrl,omitempty"`
	Color             int              `json:"color,omitempty"`
	Fields            []wireEmbedField `json:"fields,omitempty"`
}

type wireRefreshedAttachmentURL struct {
	Original  string `json:"original"`
	Refreshed string `json:"refreshed"`
}

type wireGuildEmoji struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Animated  bool   `json:"animated,omitempty"`
	URL       string `json:"url"`
	GuildID   string `json:"guildId,omitempty"`
	GuildName string `json:"guildName,omitempty"`
}

func discordEmojiCDNURL(id string, animated bool) string {
	if id == "" {
		return ""
	}
	ext := "webp"
	if animated {
		ext = "gif"
	}
	return fmt.Sprintf("https://cdn.discordapp.com/emojis/%s.%s?size=48", id, ext)
}

func wireReactionFromEmoji(emoji *discordgo.Emoji, count int, byMe bool) wireReaction {
	if emoji == nil {
		return wireReaction{Count: count, ByMe: byMe}
	}
	if emoji.ID != "" {
		prefix := "discord:"
		if emoji.Animated {
			prefix = "discord:a:"
		}
		return wireReaction{
			Emoji:           ":" + emoji.Name + ":",
			CustomEmojiID:   prefix + emoji.Name + ":" + emoji.ID,
			CustomEmojiName: emoji.Name,
			Animated:        emoji.Animated,
			EmojiURL:        discordEmojiCDNURL(emoji.ID, emoji.Animated),
			Count:           count,
			ByMe:            byMe,
		}
	}
	return wireReaction{
		Emoji: emoji.Name,
		Count: count,
		ByMe:  byMe,
	}
}

// discordEmojiParam converts a Ditto reaction key or unicode emoji into the
// path segment Discord's reaction REST endpoints expect.
func discordEmojiParam(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || len(trimmed) > 128 {
		return "", invalidRequest("emoji is required")
	}
	if strings.HasPrefix(trimmed, "discord:a:") {
		rest := strings.TrimPrefix(trimmed, "discord:a:")
		name, id, ok := strings.Cut(rest, ":")
		if !ok || name == "" || !isSnowflake(id) {
			return "", errors.New("invalid Discord custom emoji")
		}
		return url.PathEscape(name) + ":" + id, nil
	}
	if strings.HasPrefix(trimmed, "discord:") {
		rest := strings.TrimPrefix(trimmed, "discord:")
		name, id, ok := strings.Cut(rest, ":")
		if !ok || name == "" || !isSnowflake(id) {
			return "", errors.New("invalid Discord custom emoji")
		}
		return url.PathEscape(name) + ":" + id, nil
	}
	return url.PathEscape(trimmed), nil
}

func isSnowflake(value string) bool {
	if len(value) < 5 || len(value) > 25 {
		return false
	}
	for _, r := range value {
		if r < '0' || r > '9' {
			return false
		}
	}
	return true
}

func compareSnowflakes(a, b string) int {
	ai, aErr := strconv.ParseUint(a, 10, 64)
	bi, bErr := strconv.ParseUint(b, 10, 64)
	if aErr == nil && bErr == nil {
		if ai < bi {
			return -1
		}
		if ai > bi {
			return 1
		}
		return 0
	}
	return strings.Compare(a, b)
}

func (s *sidecar) recordReadyStateForAccount(acct *discordAccount, ready *discordgo.Ready, expectedGen uint64) {
	if ready == nil || acct == nil {
		return
	}
	var persistAccountID string
	var persistToken string
	s.mu.Lock()
	if !s.isAccountGenerationCurrentLocked(acct, expectedGen) {
		s.mu.Unlock()
		return
	}
	if acct.legacy {
		if s.readStates == nil {
			s.readStates = make(map[string]readStateEntry)
		}
		if ready.ReadState != nil {
			for _, entry := range ready.ReadState.Entries {
				if entry == nil || entry.ID == "" {
					continue
				}
				s.readStates[entry.ID] = readStateEntry{
					LastMessageID: string(entry.LastMessageID),
					MentionCount:  entry.MentionCount,
				}
			}
		}
		if ready.Settings != nil && len(ready.Settings.GuildPositions) > 0 {
			s.guildOrder = make(map[string]int, len(ready.Settings.GuildPositions))
			for idx, guildID := range ready.Settings.GuildPositions {
				s.guildOrder[guildID] = idx + 1
			}
		}
		if len(ready.Relationships) > 0 {
			s.relationships = make(map[string]*discordgo.Relationship, len(ready.Relationships))
			for _, rel := range ready.Relationships {
				if rel != nil && rel.ID != "" {
					s.relationships[rel.ID] = rel
				}
			}
		}
		if len(ready.Users) > 0 {
			s.readyUsers = make(map[string]*discordgo.User, len(ready.Users))
			for _, u := range ready.Users {
				if u != nil && u.ID != "" {
					s.readyUsers[u.ID] = u
				}
			}
		}
	} else {
		if acct.readStates == nil {
			acct.readStates = make(map[string]readStateEntry)
		}
		if ready.ReadState != nil {
			for _, entry := range ready.ReadState.Entries {
				if entry == nil || entry.ID == "" {
					continue
				}
				acct.readStates[entry.ID] = readStateEntry{
					LastMessageID: string(entry.LastMessageID),
					MentionCount:  entry.MentionCount,
				}
			}
		}
		if ready.Settings != nil && len(ready.Settings.GuildPositions) > 0 {
			acct.guildOrder = make(map[string]int, len(ready.Settings.GuildPositions))
			for idx, guildID := range ready.Settings.GuildPositions {
				acct.guildOrder[guildID] = idx + 1
			}
		}
		if len(ready.Relationships) > 0 {
			acct.relationships = make(map[string]*discordgo.Relationship, len(ready.Relationships))
			for _, rel := range ready.Relationships {
				if rel != nil && rel.ID != "" {
					acct.relationships[rel.ID] = rel
				}
			}
		}
		if len(ready.Users) > 0 {
			acct.readyUsers = make(map[string]*discordgo.User, len(ready.Users))
			for _, u := range ready.Users {
				if u != nil && u.ID != "" {
					acct.readyUsers[u.ID] = u
				}
			}
		}
	}
	acct.markReady()
	if refreshed := strings.TrimSpace(ready.AuthToken); refreshed != "" {
		if acctID := acct.accountID(); acctID != "" {
			acct.token = refreshed
			if acct.legacy {
				s.legacyToken = refreshed
			}
			persistAccountID = acctID
			persistToken = refreshed
		}
	}
	isLegacy := acct.legacy
	s.mu.Unlock()

	if persistAccountID != "" && persistToken != "" {
		// Persist rotated auth_token from READY so restarts do not attempt the
		// invalidated pre-rotation token (lock ordering: credMu -> mu). Always
		// attempt Save on a non-empty READY auth_token so a transient save error
		// retries on the next READY.
		s.credMu.Lock()
		s.mu.RLock()
		currentToken := acct.token
		if isLegacy {
			currentToken = s.legacyToken
		}
		stillCurrent := s.isAccountGenerationCurrentLocked(acct, expectedGen) && currentToken == persistToken
		s.mu.RUnlock()
		var saveErr error
		if stillCurrent {
			if isLegacy {
				saveErr = s.sessionVault().SaveMigratedLegacy(persistAccountID, persistToken)
			} else {
				saveErr = s.sessionVault().Save(persistAccountID, persistToken)
			}
		}
		s.credMu.Unlock()
		if saveErr != nil {
			s.emit(event{Event: "connection.error", AccountID: persistAccountID, Data: map[string]string{
				"message": "Could not save the refreshed Discord credential in the encrypted local store.",
			}})
		}
	}
}

func (s *sidecar) recordAckForAccount(acct *discordAccount, channelID, messageID string, expectedGen uint64) bool {
	if channelID == "" || acct == nil {
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.isAccountGenerationCurrentLocked(acct, expectedGen) {
		return false
	}
	if acct.legacy {
		if s.readStates == nil {
			s.readStates = make(map[string]readStateEntry)
		}
		s.readStates[channelID] = readStateEntry{LastMessageID: messageID, MentionCount: 0}
		return true
	}
	if acct.readStates == nil {
		acct.readStates = make(map[string]readStateEntry)
	}
	acct.readStates[channelID] = readStateEntry{
		LastMessageID: messageID,
		MentionCount:  0,
	}
	return true
}

func (s *sidecar) readStateFor(channelID string) (readStateEntry, bool) {
	acct, err := s.resolveAccount("")
	if err != nil {
		s.mu.RLock()
		defer s.mu.RUnlock()
		if s.readStates == nil {
			return readStateEntry{}, false
		}
		entry, ok := s.readStates[channelID]
		return entry, ok
	}
	return s.readStateForAccount(acct, channelID)
}

func (s *sidecar) readStateForAccount(acct *discordAccount, channelID string) (readStateEntry, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var states map[string]readStateEntry
	if acct == nil || acct.legacy {
		states = s.readStates
	} else {
		states = acct.readStates
	}
	if states == nil {
		return readStateEntry{}, false
	}
	entry, ok := states[channelID]
	return entry, ok
}

func (s *sidecar) guildPositionForAccount(acct *discordAccount, guildID string) int {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var order map[string]int
	if acct == nil || acct.legacy {
		order = s.guildOrder
	} else {
		order = acct.guildOrder
	}
	if order == nil {
		return 0
	}
	return order[guildID]
}

func (s *sidecar) applyReadState(conv *wireConversation) {
	acct, err := s.resolveAccount("")
	if err != nil {
		s.applyReadStateForAccount(nil, conv)
		return
	}
	s.applyReadStateForAccount(acct, conv)
}

func (s *sidecar) applyReadStateForAccount(acct *discordAccount, conv *wireConversation) {
	if conv == nil || conv.ID == "" {
		return
	}
	if acct != nil && acct.accountID() != "" && conv.AccountID == "" {
		conv.AccountID = acct.accountID()
	}
	entry, ok := s.readStateForAccount(acct, conv.ID)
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

func (s *sidecar) editMessage(accountID, channelID, guildID, messageID, content string) (wireMessage, error) {
	acct, err := s.resolveAccount(accountID)
	if err != nil {
		return wireMessage{}, err
	}
	if channelID == "" || messageID == "" || strings.TrimSpace(content) == "" {
		return wireMessage{}, invalidRequest("channelId, messageId, and content are required")
	}
	intent := withExplicitWriteIntent(s.ctx)
	options := []discordgo.RequestOption{sendReferer(acct.session, channelID, guildID), discordgo.WithContext(intent)}
	message, err := acct.session.ChannelMessageEdit(channelID, messageID, content, options...)
	if err != nil {
		return wireMessage{}, fmt.Errorf("edit Discord message: %w", err)
	}
	return s.messageForAccount(acct, message), nil
}

func (s *sidecar) deleteMessage(accountID, channelID, guildID, messageID string) (map[string]any, error) {
	acct, err := s.resolveAccount(accountID)
	if err != nil {
		return nil, err
	}
	if channelID == "" || messageID == "" {
		return nil, invalidRequest("channelId and messageId are required")
	}
	intent := withExplicitWriteIntent(s.ctx)
	options := []discordgo.RequestOption{sendReferer(acct.session, channelID, guildID), discordgo.WithContext(intent)}
	if err := acct.session.ChannelMessageDelete(channelID, messageID, options...); err != nil {
		return nil, fmt.Errorf("delete Discord message: %w", err)
	}
	res := map[string]any{"deleted": true, "id": messageID, "channelId": channelID}
	if id := acct.accountID(); id != "" {
		res["accountId"] = id
	}
	return res, nil
}

func (s *sidecar) reactMessage(accountID, channelID, guildID, messageID, emoji string, remove bool) (map[string]any, error) {
	acct, err := s.resolveAccount(accountID)
	if err != nil {
		return nil, err
	}
	if channelID == "" || messageID == "" {
		return nil, invalidRequest("channelId and messageId are required")
	}
	param, err := discordEmojiParam(emoji)
	if err != nil {
		return nil, err
	}
	intent := withExplicitWriteIntent(s.ctx)
	options := []discordgo.RequestOption{sendReferer(acct.session, channelID, guildID), discordgo.WithContext(intent)}
	if remove {
		if err := acct.session.MessageReactionRemove(channelID, messageID, param, "@me", options...); err != nil {
			return nil, fmt.Errorf("remove Discord reaction: %w", err)
		}
	} else {
		if err := acct.session.MessageReactionAdd(channelID, messageID, param, options...); err != nil {
			return nil, fmt.Errorf("add Discord reaction: %w", err)
		}
	}
	res := map[string]any{"ok": true, "channelId": channelID, "messageId": messageID, "emoji": emoji, "removed": remove}
	if id := acct.accountID(); id != "" {
		res["accountId"] = id
	}
	return res, nil
}

func (s *sidecar) listPins(accountID, channelID string) ([]wireMessage, error) {
	acct, err := s.resolveAccount(accountID)
	if err != nil {
		return nil, err
	}
	if channelID == "" {
		return nil, invalidRequest("channelId is required")
	}
	pins, err := acct.session.ChannelMessagesPinned(channelID, nil, 50)
	if err != nil {
		return nil, fmt.Errorf("list Discord pinned messages: %w", err)
	}
	if pins == nil {
		return []wireMessage{}, nil
	}
	result := make([]wireMessage, 0, len(pins.Items))
	for _, item := range pins.Items {
		if item == nil || item.Message == nil {
			continue
		}
		wire := s.messageForAccount(acct, item.Message)
		wire.Pinned = true
		result = append(result, wire)
	}
	return result, nil
}

func (s *sidecar) setPinMessage(accountID, channelID, guildID, messageID string, pinned bool) (map[string]any, error) {
	acct, err := s.resolveAccount(accountID)
	if err != nil {
		return nil, err
	}
	if channelID == "" || messageID == "" {
		return nil, invalidRequest("channelId and messageId are required")
	}
	intent := withExplicitWriteIntent(s.ctx)
	options := []discordgo.RequestOption{sendReferer(acct.session, channelID, guildID), discordgo.WithContext(intent)}
	if pinned {
		if err := acct.session.ChannelMessagePin(channelID, messageID, options...); err != nil {
			return nil, fmt.Errorf("pin Discord message: %w", err)
		}
	} else {
		if err := acct.session.ChannelMessageUnpin(channelID, messageID, options...); err != nil {
			return nil, fmt.Errorf("unpin Discord message: %w", err)
		}
	}
	res := map[string]any{"pinned": pinned, "channelId": channelID, "messageId": messageID}
	if id := acct.accountID(); id != "" {
		res["accountId"] = id
	}
	return res, nil
}

func (s *sidecar) sendTyping(accountID, channelID, guildID string) (map[string]any, error) {
	acct, err := s.resolveAccount(accountID)
	if err != nil {
		return nil, err
	}
	if channelID == "" {
		return nil, invalidRequest("channelId is required")
	}
	intent := withExplicitWriteIntent(s.ctx)
	options := []discordgo.RequestOption{sendReferer(acct.session, channelID, guildID), discordgo.WithContext(intent)}
	if err := acct.session.ChannelTyping(channelID, options...); err != nil {
		return nil, fmt.Errorf("send Discord typing indicator: %w", err)
	}
	return map[string]any{"ok": true}, nil
}

func (s *sidecar) ackChannel(accountID, channelID, messageID string) (map[string]any, error) {
	acct, err := s.resolveAccount(accountID)
	if err != nil {
		return nil, err
	}
	if channelID == "" || messageID == "" {
		return nil, invalidRequest("channelId and messageId are required")
	}
	gen := s.accountGeneration(acct)
	intent := withExplicitWriteIntent(s.ctx)
	options := []discordgo.RequestOption{sendReferer(acct.session, channelID, ""), discordgo.WithContext(intent)}
	if _, err := acct.session.ChannelMessageAckNoToken(channelID, messageID, options...); err != nil {
		return nil, fmt.Errorf("mark Discord channel read: %w", err)
	}
	acctID := acct.accountID()
	if s.recordAckForAccount(acct, channelID, messageID, gen) {
		data := map[string]string{"channelId": channelID, "messageId": messageID}
		if acctID != "" {
			data["accountId"] = acctID
		}
		s.emit(event{Event: "channel.ack", AccountID: acctID, Data: data})
	}
	res := map[string]any{"ok": true, "channelId": channelID, "messageId": messageID}
	if acctID != "" {
		res["accountId"] = acctID
	}
	return res, nil
}

func (s *sidecar) listMembers(accountID, channelID, guildID, query string, limit int) ([]wireParticipant, error) {
	acct, err := s.resolveAccount(accountID)
	if err != nil {
		return nil, err
	}
	session := acct.session
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	needle := strings.ToLower(strings.TrimSpace(query))
	seen := make(map[string]bool)
	participants := make([]wireParticipant, 0, limit)
	addUser := func(user *discordgo.User, nick string) {
		if user == nil || user.ID == "" || seen[user.ID] {
			return
		}
		p := participantFromUser(user, s.isSelfForAccount(acct, user))
		if nick != "" {
			p.DisplayName = nick
		}
		if needle != "" &&
			!strings.Contains(strings.ToLower(p.DisplayName), needle) &&
			!strings.Contains(strings.ToLower(p.Handle), needle) {
			return
		}
		seen[user.ID] = true
		participants = append(participants, p)
	}

	if session.State != nil {
		if guildID == "" && channelID != "" {
			if ch, chErr := session.State.Channel(channelID); chErr == nil && ch != nil {
				guildID = ch.GuildID
				for _, recipient := range ch.Recipients {
					addUser(recipient, "")
				}
			}
		}
		if guildID != "" {
			session.State.RLock()
			for _, g := range session.State.Guilds {
				if g.ID != guildID {
					continue
				}
				for _, m := range g.Members {
					if m != nil && m.User != nil {
						addUser(m.User, m.Nick)
					}
				}
				break
			}
			session.State.RUnlock()
		}
	}

	if guildID == "" && channelID != "" && len(participants) == 0 {
		if ch, chErr := session.Channel(channelID); chErr == nil && ch != nil {
			guildID = ch.GuildID
			for _, recipient := range ch.Recipients {
				addUser(recipient, "")
			}
		}
	}

	// For a guild query where the local cache has few matches, run a read-only
	// member search (GET) to discover server members.
	if guildID != "" && needle != "" && len(participants) < limit {
		found, searchErr := session.GuildMembersSearch(guildID, needle, limit)
		if searchErr != nil {
			return nil, fmt.Errorf("search Discord guild members: %w", searchErr)
		}
		for _, m := range found {
			if m != nil && m.User != nil {
				addUser(m.User, m.Nick)
			}
		}
	}

	sort.SliceStable(participants, func(i, j int) bool {
		return strings.ToLower(participants[i].DisplayName) < strings.ToLower(participants[j].DisplayName)
	})
	if len(participants) > limit {
		participants = participants[:limit]
	}
	return participants, nil
}

func (s *sidecar) listFriends(accountID string) ([]wireParticipant, error) {
	acct, err := s.resolveAccount(accountID)
	if err != nil {
		return nil, err
	}
	session := acct.session
	seen := make(map[string]bool)
	friends := make([]wireParticipant, 0)
	addUser := func(user *discordgo.User, nick string) {
		if user == nil || user.ID == "" || seen[user.ID] || s.isSelfForAccount(acct, user) {
			return
		}
		seen[user.ID] = true
		p := participantFromUser(user, false)
		if nick != "" {
			p.DisplayName = nick
		}
		friends = append(friends, p)
	}

	// Collect recipients from existing DMs / Group DMs in gateway state.
	if session.State != nil {
		session.State.RLock()
		for _, ch := range session.State.PrivateChannels {
			for _, recipient := range ch.Recipients {
				addUser(recipient, "")
			}
		}
		// Include friends from READY relationships using READY users and guild member caches.
		s.mu.RLock()
		srcRels := acct.relationships
		srcReadyUsers := acct.readyUsers
		if acct.legacy {
			srcRels = s.relationships
			srcReadyUsers = s.readyUsers
		}
		rels := make([]*discordgo.Relationship, 0, len(srcRels))
		for _, rel := range srcRels {
			if rel != nil && rel.Type == discordgo.RelationshipFriend {
				rels = append(rels, rel)
			}
		}
		readyUsers := make(map[string]*discordgo.User, len(srcReadyUsers))
		for id, u := range srcReadyUsers {
			readyUsers[id] = u
		}
		s.mu.RUnlock()
		if len(rels) > 0 {
			relByID := make(map[string]*discordgo.Relationship, len(rels))
			for _, rel := range rels {
				relByID[rel.ID] = rel
				if u := readyUsers[rel.ID]; u != nil {
					addUser(u, rel.Nickname)
				}
			}
			for _, g := range session.State.Guilds {
				for _, m := range g.Members {
					if m != nil && m.User != nil {
						if rel, ok := relByID[m.User.ID]; ok {
							addUser(m.User, rel.Nickname)
						}
					}
				}
			}
		}
		session.State.RUnlock()
	}

	channels, chErr := session.UserChannels()
	if chErr != nil {
		if len(friends) == 0 {
			return nil, fmt.Errorf("list Discord direct messages for friends: %w", chErr)
		}
	} else {
		for _, ch := range channels {
			for _, recipient := range ch.Recipients {
				addUser(recipient, "")
			}
		}
	}

	sort.SliceStable(friends, func(i, j int) bool {
		return strings.ToLower(friends[i].DisplayName) < strings.ToLower(friends[j].DisplayName)
	})
	return friends, nil
}

func (s *sidecar) openDM(accountID, userID string) (wireConversation, error) {
	acct, err := s.resolveAccount(accountID)
	if err != nil {
		return wireConversation{}, err
	}
	session := acct.session
	if !isSnowflake(userID) {
		return wireConversation{}, invalidRequest("a valid Discord userId is required")
	}
	intent := withExplicitWriteIntent(s.ctx)
	channel, err := session.UserChannelCreate(userID, discordgo.WithContext(intent))
	if err != nil {
		return wireConversation{}, fmt.Errorf("open Discord direct message: %w", err)
	}
	if session.StateEnabled && session.State != nil {
		_ = session.State.ChannelAdd(channel)
	}
	conv := conversationFromChannel(channel, "", "", "")
	s.applyReadStateForAccount(acct, &conv)
	acctID := acct.accountID()
	data := map[string]string{"reason": "dm.open", "channelId": conv.ID}
	if acctID != "" {
		data["accountId"] = acctID
	}
	s.emit(event{Event: "directory.changed", AccountID: acctID, Data: data})
	return conv, nil
}

func (s *sidecar) createThread(accountID, channelID, guildID, messageID, name string, autoArchive int) (wireConversation, error) {
	acct, err := s.resolveAccount(accountID)
	if err != nil {
		return wireConversation{}, err
	}
	session := acct.session
	name = strings.TrimSpace(name)
	if channelID == "" || name == "" {
		return wireConversation{}, invalidRequest("channelId and thread name are required")
	}
	if runes := []rune(name); len(runes) > 100 {
		name = string(runes[:100])
	}
	switch autoArchive {
	case 60, 1440, 4320, 10080:
	default:
		autoArchive = 1440
	}
	intent := withExplicitWriteIntent(s.ctx)
	options := []discordgo.RequestOption{sendReferer(session, channelID, guildID), discordgo.WithContext(intent)}
	var thread *discordgo.Channel
	if messageID != "" {
		thread, err = session.MessageThreadStart(channelID, messageID, name, autoArchive, options...)
	} else {
		thread, err = session.ThreadStart(channelID, name, discordgo.ChannelTypeGuildPublicThread, autoArchive, options...)
	}
	if err != nil {
		return wireConversation{}, fmt.Errorf("create Discord thread: %w", err)
	}
	guildName := ""
	guildAvatar := ""
	if session.StateEnabled && session.State != nil {
		_ = session.State.ChannelAdd(thread)
		if g, gErr := session.State.Guild(thread.GuildID); gErr == nil && g != nil {
			guildName = g.Name
			guildAvatar = guildIconURL(&discordgo.UserGuild{ID: g.ID, Icon: g.Icon})
		}
	}
	if guildID == "" {
		guildID = thread.GuildID
	}
	conv := conversationFromChannel(thread, guildID, guildName, guildAvatar)
	s.applyReadStateForAccount(acct, &conv)
	acctID := acct.accountID()
	data := map[string]string{"reason": "thread.create", "channelId": conv.ID}
	if acctID != "" {
		data["accountId"] = acctID
	}
	s.emit(event{Event: "directory.changed", AccountID: acctID, Data: data})
	return conv, nil
}

func (s *sidecar) listGuildEmojis(accountID, guildID string) ([]wireGuildEmoji, error) {
	acct, err := s.resolveAccount(accountID)
	if err != nil {
		return nil, err
	}
	session := acct.session
	result := make([]wireGuildEmoji, 0)
	if session.State == nil {
		return result, nil
	}
	session.State.RLock()
	defer session.State.RUnlock()
	for _, g := range session.State.Guilds {
		if guildID != "" && g.ID != guildID {
			continue
		}
		for _, emoji := range g.Emojis {
			if emoji == nil || emoji.ID == "" || emoji.Name == "" || !emoji.Available {
				continue
			}
			result = append(result, wireGuildEmoji{
				ID:        emoji.ID,
				Name:      emoji.Name,
				Animated:  emoji.Animated,
				URL:       discordEmojiCDNURL(emoji.ID, emoji.Animated),
				GuildID:   g.ID,
				GuildName: g.Name,
			})
		}
	}
	sort.SliceStable(result, func(i, j int) bool {
		if result[i].GuildName != result[j].GuildName {
			return strings.ToLower(result[i].GuildName) < strings.ToLower(result[j].GuildName)
		}
		return strings.ToLower(result[i].Name) < strings.ToLower(result[j].Name)
	})
	return result, nil
}

func (s *sidecar) resolveTypingDisplayName(acct *discordAccount, session *discordgo.Session, evt *discordgo.TypingStart) string {
	if evt == nil {
		return "Someone"
	}
	if session != nil && session.State != nil {
		if evt.GuildID != "" {
			if member, err := session.State.Member(evt.GuildID, evt.UserID); err == nil && member != nil {
				if member.Nick != "" {
					return member.Nick
				}
				if member.User != nil {
					return participantFromUser(member.User, false).DisplayName
				}
			}
		}
		if ch, err := session.State.Channel(evt.ChannelID); err == nil && ch != nil {
			for _, recipient := range ch.Recipients {
				if recipient != nil && recipient.ID == evt.UserID {
					return participantFromUser(recipient, false).DisplayName
				}
			}
		}
	}
	s.mu.RLock()
	var cached *discordgo.User
	if acct != nil && !acct.legacy && acct.readyUsers != nil {
		cached = acct.readyUsers[evt.UserID]
	} else if s.readyUsers != nil {
		cached = s.readyUsers[evt.UserID]
	}
	s.mu.RUnlock()
	if cached != nil {
		return participantFromUser(cached, false).DisplayName
	}
	return "Someone"
}

func (s *sidecar) isSelfIDForAccount(acct *discordAccount, userID string) bool {
	if userID == "" {
		return false
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	if acct != nil && !acct.legacy {
		return acct.self != nil && acct.self.ID == userID
	}
	return s.self != nil && s.self.ID == userID
}

func (s *sidecar) isSelfForAccount(acct *discordAccount, user *discordgo.User) bool {
	return user != nil && s.isSelfIDForAccount(acct, user.ID)
}

func embedsFromMessage(embeds []*discordgo.MessageEmbed) []wireEmbed {
	if len(embeds) == 0 {
		return nil
	}
	out := make([]wireEmbed, 0, len(embeds))
	for _, embed := range embeds {
		if embed == nil {
			continue
		}
		w := wireEmbed{
			Type:        string(embed.Type),
			Title:       embed.Title,
			Description: embed.Description,
			URL:         embed.URL,
			Color:       embed.Color,
		}
		if embed.Author != nil {
			w.AuthorName = embed.Author.Name
		}
		if embed.Footer != nil {
			w.FooterText = embed.Footer.Text
		}
		if embed.Image != nil {
			w.ImageURL = embed.Image.URL
			w.ImageProxyURL = embed.Image.ProxyURL
		}
		if embed.Thumbnail != nil {
			w.ThumbnailURL = embed.Thumbnail.URL
			w.ThumbnailProxyURL = embed.Thumbnail.ProxyURL
		}
		if embed.Video != nil {
			w.VideoURL = embed.Video.URL
			w.VideoProxyURL = embed.Video.ProxyURL
		}
		if len(embed.Fields) > 0 {
			fields := make([]wireEmbedField, 0, len(embed.Fields))
			for _, field := range embed.Fields {
				if field == nil || (field.Name == "" && field.Value == "") {
					continue
				}
				fields = append(fields, wireEmbedField{
					Name:   field.Name,
					Value:  field.Value,
					Inline: field.Inline,
				})
			}
			if len(fields) > 0 {
				w.Fields = fields
			}
		}
		if w.Title != "" || w.Description != "" || w.URL != "" || w.AuthorName != "" || w.FooterText != "" || w.ImageURL != "" || w.ImageProxyURL != "" || w.ThumbnailURL != "" || w.ThumbnailProxyURL != "" || w.VideoURL != "" || w.VideoProxyURL != "" || len(w.Fields) > 0 {
			out = append(out, w)
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

const maxRefreshAttachmentURLs = 25

func isDiscordAttachmentCDNURL(raw string) bool {
	parsed, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || parsed.Scheme != "https" || parsed.User != nil || parsed.Port() != "" {
		return false
	}
	host := strings.ToLower(parsed.Hostname())
	return host == "cdn.discordapp.com" || host == "media.discordapp.net"
}

func attachmentURLPathKey(raw string) string {
	parsed, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return ""
	}
	return strings.TrimRight(parsed.Path, "/")
}

// refreshAttachmentURLs re-signs expiring Discord CDN URLs using the exact
// owning account's session. When Discord's refresh-urls endpoint fails or omits
// a URL and channelId+messageId are supplied, falls back to reading that
// message via the same account session and matching attachments by path.
func (s *sidecar) refreshAttachmentURLs(accountID string, rawURLs []string, channelID, messageID string) (map[string]any, error) {
	acct, err := s.resolveAccount(accountID)
	if err != nil {
		return nil, err
	}
	if len(rawURLs) == 0 || len(rawURLs) > maxRefreshAttachmentURLs {
		return nil, fmt.Errorf("provide between 1 and %d attachment URLs to refresh", maxRefreshAttachmentURLs)
	}
	urls := make([]string, 0, len(rawURLs))
	seen := make(map[string]bool, len(rawURLs))
	for _, raw := range rawURLs {
		trimmed := strings.TrimSpace(raw)
		if !isDiscordAttachmentCDNURL(trimmed) {
			return nil, errors.New("only Discord CDN attachment URLs can be refreshed")
		}
		if seen[trimmed] {
			continue
		}
		seen[trimmed] = true
		urls = append(urls, trimmed)
	}

	refreshedByOriginal := make(map[string]string, len(urls))
	endpoint := discordgo.EndpointAPI + "attachments/refresh-urls"
	reqBody := map[string]any{"attachment_urls": urls}
	refreshCtx := withAttachmentRefreshIntent(s.ctx)
	respBytes, refreshErr := acct.session.RequestWithBucketID(
		http.MethodPost,
		endpoint,
		reqBody,
		endpoint,
		discordgo.WithContext(refreshCtx),
	)
	if refreshErr == nil && len(respBytes) > 0 {
		var parsed struct {
			RefreshedURLs []struct {
				Original  string `json:"original"`
				Refreshed string `json:"refreshed"`
			} `json:"refreshed_urls"`
		}
		if err := json.Unmarshal(respBytes, &parsed); err != nil {
			refreshErr = fmt.Errorf("decode Discord attachment refresh response: %w", err)
		} else {
			for _, item := range parsed.RefreshedURLs {
				if item.Original != "" && isDiscordAttachmentCDNURL(item.Refreshed) {
					refreshedByOriginal[item.Original] = item.Refreshed
				}
			}
		}
	}

	missing := false
	for _, u := range urls {
		if refreshedByOriginal[u] == "" {
			missing = true
			break
		}
	}
	var fallbackErr error
	if missing && channelID != "" && messageID != "" {
		msg, msgErr := acct.session.ChannelMessage(channelID, messageID)
		if msgErr == nil && msg != nil {
			byPath := make(map[string]string)
			record := func(candidate string) {
				if !isDiscordAttachmentCDNURL(candidate) {
					return
				}
				if key := attachmentURLPathKey(candidate); key != "" && byPath[key] == "" {
					byPath[key] = candidate
				}
			}
			for _, att := range msg.Attachments {
				if att != nil {
					record(att.URL)
					record(att.ProxyURL)
				}
			}
			for _, embed := range msg.Embeds {
				if embed == nil {
					continue
				}
				if embed.Image != nil {
					record(embed.Image.URL)
					record(embed.Image.ProxyURL)
				}
				if embed.Thumbnail != nil {
					record(embed.Thumbnail.URL)
					record(embed.Thumbnail.ProxyURL)
				}
				if embed.Video != nil {
					record(embed.Video.URL)
					record(embed.Video.ProxyURL)
				}
			}
			for _, u := range urls {
				if refreshedByOriginal[u] != "" {
					continue
				}
				if fresh := byPath[attachmentURLPathKey(u)]; fresh != "" {
					refreshedByOriginal[u] = fresh
				}
			}
		} else if msgErr != nil {
			fallbackErr = fmt.Errorf("fetch message for Discord attachment refresh: %w", msgErr)
		} else {
			fallbackErr = errors.New("message not found for Discord attachment refresh")
		}
	}

	out := make([]wireRefreshedAttachmentURL, 0, len(urls))
	for _, u := range urls {
		if fresh := refreshedByOriginal[u]; fresh != "" {
			out = append(out, wireRefreshedAttachmentURL{Original: u, Refreshed: fresh})
		}
	}
	if len(out) != len(urls) {
		if refreshErr != nil && fallbackErr != nil {
			return nil, fmt.Errorf("refresh Discord attachment URLs: %w (%v)", refreshErr, fallbackErr)
		}
		if fallbackErr != nil {
			return nil, fallbackErr
		}
		if refreshErr != nil {
			return nil, fmt.Errorf("refresh Discord attachment URLs: %w", refreshErr)
		}
		return nil, errors.New("could not refresh all Discord attachment URLs")
	}
	res := map[string]any{"refreshedUrls": out}
	if acctID := acct.accountID(); acctID != "" {
		res["accountId"] = acctID
	}
	return res, nil
}

func channelAvatarURL(channel *discordgo.Channel) string {
	if channel == nil {
		return ""
	}
	if channel.Type == discordgo.ChannelTypeGroupDM && channel.Icon != "" {
		return discordgo.EndpointGroupIcon(channel.ID, channel.Icon) + "?size=128"
	}
	if channel.Type == discordgo.ChannelTypeDM && len(channel.Recipients) > 0 && channel.Recipients[0] != nil {
		return channel.Recipients[0].AvatarURL("128")
	}
	return ""
}

func buildGuildChannelConversations(
	channels []*discordgo.Channel,
	threads []*discordgo.Channel,
	guildID, guildName, guildAvatar string,
	guildPos int,
	memberCount int,
	applyState func(*wireConversation),
) []wireConversation {
	type categoryInfo struct {
		name     string
		position int
	}
	type parentInfo struct {
		name       string
		categoryID string
	}
	categories := make(map[string]categoryInfo)
	parents := make(map[string]parentInfo)
	for _, ch := range channels {
		if ch == nil {
			continue
		}
		if ch.Type == discordgo.ChannelTypeGuildCategory {
			categories[ch.ID] = categoryInfo{name: ch.Name, position: ch.Position}
		} else if ch.Type == discordgo.ChannelTypeGuildText ||
			ch.Type == discordgo.ChannelTypeGuildNews ||
			ch.Type == discordgo.ChannelTypeGuildForum ||
			ch.Type == discordgo.ChannelTypeGuildMedia {
			parents[ch.ID] = parentInfo{name: ch.Name, categoryID: ch.ParentID}
		}
	}

	rows := make([]wireConversation, 0, len(channels)+len(threads))
	seen := make(map[string]bool)
	for _, list := range [][]*discordgo.Channel{channels, threads} {
		for _, ch := range list {
			if ch == nil || seen[ch.ID] {
				continue
			}
			if ch.Type != discordgo.ChannelTypeGuildText &&
				ch.Type != discordgo.ChannelTypeGuildNews &&
				ch.Type != discordgo.ChannelTypeGuildPublicThread &&
				ch.Type != discordgo.ChannelTypeGuildPrivateThread &&
				ch.Type != discordgo.ChannelTypeGuildNewsThread {
				continue
			}
			seen[ch.ID] = true
			conv := conversationFromChannel(ch, guildID, guildName, guildAvatar)
			conv.GuildPosition = guildPos
			conv.GuildMemberCount = memberCount
			if ch.IsThread() {
				if parent, ok := parents[ch.ParentID]; ok {
					conv.ParentName = parent.name
					if parent.categoryID != "" {
						conv.CategoryID = parent.categoryID
						if cat, hasCat := categories[parent.categoryID]; hasCat {
							conv.CategoryName = cat.name
							conv.CategoryPosition = cat.position
						}
					}
				}
				if ch.ThreadMetadata != nil {
					conv.Archived = ch.ThreadMetadata.Archived
				}
			} else if ch.ParentID != "" {
				if cat, hasCat := categories[ch.ParentID]; hasCat {
					conv.CategoryID = ch.ParentID
					conv.CategoryName = cat.name
					conv.CategoryPosition = cat.position
				}
			}
			if applyState != nil {
				applyState(&conv)
			}
			rows = append(rows, conv)
		}
	}
	return rows
}

func emitReactionEvent(s *sidecar, acct *discordAccount, eventName string, channelID, messageID, guildID, userID string, emoji discordgo.Emoji) {
	isSelf := s.isSelfIDForAccount(acct, userID)
	reaction := wireReactionFromEmoji(&emoji, 1, isSelf)
	acctID := ""
	if acct != nil {
		acctID = acct.accountID()
	}
	data := map[string]any{
		"channelId":       channelID,
		"messageId":       messageID,
		"guildId":         guildID,
		"userId":          userID,
		"isSelf":          isSelf,
		"emoji":           reaction.Emoji,
		"customEmojiId":   reaction.CustomEmojiID,
		"customEmojiName": reaction.CustomEmojiName,
		"animated":        reaction.Animated,
		"emojiUrl":        reaction.EmojiURL,
	}
	if acctID != "" {
		data["accountId"] = acctID
	}
	s.emit(event{
		Event:     eventName,
		AccountID: acctID,
		Data:      data,
	})
}

func safeTimestamp(t time.Time) string {
	if t.IsZero() {
		return ""
	}
	return t.UTC().Format(time.RFC3339Nano)
}
