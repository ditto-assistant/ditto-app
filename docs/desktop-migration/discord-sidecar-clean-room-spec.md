# Discord sidecar: clean-room behavior specification

Status: behavior-only specification, written by the "dirty room" reader for a
clean-room reimplementation of the parts of
`desktop/runtime/native-src/discord-sidecar/` that were adapted from
mautrix-discord (GNU Affero General Public License v3.0). The implementer must work from this document and
must not open `remoteauth.go` or the line ranges listed in section 1.2.

Scope of the copyleft-derived material:

- (a) `remoteauth.go`, in full: Discord remote-auth (QR code) login.
- (b) The "prepared attachment upload" behavior in `main.go`, introduced by
  ditto-desktop commit `4f2e37360` ("fix: use Discord prepared attachment
  uploads").

Everything in this document is either an externally observable fact (Discord
wire protocol, REST shapes, headers, timeouts, crypto choices) or the contract
the rest of the sidecar relies on. It deliberately contains no code.

The sidecar uses Beeper's fork of `discordgo` (BSD-3-Clause), pinned in
`go.mod`. Calling that library's exported API is not derived material; the
reimplementation may call it. Where a step below names a discordgo exported
symbol, that is a BSD library entry point, not a mautrix identifier.

## Clean-room method

Two roles were kept apart. The dirty-room reader read `remoteauth.go`, the two
derived functions in `main.go` and ditto-desktop commit `4f2e37360`, and wrote
only this document. The implementer read this document, the non-derived parts
of `main.go` (everything outside the ranges in section 1.2, and `sendMessage`
outside lines 593-606 and 630-645), the stdio callers in
`desktop/runtime/src/channels.cjs`, and the BSD-3-Clause discordgo fork's own
source; it never opened the old `remoteauth.go` or the derived ranges. The
line numbers below describe the file before the reimplementation and are
historical. The replacement lives in `remoteauth.go` (`remoteAuthClient`,
`remoteAuthAttempt`), `uploadAttachments`/`putAttachment`/`sendReferer` in
`main.go`, with behavior tests in `remoteauth_test.go` and
`attachments_test.go`. The `sendMessage` resemblances noted in section 4.1
were rewritten from section 3 as well; `connect`'s `LoadMainPage` call is a
single discordgo library call and was kept.

---

## 1. Interface boundary

### 1.1 Remote-auth boundary (what `main.go` and the tests use)

The reimplementation of `remoteauth.go` must provide, in package `main`, the
following symbols with these exact shapes (they are referenced by non-derived
code and by tests). Everything else in the file is private and may be
designed freely.

| Symbol                      | Shape                                                                                                              | Used by                                                                                                                               |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `remoteAuthResult`          | struct type with an unexported field `user` of type `remoteAuthUser` and an unexported field `err` of type `error` | `main.go` (`finishLogin`) reads `result.err` and `result.user.Token`; `main_test.go` constructs `remoteAuthResult{err: ...}` literals |
| `remoteAuthUser`            | struct type that has at least an exported `Token string` field                                                     | `main.go` reads `.Token` only                                                                                                         |
| `newRemoteAuthClient`       | `func newRemoteAuthClient() (*remoteAuthClient, error)`                                                            | `main.go` `startLogin`                                                                                                                |
| `remoteAuthClient`          | type (pointer receiver)                                                                                            | `main.go` `startLogin`                                                                                                                |
| `(*remoteAuthClient).start` | `func (c *remoteAuthClient) start(ctx context.Context) (<-chan string, <-chan remoteAuthResult, error)`            | `main.go` `startLogin`                                                                                                                |

Recommended (not required by callers) fields on `remoteAuthUser` so the
identity Discord reveals is retained: user id, username, discriminator,
avatar hash, each a string. The existing type gives the first four JSON
names `id`, `username`, `discriminator` (omit when empty), `avatarHash`
(omit when empty) and excludes `Token` from JSON. Nothing in `main.go`
currently serialises this type, so the JSON names are informational.

How `main.go` drives the boundary (Peyton-authored code, unchanged by the
rewrite):

1. `startLogin` creates a context with a 3-minute timeout derived from the
   sidecar's process context, then calls `newRemoteAuthClient()`. Any error is
   returned to the protocol caller as the `login.start` error.
2. It calls `start(ctx)`. A non-nil error is returned as the `login.start`
   error. On success it expects two receive-only channels: a QR channel and a
   result channel.
3. It waits up to 15 seconds for the first value on the QR channel. A closed
   channel or an empty string yields the protocol error
   `Discord did not return a login QR code`. Timeout yields
   `timed out waiting for Discord login QR code`. In both cases it cancels the
   context. On success it returns `{connected:false, qrUrl, expiresInSeconds:180}`
   and hands the result channel to `finishLogin` in a goroutine. It never reads
   the QR channel again.
4. `finishLogin` receives exactly once from the result channel, then cancels
   the context unconditionally.
   - Channel closed with no value, or a value with non-nil `err`, is a failure.
     The user-facing message is chosen by `main.go`:
     `context.DeadlineExceeded` (matched with `errors.Is`) gives
     `QR code expired. Connect again for a new code.`;
     `context.Canceled` (matched with `errors.Is`) or a closed channel gives
     `Discord login ended before approval.`; any other error gives
     `err.Error()` verbatim.
   - A value with nil `err` is a success; `user.Token` is stored in the OS
     keyring and used to open a Discord session.

Therefore the remote-auth component must:

- Wrap context errors so `errors.Is(err, context.Canceled)` and
  `errors.Is(err, context.DeadlineExceeded)` remain true when the failure was
  caused by the caller's context (the current code delivers `ctx.Err()`
  itself, unwrapped).
