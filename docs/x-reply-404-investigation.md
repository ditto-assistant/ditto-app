# X Reply HTTP 404 Investigation (`x_reply_post` on Ditto Desktop)

Date: 2026-12-11
Scope: Root-cause analysis of an approved Ditto Desktop X reply (`x_reply_post` from a locally connected X account displayed via `twid` fallback as `X account ID <id>` to a public 19-digit post ID) that failed inline on the approval card with `"X rejected the request: HTTP 404"`. Nothing was posted. No outbound posting behavior is changed in this PR.

## Summary of Findings

1. **Exact error origin (confirmed in code):** `"X rejected the request: HTTP 404"` is emitted exclusively at `desktop/xWriteService.ts:907-929` when X returns HTTP `404` and `extractErrorDetail(parsed)` (`desktop/xWriteService.ts:483-498`) returns an empty string (empty body, non-JSON body, or JSON without `errors[0].message`, `detail`, or `title`).
2. **Live X persisted operation rotation (confirmed on 2026-12-11):** The pinned `x-web` GraphQL operation IDs in `desktop/xGraphqlOperations.ts:22-28` (captured 2026-12-10) are stale and rotate multiple times per day. At ~20:55 UTC on 2026-12-11, live `x-web` (`https://x.com/` -> `entry-client-logged-out-DNKyBCmA.js` -> `assets/BCc6TB0K.js`) had rotated `CreateTweet` from `r2zHGqOuTq7pBQryDaETVA` to `NwgCWZ8TWUGzqDDvW7Mutg`, `createTweetNoteTweetMutation` from `k1-hWverdCAFbrv3nGzp4w` to `qJ36swe5I4QXu2dKB5PBpA`, and `viewerQuery` (`desktop/xLocalAuth.ts:77`, hardcoded with no refresh) from `HcYiSYyoBzhBjXZILa031w` to `HtPjrIb78HMrDUH1QsD-oA`. A second cookie-free check ~3 hours later (~00:07 UTC on 2026-12-12, `assets/Dry_AuzY.js` and `assets/C_RQYCOv.js`) observed a further rotation to `CreateTweet: SgDAqLOtBS2_5ykuD8D4eg`, `createTweetNoteTweetMutation: SCr9sKET6PFF9PzMkqdL_g`, and `viewerQuery: uFp1AntWYpmyxOB3k_t54w`. Because `viewerQuery` has no runtime refresh, a stale `viewerQuery` ID explains why account resolution fell back to `twidFallbackAccount` (`X account ID <id>`).
3. **Host and path mismatch with live `x-web` (confirmed in code and live bundle; live authenticated HTTP 404 response unverified without Desktop logs or a signed-in check):** `desktop/xGraphqlOperations.ts:342-344` sends persisted mutations to `https://x.com/i/api/graphql/<id>/<name>`. Live `x-web` (`assets/D5sqyJAz.js`, `assets/D-Explwa.js`) sends Relay GraphQL operations to `https://api.x.com/graphql/<id>/<name>`. Unauthenticated read-only probes confirm these two URLs hit different frontends (`x-powered-by: Express` / `via: 1.1 varnish` on `x.com/i/api/graphql` versus `server: cloudflare envoy` on `api.x.com/graphql`). On Desktop builds with PR #5136 (`>= v3.306.6`), a failed bundle walk shows `"X changed how posting works..."` (`desktop/xWriteService.ts:841-845`). Surfacing `"X rejected the request: HTTP 404"` on `>= v3.306.6` proves the retried or cached request carrying the resolved ID also received an empty or messageless HTTP 404.
4. **Live `providedVariables` schema drift (confirmed secondary defect):** Live `CreateTweet` (`NwgCWZ8TWUGzqDDvW7Mutg`, later `SgDAqLOtBS2_5ykuD8D4eg`) and `createTweetNoteTweetMutation` (`qJ36swe5I4QXu2dKB5PBpA`, later `SCr9sKET6PFF9PzMkqdL_g`) declare 9 Relay `providedVariables`, adding `__relay_internal__pv__composerv2enabledrelayprovider`. `X_TWEET_MUTATION_PROVIDED_VARIABLES` (`desktop/xWriteService.ts:71-82`) hardcodes 8 keys and `extractXGraphqlOperationIds` (`desktop/xGraphqlOperations.ts:34-35,94-102`) ignores `providedVariables`.
5. **Target post reachability (confirmed read-only without credentials):** Unauthenticated read-only checks confirmed the target post is live, public, unprotected (`privacy.protected: false`), unedited (`isEdited: false`), and has existing public replies with no public `conversation_control`, `reply_settings`, or `limited_action_results` restriction.
6. **Desktop logs required:** The checked development Mac had no `desktop.log` entries in the `2026-12-11 3:40 to 3:55 PM ET` (`20:40 to 20:55 UTC`) window and no X write entries, indicating the send ran on a different Mac. Exact log paths and collection steps are in Section 3; explicit owner approval is required before pulling logs from the Mac where the send ran.

