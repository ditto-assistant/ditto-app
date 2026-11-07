package main

import "testing"

func TestReadSendReceiptDoesNotSendOrRetarget(t *testing.T) {
	s := newServer()
	s.receipts["intent"] = chatMessage{ID: "delivered", ChannelID: "chat"}
	result, err := s.readSendReceipt("chat", "intent")
	if err != nil || result["receipt"].(chatMessage).ID != "delivered" {
		t.Fatalf("receipt = %v, %v", result, err)
	}
	if _, err := s.readSendReceipt("other", "intent"); err == nil {
		t.Fatal("cross-conversation lookup accepted")
	}
	missing, err := s.readSendReceipt("chat", "unknown")
	if err != nil || missing["receipt"] != nil {
		t.Fatalf("unknown receipt = %v, %v", missing, err)
	}
}
