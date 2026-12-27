package main

import (
	"errors"
	"sync"
)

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
		return nil, invalidRequest("channelId and idempotencyKey are required")
	}
	acct, err := s.resolveAccount(accountID)
	if err != nil {
		return nil, err
	}
	resolvedID := acct.accountID()
	// Wait for a send still running in this conversation: it may be this one.
	defer s.lockChannelSends(channelID)()
	receipt, ok := s.lookupReceipt(resolvedID, key)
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
		s.adoptLegacyReceipt(resolvedID, key, receipt)
	}
	return map[string]any{"receipt": s.messageForAccount(acct, message)}, nil
}

// lockChannelSends lets one send at a time run in a conversation, uploads
// included, and returns the unlock. That keeps messages in order and makes a
// retry wait for the attempt before it instead of sending twice. Other
// conversations are not held up.
func (s *sidecar) lockChannelSends(channelID string) func() {
	lock, _ := s.channelSends.LoadOrStore(channelID, &sync.Mutex{})
	mu := lock.(*sync.Mutex)
	mu.Lock()
	return mu.Unlock
}

func (s *sidecar) recordReceipt(accountID, key string, receipt sendReceipt) error {
	s.receiptMu.Lock()
	defer s.receiptMu.Unlock()
	if s.receipts == nil {
		s.receipts = make(map[string]sendReceipt)
	}
	if len(s.receipts) >= 1024 {
		for old := range s.receipts {
			delete(s.receipts, old)
			break
		}
	}
	s.receipts[receiptStorageKey(accountID, key)] = receipt
	return s.saveReceiptsLocked()
}

// adoptLegacyReceipt files a receipt from before multi-account support under
// the account that wrote the message.
func (s *sidecar) adoptLegacyReceipt(accountID, key string, receipt sendReceipt) {
	s.receiptMu.Lock()
	defer s.receiptMu.Unlock()
	receipt.AccountID = accountID
	s.receipts[receiptStorageKey(accountID, key)] = receipt
	delete(s.receipts, key)
	_ = s.saveReceiptsLocked()
}

func (s *sidecar) lookupReceipt(accountID, key string) (sendReceipt, bool) {
	s.receiptMu.Lock()
	defer s.receiptMu.Unlock()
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
