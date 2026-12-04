# Android Native Google Messages Sync — Clean-Room Specification

**Status:** Behavior-only specification (Apache-2.0 clean-room boundary)  
**Target repository:** `ditto-assistant/ditto-app` (`android/` + `src/`)  
**Package:** `ai.omniaura.ditto.gmessages` (Kotlin, JVM/Android, minSdk 26, compileSdk/targetSdk 36, Java 21)

## Clean-Room Boundary

This document specifies only externally observable protocol facts (Google Messages for Web / Tachyon HTTP endpoints, wire encodings, cryptographic algorithms, and state machines) plus Ditto's own internal Capacitor, SQLite, cloud-sync, and outbound-relay contracts. It contains **no source code** from any external bridge or library.

The implementer MUST:

1. Work solely from this specification and files inside this `ditto-app` workspace.
2. NEVER inspect, reference, or import `google-messages-bridge`, `mautrix-gmessages`, or any copyleft/AGPL library or Go module cache.
3. Introduce ONLY Apache-2.0, MIT, or BSD-licensed Gradle dependencies (and standard AndroidX / JCA / Kotlin stdlib APIs).
4. Require ZERO Android SMS permissions (`READ_SMS`, `RECEIVE_SMS`, `SEND_SMS`, `READ_CONTACTS` are strictly forbidden). Only `INTERNET` (already declared) and WorkManager / Android Keystore APIs are used.

---

## 1. Architecture Overview

Ditto Android implements native Google Messages sync in Kotlin inside `android/app/src/main/java/ai/omniaura/ditto/gmessages/`, exposed to the SolidJS webview through a Capacitor plugin (`DittoGoogleMessagesPlugin`) and wired into Ditto's existing local-chat architecture (`DesktopChannelBridge` + `DesktopSyncBridge`) via a platform-scoped local-channel bridge resolver.

### 1.1 Components

1. **`WireProto.kt`** — Minimal binary Protocol Buffers (proto3 wire format: varint, 64-bit, length-delimited, 32-bit) encoder/decoder for the ~25 message types required by Ditto. No protoc codegen required; pure Kotlin value classes + hand-written deterministic binary codec.
2. **`PbLiteCodec.kt`** — Serializer and deserializer for Google's positional JSON-array protobuf encoding (`application/json+protobuf`, a.k.a. `pblite`), handling positional arrays, trailing-null trimming, sparse high-field overflow objects, base64 `bytes`, and the 6 `pblite_binary`-encoded nested fields.
3. **`GmCrypto.kt`** — Standard JCA/BouncyCastle-free (Android API 26+ built-in `javax.crypto` / `java.security`) cryptographic primitives:
   - `SAPISIDHASH` header computation (SHA-1)
   - AES-256-CTR + HMAC-SHA256 RPC payload encryption/decryption
   - P-256 ECDH + SHA-512 commitment + HKDF-SHA256 UKEY2 handshake, emoji derivation (V0 and V1), and session key derivation (V0 and V1)
   - P-256 ECDSA ASN.1 DER token-refresh signing (JWK persistence with raw 32-byte `d`, `x`, `y`)
   - Chunked AES-256-GCM streaming media encryption and decryption
4. **`GmProtocolClient.kt`** — OkHttp-based protocol transport:
   - Google Account (`GDitto`) pairing via captured Google cookies + `SignInGaia` + UKEY2 emoji verification
   - QR (`Bugle`) pairing fallback via `RegisterPhoneRelay` / `RefreshPhoneRelay` + `URLData` QR string
   - `ReceiveMessages` streaming long-poll (`[[` ... `,`-delimited `pblite` frames ... `]]`), both live foreground mode and short background drain mode
   - `SendMessage` (RPC envelopes + async request/response correlation by `sessionID` == `requestID`)
   - `AckMessages` periodic batching (every 5 s, max 1024 queued IDs)
   - `RegisterRefresh` automatic Tachyon token refresh (within 1 hour of expiry)
   - `FetchConfig`, `SetActiveSession` (`GET_UPDATES`), `NotifyDittoActivity` keepalive ping, `ListConversations`, `GetConversation`, `FetchMessages`, `SendTextOrMediaMessage`, `SendReaction`, `MarkRead`, `Unpair`
   - Media upload (`StartUpload` + `FinalizeUpload`) and encrypted streaming media download
   - HTTP 429 `Retry-After` parsing and error classification (`rate_limited`, `authentication_failed`, `phone_not_responding`, `unpaired`)
5. **`GmSessionVault.kt`** — Encrypted session persistence backed by `AndroidKeyStore` (`AES/GCM/NoPadding`, 256-bit key, alias `ai.omniaura.ditto.gmessages.vault.v1`). Stores JSON session blobs in `context.noBackupFilesDir/gmessages/session.enc` (mode `0600`, atomic temp-file + rename). Never writes plaintext credentials or cookies to disk; never uses `allowBackup`-eligible `filesDir` or `SharedPreferences`.
6. **`GmLocalStore.kt`** — Local SQLite database (`noBackupFilesDir/gmessages/cache.db`, WAL mode) storing:
   - `conversations` (id, title, kind, handle, avatar_url, participants_json, last_message_id, latest_message_at, has_unread, archived, raw_updated_at)
   - `messages` (conversation_id, id, content, timestamp_ms, timestamp_iso, edited_at, author_json, attachments_json, reactions_json, reply_to_id, raw_order)
   - `thread_sync` (conversation_id, cursor_id, cursor_ts, fetched_at, complete)
   - `send_claims` (action_id PRIMARY KEY, status, conversation_id, message_json, created_at) — idempotency fence for `channelSend`
   - `cloud_sync_state` (account_key, uid, source_id, cursor, account_enabled, has_consented, excluded_chat_ids_json, catalog_digest, last_synced, last_error, backoff_until_ms)
   - `cloud_sync_delivered` (account_key, thread_id, message_id) — monotonic dedupe of ingested messages
   - `cloud_sync_priority` (account_key, thread_id, requested_at_ms) — on-demand priority queue
   - Bounded decrypted media file cache in `context.cacheDir/gmessages-media/` (max 200 MiB / 500 files, LRU eviction by mtime).