---

## 1. Code Path Trace (`x_reply_post` and Desktop X Send Executor)

### 1.1 Cloud proposal creation (zero outbound X requests, zero X credentials)

1. **Tool definition:** `backend/pkg/api/v2/chat_x_write.go:46,147-156` registers `x_reply_post` with parameters `in_reply_to_post_id` (required), `text` (required), `reply_to_author`, `target_preview`, `media_attachments`, and `target_account`. `x_reply_post` does not define a `reply_settings` parameter.
2. **Tool dispatch and gating:** `backend/pkg/api/v2/chatv2-tools.go:2777-2788` routes X write tools to `Service.runXWriteTool` (`backend/pkg/api/v2/chat_x_write.go:685-698`), which checks `xWriteToolsAllowed` (`lines 219-227`, requiring `FlagXWriteTools` and personal owner chat scope). All X write tools are excluded from standing approvals (`backend/pkg/core/approval_outcome.go:523`, `backend/pkg/services/sendedit/tweet.go:53-73`).
3. **Proposal construction:** `buildXWriteProposal` (`backend/pkg/api/v2/chat_x_write.go:462-682`, `toolXReplyPost` at `lines 533-563`) rejects credential-like keys (`lines 308-339`), checks weighted text length (`<= 25,000`), normalizes `in_reply_to_post_id` via `normalizeXPostRef` (`lines 353-386`, matching `^[0-9]{1,24}$` or an `x.com`/`twitter.com` status URL), and returns a proposal-only `x_write_proposal` JSON envelope with `action: "reply_post"`, `targetPostId`, `targetPostUrl`, `text`, and `editable: true`.

### 1.2 Renderer approval card and IPC handoff

1. **Card rendering:** `src/components/chat-message/MessagePartsRenderer.tsx:3184-3205` parses `x_write_proposal` with `parseXWriteProposal` (`src/lib/xWriteClient.ts:126-129`) and renders `<XWriteApprovalCard>` when `xLocalAuthEnabled()` and `xWriteToolsEnabled()` are true.
2. **Account label:** `src/components/chat-message/XWriteApprovalCard.tsx:548-552` formats `status().account.username` via `formatXAccountLabel` (`src/lib/xLocalAuth.ts:89-104`). When `desktop/xLocalAuth.ts:310-319` stored the `twid` fallback username `id:<numericId>`, the card displays `X account ID <numericId>`.
3. **Approval click:** `onApprove` (`src/components/chat-message/XWriteApprovalCard.tsx:446-525`) calls `executeXWriteAction` (`src/lib/xWriteClient.ts:418-576`), which checks desktop status, weighted length, and `NUMERIC_ID_REGEX` (`^[0-9]{1,24}$`, `line 35`), then invokes `adapter.execute(...)` (`lines 532-548`). Note that `spec.targetAccount` is not forwarded in `DesktopXWriteRequest`.
4. **Preload IPC:** `desktop/preloadXWrite.ts:108-125` sends `ipcRenderer.invoke("desktop:x-write", "execute", request)` with no cookies or tokens.
5. **Inline error rendering:** Failures return `{ ok: false, code, message }`, throw `XWriteError` in `src/lib/xWriteClient.ts:550-558`, and render `errorMsg()` inline in `src/components/chat-message/XWriteApprovalCard.tsx:518-523,930-942`.

