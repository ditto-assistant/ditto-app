package main

import "errors"

func receiptStorageKey(accountID, key string) string {
	if accountID == "" {
		return key
	}
	return accountID + ":" + key
}

// Reconcile a previous attempt without issuing a second provider send.
func (s *sidecar) readSendReceipt(channelID, key string) (map[string]any, error) {
	return s.readSendReceiptForAccount("", channelID, key)
}

func (s *sidecar) readSendReceiptForAccount(accountID, channelID, key string) (map[string]any, error) {
	if channelID == "" || key == "" {
		return nil, errors.New("channelId and idempotencyKey are required")
	}
	acct, err := s.resolveAccount(accountID)
	if err != nil {
		return nil, err
	}
	resolvedID := acct.accountID()
	s.sendMu.Lock()
	defer s.sendMu.Unlock()
	receipt, ok := s.lookupReceiptLocked(resolvedID, key)
	if !ok {
		return map[string]any{"receipt": nil}, nil
	}
	if receipt.ChannelID != channelID {
		return nil, errors.New("send intent belongs to another conversation")
	}
	message, err := acct.session.ChannelMessage(receipt.ChannelID, receipt.MessageID)
	if err != nil {
		return nil, err
	}
	// For legacy single-account receipts that predate AccountID tagging, verify
	// that this account actually authored the message before adopting it so
	// multiple accounts can never cross-match a legacy receipt.
	if receipt.AccountID == "" && resolvedID != "" {
		if message == nil || message.Author == nil || message.Author.ID != resolvedID {
			return map[string]any{"receipt": nil}, nil
		}
		receipt.AccountID = resolvedID
		s.receipts[receiptStorageKey(resolvedID, key)] = receipt
		delete(s.receipts, key)
		_ = s.saveReceipts()
	}
	return map[string]any{"receipt": s.messageForAccountLocked(acct, message)}, nil
}

func (s *sidecar) lookupReceiptLocked(accountID, key string) (sendReceipt, bool) {
	if s.receipts == nil {
		return sendReceipt{}, false
	}
	if accountID != "" {
		if r, ok := s.receipts[receiptStorageKey(accountID, key)]; ok {
			return r, true
		}
	}
	if r, ok := s.receipts[key]; ok {
		if accountID == "" || r.AccountID == accountID || r.AccountID == "" {
			return r, true
		}
	}
	return sendReceipt{}, false
}