7. **`GmSignInActivity.kt`** — Ephemeral Android `AppCompatActivity` hosting a dedicated `WebView` for same-device Google Account sign-in (`https://accounts.google.com/AccountChooser?continue=https://messages.google.com/web/config`). Strips `; wv` from the WebView User-Agent so Google Account login is accepted. Polls `CookieManager` on page loads/redirects for required cookies (`SID`, `HSID`, `SSID`, `APISID`, `SAPISID`, `OSID` on `https://messages.google.com`). Immediately hands captured cookies to the in-memory pairing coordinator, clears all WebView cookies/storage/cache, and finishes.
8. **`GmSyncEngine.kt`** — Strategic sync coordinator mirroring Ditto Desktop's strategic sync contract:
   - `catalog` mode on initial connect (or whenever local `conversations` is empty): paginates `LIST_CONVERSATIONS` across INBOX and ARCHIVE folders, upserts conversation metadata, and fetches only the newest page for active threads within the 14-day window (up to 25 threads).
   - `live` mode while foregrounded: keeps Tachyon long-poll open, applies `ConversationEvent` and `MessageEvent` updates in real time, emits `DittoGoogleMessages` Capacitor events (`connection.status`, `login.completed`, `conversations.updated`, `message.created`, `message.updated`, `message.reaction.added`, `message.reaction.removed`).
   - `fetchThreadMessages(conversationId, limit, beforeId)` on-demand pagination with 5 s min per-thread cooldown and 429 backoff.
   - `prepareCloudSyncWork(uid)` / `ackCloudSync*` implementing the exact `DesktopSyncBridge` state machine (`register` -> `catalog` -> `ingest` -> `pause`) with the exact same `deriveAccountId` formula and message normalization rules as Ditto Desktop.
   - `runBackgroundDeltaDrain()`: short background sync invoked by WorkManager (opens Tachyon long-poll in background-drain mode, waits up to 10 s initial / 3 s post-event idle, flushes acks, closes stream, and if a fresh non-expired Ditto auth context is available or on next foreground, pushes queued cloud-sync batches).
9. **`GmRelayClient.kt`** — OkHttp WebSocket client connecting to `wss://<apiHost>/api/v5/desktop/channels/ws` with `Authorization: Bearer <firebaseIdToken>` (NO `Origin` header). Implements presence broadcast (`service: "googlemessages"`, `capabilities: ["send_attachments"]`), 20 s WebSocket ping / 60 s pong watchdog, UUID deduplication with `seen` + `pending` caps (`maxPending = 8`, `maxSeen = 4096`, `maxFrameBytes = 256 KiB`), and dispatch for `list_accounts`, `list_conversations`, `read_messages`, `send_message` (including staged attachment downloads from `/api/v5/desktop/channels/attachments/{transferId}`), `react_message`, `delete_message`, and `send_typing`.
10. **`GmSyncWorker.kt`** — AndroidX `CoroutineWorker` scheduled via `WorkManager.enqueueUniquePeriodicWork("ditto-gmessages-sync", ExistingPeriodicWorkPolicy.KEEP, ...)` every 15 minutes with `NetworkType.CONNECTED` constraint when an account is paired. Uses NO foreground service (`FOREGROUND_SERVICE_TYPE_DATA_SYNC` is avoided so Android 15/16 6-hour limits are never hit).
11. **`DittoGoogleMessagesPlugin.kt`** — Capacitor `@CapacitorPlugin(name = "DittoGoogleMessages")` registered in `MainActivity.java`, exposing every channel, sync, relay, and helper method (including `openGoogleMessagesApp` to launch `com.google.android.apps.messaging` during same-device emoji verification).

---

## 2. Wire Protocol Specification (Google Messages for Web / Tachyon)

### 2.1 Endpoints & Constants

- **Messages Origin:** `https://messages.google.com`
- **Web Config URL:** `GET https://messages.google.com/web/config`
- **Google Account RPC Host (`GDitto`):** `https://instantmessaging-pa.clients6.google.com`
  - `POST /$rpc/google.internal.communications.instantmessaging.v1.Registration/SignInGaia`
  - `POST /$rpc/google.internal.communications.instantmessaging.v1.Registration/RegisterRefresh`
  - `POST /$rpc/google.internal.communications.instantmessaging.v1.Messaging/ReceiveMessages`
  - `POST /$rpc/google.internal.communications.instantmessaging.v1.Messaging/SendMessage`
  - `POST /$rpc/google.internal.communications.instantmessaging.v1.Messaging/AckMessages`
- **QR Pairing RPC Host (`Bugle`):** `https://instantmessaging-pa.googleapis.com`
  - `POST /$rpc/google.internal.communications.instantmessaging.v1.Pairing/RegisterPhoneRelay`
  - `POST /$rpc/google.internal.communications.instantmessaging.v1.Pairing/RefreshPhoneRelay`
  - `POST /$rpc/google.internal.communications.instantmessaging.v1.Pairing/RevokeRelayPairing`
  - `POST /$rpc/google.internal.communications.instantmessaging.v1.Messaging/ReceiveMessages`
  - `POST /$rpc/google.internal.communications.instantmessaging.v1.Messaging/SendMessage`
  - `POST /$rpc/google.internal.communications.instantmessaging.v1.Messaging/AckMessages`
- **Media Upload/Download URL:** `https://instantmessaging-pa.googleapis.com/upload`
- **QR Code URL Prefix:** `https://support.google.com/messages/?p=web_computer#?c=`
- **Public Messages Web API Key:** `AIzaSyCA4RsOZUFrm9whhtGosPlJLmVPnfSHKz8`
- **Default Config Version (`ConfigVersion`):** `year=2026, month=9, day=2, v1=4, v2=6`
- **Network strings:** `"GDitto"` for Google-account pairing, `"Bugle"` for QR pairing (`AuthMessage.network` is `"GDitto"` when Google-account paired, empty string `""` for QR post-pairing RPCs except `RegisterPhoneRelay`/`RefreshPhoneRelay` which use `"Bugle"`).
- **Default `BrowserDetails`:** `userAgent = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36"`, `browserType = OTHER (1)`, `os = "Android"`, `deviceType = TABLET (2)`.

### 2.2 HTTP Headers & Cookie Authentication

Standard RPC headers (sent on all `$rpc` POST requests):

- `x-user-agent`: `grpc-web-javascript/0.1`
- `x-goog-api-key`: `AIzaSyCA4RsOZUFrm9whhtGosPlJLmVPnfSHKz8`
- `content-type`: `application/json+protobuf` (pblite) or `application/x-protobuf` (binary protobuf — used ONLY for `RegisterPhoneRelay`, `RefreshPhoneRelay`, `RevokeRelayPairing`)
- `accept`: `*/*`
- `user-agent`: `Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36`
- `origin`: `https://messages.google.com`
- `referer`: `https://messages.google.com/`
- `sec-fetch-site`: `cross-site`
- `sec-fetch-mode`: `cors`
- `sec-fetch-dest`: `empty`
- `accept-language`: `en-US,en;q=0.9`

For `GET /web/config`: omit `x-user-agent`, `origin`, and `content-type`; set `sec-fetch-site: same-origin`.

When Google Account cookies are present:

- Attach `Cookie: name1=val1; name2=val2; ...` from the stored cookie map.
- If `SAPISID` is in the cookie map, set:
  `Authorization: SAPISIDHASH <unix_seconds>_<lowercase_hex(SHA1("<unix_seconds> <SAPISID> https://messages.google.com"))>`
- Merge any `Set-Cookie` headers returned by responses back into the cookie map (persisting updates to the vault).

Retry policy for non-long-poll RPCs: retry HTTP 5xx up to 3 attempts with linear delay (`attempt * 1000 ms`). Do NOT auto-retry HTTP 4xx; on HTTP 429 parse `Retry-After` (delta seconds or HTTP-date) and report `rate_limited`.

### 2.3 `pblite` (`application/json+protobuf`) Encoding Rules

`pblite` serializes a protobuf message as a JSON array:

1. Field number `N` (1-based) maps to array index `N - 1`.
2. Unset / default-value scalar or absent message fields emit `null` at their index; trailing `null` entries are trimmed from the array.
3. Optional overflow object: if any populated field has field number `> 50` (or sparse high field number), all fields with number >= overflow threshold (or if the server sends a trailing JSON object `{ "108": ... }`) are placed in a JSON object as the final array element, keyed by decimal field-number string. When deserializing, if the last element of a JSON array is a JSON object, read its `"<fieldNum>"` entries as fields of the message.
4. Type mappings:
   - `string`: JSON string
   - `bool`: JSON boolean (when deserializing, also accept `0`/`1` integers)
   - `int32`/`uint32`/`enum`: JSON number
   - `int64`/`uint64`: JSON number or numeric string (serialize as JSON number when within safe 53-bit integer range or numeric string; deserialize both number and string)
   - `bytes`: standard Base64 string (with `=` padding, no line breaks)
   - nested `message`: recursive JSON array (empty message `EmptyArr` encodes as `[]`)
   - `repeated T`: JSON array of encoded `T`
5. **`pblite_binary` special fields** (exact 6 fields across the protocol):
   - In `pblite` format, a field marked `pblite_binary` is serialized as a **standard Base64 string**:
     - If the field type is a `message`, encode it as binary protobuf first, then Base64-encode those bytes.
     - If the field type is `string`, Base64-encode its UTF-8 bytes.
   - The 6 `pblite_binary` fields are:
     1. `SignInGaiaRequest.Inner.someData` (field 36, message)
     2. `SignInGaiaResponse.maybeBrowserUUID` (field 2, string)
     3. `SignInGaiaResponse.DeviceData.unknownItems2[].destOrSourceUUID` (field 1, string)
     4. `SignInGaiaResponse.DeviceData.unknownItems3[].destOrSourceUUID` (field 1, string)
     5. `SignInGaiaResponse.DeviceData.unknownItems3[].item8` (field 8, message)
     6. `OutgoingRPCMessage.destRegistrationIDs` (field 9, repeated string — each element Base64-encoded UTF-8 string)
6. Response decoding: check response `Content-Type` media type: `application/x-protobuf` -> binary protobuf; `application/json+protobuf` or `text/plain` -> `pblite`. On non-2xx responses, attempt to decode `ErrorResponse` to extract the error message.

### 2.4 Cryptographic Specifications

#### 2.4.1 RPC Encryption (`AES-256-CTR` + `HMAC-SHA256`)

Keys: 32-byte `aesKey`, 32-byte `hmacKey`.

- **Encrypt(plaintext)**:
  1. Generate 16 random bytes `iv` via `SecureRandom`.
  2. Encrypt `plaintext` with `AES/CTR/NoPadding` using `aesKey` and `iv` -> `ciphertext`.
  3. `body = ciphertext || iv`.
  4. `mac = HMAC-SHA256(hmacKey, body)` (32 bytes).
  5. Return `body || mac`.
- **Decrypt(blob)**:
  1. Require `blob.size >= 48`.
  2. Split `body = blob[0 .. size-32]`, `receivedMac = blob[size-32 .. size]`.
  3. Compute `expectedMac = HMAC-SHA256(hmacKey, body)`. Verify with constant-time `MessageDigest.isEqual`. Reject on mismatch.
  4. Split `ciphertext = body[0 .. body.size-16]`, `iv = body[body.size-16 .. body.size]`.
  5. Decrypt `ciphertext` with `AES/CTR/NoPadding` using `aesKey` and `iv`. Return plaintext.

#### 2.4.2 Gaia UKEY2 Handshake, Emoji, and Key Derivation

1. Generate ephemeral NIST P-256 (`secp256r1`) keypair. Extract uncompressed public key `0x04 || X(32) || Y(32)`.
2. Encode `EcP256PublicKey` with big-endian two's-complement positive coordinates: prepend a `0x00` byte to the 32-byte unsigned `X` and `Y` (`33` bytes each).
3. Build `clientFinishedBytes = protoEncode(Ukey2Message(type=CLIENT_FINISH(4), data=protoEncode(Ukey2ClientFinished(publicKey=GenericPublicKey(type=EC_P256(1), ecP256PublicKey=...)))))`.
4. Compute `commitment = SHA-512(clientFinishedBytes)` (64 bytes).
5. Build `clientInitBytes = protoEncode(Ukey2Message(type=CLIENT_INIT(2), data=protoEncode(Ukey2ClientInit(version=1, random=32 random bytes, cipherCommitments=[CipherCommitment(cipher=P256_SHA512(100), commitment=commitment)], nextProtocol="AES_256_CBC-HMAC_SHA256"))))`.
6. Send `clientInitBytes` inside `GaiaPairingRequestContainer` via `ActionType.CREATE_GAIA_PAIRING_CLIENT_INIT (44)` with `proposedVerificationCodeVersion = 1`, `proposedKeyDerivationVersion = 1`, `dontEncrypt = true`, `customTTL = 300_000_000` (300 s in microseconds), `messageType = GAIA_2 (20)`.
7. Parse response `GaiaPairingResponseContainer` (from `RPCMessageData.unencryptedData`). Decode `data` as `Ukey2Message` (`type == SERVER_INIT (3)`) -> `Ukey2ServerInit` (`version == 1`, `handshakeCipher == P256_SHA512 (100)`, `random.size == 32`).
8. Parse server's `EcP256PublicKey`: strip optional single leading `0x00` if length is 33 (reject if 33 and first byte != 0, or length > 32); left-pad to 32 bytes each; construct uncompressed P-256 point and validate it lies on P-256.
9. Run ECDH (`KeyAgreement.getInstance("ECDH")`) -> 32-byte raw secret `ecdhSecret`.
10. `sharedSecret = SHA-256(ecdhSecret)`.
11. `authInfo = clientInitBytes || serverInitContainer.data` (exact raw bytes received in `GaiaPairingResponseContainer.data`).
12. `ukeyV1Auth = HKDF-SHA256(ikm = sharedSecret, salt = "UKEY2 v1 auth".toByteArray(UTF_8), info = authInfo, length = 32)`.
13. `nextKey = HKDF-SHA256(ikm = sharedSecret, salt = "UKEY2 v1 next".toByteArray(UTF_8), info = authInfo, length = 32)`.
14. `authNumber = uint32_big_endian(ukeyV1Auth[0..3])` (unsigned 32-bit integer, e.g., `Long`).
15. Select pairing emoji by `confirmedVerificationCodeVersion`:
    - `0`: `EMOJI_LIST_V0[(authNumber % EMOJI_LIST_V0.size).toInt()]`
    - `1`: `EMOJI_LIST_V1[(authNumber % EMOJI_LIST_V1.size).toInt()]`
16. Display the emoji to the user and send `clientFinishedBytes` via `ActionType.CREATE_GAIA_PAIRING_CLIENT_FINISHED (45)` with `dontEncrypt = true`, `customTTL = 300_000_000`, `messageType = BUGLE_MESSAGE (2)`, and `GaiaPairingRequestContainer.privateAPIConfirmation` set to:
    `"This is an undocumented API. Use or access of undocumented Google APIs without express authorization is prohibited per the Google API Terms of Service (https://developers.google.com/terms)."`