### 1.3 Electron main-process X send executor

1. **Registration and IPC validation:** `desktop/main.ts:1142-1164` wires `registerXLocalAuth` and `registerXWriteService`. The `"desktop:x-write"` handler (`desktop/xWriteService.ts:1586-1686`) verifies `trustedSender`, rejects credential keys (`lines 1623-1630`), ignores renderer-supplied `userApproved`, and calls `service.execute(...)` (`lines 1649-1673`).
2. **Ledger dedupe and reply validation:** `XWriteService.execute` (`desktop/xWriteService.ts:934-1014`) checks `FileXWriteProposalLedger` (`x-write-executed-proposals.json`, `lines 1569-1571`) and calls `executeValidated` (`lines 1016-1170`). Under `case "reply_post"` (`lines 1106-1170`):
   - Validates non-empty trimmed `text`, `NUMERIC_ID_REGEX.test(targetPostId)` (`line 1116`), weighted length `<= 25,000` (`line 1123`), and up to 4 numeric `mediaIds` (`lines 1023-1049`).
   - Calls `authorizeInMainProcess` (`lines 746-785,1131-1137`), presenting the native confirmation dialog (`defaultConfirmWriteAction`, `lines 1545-1565`) when `writeApprovalMode === "always_ask"`.
   - Calls `markDispatched()` (`lines 967-982,1138`), recording `outcome: "uncertain"` before any network call. When an explicit rejection (`status < 500`, `line 925`) throws `XWriteServiceError` with `explicitRejection: true`, `execute()` removes the ledger entry (`lines 1000-1007`).
