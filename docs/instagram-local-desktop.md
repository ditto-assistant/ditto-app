# Instagram Local Desktop Session (Ditto Desktop Chrome Profile)

Status: **Flagged OFF by default** (`instagram_local_auth`, `instagram_write_tools`).
Jira: **DITTO-3681**.

## 1. Goal & Security Model

Let a user connect their own Instagram account inside **Ditto Desktop's dedicated local Chrome profile** (`~/Library/Application Support/Ditto/browser-profile` via `SystemChromeCdpRuntime` over `--remote-debugging-pipe`) and create or schedule single-image and carousel posts with captions directly from chat — without a Meta Developer App, without Facebook Page linking, and without storing or logging any credentials or cookies outside the local Chrome profile.

### Hard Security Invariants

1. **Zero credential or cookie custody outside the local Chrome profile**:
   - Instagram cookies (`sessionid`, `csrftoken`, `ds_user_id`, `rur`, `mid`, `ig_did`, etc.) and login credentials **stay exclusively inside Chrome's local `browser-profile`**.
   - Ditto never calls `Storage.getCookies` or `Network.getCookies` for Instagram, never exports or seals Instagram cookies into another file, never sends cookies or passwords over IPC, and never logs or transmits them to Ditto cloud (`backend`, Postgres, or cloud logs).
   - Ditto reads `document.cookie` in exactly one place: the flag-gated Instagram-held scheduling scripts (`desktop/instagramNativeSchedule.ts`, `instagram_native_schedule`). They extract only the `csrftoken` value, because Instagram rejects writes without a matching `X-CSRFToken` header, and send it as that header on the same in-page request. The value never leaves the page: results crossing into Electron are allowlisted to upload/media ids, sizes, a permalink, and a status code. HttpOnly session cookies (`sessionid`, `ds_user_id`, …) are not readable from the page at all.
   - Local metadata stored by Ditto (`<userData>/instagram-local/instagram-state.json`, `0o700`/`0o600`, symlink-refusing atomic writes) contains **only** non-sensitive connection metadata (`@username`, display name, connected timestamp) and user policy (`writeApprovalMode`, `requireUserPresence`), and fails closed if any forbidden credential/cookie key is ever passed.
2. **Human-only sign-in & no automated account creation**:
   - Clicking **Connect Instagram on this computer** opens `https://www.instagram.com/accounts/login/` inside Ditto Desktop's special Chrome profile so the user signs in themselves (including 2FA, passkey, or SSO).
   - Ditto never fills passwords, never automates login, and explicitly refuses signup URLs (`/accounts/emailsignup`, `/accounts/signup`).
3. **Explicit approval & user-configurable safety controls (reusing X's abstractions)**:
   - Backend chat tools (`instagram_create_post`, `instagram_schedule_post`, `instagram_cancel_scheduled_post`) are strictly **proposal-only**, gated behind `instagram_write_tools` (prerequisite: `instagram_local_auth`, both OFF by default), scoped to personal owner chats, and excluded from cloud standing ("Always allow") grants.
   - Under `writeApprovalMode: "always_ask"` (default), Electron main process displays a native OS confirmation dialog showing the connected `@username`, action (Post now vs Schedule for `<time>`), image count (Single image vs Carousel of N images), and full caption. The renderer cannot self-assert approval over IPC.
   - Optional Touch ID (`requireUserPresence`, default `false`) and opt-in `allow_autonomous` mirror `XLocalAuthManager`. Weakening either setting requires out-of-renderer Touch ID or native OS dialog confirmation.
4. **Immediate revocation & kill switch**:
   - One-tap **Disconnect Instagram** immediately aborts in-flight CDP actions (`AbortController`), pauses/cancels active scheduler runs, clears `https://www.instagram.com` origin data inside the local Chrome profile via CDP `Storage.clearDataForOrigin`, and deletes local metadata.
   - App quit (`before-quit`), Ditto sign-out (`desktop:clear-auth-session`), and account switch (`onAccountSwitch`) tear down in-flight actions and timers cleanly.

## 2. Single-Image, Carousel, and Scheduled Posting

- **Single image** (1 image) and **Carousel** (2–10 images) with caption (up to 2,200 characters), optional alt text per image (up to 1,000 characters), and optional location tag.
- **Confined local media integrity**: every local image file is verified with `lstat` + `realpath` (refusing symlinks and traversal), MIME/extension check (`image/jpeg`, `image/png`, `image/webp`), 8 MB per-image cap, and SHA-256 hashing before upload via CDP `DOM.setFileInputFiles`.
- **Durable device-local scheduler (`desktop/instagramScheduleStore.ts`)**:
  - Scheduled posts are staged into `<userData>/instagram-local/staged-media/<scheduleId>/` (`0o700`/`0o600`) with SHA-256 verification and stored in `<userData>/instagram-local/scheduled-posts.json` (`0o600`, zero credentials/cookies).
  - Works for every Instagram account type (Personal, Creator, and Business) while Ditto Desktop is running.
  - Survives restarts cleanly: future schedules re-arm automatically; schedules overdue past a 15-minute grace window are marked `missed` (never blasted unexpectedly days later) with explicit **Publish now** and **Cancel** controls in Settings → Apps → Instagram.
  - Durable proposal-ID ledger (`instagram-write-ledger.json`) blocks duplicate replay when an outcome is uncertain.
- **Instagram-held scheduling (`desktop/instagramNativeSchedule.ts`, `instagram_native_schedule`)**:
  - When the flag is on and the post is at least 20 minutes out, Ditto Desktop first asks Instagram to hold it, so it publishes even while the computer is off. Each photo is converted to JPEG in the page (feed aspect 4:5 to 1.91:1, longest edge 1440) and uploaded with `rupload_igphoto`; uploads publish nothing. A single `media/configure` (or `configure_sidecar`) call with `scheduled_publish_time` is the only step that can create a post.
  - The record is persisted as `publishing` before the call and the proposal ledger is marked dispatched right before configure, so a crash is recovered as `uncertain`, never as a second attempt.
  - Outcomes: `scheduled_on_instagram` (Instagram holds it; cancel from the Instagram app, not Ditto) · local fallback to the device scheduler when Instagram created nothing (readable 4xx `status: "fail"`, refused upload, Chrome unavailable) · `uncertain` for anything unconfirmed (5xx, network error, unreadable body), never retried · `published` with a warning if Instagram ignored the time and published immediately.
  - A signed-out or different Instagram account cancels the schedule and reports it instead of falling back, because the local publish would fail the same way later.

## 3. Feature Flags

- `instagram_local_auth` (`FLAG_INSTAGRAM_LOCAL_AUTH`): gates Settings → Apps → Instagram and local session management. Ships **OFF** globally with zero overrides.
- `instagram_write_tools` (`FLAG_INSTAGRAM_WRITE_TOOLS`, depends on `instagram_local_auth`): gates proposal-only chat tools (`instagram_create_post`, `instagram_schedule_post`, `instagram_cancel_scheduled_post`) and the in-chat `InstagramWriteApprovalCard`. Ships **OFF** globally with zero overrides.
- `instagram_native_schedule` (`FLAG_INSTAGRAM_NATIVE_SCHEDULE`, requires both flags above): Instagram-held scheduling. The Electron main process reads it from the allowlisted `/api/v5/features` response with the other two; the renderer only re-triggers that verification. Ships **OFF**; a missing flag reads as off.