17. Wait for `GaiaPairingResponseContainer`. If `finishErrorType != 0`, map `finishErrorCode`: `WRONG_VERIFICATION_CODE_SELECTED (5)` -> incorrect emoji, `USER_CANCELED_VERIFICATION (7)` or `USER_DENIED_VERIFICATION_NOT_ME (27)` -> cancelled, `REQUEST_OUT_OF_DATE (2)` / `REQUEST_NOT_RECEIVED_QUICKLY (3)` / `VERIFICATION_TIMED_OUT (6)` -> timed out.
18. Derive session keys using `ENCRYPTION_KEY_INFO` (32 bytes, unsigned decimal):
    `[130, 170, 85, 160, 211, 151, 248, 131, 70, 202, 28, 238, 141, 57, 9, 185, 95, 19, 250, 125, 235, 29, 74, 179, 131, 118, 184, 37, 109, 168, 85, 16]`
    - `clientKey = HKDF-SHA256(ikm = nextKey, salt = ENCRYPTION_KEY_INFO, info = "client", length = 32)`
    - `serverKey = HKDF-SHA256(ikm = nextKey, salt = ENCRYPTION_KEY_INFO, info = "server", length = 32)`
    - If `confirmedKeyDerivationVersion == 0`: `aesKey = clientKey`, `hmacKey = serverKey`.
    - If `confirmedKeyDerivationVersion == 1`:
      Compute `signedByteHash(b: ByteArray): Int` = `Arrays.hashCode(b)` (i.e. `var h = 1; for (x in b) h = 31 * h + x.toInt()` where `x` is signed 8-bit `Byte`).
      Let `(first, second) = if (signedByteHash(clientKey) < signedByteHash(serverKey)) (clientKey, serverKey) else (serverKey, clientKey)`.
      `combinedHash = SHA-256(ENCRYPTION_KEY_INFO || first || second)`.
      `aesKey = HKDF-SHA256(ikm = combinedHash, salt = "Ditto salt 1", info = "Ditto info 1", length = 32)`.
      `hmacKey = HKDF-SHA256(ikm = combinedHash, salt = "Ditto salt 2", info = "Ditto info 2", length = 32)`.
19. `phoneID = "${mobile.sourceID}/${if (destPhoneUnknownTs != 0L) destPhoneUnknownTs else destPhoneUnknownInt}"`.

**Pairing Emoji Tables (observable from Google Messages Web client bundle):**

- `EMOJI_LIST_V0` (296 entries, exact order):
  `😁`, `😅`, `🤣`, `🫠`, `🥰`, `😇`, `🤩`, `😘`, `😜`, `🤗`, `🤔`, `🤐`, `😴`, `🥶`, `🤯`, `🤠`, `🥳`, `🥸`, `😎`, `🤓`, `🧐`, `🥹`, `😭`, `😱`, `😖`, `🥱`, `😮‍💨`, `🤡`, `💩`, `👻`, `👽`, `🤖`, `😻`, `💌`, `💘`, `💕`, `❤`, `💢`, `💥`, `💫`, `💬`, `🗯`, `💤`, `👋`, `🙌`, `🙏`, `✍`, `🦶`, `👂`, `🧠`, `🦴`, `👀`, `🧑`, `🧚`, `🧍`, `👣`, `🐵`, `🐶`, `🐺`, `🦊`, `🦁`, `🐯`, `🦓`, `🦄`, `🐑`, `🐮`, `🐷`, `🐿`, `🐰`, `🦇`, `🐻`, `🐨`, `🐼`, `🦥`, `🐾`, `🐔`, `🐥`, `🐦`, `🕊`, `🦆`, `🦉`, `🪶`, `🦩`, `🐸`, `🐢`, `🦎`, `🐍`, `🐳`, `🐬`, `🦭`, `🐠`, `🐡`, `🦈`, `🪸`, `🐌`, `🦋`, `🐛`, `🐝`, `🐞`, `🪱`, `💐`, `🌸`, `🌹`, `🌻`, `🌱`, `🌲`, `🌴`, `🌵`, `🌾`, `☘`, `🍁`, `🍂`, `🍄`, `🪺`, `🍇`, `🍈`, `🍉`, `🍋`, `🍌`, `🍍`, `🍎`, `🍐`, `🍒`, `🍓`, `🥝`, `🥥`, `🥑`, `🥕`, `🌽`, `🌶`, `🫑`, `🥦`, `🥜`, `🍞`, `🥐`, `🥨`, `🧀`, `🍗`, `🍔`, `🍟`, `🍕`, `🌭`, `🌮`, `🥗`, `🥣`, `🍿`, `🦀`, `🦑`, `🍦`, `🍩`, `🍪`, `🍫`, `🍰`, `🍬`, `🍭`, `☕`, `🫖`, `🍹`, `🥤`, `🧊`, `🥢`, `🍽`, `🥄`, `🧭`, `🏔`, `🌋`, `🏕`, `🏖`, `🪵`, `🏗`, `🏡`, `🏰`, `🛝`, `🚂`, `🛵`, `🛴`, `🛼`, `🚥`, `⚓`, `🛟`, `⛵`, `✈`, `🚀`, `🛸`, `🧳`, `⏰`, `🌙`, `🌡`, `🌞`, `🪐`, `🌠`, `🌧`, `🌀`, `🌈`, `☂`, `⚡`, `❄`, `⛄`, `🔥`, `🎇`, `🧨`, `✨`, `🎈`, `🎉`, `🎁`, `🏆`, `🏅`, `⚽`, `⚾`, `🏀`, `🏐`, `🏈`, `🎾`, `🎳`, `🏓`, `🥊`, `⛳`, `⛸`, `🎯`, `🪁`, `🔮`, `🎮`, `🧩`, `🧸`, `🪩`, `🖼`, `🎨`, `🧵`, `🧶`, `🦺`, `🧣`, `🧤`, `🧦`, `🎒`, `🩴`, `👟`, `👑`, `👒`, `🎩`, `🧢`, `💎`, `🔔`, `🎤`, `📻`, `🎷`, `🪗`, `🎸`, `🎺`, `🎻`, `🥁`, `📺`, `🔋`, `💻`, `💿`, `☎`, `🕯`, `💡`, `📖`, `📚`, `📬`, `✏`, `✒`, `🖌`, `🖍`, `📝`, `💼`, `📋`, `📌`, `📎`, `🔑`, `🔧`, `🧲`, `🪜`, `🧬`, `🔭`, `🩹`, `🩺`, `🪞`, `🛋`, `🪑`, `🛁`, `🧹`, `🧺`, `🔱`, `🏁`, `🐪`, `🐘`, `🦃`, `🍞`, `🍜`, `🍠`, `🚘`, `🤿`, `🃏`, `👕`, `📸`, `🏷`, `✂`, `🧪`, `🚪`, `🧴`, `🧻`, `🪣`, `🧽`, `🚸`
  (Note: `🍞` appears twice in V0; keep exact duplicate in V0!)