3. **Every outbound HTTP request made during `reply_post`:**
   - **Request 1 (primary GraphQL mutation):** `postMutation` (`desktop/xWriteService.ts:801-850`) picks `CreateTweet` (`<= 280` weighted characters) or `createTweetNoteTweetMutation` (`> 280` weighted characters) via `tweetMutationName` (`lines 788-792`), builds the URL from `this.operationIds.url(name)` (`desktop/xGraphqlOperations.ts:342-344`):
     - `POST https://x.com/i/api/graphql/r2zHGqOuTq7pBQryDaETVA/CreateTweet` (initial pinned ID from `desktop/xGraphqlOperations.ts:25`), or
     - `POST https://x.com/i/api/graphql/k1-hWverdCAFbrv3nGzp4w/createTweetNoteTweetMutation` (`desktop/xGraphqlOperations.ts:26`).
   - **Exact JSON body fields** (`xGraphqlMutationBody`, `desktop/xWriteService.ts:89-97`; `reply_post` variables at `lines 1141-1153`):
     - `queryId`: path segment before operation name (for example `r2zHGqOuTq7pBQryDaETVA`)
     - `variables.tweet_text`: trimmed reply text
     - `variables.reply`: `{ in_reply_to_tweet_id: targetPostId, exclude_reply_user_ids: [] }` (GraphQL uses `reply.in_reply_to_tweet_id`, mapped from backend `in_reply_to_post_id` -> `spec.targetPostId`)
     - `variables.media`: `{ media_entities: validMediaIds.map((media_id) => ({ media_id, tagged_users: [] })), possibly_sensitive: false }` (always sent even when `media_entities` is `[]`; `XWriteApprovalCard.tsx:387-389,413` currently blocks card approval whenever `mediaAttachments` is non-empty)
     - `variables.semantic_annotation_ids`: `[]`
     - `variables.conversation_control` (`reply_settings`): omitted on `reply_post` (only set on `create_post` at `desktop/xWriteService.ts:1081-1083`)
     - 8 hardcoded boolean Relay provided variables merged from `X_TWEET_MUTATION_PROVIDED_VARIABLES` (`desktop/xWriteService.ts:71-82`).
   - **Headers** (`desktop/xWriteService.ts:874-879` and `desktop/xLocalAuth.ts:406-433`): `Content-Type: application/json`, `Accept: application/json`, `User-Agent` (Chromium UA with Electron/Ditto stripped, `desktop/xLocalAuth.ts:1046-1053`), `Origin: https://x.com`, `Referer: https://x.com/`, `x-twitter-client-language: en`, `Cookie` (`auth_token`, `ct0`, plus optional `twid`, `kdt`, `att`, `guest_id` from `desktop/xLocalCookies.ts:12-19`), `x-csrf-token: <ct0>`, `x-twitter-auth-type: OAuth2Session`, `x-twitter-active-user: yes`, `Authorization: Bearer <X_WEB_PUBLIC_BEARER>`. Host check (`assertAllowedXWebUrl`, `desktop/xLocalAuth.ts:231-246`) permits `x.com`, `api.x.com`, `upload.x.com`, and `upload.twitter.com`. Headers not sent include `x-client-transaction-id` and `x-web`'s session-binding headers (`x-twitter-session-signature`, `x-twitter-session-timestamp`, `x-twitter-session-tokenhash`).
   - **Request 2 (conditional 404 bundle walk, public, cookie-free):** If Request 1 throws `XWriteServiceError` with `httpStatus === 404` (`desktop/xWriteService.ts:828`) and another in-flight write did not already rotate the URL (`line 833`), `postMutation` calls `this.operationIds.refresh(name)` (`line 838` -> `desktop/xGraphqlOperations.ts:351-394`). Unless a resolution ran within `X_RESOLUTION_REUSE_MS` (60 seconds, `line 91,356-361`), `resolveXGraphqlOperationIds` (`lines 178-307`) sends `GET https://x.com/` (`credentials: "omit"`, `redirect: "error"`) to locate the `x-web` entry script, then fetches public chunks from `https://abs.twimg.com/x-web/x-web/` until all 3 operation IDs are found.
   - **Request 3 (conditional single retry):** If `refresh(name)` updated `this.operationIds.url(name)` (`desktop/xWriteService.ts:847`), `postMutation` logs `X <name> id rotated; retrying with x.com's current id` (`line 848`) and calls `send()` once more (`line 849`) to `https://x.com/i/api/graphql/<newId>/<name>` with the same hardcoded 8 `providedVariables`.

### 1.4 Where HTTP 404 can come from and reach the card as `"X rejected the request: HTTP 404"`

`requestJson` (`desktop/xWriteService.ts:897-929`) parses the response body and calls `extractErrorDetail(parsed)` (`lines 483-498`):

- If X returns JSON containing `errors[0].message`, `detail`, or `title`, `detail` is that string (`"X rejected the request: <message>"`).
- Only when `response.status === 404` and `extractErrorDetail(parsed)` returns `""` (empty body, non-JSON body, or JSON lacking those fields) does `requestJson` throw `"X rejected the request: HTTP 404"` (`lines 909,918-927`).
- Inside `postMutation` (`lines 825-850`):
  - If `this.operationIds.refresh(name)` throws, `postMutation` replaces the error with `"X changed how posting works and Ditto could not read the update from x.com. Nothing was posted; try again later."` (`lines 841-845`). That path cannot produce `"X rejected the request: HTTP 404"`.
  - Therefore, on builds containing PR #5136 (`>= v3.306.6`, including `v3.308.0` and current `main`), `"X rejected the request: HTTP 404"` reaches the card only when:
    1. Request 1 returns HTTP 404, `refresh()` resolves a new ID, and Request 3 (`return send()` at `line 849`) also returns an empty or messageless HTTP 404; or
    2. `this.operationIds.url(name)` already holds the resolved ID (either unchanged after a bundle walk or reused inside the 60-second `X_RESOLUTION_REUSE_MS` window) and X returns an empty or messageless HTTP 404, which `line 847` rethrows.
  - On builds before PR #5136 (`<= v3.306.5`), `X_WEB_CREATE_TWEET_URL` was the hardcoded placeholder `https://x.com/i/api/graphql/CreateTweet/CreateTweet` with no 404 refresh, which always fails with `"X rejected the request: HTTP 404"`. Because `formatXAccountLabel` (`"X account ID <id>"`) shipped in PR #5166 (`v3.306.7`), which is a descendant of PR #5136 (`v3.306.6`), a card displaying `"X account ID <id>"` strongly implies a build `>= v3.306.7` (still to be verified from the Mac's `Info.plist`).

