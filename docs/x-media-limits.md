# X API v2 Media Limits & Caption Support (Verified)

**Verified on**: 2026-12-05
**Primary sources**:

- `https://docs.x.com/x-api/media/introduction.md`
- `https://docs.x.com/x-api/media/quickstart/best-practices.md`
- `https://docs.x.com/x-api/media/quickstart/media-upload-chunked.md`
- `https://api.x.com/2/openapi.json` (X API v2 OpenAPI 3.0.0, version `2.175`)

## Verified Limits & Endpoints

- **Images** (`tweet_image`, `dm_image`): JPG, PNG, GIF, WEBP — max **5 MB**, up to **4 photos** per Post.
- **Animated GIF** (`tweet_gif`, `dm_gif`): `image/gif` — max **15 MB**, **1 GIF** per Post (recommended <= `1280x1080`, <= 350 frames, <= 300M total pixels; use chunked upload).
- **Post Video** (`tweet_video`, `amplify_video`): `video/mp4`, `video/quicktime`, `video/webm`, `video/mp2t` — min **0.5s**; **20 min / 8 GB** (default account), **125 min / 16 GB** (X Premium / verified); **1 video** per Post.
- **DM Video** (`dm_video`): min **0.5s**; **140s / 512 MB** (default), **10 min / 1 GB** (X Premium / verified).
- **Mutual exclusion**: up to 4 photos, OR 1 animated GIF, OR 1 video per Post (never mixed).
- **Chunked upload**: `POST /2/media/upload/initialize` -> `POST /2/media/upload/{id}/append` (4 MiB chunks; server hard max 8 MB; recommended <= 5 MB multipart / <= 4 MB JSON base64) -> `POST /2/media/upload/{id}/finalize` -> `GET /2/media/upload?media_id={id}&command=STATUS`.
- **Alt text**: `POST /2/media/metadata` with `{ id, metadata: { alt_text: { text } } }` (max **1,000** characters, images & GIFs).
- **SRT/VTT Captions**: upload `.srt` (`text/srt`) or `.vtt` (`text/vtt`) via chunked upload with `media_category: "subtitles"`, then associate via `POST /2/media/subtitles` with `{ id, media_category: "TweetVideo" | "AmplifyVideo", subtitles: { id, language_code: "^[A-Z]{2}$", display_name } }`.
- **OAuth 2.0 Scope**: `media.write` for all media/metadata/subtitle endpoints (`tweet.read`, `users.read`, `tweet.write` for `POST /2/tweets`).
- **Device-only security rule**: All calls run strictly on the user's device against `https://api.x.com` using the local Keychain/OS credential store token. No token ever reaches Ditto cloud, logs, or DB rows. Feature flag ships OFF by default.