- `EMOJI_LIST_V1`: Start from `EMOJI_LIST_V0` deduplicated preserving first-occurrence order, append `["🍋‍🟩", "🐦‍🔥", "🐲", "🪅", "🦜", "🏺", "🗿", "🫐", "⛽", "🍱", "🥡", "🧋", "🍼", "📐"]`, then remove every element in `{"💻", "🤗", "💬", "👋", "😁", "😎", "😇", "🥰", "🤓", "🤩"}`.

#### 2.4.3 Token Refresh Signature (`ECDSA P-256`)

- Long-lived per-session P-256 ECDSA keypair (`refreshKey`), whose X.509 SubjectPublicKeyInfo (`publicKey.encoded`) is registered during `SignInGaia` or `RegisterPhoneRelay`.
- On `RegisterRefresh`:
  - `requestID = UUID.randomUUID().toString()`
  - `timestampMicros = System.currentTimeMillis() * 1000L`
  - Sign `"$requestID:$timestampMicros".toByteArray(UTF_8)` with `SHA256withECDSA` (produces ASN.1 DER signature).

#### 2.4.4 Chunked Media Encryption/Decryption (`AES-256-GCM`)

- 32-byte key per attachment (`MediaContent.decryptionKey`).
- Wire format:
  - 2-byte header: `[0x00, log2RawChunkSize]` where `rawChunkSize = 1 shl header[1]`.
  - Outgoing uploads use `rawChunkSize = 32768` (`header = [0x00, 15]`), so each plaintext slice is at most `32768 - 12 (nonce) - 16 (tag) = 32740` bytes.
  - Incoming downloads reject `header[0] != 0` or `header[1] < 5` or `rawChunkSize > (1 shl 22)` (4 MiB).
  - Each chunk `i` (0-based `UInt32`) is `[12-byte random nonce][ciphertext][16-byte GCM tag]`.
  - AAD for chunk `i` is 5 bytes: `[if (isLastChunk) 1 else 0, (i shr 24), (i shr 16), (i shr 8), i]`.
  - For streaming decryption of unknown-length HTTP responses, maintain a 1-byte lookahead after reading `rawChunkSize` bytes to determine whether the current chunk is the last chunk before calling `Cipher.doFinal`.

---

## 3. Protobuf Wire Schema (Field Numbers & Types)

Only the messages and fields required by Ditto are listed. Unknown fields MUST be skipped gracefully when decoding binary protobuf or `pblite`.

### 3.1 Authentication & Config

- **`Config`** (from `GET /web/config`): `1: string clientVersion`, `2: string serverVersion`, `5: DeviceInfo deviceInfo` (`2: string email`, `3: string zero`, `4: string deviceID`), `7: string countryCode`, `9: int64 generatedAtMS`.
- **`ConfigVersion`**: `3: int32 year`, `4: int32 month`, `5: int32 day`, `7: int32 v1`, `9: int32 v2`.
- **`BrowserDetails`**: `1: string userAgent`, `2: int32 browserType`, `3: string os`, `6: int32 deviceType`.
- **`Device`**: `1: int64 userID`, `2: string sourceID`, `3: string network`.
- **`AuthMessage`**: `1: string requestID`, `3: string network`, `6: bytes tachyonAuthToken`, `7: ConfigVersion configVersion`.
- **`TokenData`**: `1: bytes tachyonAuthToken`, `2: int64 ttl` (microseconds; default 24h if 0).
- **`ErrorResponse`**: `1: int64 type`, `2: string message`, `3: repeated ErrorClass` (`1: string className`).
- **`SignInGaiaRequest`**: `1: AuthMessage authMessage`, `2: Inner inner`, `3: int32 unknownInt3`, `4: string network`.
  - `Inner`: `1: DeviceID deviceID` (`1: int32 unknownInt1` = `3`, `2: string deviceID` = `"messages-web-" + sessionUuidWithoutDashes`), `36: Data someData` [**`pblite_binary`**] (`3: bytes spkiPublicKey`).
- **`SignInGaiaResponse`**: `1: Header` (`2: uint64 unknownInt2`, `4: int64 unknownTimestamp`), `2: string maybeBrowserUUID` [**`pblite_binary`**], `3: DeviceData deviceData`, `4: TokenData tokenData`.
  - `DeviceData`: `1: DeviceWrapper` (`1: Device device`), `2: repeated PrimaryItem` (`1: string destOrSourceUUID` [**`pblite_binary`**], `4: int32 deviceKind` (`1` = primary phone), `5: string languageCode`, `7: uint64 unknownBigInt7`), `3: repeated DeviceMetaItem` (`1: string destOrSourceUUID` [**`pblite_binary`**], `3: int32 unknownInt3`, `4: int32 unknownInt4`, `7: int64 lastSeenMicros`, `8: Item8` [**`pblite_binary`**] (`2: uint64 phoneTimestampId`)).
  - Note: after `SignInGaia`, set `browser = device` and `mobile = device.copy(sourceID = device.sourceID.lowercase())`.
- **`RegisterRefreshRequest`**: `1: AuthMessage messageAuth`, `2: Device currBrowserDevice`, `3: int64 unixTimestampMicros`, `4: bytes signature`, `13: Parameters` (`9: EmptyArr`), `16: int32 messageType` (`2`).
- **`RegisterRefreshResponse`**: `2: TokenData tokenData`.
- **`AuthenticationContainer`** (QR pairing): `1: AuthMessage authMessage`, `3: BrowserDetails browserDetails`, `4: KeyData` (`6: ECDSAKeys` (`1: int64 field1` = `2`, `2: bytes spkiPublicKey`)).
- **`RegisterPhoneRelayResponse`**: `2: Device browser`, `3: bytes pairingKey`, `4: int64 validFor`, `5: TokenData authKeyData`, `6: string responseID`.
- **`RefreshPhoneRelayResponse`**: `2: bytes pairKey`, `3: int64 validFor`.
- **`URLData`** (binary proto base64-encoded after `QRCodeURLBase`): `1: bytes pairingKey`, `2: bytes aesKey`, `3: bytes hmacKey`.
- **`RevokeRelayPairingRequest`**: `1: AuthMessage authMessage`, `2: Device browser`.
- **`RevokeGaiaPairingRequest`**: `1: string pairingAttemptID`.
- **`GaiaPairingRequestContainer`**: `1: string pairingAttemptID`, `2: BrowserDetails browserDetails`, `3: int64 startTimestampMs`, `4: bytes data`, `5: int32 proposedVerificationCodeVersion`, `6: int32 proposedKeyDerivationVersion`, `8: string privateAPIConfirmation`.
- **`GaiaPairingResponseContainer`**: `1: int32 finishErrorType`, `2: int32 finishErrorCode`, `3: int32 unknownInt3`, `4: string sessionUUID`, `5: bytes data`, `6: int32 confirmedVerificationCodeVersion`, `7: int32 confirmedKeyDerivationVersion`.