- Produce human-readable error text for every other failure, because that
  text is shown to the user verbatim.
- Close the result channel when it is finished, whether or not it delivered a
  value (the caller treats "closed, no value" as a failure, and the tests
  depend on that path).
- Deliver at most one value on the result channel.

Error-code coupling: a `login.start` error string is classified by
`errorCode` in `main.go` by substring. Strings containing `not connected`
become `not_connected`; `required` becomes `invalid_request`; `login` becomes
`login_failed`; everything else becomes `transport_failed`. The current
remote-auth error texts returned synchronously from `newRemoteAuthClient` /
`start` (key generation failed; websocket dial failed) contain none of those
words, so they classify as `transport_failed`. Keep that: do not put the word
"login", "required" or "not connected" in those two synchronous errors.

### 1.2 Prepared-attachment upload: derived code in `main.go`

Line numbers are for `main.go` at the time of writing (886 lines).

| Function / hunk           | Lines                                                                                                                                 | Status                                                                                                                                                               |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `prepareAttachments`      | 659-719                                                                                                                               | Entirely derived (4f2e37360). Do not read.                                                                                                                           |
| `uploadAttachment`        | 721-743                                                                                                                               | Entirely derived (4f2e37360). Do not read.                                                                                                                           |
| Hunk inside `sendMessage` | 617-620 and the `Attachments` field at line 624; also the placement of the reply-reference block at 626-629 after the attachment step | Introduced/reordered by 4f2e37360. The rest of `sendMessage` (593-616, 621-623, 625, 630-645) is Peyton's c6ddd65f1 code, with line 623's nonce call from 68adc4526. |
| Imports `bytes`, `mime`   | lines 6, 13                                                                                                                           | Added by 4f2e37360 for the derived functions. `net/http` was also added then and is now additionally used by Omar's `errorCode` change.                              |

Signatures and caller expectations:

- `func prepareAttachments(session *discordgo.Session, channelID string, paths []string, options []discordgo.RequestOption) ([]*discordgo.MessageAttachment, error)`
  - Called once per `message.send`, after the idempotency-receipt check and
    after the referer request options have been chosen, and before the final
    message POST. The caller passes the same `options` slice it will use for
    the message POST.
  - Returns `nil, nil` for zero paths. On success returns one attachment
    descriptor per path, in path order, ready to be placed in the
    `MessageSend.Attachments` field. On error the caller returns the error
    unchanged as the `message.send` failure and sends nothing.
- `func uploadAttachment(client *http.Client, url string, data []byte) error`
  - Called only by `prepareAttachments`. Not referenced by tests or other
    code. A reimplementation may rename, merge or split it; only
    `prepareAttachments`' signature is relied on by `sendMessage`. If you
    rename `prepareAttachments`, update the single call in `sendMessage`.

---

## 2. Remote-auth (QR login) behavior

### 2.1 Key material

- At client construction, generate a fresh RSA key pair, 2048-bit modulus,
  from a cryptographically secure source. Failure returns a construction
  error (text should mention generating the remote-auth key; must not contain
  the words listed in 1.1).
- One key pair per login attempt; never persisted.

### 2.2 Connection

- Dial the websocket `wss://remote-auth-gateway.discord.gg/?v=2`, honoring the
  caller's context for the dial.
- Send browser-like handshake headers. The current implementation uses
  discordgo's exported `DroidWSHeaders` map (User-Agent of the emulated
  desktop Chrome, `Origin: https://discord.com`,
  `Accept-Language: en-US,en;q=0.9`, `Pragma: no-cache`,
  `Cache-Control: no-cache`, `Accept-Encoding: gzip, deflate, br`). The
  `Origin` header in particular is required by Discord.
- Dial failure is returned synchronously from `start` (current text: prefix
  "connect remote auth:" followed by the underlying error) and no channels are
  returned.
- On successful dial, `start` returns immediately with the two channels and
  processing continues in the background.
- Channels: the QR channel carries strings; the result channel carries one
  `remoteAuthResult`. Both are created with a buffer of one. Both are closed
  and the websocket is closed when background processing ends.

### 2.3 Messages

All frames are JSON text objects with a string `op` field. Every outgoing
frame is a single JSON object; outgoing writes must be serialised (heartbeat
and protocol replies can race).

Incoming ops and required reactions, in the order Discord normally sends
them:

1. `hello` — fields `heartbeat_interval` (milliseconds, integer) and
   `timeout_ms` (milliseconds, integer).
   - If either is missing or not positive, fail with an "invalid timing"
     error.
   - Send `{"op":"init","encoded_public_key":<K>}` where `<K>` is the public
     key encoded as DER SubjectPublicKeyInfo (PKIX), then base64 standard
     alphabet **without padding**.
   - Start a heartbeat: every `heartbeat_interval` ms send `{"op":"heartbeat"}`.
     If a heartbeat write fails, close the websocket (which surfaces as a read
     failure, below). Stop heartbeating when processing ends or the context
     is done.
   - Arm a session timer of `timeout_ms`; when it fires, close the websocket.
     (Discord's own timeout is about 150 s; the caller's context is 3 min.)
2. `nonce_proof` — field `encrypted_nonce`: base64 standard alphabet
   **with padding**, RSA-OAEP ciphertext.
   - Decrypt with RSA-OAEP, hash SHA-256 (MGF1 also SHA-256), empty label.
   - Proof = SHA-256 of the decrypted bytes, encoded base64 **URL-safe
     alphabet without padding**.
   - Send `{"op":"nonce_proof","proof":<proof>}`.
   - Decrypt failure: fail ("decrypt remote-auth nonce" plus cause).
3. `pending_remote_init` — field `fingerprint`.
   - Emit `https://discordapp.com/ra/<fingerprint>` on the QR channel (this is
     the URL the desktop renders as a QR code). If the context is done before
     the value can be placed, fail with the context error.