---

## 2. Ranked Causes of HTTP 404 (Confirmed vs Unverified)

### Rank 1: Request routed to the wrong host/path (`https://x.com/i/api/graphql/...` instead of `https://api.x.com/graphql/...`) combined with missing `x-web` mutation headers

- **Status:** Confirmed mismatch in code and live `x-web` bundle; live authenticated HTTP 404 behavior unverified without Desktop logs or a signed-in check.
- **Evidence:** `desktop/xGraphqlOperations.ts:342-344` targets `https://x.com/i/api/graphql/<id>/<name>`. Live `x-web` (`assets/D5sqyJAz.js` `aA = new URL("https://api.x.com/graphql")` wired into `KA({ graphqlUrl: aA, fetcher: Ya })`, and `assets/D-Explwa.js`) sends Relay persisted GraphQL requests to `https://api.x.com/graphql/<id>/<name>`. Zero chunks across all 1,940 scanned `x-web` files construct `https://x.com/i/api/graphql/` as a target URL. Unauthenticated GET probes on 2026-12-11 showed `x.com/i/api/graphql/...` hits an Express/Varnish proxy (`x-powered-by: Express`, `via: 1.1 varnish`, empty-body 403 without auth) whereas `api.x.com/graphql/...` hits X's API gateway directly (`server: cloudflare envoy`, JSON `400 code 215`). PR #5136 noted live authenticated `CreateTweet` was not tested with an X session. In addition, `desktop/xLocalAuth.ts:406-433` omits `x-client-transaction-id` and `x-web`'s write session-binding headers (`assets/C6_orZ0f.js`, which lists `CreateTweet`, `createTweetNoteTweetMutation`, and `CreateRetweet`).

### Rank 2: Outdated X web endpoint or GraphQL query ID

- **Status:** Confirmed live drift (exact causal path depends on Desktop version and logs).
- **Evidence:** Confirmed live on 2026-12-11 against `https://x.com/`: at ~20:55 UTC (`entry-client-logged-out-DNKyBCmA.js` -> `assets/BCc6TB0K.js`, `assets/COzfEdkd.js`, `assets/D5sqyJAz.js`), `CreateTweet` had rotated from pinned `r2zHGqOuTq7pBQryDaETVA` (`desktop/xGraphqlOperations.ts:25`) to `NwgCWZ8TWUGzqDDvW7Mutg`, `createTweetNoteTweetMutation` from `k1-hWverdCAFbrv3nGzp4w` (`line 26`) to `qJ36swe5I4QXu2dKB5PBpA`, and `viewerQuery` (`desktop/xLocalAuth.ts:77`, no refresh) from `HcYiSYyoBzhBjXZILa031w` to `HtPjrIb78HMrDUH1QsD-oA`; ~3 hours later (~00:07 UTC on 2026-12-12, `assets/Dry_AuzY.js` and `assets/C_RQYCOv.js`) they rotated again to `SgDAqLOtBS2_5ykuD8D4eg`, `SCr9sKET6PFF9PzMkqdL_g`, and `uFp1AntWYpmyxOB3k_t54w` (`CreateRetweet` stayed `lBRHQaQKWQwF0eaGzH209w`). Running `resolveXGraphqlOperationIds` cookie-free succeeded in 2.4 to 4.9 seconds and returned the live IDs. On a build `<= v3.306.5`, the placeholder URL `graphql/CreateTweet/CreateTweet` causes a direct HTTP 404. On `>= v3.306.6`, the initial pinned ID 404s, triggers `refresh()`, and then the retry must also 404 (pointing to Rank 1).
- **Confirmed related drift:** Live `CreateTweet` and `createTweetNoteTweetMutation` declare 9 `providedVariables` (adding `__relay_internal__pv__composerv2enabledrelayprovider`), whereas `desktop/xWriteService.ts:71-82` hardcodes 8 and `desktop/xGraphqlOperations.ts` does not refresh them (missing provided variables typically produce HTTP 422 rather than HTTP 404, so this is a secondary blocker).