### 3.2 UKEY2 Messages (always binary protobuf)

- **`Ukey2Message`**: `1: int32 messageType` (`1=ALERT, 2=CLIENT_INIT, 3=SERVER_INIT, 4=CLIENT_FINISH`), `2: bytes messageData`.
- **`Ukey2ClientInit`**: `1: int32 version` (`1`), `2: bytes random` (32 bytes), `3: repeated CipherCommitment` (`1: int32 handshakeCipher` = `100`, `2: bytes commitment` = 64-byte SHA-512), `4: string nextProtocol` (`"AES_256_CBC-HMAC_SHA256"`).
- **`Ukey2ServerInit`**: `1: int32 version`, `2: bytes random`, `3: int32 handshakeCipher`, `4: GenericPublicKey publicKey`.
- **`Ukey2ClientFinished`**: `1: GenericPublicKey publicKey`.
- **`GenericPublicKey`**: `1: int32 type` (`1 = EC_P256`), `2: EcP256PublicKey ecP256PublicKey` (`1: bytes x`, `2: bytes y`).

### 3.3 RPC Envelopes & Long-Poll

- **`ReceiveMessagesRequest`**: `1: AuthMessage auth`, `4: UnknownEmptyObject2` (`2: UnknownEmptyObject1` = empty).
- **`LongPollingPayload`**: `2: IncomingRPCMessage data`, `3: EmptyArr heartbeat`, `4: StartAckMessage ack` (`1: int32 count`), `5: EmptyArr startRead`.
- **`IncomingRPCMessage`**: `1: string responseID`, `2: int32 bugleRoute` (`7=GaiaEvent, 14=PairEvent, 19=DataEvent`), `5: int32 messageType`, `8: Device mobile`, `9: Device browser`, `12: bytes messageData`.
- **`RPCMessageData`** (binary proto inside `IncomingRPCMessage.messageData` when `bugleRoute == 19`):
  `1: string sessionID` (matches outgoing `requestID` for RPC responses), `3: int64 timestamp`, `4: int32 action`, `5: bytes unencryptedData`, `8: bytes encryptedData`, `11: bytes encryptedData2`.
  - Note: in Google-account mode, ignore intermediate frames where `unencryptedData` is non-empty and `encryptedData` is empty for non-Gaia-pairing actions; if `action == GET_UPDATES (16)` and `encryptedData` is empty and `unencryptedData == byteArrayOf(0x72, 0x00)`, treat as `GaiaLoggedOut` (unpaired).
- **`RPCPairData`** (binary proto inside `IncomingRPCMessage.messageData` when `bugleRoute == 14`):
  `4: PairedData paired` (`1: Device mobile`, `2: TokenData tokenData`, `3: Device browser`), `5: RevokePairData revoked` (`1: Device revokedDevice`).
- **`OutgoingRPCMessage`**:
  `1: Device mobile`, `2: Data data`, `3: Auth auth`, `5: int64 ttl`, `9: repeated string destRegistrationIDs` [**`pblite_binary`**] (contains `[destRegId.toString()]` in Google-account mode, empty otherwise).
  - `Data`: `1: string requestID`, `2: int32 bugleRoute` (`19 = DataEvent`), `12: bytes messageData` (binary-encoded `OutgoingRPCData`), `23: Type` (`1: EmptyArr`, `2: int32 messageType`: `2=BUGLE_MESSAGE`, `16=BUGLE_ANNOTATION`, `20=GAIA_2`).
  - `Auth`: `1: string requestID`, `6: bytes tachyonAuthToken`, `7: ConfigVersion configVersion`.
- **`OutgoingRPCData`**: `1: string requestID`, `2: int32 action`, `3: bytes unencryptedProtoData`, `5: bytes encryptedProtoData`, `6: string sessionID` (current active session UUID).
- **`AckMessageRequest`**: `1: AuthMessage authData`, `2: EmptyArr emptyArr`, `4: repeated AckEntry` (`1: string requestID`, `2: Device device` = `browser`).

### 3.4 Action Types & Payloads

Action codes:

- `1 = LIST_CONVERSATIONS`, `2 = LIST_MESSAGES`, `3 = SEND_MESSAGE`, `10 = MESSAGE_READ`, `16 = GET_UPDATES`, `22 = NOTIFY_DITTO_ACTIVITY`, `23 = DELETE_MESSAGE`, `31 = IS_BUGLE_DEFAULT`, `38 = SEND_REACTION`, `43 = GET_CONVERSATION`, `44 = CREATE_GAIA_PAIRING_CLIENT_INIT`, `45 = CREATE_GAIA_PAIRING_CLIENT_FINISHED`, `46 = UNPAIR_GAIA_PAIRING`, `47 = CANCEL_GAIA_PAIRING`.

Payload schemas (binary protobuf, encrypted with AES-CTR+HMAC inside `OutgoingRPCData.encryptedProtoData` / `RPCMessageData.encryptedData`):

- **`NotifyDittoActivityRequest`**: `2: bool success` (`true`).
- **`Cursor`**: `1: string lastItemID`, `2: int64 lastItemTimestamp`.
- **`ListConversationsRequest`**: `2: int64 count`, `4: int32 folder` (`1=INBOX, 2=ARCHIVE, 5=SPAM_BLOCKED`), `5: Cursor cursor`. (First `LIST_CONVERSATIONS` call per session uses `messageType = BUGLE_ANNOTATION (16)`; subsequent calls use `BUGLE_MESSAGE (2)`.)
- **`ListConversationsResponse`**: `2: repeated Conversation conversations`, `5: Cursor cursor`.
- **`GetConversationRequest`**: `1: string conversationID`.
- **`GetConversationResponse`**: `1: Conversation conversation`.
- **`ListMessagesRequest`**: `2: string conversationID`, `3: int64 count`, `5: Cursor cursor`.
- **`ListMessagesResponse`**: `2: repeated Message messages`, `4: int64 totalMessages`, `5: Cursor cursor`.
- **`SendMessageRequest`**: `2: string conversationID`, `3: MessagePayload messagePayload`, `4: SIMPayload simPayload`, `5: string tmpID`, `6: bool forceRCS`, `8: ReplyPayload reply` (`1: string messageID`).
  - `MessagePayload`: `1: string tmpID`, `6: MessagePayloadContent` (`1: MessageContent` (`1: string content`)), `7: string conversationID`, `9: string participantID`, `10: repeated MessageInfo messageInfo`, `12: string tmpID2` (same UUID as `tmpID`).
