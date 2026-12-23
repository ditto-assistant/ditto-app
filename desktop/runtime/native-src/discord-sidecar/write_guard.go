package main

import (
	"context"
	"errors"
	"net/http"
	"strings"
)

// Discord writes leave this process only from explicit user-triggered actions
// in Desktop (message.send, message.edit, message.delete, message.react,
// message.unreact, message.pin, message.unpin, typing.start, channel.ack,
// dm.open, thread.create). Every read request (directory, history, members,
// friends, pins, emojis, receipt checks) goes through a client that refuses any
// method but GET and HEAD, so no read or search can ever post as the user
// (DITTO-2701: an agent once posted its search terms into a server channel).
type sendIntentKey struct{}

// attachmentRefreshIntentKey authorizes only Discord's read-only signed CDN
// URL refresh endpoint (POST /attachments/refresh-urls). It can never post
// messages or mutate channel state.
type attachmentRefreshIntentKey struct{}

// errWriteOutsideSend is returned instead of sending the request.
var errWriteOutsideSend = errors.New("refused a Discord write outside an explicit send")

// withSendIntent marks a context as belonging to one explicit user action.
// Read paths must never call this.
func withSendIntent(ctx context.Context) context.Context {
	if ctx == nil {
		ctx = context.Background()
	}
	return context.WithValue(ctx, sendIntentKey{}, true)
}

// withExplicitWriteIntent marks a context as belonging to an explicit user
// mutation (edit, delete, reaction, pin, typing, read-ack, DM open, thread).
func withExplicitWriteIntent(ctx context.Context) context.Context {
	return withSendIntent(ctx)
}

// withAttachmentRefreshIntent marks a context as allowed to call Discord's
// read-only POST /attachments/refresh-urls endpoint and nothing else.
func withAttachmentRefreshIntent(ctx context.Context) context.Context {
	if ctx == nil {
		ctx = context.Background()
	}
	return context.WithValue(ctx, attachmentRefreshIntentKey{}, true)
}

type readOnlyUnlessSending struct{ next http.RoundTripper }

func isAttachmentRefreshRequest(req *http.Request) bool {
	return req != nil &&
		req.Method == http.MethodPost &&
		req.URL != nil &&
		strings.EqualFold(req.URL.Scheme, "https") &&
		strings.EqualFold(req.URL.Hostname(), "discord.com") &&
		req.URL.Port() == "" &&
		strings.HasSuffix(req.URL.Path, "/attachments/refresh-urls")
}

func (t readOnlyUnlessSending) RoundTrip(req *http.Request) (*http.Response, error) {
	allowedRefresh := req.Context().Value(attachmentRefreshIntentKey{}) == true && isAttachmentRefreshRequest(req)
	if req.Method != http.MethodGet && req.Method != http.MethodHead && req.Context().Value(sendIntentKey{}) != true && !allowedRefresh {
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
