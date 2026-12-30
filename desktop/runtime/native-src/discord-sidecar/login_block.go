package main

import (
	"errors"
	"fmt"
	"time"

	"github.com/bwmarrin/discordgo"
)

const (
	// discordBlockedCode is Discord's "Cloudflare is blocking your request".
	discordBlockedCode = 40333
	// loginBlockCooldown is a local product choice. Discord sends no wait time
	// with a block.
	loginBlockCooldown = 15 * time.Minute
)

// discordLoginBlockedError means Discord refused to finish a QR sign-in after
// the phone approved it. A new QR code meets the same refusal, so sign-in
// pauses instead of asking the person to scan again. It never carries the
// provider's response.
type discordLoginBlockedError struct {
	RetryAfter time.Duration
}

// The desktop app matches "Discord blocked this sign-in" and the wait time.
func (e *discordLoginBlockedError) Error() string {
	return fmt.Sprintf("Discord blocked this sign-in (Cloudflare %d, retry after %s).", discordBlockedCode, formatRetryAfterDuration(e.RetryAfter))
}

func isDiscordBlocked(err error) bool {
	var apiError *discordgo.RESTError
	return errors.As(err, &apiError) && apiError.Message != nil && apiError.Message.Code == discordBlockedCode
}

// pauseBlockedLogin starts the sign-in pause when err is a Discord block, and
// returns every other error unchanged. Accounts that are already connected
// keep working.
func (s *sidecar) pauseBlockedLogin(err error) error {
	if !isDiscordBlocked(err) {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.loginBlockedUntil = s.rateLimits.now().Add(loginBlockCooldown)
	return &discordLoginBlockedError{RetryAfter: loginBlockCooldown}
}

func (s *sidecar) loginBlockLocked() *discordLoginBlockedError {
	wait := s.loginBlockedUntil.Sub(s.rateLimits.now())
	if wait <= 0 {
		return nil
	}
	return &discordLoginBlockedError{RetryAfter: wait}
}