- **`SendMessageResponse`**: `3: int32 status` (`1=SUCCESS`, `2/3/4=FAILURE`).
- **`SendReactionRequest`**: `1: string messageID`, `2: ReactionData` (`1: string unicode`, `2: int32 type`), `3: int32 action` (`1=ADD, 2=REMOVE, 3=SWITCH`), `4: SIMPayload simPayload`.
- **`SendReactionResponse`**: `1: bool success`.
- **`DeleteMessageRequest`**: `2: string messageID`. **`DeleteMessageResponse`**: `2: bool success`.
- **`MessageReadRequest`**: `2: string conversationID`, `3: string messageID`.
- **`TypingUpdateRequest`**: `2: Data` (`1: string conversationID`, `3: bool typing`), `3: SIMPayload simPayload`.
- **`UpdateEvents`** (received under `GET_UPDATES`): `2: ConversationEvent` (`2: repeated Conversation data`), `3: MessageEvent` (`2: repeated Message data`), `5: Settings`, `6: UserAlertEvent` (`2: int32 alertType`), `7: BrowserPresenceCheckEvent`.
- **`Conversation`**: `1: string conversationID`, `2: string name`, `4: LatestMessage` (`1: string displayContent`, `2: int64 fromMe`, `4: string displayName`), `5: int64 lastMessageTimestamp` (microseconds), `6: bool unread`, `10: bool isGroupChat`, `11: string defaultOutgoingID`, `12: int32 status` (`1=ACTIVE, 2=ARCHIVED, 3=DELETED, 4=KEEP_ARCHIVED, 5=SPAM, 6=BLOCKED`), `13: bool readOnly`, `17: string latestMessageID`, `20: repeated Participant participants`, `21: repeated string otherParticipants`, `22: int32 type` (`1=SMS, 2=RCS`), `31: SomeKindOfGroupID` (`1: string conversationID`), `32: SIMCard` (`5: SIMData` (`1: SIMPayload` (`1: int32 two`, `2: int32 simNumber`), `6: string formattedPhoneNumber`, `7: string internationalPhoneNumber`)), `34: string groupAvatarURL`, `35: AnotherMessageID` (`1: string messageID`).
  - Fallback ID rule: if `conversationID` is empty, use `someKindOfGroupID.conversationID`; if `latestMessageID` is empty, use `latestMessageAnotherID.messageID`.
- **`Participant`**: `1: SmallInfo id` (`1: int32 type`, `2: string number`, `3: string participantID`), `2: string firstName`, `3: string fullName`, `6: bool isMe`, `7: SIMPayload simPayload`, `15: string formattedNumber`.
- **`Message`**: `1: string messageID`, `4: MessageStatus` (`2: int32 status`: 1..27 outgoing, 100..118 incoming, 200..279 tombstone/system, 300 deleted), `5: int64 timestamp` (microseconds), `7: string conversationID`, `9: string participantID`, `10: repeated MessageInfo messageInfo`, `12: string tmpID`, `14: string subject`, `19: repeated ReactionEntry reactions` (`1: ReactionData` (`1: string unicode`, `2: int32 type`), `2: repeated string participantIDs`), `21: ReplyMessage` (`1: string messageID`), `23: SomeKindOfGroupID` (`1: string conversationID`), `24: AnotherMessageID` (`1: string messageID`), `25: Participant senderParticipant`.
  - Fallback ID rule: if `messageID` is empty, use `anotherMessageID.messageID`; if `conversationID` is empty, use `someKindOfGroupID.conversationID`.
- **`MessageInfo`**: `1: string actionMessageID`, `2: MessageContent` (`1: string content`), `3: MediaContent`, `5: LocationContent` (`1: MediaContent`, `2: MessageContent`).
- **`MediaContent`**: `1: int32 format`, `2: string mediaID`, `4: string mediaName`, `5: int64 size`, `6: Dimensions` (`1: int64 width`, `2: int64 height`), `7: bytes mediaData` (inline thumbnail/data), `9: string thumbnailMediaID`, `11: bytes decryptionKey`, `12: bytes thumbnailDecryptionKey`, `14: string mimeType`.
- **`StartMediaUploadRequest`**: `1: int64 attachmentType` (`1`), `2: AuthMessage authData`, `3: Device mobile`.
- **`UploadMediaResponse`**: `1: UploadedMedia media` (`1: string mediaID`, `2: int64 mediaNumber`), `2: string message`.
- **`DownloadAttachmentRequest`**: `1: AttachmentInfo info` (`1: string attachmentID`, `2: bool encrypted` = `true`), `2: AuthMessage authData`.

### 3.5 Long-Poll Stream Framing & Media Transfer

- **Long-poll (`POST .../Messaging/ReceiveMessages`):**
  - Response body begins with literal ASCII `[[` and ends with `]]`.
  - Between them, each frame is a JSON array (preceded by `,` after the first frame). Accumulate bytes until balanced/valid JSON array, decode via `pblite` as `LongPollingPayload`.
  - When `ack.count > 0`, mark the next `count` incoming `DataEvent` messages as `isOld = true`.
  - Immediately queue `responseID` for `AckMessages`.
  - After initial connect (2 s settle), flush acks and send `SetActiveSession` (`GET_UPDATES` with `omitTTL = true`, `requestID = sessionID = new UUID`).
  - Foreground read timeout: 60 s (triggers reconnect). Background drain mode: 10 s initial timeout, reset to 5 s on non-event frame, reset to 3 s after receiving data events, then close stream and flush acks cleanly.
- **Media download (`GET https://instantmessaging-pa.googleapis.com/upload`):**
  - Header `x-goog-download-metadata: <base64(protoEncode(DownloadAttachmentRequest))>` plus standard Origin/Referer/User-Agent headers.
  - Response body is chunked AES-256-GCM stream decrypted with `decryptionKey` (or `thumbnailDecryptionKey` when using `thumbnailMediaID`).
- **Media upload (two-step resumable upload):**
  1. Generate random 32-byte `decryptionKey`, encrypt plaintext bytes with chunked AES-256-GCM (`rawChunkSize = 32768`).
  2. `POST https://instantmessaging-pa.googleapis.com/upload` with headers `x-goog-upload-protocol: resumable`, `x-goog-upload-command: start`, `x-goog-upload-header-content-length: <encLen>`, `x-goog-upload-header-content-type: <mime>`, `content-type: application/x-www-form-urlencoded;charset=UTF-8`, body = standard Base64 of `protoEncode(StartMediaUploadRequest)`. Read response header `x-goog-upload-url`.
  3. `POST <x-goog-upload-url>` with headers `x-goog-upload-command: upload, finalize`, `x-goog-upload-offset: 0`, `x-goog-upload-header-content-length: <encLen>`, `x-goog-upload-header-content-type: <mime>`, body = raw encrypted bytes. Response body is binary (or standard Base64-encoded binary) `UploadMediaResponse`.

---

## 4. Ditto Data Contracts & Cross-Device Identity Alignment

### 4.1 Shared `accountId` Formula (CRITICAL)

Android MUST derive `accountId` identically to Ditto Desktop (`desktop/runtime/src/google-messages-channel.cjs`) so pairing Desktop and Android to the same phone merges seamlessly into the same cloud threads:

```
cleaned = displayName.trim().replace(Regex("[^A-Za-z0-9._-]+"), "-").trim('-').take(32)
suffix = sha256Hex((displayName.ifEmpty { sessionKey.ifEmpty { "googlemessages" } }).toByteArray(UTF_8)).take(12)
accountId = if (cleaned.isNotEmpty()) "gm-$cleaned-$suffix" else "gm-$suffix"
```