4. `pending_ticket` — field `encrypted_user_payload` (same encoding and
   decryption as the nonce).
   - Plaintext is `<user id>:<discriminator>:<avatar hash>:<username>`.
     Split on `:` into at most four parts, so a username containing `:` is
     kept whole. Fewer than four parts: fail ("malformed user identity").
   - Record the four values on the pending user. This op means the user
     scanned the code; it does not end the flow.
   - Decrypt failure: fail ("decrypt remote-auth user" plus cause).
5. `pending_login` — field `ticket`.
   - Exchange the ticket over REST:
     `POST https://discord.com/api/v9/users/@me/remote-auth/login` with JSON
     body `{"ticket":"<ticket>"}`, sent **without** an Authorization token.
     The current code does this through discordgo's exported
     `Session.RemoteAuthLogin` on a session created with an empty token,
     which applies discordgo's default REST headers and rate-limit bucket.
     The response JSON carries `encrypted_token`.
   - Decrypt `encrypted_token` the same way as the nonce (base64 std padded,
     RSA-OAEP SHA-256). The plaintext bytes, as a string, are the user token.
   - Deliver success: a result with the recorded user (id, discriminator,
     avatar hash, username — empty if `pending_ticket` never arrived) and
     the token, and `err` nil. Processing ends.
   - Failures: REST error ("exchange remote-auth ticket" plus cause);
     decrypt error ("decrypt remote-auth token" plus cause). The REST
     exchange is not bound to the caller's context in the current code.
6. `cancel` — the user declined on their phone. Fail with the text
   `remote auth was cancelled in Discord`. Note this is a plain error, not
   `context.Canceled`, so `main.go` shows it verbatim.
7. `heartbeat_ack` — no action.
8. Any other `op` — fail with `unsupported remote-auth operation "<op>"`
   (op quoted).

A frame that is not valid JSON fails with a "decode remote-auth packet"
error.

### 2.4 Read timeout and failure delivery

- Before each read, apply a 3-minute read deadline (renewed per frame).
- A read error (including the closure caused by the session timer or a failed
  heartbeat) is delivered as:
  - the caller context's error itself if the context is already done
    (so `errors.Is` matches `Canceled` / `DeadlineExceeded`), else
  - a "read remote auth" error wrapping the cause.
- Failures to write `init` or `nonce_proof` are delivered as a "write remote
  auth" error wrapping the cause.
- Every terminal outcome (success or any failure above) delivers exactly one
  result and ends processing. Delivery waits for either the result to be
  accepted or the caller's context to be done; if the context is done first
  the result is dropped and the channel is simply closed (the caller then sees
  "closed, no value", i.e. "Discord login ended before approval.").

### 2.5 Cancellation, duplicates, late results

- Cancellation is entirely through the caller's context. The current code does
  not close the websocket on cancellation directly; a blocked read ends when
  the next frame arrives, the session timer fires, or the 3-minute read
  deadline passes, and the outcome is then delivered/dropped per 2.4. A
  reimplementation may close the socket promptly on cancellation, provided it
  then delivers the context error (or nothing) rather than a "read" error.
- Superseded attempts: `main.go` tracks an auth generation; a result from an
  older attempt is ignored by `finishLogin`/`failLogin`. The remote-auth
  component does not need to know about generations.
- The QR channel has a buffer of one and the caller reads only the first
  value. If Discord sent a second `pending_remote_init`, it would fill the
  buffer; a third would wait until the context ended. Discord does not do this
  in normal operation.
- There is never more than one result value; there is no retry or reconnect.

### 2.6 Errors the rest of the sidecar observes

