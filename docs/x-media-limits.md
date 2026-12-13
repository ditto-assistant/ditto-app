# X Media Limits, Caption Support & Option 2 Local Upload Boundary (Verified)

**Verified on**: 2026-12-05 (aligned with merged Option 2 `x_local_auth` on 2026-12-08)
**Primary sources**:

- `https://docs.x.com/x-api/media/introduction.md`
- `https://docs.x.com/x-api/media/quickstart/best-practices.md`
- `https://docs.x.com/x-api/media/quickstart/media-upload-chunked.md`
- `https://api.x.com/2/openapi.json` (X API v2 OpenAPI 3.0.0, version `2.175`)
- `docs/x-local-auth.md` (`ditto-assistant/backend#5457`, `ditto-assistant/ditto-app#4831`)

## Verified Limits & Endpoints (Option 2 Local Desktop Session)

- **Transport & Auth**: Runs strictly inside Electron main process through `XLocalAuthManager.executeAuthorizedXRequest` (`desktop/xLocalAuth.ts`) using sealed local `x.com` session cookies (`safeStorage`). Zero X Developer Portal app, zero OAuth PKCE `client_id`, zero X API fees, zero cloud custody.
- **Endpoints (`https://upload.x.com`)**:
  - Chunked upload: `POST https://upload.x.com/i/media/upload.json` (`command=INIT`, `command=APPEND` in 4 MiB streaming chunks, `command=FINALIZE`) and `GET https://upload.x.com/i/media/upload.json?command=STATUS&media_id=...`
  - Alt text: `POST https://upload.x.com/i/media/metadata/create.json` (`{ media_id, alt_text: { text } }`, max **1,000** characters, images & GIFs)
  - SRT/VTT captions: upload `.srt` (`text/srt`) or `.vtt` (`text/vtt`) via chunked upload (`media_category: "subtitles"`), then associate via `POST https://upload.x.com/i/media/subtitles/create.json` (`media_category: "TweetVideo" | "AmplifyVideo"`, `language_code: "^[A-Z]{2}$"`, `display_name`)
- **Images** (`tweet_image`, `dm_image`): JPG, PNG, GIF, WEBP — max **5 MB**, up to **4 photos** per Post.
- **Animated GIF** (`tweet_gif`, `dm_gif`): `image/gif` — max **15 MB**, **1 GIF** per Post (recommended <= `1280x1080`, <= 350 frames, <= 300M total pixels; chunked upload).
- **Post Video** (`tweet_video`, `amplify_video`): `video/mp4`, `video/quicktime`, `video/webm`, `video/mp2t` — min **0.5s**; **20 min / 8 GB** (default account), **125 min / 16 GB** (X Premium / verified); **1 video** per Post.
- **DM Video** (`dm_video`): min **0.5s**; **140s / 512 MB** (default), **10 min / 1 GB** (X Premium / verified).
- **Mutual exclusion**: up to 4 photos, **OR** 1 animated GIF, **OR** 1 video per Post (never mixed).
- **Approval & Integrity Binding**: Electron main process resolves confined local files, computes `sizeBytes` + `sha256`, mints a single-use `approvalId`, and re-verifies size + SHA-256 before transmitting the first byte. Honors `XLocalAuthManager.getSessionPolicy()` (`always_ask` default vs opt-in `allow_autonomous`).
- **Feature Flags**: `FLAG_X_MEDIA_UPLOAD = "x_media_upload"` depends on `FLAG_X_LOCAL_AUTH = "x_local_auth"`; both ship **OFF** globally with zero overrides.