Where `displayName` is the phone identity string (e.g. `mobile.sourceID` / phone number or Google email, matching Desktop's `accountId` stability).

### 4.2 Cloud Sync Backend Endpoints (Zero Backend Changes)

- Register: `POST /api/v5/users/{uid}/desktop-chats/googlemessages/sources`
  - Body: `{ accountId, deviceId, displayName, consentVersion: "2026-11-desktop-chat-account-v1" }`
  - Response: `{ sourceId, cursor }`
- Catalog: `POST /api/v5/users/{uid}/desktop-chats/googlemessages/sources/{sourceId}/catalog`
  - Body: `{ accountDisplayName, accountHandle, conversations: [{ threadId, threadName, threadKind, handle?, avatarUrl?, latestMessageAt?, archived? }] }` (chunked at 200 conversations max; `threadKind` normalized to `"dm"` or `"group"`, matching backend `DisallowUnknownFields()`).
- Ingest: `POST /api/v5/users/{uid}/desktop-chats/googlemessages/sources/{sourceId}/ingest`
  - Body: `{ previousCursor, cursor, messages: [...] }` (up to 100 messages per batch).
  - Attachment rule: `local-media://googlemessages/...` URLs are normalized to `url: ""` (empty string) with `type`, `name`, `sourceId`, `contentType`, `size`, `width`, `height` preserved — never rejected. Any non-empty URL MUST be `https://` without userinfo and `<= 2048` bytes.
- Pause: `DELETE /api/v5/users/{uid}/desktop-chats/googlemessages/sources/{sourceId}`

### 4.3 Outbound Channel Relay (`WSS /api/v5/desktop/channels/ws`)

- Connects with `Authorization: Bearer <firebaseIdToken>`, NO `Origin` header, ONLY to trusted Ditto API hosts (`^(api|staging-api|(pr|be|br)-\d+-api)\.heyditto\.ai$` over `wss://`, plus `127.0.0.1`/`localhost` in debug builds).
- Waits for `{ "type": "ready", "leaseID": "<uuid>" }` within 10 s.
- Sends `{ "type": "presence", "accounts": [...], "capabilities": ["send_attachments"] }`.
- Handles incoming RPC frames `{ id, service, action, params, deadline }` (rejecting expired/out-of-window deadlines, duplicates, or `pending.size >= 8`) and replies `{ id, result }` or `{ id, error }` (`<= 256 KiB`).
- Supports `list_accounts`, `list_conversations`, `read_messages` (honoring `forCloudSync` exclusion), `send_message` (including staged attachments from `/api/v5/desktop/channels/attachments/{transferId}`, max 5 files / 10 MiB each / 25 MiB total), `react_message`, `delete_message`, `send_typing`.

---

## 5. Capacitor Plugin & TypeScript UI Integration

### 5.1 Capacitor Plugin (`DittoGoogleMessages`)

Registered in `MainActivity.java`: `registerPlugin(DittoGoogleMessagesPlugin.class);`

Plugin methods (all return JS objects matching `DesktopChannelBridge` + `DesktopSyncBridge`):

- `channelStatus()` -> `LocalStatus` (including `connected`, `loginPending`, `pairingMethod`, `pairingEmoji`, `qrDataUrl`, `qrExpiresAt`, `rateLimitWarning`, `detail`, `user`, `accounts`)
- `channelLogin({ method?: "google" | "qr" })` -> starts Google Account WebView sign-in -> UKEY2 pairing (returning `pairingEmoji`) or QR pairing (returning `qrDataUrl`, `qrExpiresAt`).
- `channelCancelLogin()`
- `channelLogout({ accountId? })`
- `openGoogleMessagesApp()` -> launches `com.google.android.apps.messaging` via Android package intent (returns `{ opened: boolean }`) so same-device users can tap the matching emoji immediately.
- `channelConversations({ accountId? })` -> `{ conversations: LocalConversation[] }`
- `channelMessages({ id, limit, beforeId?, accountId? })` -> `{ messages: LocalMessage[] }`
- `channelSend({ id, text, actionId?, accountId?, replyToId?, attachments? })` (attachments base64-encoded across Capacitor bridge) -> `LocalMessage`
- `channelReact({ id, messageId, emoji, remove, accountId? })`
- `channelDelete({ id, messageId, accountId? })`
- `channelAck({ id, messageId, accountId? })`
- `channelTyping({ id, accountId? })`
- `channelFetchAttachment({ url, accountId?, channelId?, messageId? })` -> `{ bytesBase64, contentType, filename, url, refreshed }`
- `chatSyncStatus({ uid })` -> `{ statuses: SyncStatus[] }`
- `chatSyncSelect({ uid, provider, id, enabled, accountId? })` -> `{ statuses: SyncStatus[] }`
- `chatSyncAccount({ uid, provider, accountId, enabled })` -> `{ statuses: SyncStatus[] }`
- `chatSyncTouch({ uid, provider, id, accountId?, refreshCatalog?, force? })`
- `chatSyncPrepare({ uid })` -> `{ work: Work | null }`
- `chatSyncRegistered({ uid, key, sourceId, cursor })`
- `chatSyncCatalogAck({ uid, key, catalogDigest })`
- `chatSyncAck({ uid, key, sourceId, cursor })`
- `chatSyncPaused({ uid, key })`
- `chatSyncFailed({ uid, key, reason?, code?, status? })`
- `channelRelayLink({ uid, token, apiBase })` -> `{ connected, leaseID }`
- `channelRelayUnlink()` -> `{ connected, leaseID }`
- `channelRelayStatus()` -> `{ connected, leaseID }`
- Events via `notifyListeners("channelEvent", event)` carrying `{ service: "googlemessages", event, accountId?, data? }`.

### 5.2 TypeScript Platform Bridge (`src/lib/localChannelBridge.ts`)

- Provides `getLocalChannelBridge()` and `getLocalServices()`:
  - On Electron Desktop (`window.dittoDesktop?.channels`): returns `window.dittoDesktop.channels` and Desktop services (unchanged).
  - On native Android (`Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android"`): returns a lazy-singleton adapter around `registerPlugin<DittoGoogleMessagesNative>("DittoGoogleMessages")` implementing `DesktopChannelBridge & DesktopSyncBridge` strictly for `service === "googlemessages"`, and `getLocalServices()` returns `["googlemessages"]`.
  - On Web and iOS: returns `undefined` and `[]`.
- Wire `local-chat-model.ts`, `local-chat-state.ts`, `chat-sync.tsx`, `DesktopChannelRelayController.tsx`, `lazy-local-chats.tsx`, `FullApp.tsx`, and `AppsTabContent.tsx` to read through `getLocalChannelBridge()` / `getLocalServices()` (preserving backward compatibility with tests that mock `window.dittoDesktop = { channels: ... }`).
- In `local-chats.tsx` Google Messages connect panel: when running on Android and `pairingEmoji` is shown, display a primary button **"Open Google Messages"** that invokes `openGoogleMessagesApp()` so the user can jump straight to Google Messages on the same phone to tap the matching emoji, plus clear cross-platform copy (`"on this device"` on Android rather than `"on this Mac"` / `"on this computer"`).
