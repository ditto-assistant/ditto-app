package main

import "errors"

// The native process can finish after its parent timed out. Read its completed
// receipt without repeating the MTProto operation. Missing receipts stay uncertain.
func (s *server) readSendReceipt(channelID, key string) (map[string]any, error) {
	if channelID == "" || key == "" {
		return nil, errors.New("channelId and idempotencyKey are required")
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	receipt, ok := s.receipts[key]
	if !ok {
		return map[string]any{"receipt": nil}, nil
	}
	if receipt.ChannelID != channelID {
		return nil, errors.New("send intent belongs to another conversation")
	}
	return map[string]any{"receipt": receipt}, nil
}