| Situation                                | Observable outcome in the desktop protocol                                 |
| ---------------------------------------- | -------------------------------------------------------------------------- |
| Key generation or websocket dial fails   | `login.start` error response, code `transport_failed`                      |
| No QR within 15 s / channel closed early | `login.start` error, code `login_failed` (text contains "login")           |
| User approves                            | event `connection.ready`, then `login.completed` with status               |
| QR expires (caller's 3-min context)      | event `login.failed` with "QR code expired. Connect again for a new code." |
| `login.cancel`, logout, or newer attempt | stale result ignored; no event (generation mismatch)                       |
| User declines in Discord app             | `login.failed` with "remote auth was cancelled in Discord"                 |
| Discord session timeout / socket drop    | `login.failed` with the "read remote auth: ..." text                       |
| Ticket exchange or decrypt failure       | `login.failed` with the corresponding wrapped text                         |

---

## 3. Prepared-attachment upload behavior

Context: Discord's user-client upload flow. Files are not sent as multipart
parts of the message POST. Instead the client asks Discord for upload slots,
PUTs the bytes to cloud storage, then references the uploaded objects in the
message JSON.

### 3.1 Input validation (all before any network call)

- Zero paths: no network calls; return no attachments (the message is sent
  with no `attachments` field).
- More than 10 paths: error `Discord messages support at most 10 attachments`.
- For each path, in order:
  - Read the whole file into memory. Failure: error
    `open attachment "<basename>": <cause>`.
  - If the file is larger than 25 MiB (25 × 1024 × 1024 bytes; exactly that
    size is allowed): error
    `attachment "<basename>" exceeds the 25 MB local safety limit`.
  - Keep a running total; if it exceeds 100 MiB: error
    `attachments exceed the 100 MB local safety limit`.
  - Filename = the path's base name (last path element). No sanitising,
    no de-duplication.
  - Content type = MIME type looked up from the file extension using Go's
    standard extension table (which may include parameters such as
    `; charset=utf-8` for text types). Empty when the extension is unknown;
    no content sniffing.
- Each file is assigned a local id equal to its zero-based position as a
  decimal string (`"0"`, `"1"`, ...).

### 3.2 Step 1 — request upload slots

- `POST https://discord.com/api/v9/channels/<channelID>/attachments`, an
  authenticated user-token REST call through the discordgo session (so it
  carries the session's token, browser headers and rate-limit handling),
  with the same referer request option the message send will use:
  `https://discord.com/channels/<guild or @me>/<channel>` or, for a thread,
  `https://discord.com/channels/<guild>/<parent>/threads/<thread>`.
  The current code uses discordgo's exported `Session.ChannelAttachmentCreate`.
- JSON body:
  `{"files":[{"file_size":<bytes>,"filename":"<name>","id":"<index>","is_clip":false,"original_content_type":"<type>"}, ...]}`
  with one entry per file in input order. `original_content_type` is omitted
  when empty. `is_clip` is always present and false.
- Response JSON: `{"attachments":[{"id":<int>,"upload_url":"<url>","upload_filename":"<opaque name>"}, ...]}`.
- REST failure: error `prepare Discord attachments: <cause>`. Because the
  cause is discordgo's REST error type, `errorCode` maps 400/401/403/404 to
  `invalid_request` / `authentication_failed` / `permission_denied` /
  `not_found`.
- If the number of returned entries differs from the number of files: error
  `Discord returned an incomplete attachment upload plan`.
- Response entries are matched to files **by position**, not by the returned
  `id`.

### 3.3 Step 2 — upload bytes

- For each file in order, sequentially (no parallelism):
  `PUT <upload_url>` with the raw file bytes as the body, using the
  session's `http.Client` (so tests that replace `session.Client` intercept
  it). This is not a discordgo REST call and carries **no** Authorization
  header.
- Headers: discordgo's exported `DroidBaseHeaders` (Chrome `Sec-Ch-Ua`,
  `Sec-Ch-Ua-Mobile: ?0`, `Sec-Ch-Ua-Platform`, `Accept: */*`,
  `Origin: https://discord.com`, `Accept-Language: en-US,en;q=0.9`,
  `User-Agent`), then set/override:
  `Content-Type: application/octet-stream`,
  `Referer: https://discord.com/`,
  `Sec-Fetch-Dest: empty`, `Sec-Fetch-Mode: cors`,
  `Sec-Fetch-Site: cross-site`.