### Rank 3: Target post deleted, protected, or not visible to this account

- **Status:** Disproved for deleted/protected (confirmed public and live); unverified for an account-specific block.
- **Evidence:** Read-only checks on 2026-12-11 (Section 4) confirm the target post is live, public, and unprotected (`privacy.protected: false`, `reply_count: 5`). Whether the target author blocked the connected account cannot be checked without signing in, though X block/visibility rejections return JSON error messages rather than an empty-body HTTP 404.

### Rank 4: Reply restricted by the target's reply settings

- **Status:** Unverified for the specific connected account; no public restriction present and inconsistent with bare HTTP 404.
- **Evidence:** Public SSR (`tweet_result_by_rest_id`, `threaded_conversation_with_injections_v2`) and syndication JSON show zero `conversation_control`, `reply_settings`, or `limited_action_results` fields and 5 existing replies. X reply-setting refusals normally return a JSON GraphQL/API error with a `message` field, which `extractErrorDetail` (`desktop/xWriteService.ts:483-498`) would surface instead of `"HTTP 404"`.

### Rank 5: Session pointing at a different account

- **Status:** Unverified without reading local Keychain; account mismatch guard gap confirmed in code.
- **Evidence:** `desktop/xLocalAuth.ts` stores one local X session (`docs/x-local-auth.md:97`), and neither `src/lib/xWriteClient.ts:532-548` nor `desktop/xWriteService.ts:1649-1673` validates `spec.targetAccount` against the connected local account. However, the card showed the expected `twid` fallback ID, and another unblocked account replying to a public post would not receive an empty-body HTTP 404.

### Rank 6: Stale or wrong post ID format

- **Status:** Disproved for ID format (confirmed valid 19-digit Snowflake ID).
- **Evidence:** The target post ID is a valid 19-digit numeric ID matching `^[0-9]{1,24}$` across backend (`backend/pkg/api/v2/chat_x_write.go:74`), renderer (`src/lib/xWriteClient.ts:35`), and Desktop main (`desktop/xWriteService.ts:108`), preserved as a string throughout (`reply.in_reply_to_tweet_id`), and resolves directly to an unedited public post (`isEdited: false`). Malformed IDs fail locally with `invalid_request` before any HTTP call (`desktop/xWriteService.ts:1116-1122`).

---

## 3. Local Desktop Logs and What to Collect

### 3.1 Local check outcome

- The development workstation checked during this investigation had `/Applications/Ditto.app` at `3.308.0` and an active log at `~/Library/Application Support/ditto-pwa/logs/desktop.log`, with **zero** entries in the `2026-12-11 3:40 to 3:55 PM ET` (`2026-12-11T20:40:00Z` to `2026-12-11T20:55:00Z`) window, **zero** X write lines anywhere in the log, and no `x-write-executed-proposals.json` ledger file. No Keychain items or X vault files were read.
- Because the checked workstation has no record of this send attempt, the approval and HTTP 404 ran on a different Mac whose local files cannot be read from this environment. **The owner must approve local Mac access on the machine where the send ran before any logs are pulled from it.**

### 3.2 Exact paths and time window to collect on the Mac that ran the send

Time window: **2026-12-11 3:40 to 3:55 PM ET** (`2026-12-11T20:40:00Z` to `2026-12-11T20:55:00Z`; `desktop.log` timestamps are ISO-8601 UTC from `desktop/logging.ts:154`).

