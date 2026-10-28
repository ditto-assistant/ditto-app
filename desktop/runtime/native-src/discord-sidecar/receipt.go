// SPDX-License-Identifier: AGPL-3.0-only
package main

import "errors"

// Reconcile a previous attempt without issuing a second provider send.
func (s *sidecar) readSendReceipt(channelID, key string) (map[string]any, error) {
	if channelID == "" || key == "" {
		return nil, errors.New("channelId and idempotencyKey are required")
	}
	s.sendMu.Lock()
	defer s.sendMu.Unlock()
	receipt, ok := s.receipts[key]
	if !ok {
		return map[string]any{"receipt": nil}, nil
	}
	if receipt.ChannelID != channelID {
		return nil, errors.New("send intent belongs to another conversation")
	}
	session, err := s.currentSession()
	if err != nil {
		return nil, err
	}
	message, err := session.ChannelMessage(receipt.ChannelID, receipt.MessageID)
	if err != nil {
		return nil, err
	}
	return map[string]any{"receipt": s.message(message)}, nil
}