- Success is any 2xx status. The response body is ignored (closed).
- Failure: transport error, or non-2xx status reported as
  `upload returned HTTP <status code>`; either is wrapped as
  `upload Discord attachment "<filename>": <cause>`. These are not REST
  errors, so `errorCode` classifies them as `transport_failed`.
- No retry, no explicit timeout beyond the client's own, no context.

### 3.4 Step 3 — result handed to the message send

On success, return one descriptor per file, in input order, with:

- `id` — the same zero-based index string used in step 1;
- `filename` — the base name;
- `uploaded_filename` — the `upload_filename` from the matching step-1 entry;
- `original_content_type` — the extension-derived type (omitted when empty).

`sendMessage` places these in `MessageSend.Attachments`, so the message POST
(`POST /api/v9/channels/<channelID>/messages`, same referer option) carries
`"attachments":[{"id":"0","filename":"a.png","uploaded_filename":"...","original_content_type":"image/png"}, ...]`
alongside `content`, `nonce` and the optional `message_reference`
(`fail_if_not_exists:false`). No multipart file parts are sent.

### 3.5 Failure semantics

- Any failure in 3.1-3.3 aborts the whole send before the message POST. No
  partial message is sent and no idempotency receipt is recorded, so a retry
  with the same idempotency key performs the whole flow again (new slots, new
  uploads).
- Objects already uploaded before a later failure are not cleaned up.
- The send mutex in `sendMessage` is held throughout, so at most one send
  (including its uploads) runs at a time.

---

## 4. `main.go` inventory and attribution

Attribution is by the ditto-desktop commit that introduced each function or
hunk (path then `native/discord-sidecar/main.go`, later
`apps/desktop/native/local-channels/discord-sidecar/main.go`), plus the two
ditto-app commits that imported the file. Verified by diffing successive
revisions:

- `1e10c5e3c` (PR #5 squash, Peyton) is byte-identical to the result of
  `68adc4526`.
- `e83990a02` (Omar) differs from `1e10c5e3c` only by the QR-expired message
  and the bounded concurrent guild fetch.
- `660793bf1` (Omar) is byte-identical to the result of `ae627fbde`.
- ditto-app `737bf5fd` (Peyton) imported `660793bf1`'s file unchanged;
  ditto-app `dfcbf9dc` (Peyton, 2026-10-28) added only the `message.receipt`
  dispatch case (plus `receipt.go` / `receipt_test.go`).

| Lines   | Symbol                                                                                                                                                                                                 | Attribution                                                                                                                  |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| 4-26    | imports                                                                                                                                                                                                | Peyton c6ddd65f1; `bytes`, `mime`, `net/http` added by derived 4f2e37360; `crypto/sha256` Peyton 68adc4526                   |
| 28-138  | constants and wire types (`request`, `protocolError`, `response`, `event`, `output`, `sidecar`, `sendReceipt`, `statusResult`, `wireParticipant`, `wireConversation`, `wireAttachment`, `wireMessage`) | Peyton c6ddd65f1; `connectMu`, `connectionErr` fields Peyton 6bdd4991c                                                       |
| 61-65   | `(*output).write`                                                                                                                                                                                      | Peyton c6ddd65f1                                                                                                             |
| 140-170 | `main`                                                                                                                                                                                                 | Peyton c6ddd65f1                                                                                                             |
| 172-179 | `handle`                                                                                                                                                                                               | Peyton c6ddd65f1                                                                                                             |
| 181-244 | `dispatch`                                                                                                                                                                                             | Peyton c6ddd65f1; `connection.restore` case Peyton 6bdd4991c; `message.receipt` case (216-224) Peyton ditto-app dfcbf9dc     |
| 246-250 | `status`                                                                                                                                                                                               | Peyton c6ddd65f1 / 6a8d42b6b                                                                                                 |
| 255-271 | `statusLocked`                                                                                                                                                                                         | Peyton 6a8d42b6b (body from c6ddd65f1; connection-error branch 6bdd4991c)                                                    |
| 273-293 | `restore`                                                                                                                                                                                              | Peyton c6ddd65f1, reworked 6bdd4991c                                                                                         |
| 295-344 | `startLogin`                                                                                                                                                                                           | Peyton c6ddd65f1; already-connected branch Peyton 6a8d42b6b; error reset 6bdd4991c                                           |
| 346-376 | `finishLogin`                                                                                                                                                                                          | Peyton c6ddd65f1; QR-expired branch (352-353) Omar e83990a02; `failLogin` calls Omar 37f0d18de                               |
| 378-387 | `failLogin`                                                                                                                                                                                            | Omar 37f0d18de                                                                                                               |
| 389-393 | `setConnectionError`                                                                                                                                                                                   | Peyton 6bdd4991c                                                                                                             |
| 395-401 | `clearPendingLogin`                                                                                                                                                                                    | Peyton c6ddd65f1                                                                                                             |
| 403-450 | `connect`                                                                                                                                                                                              | Peyton c6ddd65f1; connect mutex / already-connected guard Peyton 6bdd4991c                                                   |
| 452-466 | `closeSession`                                                                                                                                                                                         | Peyton c6ddd65f1                                                                                                             |
| 468-475 | `currentSession`                                                                                                                                                                                       | Peyton c6ddd65f1                                                                                                             |
| 477-536 | `listConversations`                                                                                                                                                                                    | Peyton c6ddd65f1; bounded (8) concurrent guild fetch (495-528) Omar e83990a02; gateway-cache branch (501-506) Omar 36492a649 |
| 538-570 | `cachedGuildConversations`                                                                                                                                                                             | Omar 36492a649                                                                                                               |
| 572-591 | `listMessages`                                                                                                                                                                                         | Peyton c6ddd65f1                                                                                                             |
| 593-645 | `sendMessage`                                                                                                                                                                                          | Peyton c6ddd65f1, **with derived hunk** 617-620, 624, and reorder of 626-629 (4f2e37360); nonce call at 623 Peyton 68adc4526 |
| 647-657 | `discordTransportNonce`                                                                                                                                                                                | Peyton 68adc4526                                                                                                             |
| 659-719 | `prepareAttachments`                                                                                                                                                                                   | **Derived (from 4f2e37360 mautrix adaptation)**                                                                              |
| 721-743 | `uploadAttachment`                                                                                                                                                                                     | **Derived (from 4f2e37360 mautrix adaptation)**                                                                              |
| 745-754 | `loadReceipts`                                                                                                                                                                                         | Peyton c6ddd65f1                                                                                                             |
| 756-772 | `saveReceipts`                                                                                                                                                                                         | Peyton c6ddd65f1                                                                                                             |
| 774-790 | `message`                                                                                                                                                                                              | Peyton c6ddd65f1                                                                                                             |
| 792-796 | `isSelf`                                                                                                                                                                                               | Peyton c6ddd65f1                                                                                                             |
| 798-807 | `participantFromUser`                                                                                                                                                                                  | Peyton c6ddd65f1                                                                                                             |
| 809-833 | `conversationFromChannel`                                                                                                                                                                              | Peyton c6ddd65f1                                                                                                             |
| 835-844 | `snowflakeTimestamp`                                                                                                                                                                                   | Peyton c6ddd65f1                                                                                                             |
| 846-859 | `guildIconURL`                                                                                                                                                                                         | Peyton c6ddd65f1                                                                                                             |
| 861-886 | `errorCode`                                                                                                                                                                                            | Peyton c6ddd65f1; REST status mapping (862-874) Omar ae627fbde                                                               |

`receipt.go` (`readSendReceipt`) is Peyton-authored in ditto-app dfcbf9dc and
is not mautrix-derived.

### 4.1 Other hunks that may mirror mautrix-discord (unconfirmed)

The mautrix-discord source was not available locally, so these are flagged by
resemblance only. They all consist of calls into Beeper discordgo's exported
API that exist to make a user-token client look like the official web client,
which is also what mautrix-discord's portal/user code does. They were in
Peyton's initial c6ddd65f1 and the NOTICE attributes only (a) and (b) to
mautrix. Recommend a reviewer compare them against mautrix's `portal.go` /
`user.go` before deciding whether they need clean-room treatment:

- `sendMessage` 607-616: resolve the channel to fill a missing guild id and
  choose a thread referer (`guild/parent/threads/thread`) versus a channel
  referer (`guild-or-@me/channel`) request option.
- `sendMessage` 621-629: sending a client nonce and a reply reference with
  `fail_if_not_exists:false`.
- `connect` 413: loading Discord's main page (client build metadata) before
  opening the gateway.
- `startLogin` / `finishLogin` overall shape (wait for the first QR, then
  await the result in the background) is a generic pattern; it consumes the
  remote-auth boundary rather than implementing it.

---

## 5. Test-observable behavior

No test exercises the remote-auth network flow or the prepared-attachment
upload directly. There is no test of `prepareAttachments`,
`uploadAttachment`, `newRemoteAuthClient` or `start`.

Tests that touch the remote-auth boundary type:

- `TestSupersededLoginFailureDoesNotOverwriteNewAttempt` (`main_test.go`):
  for each of `context.Canceled`, `context.DeadlineExceeded`, an arbitrary
  error, and "no value" (closed empty channel), builds a buffered result
  channel holding `remoteAuthResult{err: <failure>}` (or nothing), closes it,
  and calls `finishLogin` with an older generation than the sidecar's current
  one. Asserts: the cancel function passed in is called; the newer attempt's
  status detail and pending flag are untouched; no event is emitted.
  Requires `remoteAuthResult` to have an `err error` field and a zero value
  usable as "no value".
- `TestCurrentLoginFailureStillReportsItsStatus` (`main_test.go`): result
  `{err: context.DeadlineExceeded}` for the current generation. Asserts the
  pending login is cleared, the detail becomes
  `QR code expired. Connect again for a new code.`, and exactly one
  `login.failed` event is written.

Tests related to sending (not to uploads):

- `TestDiscordTransportNoncePreservesShortValues` /
  `TestDiscordTransportNonceCompactsLongActionIDsDeterministically`: nonce
  compaction (Peyton 68adc4526), unaffected by the rewrite.
- `TestReadSendReceiptUsesOnlyTheOriginalMessageGET` (`receipt_test.go`):
  receipt lookup issues a single GET for the original message, rejects a
  mismatched channel, and returns a null receipt for an unknown key. No
  upload path involved.

All other tests (conversation directory, gateway cache, status detail, DM and
thread conversion, participant naming, guild icon URL, snowflake timestamp,
REST status-to-code mapping for `messages.list`) are independent of both
derived areas.

Suggested additional tests for the reimplementation (behavioral, written from
this spec): a fake remote-auth websocket server driving hello → nonce_proof →
pending_remote_init → pending_ticket → pending_login with a fake REST
exchange, asserting the QR URL, the init key encoding (SPKI, base64 no
padding), the proof encoding (base64url no padding of SHA-256), the decoded
user fields and token, `cancel` and unknown-op errors, and result-channel
closure; and a `session.Client` transport fake asserting the slot request
body, the PUT headers/body, the final message `attachments` array, the 10 /
25 MiB / 100 MiB limits, the count-mismatch error, and that a failed upload
sends no message.