Why multiple `desktop.log` paths must be checked: `desktop/main.ts:1444-1448` writes to `join(app.getPath("logs"), "desktop.log")` and `desktop/main.ts:2275-2276` sets `app.setName("Ditto")` and `app.setAppLogsPath(join(app.getPath("userData"), "logs"))`. Because `package.json` defines `"name": "ditto-pwa"`, Electron on macOS can initialize `userData` under `ditto-pwa` rather than `Ditto`.

Collect only these non-secret files and metadata (never touch Keychain or `x-local-auth/` vault files):

1. `~/Library/Application Support/ditto-pwa/logs/desktop.log` (and `desktop.log.1` if rotated)
2. `~/Library/Application Support/Ditto/logs/desktop.log` (and `desktop.log.1` if rotated)
3. `~/Library/Logs/Ditto/desktop.log` and `~/Library/Logs/ditto-pwa/desktop.log` (if logged before `app.whenReady()`)
4. Installed app version: `defaults read /Applications/Ditto.app/Contents/Info.plist CFBundleShortVersionString`
5. Non-sensitive proposal dedupe ledger (stores only proposal IDs, outcomes, and sanitized receipts; zero cookies, PINs, or DM text):
   - `~/Library/Application Support/ditto-pwa/x-write-executed-proposals.json`
   - `~/Library/Application Support/Ditto/x-write-executed-proposals.json`

### 3.3 How the log lines discriminate between causes

Note: `DesktopFileLogger` (`desktop/logging.ts:10,129-142`) deduplicates identical messages within a 60-second window (`DEFAULT_DESKTOP_LOG_DEDUPE_WINDOW_MS = 60_000`), so a second `X local write returned HTTP 404` occurring within 60 seconds of the first is suppressed until the next repeat or `flush()` on quit.

- **`X local write returned HTTP 404` -> `X CreateTweet id rotated; retrying with x.com's current id` (plus a second `404` on flush or next minute):** Confirms build `>= v3.306.6`, confirms the pinned ID `r2zHGqOuTq7pBQryDaETVA` 404'd, confirms the bundle walk resolved the rotated ID, and confirms the retried `POST https://x.com/i/api/graphql/<rotated>/CreateTweet` also returned HTTP 404 (isolating Rank 1: host/path or missing `x-web` headers).
- **Single `X local write returned HTTP 404` with no `id rotated` line, and `CFBundleShortVersionString <= 3.306.5`:** Confirms the pre-#5136 placeholder URL `https://x.com/i/api/graphql/CreateTweet/CreateTweet`.
- **Single `X local write returned HTTP 404` with no `id rotated` line, and `CFBundleShortVersionString >= 3.306.6`:** Confirms `operationIds` already held the live ID (from an earlier write or within the 60s reuse window) and X returned HTTP 404 for the current ID on `x.com/i/api/graphql` (Rank 1).

---

## 4. Unauthenticated Read-Only Reachability Check on the Target Post

Performed on 2026-12-11 (~20:55 to 21:02 UTC, re-verified ~00:06 UTC on 2026-12-12) without signing in and without any cookies, tokens, or credentials:

1. `HEAD https://x.com/i/web/status/<targetPostId>` returned `HTTP/2 307` redirecting to the canonical public status URL.
2. `GET https://cdn.syndication.twimg.com/tweet-result?id=<targetPostId>&token=0` returned `HTTP/2 200` with `isEdited: false`, `conversation_control: null`, `conversation_count: 5`, and `edit_control.edit_tweet_ids` containing the target ID.
3. `GET https://publish.x.com/oembed?url=<canonicalStatusUrl>` returned `HTTP/2 200` with a valid public embed.
4. `GET <canonicalStatusUrl>` returned `HTTP/2 200` with SSR `tweet_result_by_rest_id` and `threaded_conversation_with_injections_v2` payloads confirming `privacy.protected: false`, `reply_count: 5`, visible public replies, and zero occurrences of `conversation_control`, `reply_settings`, or `limited_action_results`.

