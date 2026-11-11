package main

import (
	"context"
	"errors"
	"net/http"
)

// Discord writes leave this process only from message.send, the method a
// person's explicit send in Desktop calls. Every other request (directory,
// history, members, receipt checks) goes through a client that refuses any
// method but GET and HEAD, so no read or search can ever post as the user
// (DITTO-2701: an agent once posted its search terms into a server channel).
type sendIntentKey struct{}

// errWriteOutsideSend is returned instead of sending the request.
var errWriteOutsideSend = errors.New("refused a Discord write outside an explicit send")

// withSendIntent marks a context as belonging to one explicit send. Only
// sendMessage calls it.
func withSendIntent(ctx context.Context) context.Context {
	if ctx == nil {
		ctx = context.Background()
	}
	return context.WithValue(ctx, sendIntentKey{}, true)
}

type readOnlyUnlessSending struct{ next http.RoundTripper }

func (t readOnlyUnlessSending) RoundTrip(req *http.Request) (*http.Response, error) {
	if req.Method != http.MethodGet && req.Method != http.MethodHead && req.Context().Value(sendIntentKey{}) != true {
		if req.Body != nil {
			_ = req.Body.Close()
		}
		return nil, errWriteOutsideSend
	}
	next := t.next
	if next == nil {
		next = http.DefaultTransport
	}
	return next.RoundTrip(req)
}

// guardWrites returns a copy of client whose transport enforces the rule
// above. The session's gateway websocket is not an HTTP client request and
// carries no message writes.
func guardWrites(client *http.Client) *http.Client {
	if client == nil {
		client = &http.Client{}
	}
	if _, ok := client.Transport.(readOnlyUnlessSending); ok {
		return client
	}
	guarded := *client
	guarded.Transport = readOnlyUnlessSending{next: client.Transport}
	return &guarded
}