**Limit of unauthenticated check:** Public availability and the absence of public conversation-control restrictions are confirmed. Account-specific relationships (for example whether the target author blocked the connected account) cannot be checked without signing in.

---

## 5. Proposed Fix (Not Applied; Awaiting Review and Mac Logs)

No outbound posting behavior was changed in this PR. Once the Desktop version and `desktop.log` excerpt from the Mac that attempted the send are reviewed, apply the following in a separate follow-up PR:

1. **Route `x-web` Relay operations to `https://api.x.com/graphql/<id>/<name>`:**
   - Update `XGraphqlOperationIds.url()` (`desktop/xGraphqlOperations.ts:342-344`), the exported URL constants (`desktop/xWriteService.ts:61-64`), and `X_VIEWER_QUERY_URL` (`desktop/xLocalAuth.ts:78`) to use `https://api.x.com/graphql/<id>/<name>`, matching live `x-web` (`assets/D5sqyJAz.js`). `api.x.com` is already allowlisted in `ALLOWED_X_WEB_HOSTS` (`desktop/xLocalAuth.ts:103`).
2. **Refresh pinned operation IDs and dynamically extract `providedVariables`:**
   - Update `PINNED_X_GRAPHQL_OPERATION_IDS` (`desktop/xGraphqlOperations.ts:22-28`) to the current live IDs (`CreateTweet: "SgDAqLOtBS2_5ykuD8D4eg"`, `createTweetNoteTweetMutation: "SCr9sKET6PFF9PzMkqdL_g"`) and include `viewerQuery` (`uFp1AntWYpmyxOB3k_t54w`) in runtime refresh so connected sessions survive frequent X deploys and resolve `@handle` cleanly instead of falling back to `twid` (`X account ID <id>`).
   - Extend `extractXGraphqlOperationIds` (`desktop/xGraphqlOperations.ts:34-35,94-102`) to parse `providedVariables:{...}` alongside each operation `id`, merging any newly declared Relay boolean keys (such as `__relay_internal__pv__composerv2enabledrelayprovider`) defaulting to `false` (keeping `viewerisloggedin` `true`) so schema additions do not trigger HTTP 422 on retried writes.
3. **Add non-secret diagnostic logging and target-account verification:**
   - Log operation name, URL host/path (never cookies, tokens, or DM bodies), attempt number, and response `content-type` in `XWriteService.requestJson` (`desktop/xWriteService.ts:917`) so future failures clearly distinguish stale IDs, host/path 404s, and edge rejections even under `DesktopFileLogger`'s 60-second dedupe window.
   - Pass and verify `targetAccount` (or expected account ID) before dispatch so a single-session Desktop vault cannot silently send from the wrong account.
4. **Contingency if `api.x.com/graphql` requires browser anti-automation or session-binding headers:**
   - If a controlled authenticated check against `https://api.x.com/graphql/<id>/CreateTweet` still fails due to missing `x-client-transaction-id` or `x-web` session-binding headers (`assets/C6_orZ0f.js`), execute the write inside an isolated local browser context loaded from the Keychain-sealed session (preserving local-only encrypted cookie custody) rather than raw Node `fetch`.

---

## 6. Reproduction Tests Added

- `desktop/xWriteService.test.ts`: `"reproduces reply_post HTTP 404 after CreateTweet rotation when x.com/i/api/graphql rejects the refreshed id and omits new providedVariables"` exercises the `reply_post` path for a 19-digit Snowflake target post ID, verifying the stale pinned ID -> bundle refresh -> retry on `x.com/i/api/graphql/<rotated>/CreateTweet`, the exact `"X rejected the request: HTTP 404"` rejection and ledger release, the missing 9th live `providedVariables` key (`__relay_internal__pv__composerv2enabledrelayprovider`), and the 60-second cached reuse behavior on a second click.
- `desktop/xGraphqlOperations.test.ts`: `"extracts rotated CreateTweet ids with extra providedVariables while url() still targets x.com/i/api/graphql"` verifies extraction against the live 2026-12-11 `CreateTweet` snippet and pins the current `x.com/i/api/graphql` URL shape.
