const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");

// Device-local X API v2 media uploader (images, animated GIFs, chunked video,
// alt text via POST /2/media/metadata, and SRT/VTT caption tracks via
// POST /2/media/subtitles).
//
// Security invariants (Peyton's device-only security model):
// - Executes ONLY on the user's device using the locally stored X OAuth 2.0
//   access token (Keychain on macOS/iOS, OS credential store elsewhere).
// - Sends Authorization: Bearer <token> ONLY to https://api.x.com/2/... (exact
//   host allowlist; refuses HTTP and any non-api.x.com host).
// - Re-checks connection & revocation state before EVERY network request and
//   aborts all active uploads immediately on disconnect / logout / app quit.
// - Never logs, persists, or returns the token; scrubs any token substring
//   from errors and audit entries.
// - Feature flag `enabled` defaults to FALSE (fail-closed).
//
// Verified against X API v2 official docs & OpenAPI v2.175 on 2026-12-05:
//   https://docs.x.com/x-api/media/introduction.md
//   https://docs.x.com/x-api/media/quickstart/best-practices.md
//   https://docs.x.com/x-api/media/quickstart/media-upload-chunked.md
//   https://api.x.com/2/openapi.json

const X_API_ORIGIN = "https://api.x.com";

const X_MEDIA_LIMITS = Object.freeze({
  maxImageBytes: 5 * 1024 * 1024, // 5 MB (tweet_image, dm_image)
  maxImagesPerPost: 4,
  maxGifBytes: 15 * 1024 * 1024, // 15 MB (tweet_gif, dm_gif)
  maxGifsPerPost: 1,
  recommendedGifMaxWidth: 1280,
  recommendedGifMaxHeight: 1080,
  recommendedGifMaxFrames: 350,
  recommendedGifMaxPixels: 300_000_000,
  maxVideosPerPost: 1,
  minVideoDurationSec: 0.5,
  maxPostVideoBytesDefault: 8 * 1024 * 1024 * 1024, // 8 GB
  maxPostVideoDurationDefaultSec: 20 * 60, // 20 min
  maxPostVideoBytesPremium: 16 * 1024 * 1024 * 1024, // 16 GB (OpenAPI max 17179869184)
  maxPostVideoDurationPremiumSec: 125 * 60, // 125 min
  maxDmVideoBytesDefault: 512 * 1024 * 1024, // 512 MB
  maxDmVideoDurationDefaultSec: 140, // 140s
  maxDmVideoBytesPremium: 1024 * 1024 * 1024, // 1 GB
  maxDmVideoDurationPremiumSec: 10 * 60, // 10 min
  defaultChunkBytes: 4 * 1024 * 1024, // 4 MiB (safely <= 5 MB docs rec, <= 8 MB hard cap)
  maxServerSegmentBytes: 8 * 1024 * 1024,
  maxSegmentIndex: 9999,
  maxAltTextChars: 1000,
  maxSubtitleBytes: 5 * 1024 * 1024,
});

const IMAGE_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
const VIDEO_MIME_TYPES = new Set(["video/mp4", "video/quicktime", "video/webm", "video/mp2t"]);
const SUBTITLE_LANG_RE = /^[A-Z]{2}$/;
const MEDIA_ID_RE = /^[0-9]{1,19}$/;

const LANGUAGE_DISPLAY_NAMES = Object.freeze({
  EN: "English",
  ES: "Spanish",
  FR: "French",
  DE: "German",
  JA: "Japanese",
  PT: "Portuguese",
});

class XMediaError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.name = "XMediaError";
    this.code = code;
    Object.assign(this, extra);
  }
}

function scrubToken(text, token) {
  let out = String(text || "");
  if (typeof token === "string" && token.length >= 4) {
    out = out.split(token).join("[redacted]");
  }
  return out;
}

function assertXApiUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new XMediaError("x_media_invalid_url", "Refused malformed upload URL.");
  }
  if (parsed.protocol !== "https:" || parsed.hostname !== "api.x.com" || parsed.port !== "") {
    throw new XMediaError(
      "x_media_forbidden_host",
      "Refused to send X credentials to any host other than https://api.x.com.",
    );
  }
  if (!parsed.pathname.startsWith("/2/")) {
    throw new XMediaError("x_media_invalid_path", "Refused non-v2 X API path.");
  }
  return parsed.toString();
}

function normalizeSubtitleMime(mimeType) {
  const norm = String(mimeType || "")
    .trim()
    .toLowerCase();
  if (norm === "text/srt" || norm === "application/x-subrip") return "text/srt";
  if (norm === "text/vtt" || norm === "text/webvtt") return "text/vtt";
  return null;
}

function normalizeLanguageCode(code) {
  const raw = String(code || "").trim();
  if (!raw) return null;
  const primary = raw.split(/[-_]/)[0].toUpperCase();
  return SUBTITLE_LANG_RE.test(primary) ? primary : null;
}

function subtitleTargetCategoryFor(mediaCategory) {
  if (mediaCategory === "tweet_video") return "TweetVideo";
  if (mediaCategory === "amplify_video") return "AmplifyVideo";
  return null;
}

function inferMediaCategory(mimeType, { animated = false, action = "post" } = {}) {
  const m = String(mimeType || "")
    .trim()
    .toLowerCase();
  const isDm = action === "dm";
  if (m === "image/gif" && animated) return isDm ? "dm_gif" : "tweet_gif";
  if (IMAGE_MIME_TYPES.has(m)) return isDm ? "dm_image" : "tweet_image";
  if (VIDEO_MIME_TYPES.has(m)) return isDm ? "dm_video" : "tweet_video";
  throw new XMediaError(
    "x_media_unsupported_type",
    `Unsupported X media MIME type "${mimeType}". Supported: JPG, PNG, GIF, WEBP, MP4, MOV, WEBM, TS.`,
  );
}

function kindForCategory(category) {
  if (category === "tweet_image" || category === "dm_image") return "image";
  if (category === "tweet_gif" || category === "dm_gif") return "gif";
  if (category === "tweet_video" || category === "amplify_video" || category === "dm_video") return "video";
  return null;
}

function formatBytes(n) {
  if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${n} B`;
}

function validateXMediaSet(items, { action = "post", accountTier = "default" } = {}) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new XMediaError("x_media_empty", "At least one media attachment is required.");
  }
  const tier = accountTier === "premium" ? "premium" : "default";
  const warnings = [];
  let firstKind = null;
  let imageCount = 0;
  let gifCount = 0;
  let videoCount = 0;

  for (const item of items) {
    const fileName = String(item?.fileName || "").trim();
    if (!fileName) throw new XMediaError("x_media_invalid", "Attachment fileName is required.");
    const sizeBytes = Number(item?.sizeBytes);
    if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
      throw new XMediaError("x_media_invalid", `Attachment "${fileName}" sizeBytes must be > 0.`);
    }
    const mimeType = String(item?.mimeType || "")
      .trim()
      .toLowerCase();
    const category = item.mediaCategory || inferMediaCategory(mimeType, { animated: Boolean(item.animated), action });
    const kind = kindForCategory(category);
    if (!kind) {
      throw new XMediaError("x_media_invalid_category", `Unsupported media category "${category}".`);
    }
    if (action === "dm" && !category.startsWith("dm_")) {
      throw new XMediaError("x_media_category_mismatch", `Category "${category}" cannot be used for an X DM.`);
    }
    if (action !== "dm" && category.startsWith("dm_")) {
      throw new XMediaError("x_media_category_mismatch", `DM category "${category}" cannot be used for an X Post.`);
    }
    if (firstKind && firstKind !== kind) {
      throw new XMediaError(
        "x_media_mixed_types",
        "X posts cannot mix photos, animated GIFs, and videos (up to 4 photos, OR 1 animated GIF, OR 1 video).",
      );
    }
    firstKind = kind;

    if (kind === "image") {
      imageCount++;
      if (!IMAGE_MIME_TYPES.has(mimeType)) {
        throw new XMediaError("x_media_unsupported_type", `Unsupported image MIME type "${mimeType}".`);
      }
      if (sizeBytes > X_MEDIA_LIMITS.maxImageBytes) {
        throw new XMediaError(
          "x_media_too_large",
          `"${fileName}" is ${formatBytes(sizeBytes)}, exceeding X's 5 MB image limit.`,
        );
      }
      if (item.captionTrack) {
        throw new XMediaError("x_media_caption_unsupported", "SRT/VTT caption tracks are only supported for videos.");
      }
    } else if (kind === "gif") {
      gifCount++;
      if (mimeType !== "image/gif") {
        throw new XMediaError("x_media_unsupported_type", `Animated GIF "${fileName}" must be image/gif.`);
      }
      if (sizeBytes > X_MEDIA_LIMITS.maxGifBytes) {
        throw new XMediaError(
          "x_media_too_large",
          `"${fileName}" is ${formatBytes(sizeBytes)}, exceeding X's 15 MB animated GIF limit.`,
        );
      }
      if (item.captionTrack) {
        throw new XMediaError("x_media_caption_unsupported", "SRT/VTT caption tracks are only supported for videos.");
      }
      if (
        (item.width && item.width > X_MEDIA_LIMITS.recommendedGifMaxWidth) ||
        (item.height && item.height > X_MEDIA_LIMITS.recommendedGifMaxHeight)
      ) {
        warnings.push(`${fileName} exceeds X's recommended GIF resolution of 1280x1080.`);
      }
      if (item.frames && item.frames > X_MEDIA_LIMITS.recommendedGifMaxFrames) {
        warnings.push(`${fileName} has ${item.frames} frames (X recommends <= 350 frames).`);
      }
    } else if (kind === "video") {
      videoCount++;
      if (!VIDEO_MIME_TYPES.has(mimeType)) {
        throw new XMediaError("x_media_unsupported_type", `Unsupported video MIME type "${mimeType}".`);
      }
      const isDmVideo = category === "dm_video";
      const maxBytes = isDmVideo
        ? tier === "premium"
          ? X_MEDIA_LIMITS.maxDmVideoBytesPremium
          : X_MEDIA_LIMITS.maxDmVideoBytesDefault
        : tier === "premium"
          ? X_MEDIA_LIMITS.maxPostVideoBytesPremium
          : X_MEDIA_LIMITS.maxPostVideoBytesDefault;
      const maxDur = isDmVideo
        ? tier === "premium"
          ? X_MEDIA_LIMITS.maxDmVideoDurationPremiumSec
          : X_MEDIA_LIMITS.maxDmVideoDurationDefaultSec
        : tier === "premium"
          ? X_MEDIA_LIMITS.maxPostVideoDurationPremiumSec
          : X_MEDIA_LIMITS.maxPostVideoDurationDefaultSec;

      if (sizeBytes > maxBytes) {
        throw new XMediaError(
          "x_media_too_large",
          `"${fileName}" is ${formatBytes(sizeBytes)}, exceeding X's ${formatBytes(maxBytes)} limit for ${category}.`,
        );
      }
      if (Number.isFinite(item.durationSec) && item.durationSec > 0) {
        if (item.durationSec < X_MEDIA_LIMITS.minVideoDurationSec) {
          throw new XMediaError(
            "x_media_duration_too_short",
            `"${fileName}" duration ${item.durationSec}s is below X's 0.5s minimum.`,
          );
        }
        if (item.durationSec > maxDur) {
          throw new XMediaError(
            "x_media_duration_exceeded",
            `"${fileName}" duration ${Math.round(item.durationSec)}s exceeds X's ${maxDur}s limit for ${category}.`,
          );
        }
      }
      if (item.captionTrack) {
        const targetCat = subtitleTargetCategoryFor(category);
        if (!targetCat) {
          throw new XMediaError(
            "x_media_caption_unsupported",
            `X caption tracks (POST /2/media/subtitles) apply to TweetVideo and AmplifyVideo, not ${category}.`,
          );
        }
        const normMime = normalizeSubtitleMime(item.captionTrack.mimeType);
        if (!normMime) {
          throw new XMediaError(
            "x_media_caption_invalid",
            `Unsupported caption MIME type "${item.captionTrack.mimeType}" (use text/srt or text/vtt).`,
          );
        }
        const normLang = normalizeLanguageCode(item.captionTrack.languageCode);
        if (!normLang) {
          throw new XMediaError(
            "x_media_caption_invalid",
            `Caption languageCode "${item.captionTrack.languageCode}" must be a 2-letter code (e.g. EN).`,
          );
        }
        const capSize = Number(item.captionTrack.sizeBytes);
        if (!Number.isFinite(capSize) || capSize <= 0 || capSize > X_MEDIA_LIMITS.maxSubtitleBytes) {
          throw new XMediaError("x_media_caption_invalid", "Caption file size must be between 1 B and 5 MB.");
        }
      }
    }

    if (typeof item.altText === "string" && item.altText.trim().length > 0) {
      if (kind === "video") {
        throw new XMediaError(
          "x_media_alt_text_unsupported",
          "Alt text applies to images and GIFs; attach an SRT caption track for videos.",
        );
      }
      const charCount = [...item.altText].length;
      if (charCount > X_MEDIA_LIMITS.maxAltTextChars) {
        throw new XMediaError(
          "x_media_alt_text_too_long",
          `Alt text for "${fileName}" is ${charCount} characters, exceeding X's 1000-character limit.`,
        );
      }
    }
  }

  if (imageCount > X_MEDIA_LIMITS.maxImagesPerPost) {
    throw new XMediaError("x_media_too_many", `X posts support at most 4 photos (got ${imageCount}).`);
  }
  if (gifCount > X_MEDIA_LIMITS.maxGifsPerPost) {
    throw new XMediaError("x_media_too_many", `X posts support at most 1 animated GIF (got ${gifCount}).`);
  }
  if (videoCount > X_MEDIA_LIMITS.maxVideosPerPost) {
    throw new XMediaError("x_media_too_many", `X posts support at most 1 video (got ${videoCount}).`);
  }

  return { warnings };
}

/**
 * Classifies X's separate post-time 403 video duration refusal when attaching
 * a finalized media_id to POST /2/tweets.
 */
function classifyPostMediaError(status, responseBody) {
  const text = typeof responseBody === "string" ? responseBody : JSON.stringify(responseBody || "");
  if (status === 403 && /not allowed to post a video longer than/i.test(text)) {
    return new XMediaError(
      "x_media_post_duration_exceeded",
      "X rejected this video when creating the post because it exceeds this account's video duration limit.",
      { status },
    );
  }
  return null;
}

async function readByteSource(source) {
  if (source instanceof Uint8Array || Buffer.isBuffer(source)) {
    return Buffer.from(source.buffer, source.byteOffset, source.byteLength);
  }
  if (typeof source === "string") {
    return fsp.readFile(source);
  }
  throw new XMediaError("x_media_invalid_source", "Media source must be a local file path or byte buffer.");
}

async function* iterateChunks(source, totalBytes, chunkSize) {
  if (source instanceof Uint8Array || Buffer.isBuffer(source)) {
    const buf = Buffer.from(source.buffer, source.byteOffset, source.byteLength);
    let offset = 0;
    let index = 0;
    while (offset < buf.length) {
      const end = Math.min(offset + chunkSize, buf.length);
      yield { index, chunk: buf.subarray(offset, end) };
      offset = end;
      index++;
    }
    return;
  }
  if (typeof source === "string") {
    const handle = await fsp.open(source, "r");
    try {
      let offset = 0;
      let index = 0;
      while (offset < totalBytes) {
        const len = Math.min(chunkSize, totalBytes - offset);
        const buf = Buffer.allocUnsafe(len);
        const { bytesRead } = await handle.read(buf, 0, len, offset);
        if (bytesRead <= 0) break;
        yield { index, chunk: buf.subarray(0, bytesRead) };
        offset += bytesRead;
        index++;
      }
    } finally {
      await handle.close();
    }
    return;
  }
  throw new XMediaError("x_media_invalid_source", "Media source must be a local file path or byte buffer.");
}

async function sleepAbortable(ms, signal) {
  if (ms <= 0) return;
  if (signal?.aborted) {
    throw new XMediaError("x_auth_revoked", "X upload aborted.");
  }
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new XMediaError("x_auth_revoked", "X upload aborted."));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Device-local X API v2 media upload service.
 *
 * `tokenProvider` is supplied by the X local auth keychain module:
 *   - isConnected(): boolean
 *   - getAccessToken(): Promise<string | null>
 *   - getRevocationGeneration?(): number
 *   - onRevoke?(listener: () => void): () => void
 */
class XMediaUploader {
  constructor({
    tokenProvider,
    enabled = false,
    apiBase = X_API_ORIGIN,
    fetchImpl = (...args) => fetch(...args),
    sleepImpl = sleepAbortable,
    chunkBytes = X_MEDIA_LIMITS.defaultChunkBytes,
    maxStatusPolls = 120,
    onAudit = () => {},
  } = {}) {
    if (!tokenProvider || typeof tokenProvider.getAccessToken !== "function") {
      throw new XMediaError("x_media_misconfigured", "tokenProvider with getAccessToken() is required.");
    }
    this.apiBase = assertXApiUrl(`${apiBase.replace(/\/+$/, "")}/2/media/upload`).replace(/\/2\/media\/upload$/, "");
    this.tokenProvider = tokenProvider;
    this.enabled = enabled === true;
    this.fetch = fetchImpl;
    this.sleep = sleepImpl;
    this.chunkBytes = Math.min(Math.max(1024, chunkBytes), X_MEDIA_LIMITS.maxServerSegmentBytes);
    this.maxStatusPolls = maxStatusPolls;
    this.onAudit = onAudit;
    this.activeControllers = new Set();
    this.revoked = false;
    this.unsubscribeRevoke =
      typeof tokenProvider.onRevoke === "function" ? tokenProvider.onRevoke(() => this.revokeAll("x_auth_revoked")) : null;
  }

  setEnabled(enabled) {
    this.enabled = enabled === true;
    if (!this.enabled) this.revokeAll("x_media_disabled");
  }

  /**
   * Immediately cancels every in-flight X media upload (called on disconnect,
   * logout, token revocation, or app quit).
   */
  revokeAll(reason = "x_auth_revoked") {
    this.revoked = true;
    for (const controller of this.activeControllers) {
      controller.abort(reason);
    }
    this.activeControllers.clear();
  }

  close() {
    this.revokeAll("x_media_closed");
    this.unsubscribeRevoke?.();
    this.unsubscribeRevoke = null;
  }

  async requireLocalToken(session) {
    if (!this.enabled) {
      throw new XMediaError("x_media_disabled", "X media upload is disabled (feature flag off).");
    }
    if (this.revoked || session.controller.signal.aborted) {
      throw new XMediaError("x_auth_revoked", "Local X connection was disconnected; upload stopped.");
    }
    if (typeof this.tokenProvider.isConnected === "function" && !this.tokenProvider.isConnected()) {
      throw new XMediaError("x_auth_revoked", "No active local X connection.");
    }
    if (
      typeof this.tokenProvider.getRevocationGeneration === "function" &&
      this.tokenProvider.getRevocationGeneration() !== session.generation
    ) {
      throw new XMediaError("x_auth_revoked", "Local X connection was revoked; upload stopped.");
    }
    const token = await this.tokenProvider.getAccessToken();
    if (typeof token !== "string" || !token.trim()) {
      throw new XMediaError("x_auth_revoked", "Local X access token is unavailable.");
    }
    session.lastToken = token;
    return token;
  }

  audit(event, details = {}, token = "") {
    const safe = JSON.parse(scrubToken(JSON.stringify(details), token));
    this.onAudit({ event, ...safe });
  }

  async xFetch(session, pathname, { method = "POST", headers = {}, body } = {}) {
    const token = await this.requireLocalToken(session);
    const url = assertXApiUrl(`${this.apiBase}${pathname}`);
    let response;
    try {
      response = await this.fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...headers,
        },
        body,
        signal: session.controller.signal,
      });
    } catch (err) {
      if (session.controller.signal.aborted || this.revoked) {
        throw new XMediaError("x_auth_revoked", "Local X connection was disconnected; upload aborted.");
      }
      throw new XMediaError("x_media_network_error", scrubToken(err?.message || "Network error talking to X.", token));
    }

    const rawText = await response.text().catch(() => "");
    let parsed = null;
    try {
      parsed = rawText ? JSON.parse(rawText) : null;
    } catch {
      parsed = null;
    }

    if (!response.ok) {
      const detail = scrubToken(
        parsed?.detail || parsed?.title || parsed?.errors?.[0]?.message || rawText.slice(0, 300) || `HTTP ${response.status}`,
        token,
      );
      if (response.status === 401 || response.status === 403) {
        throw new XMediaError("x_media_auth_rejected", `X API rejected media request (HTTP ${response.status}): ${detail}`, {
          status: response.status,
        });
      }
      throw new XMediaError("x_media_api_error", `X API media request failed (HTTP ${response.status}): ${detail}`, {
        status: response.status,
      });
    }
    return parsed || {};
  }

  async uploadSimple(session, { source, mimeType, fileName, mediaCategory }) {
    const bytes = await readByteSource(source);
    const form = new FormData();
    form.append("media_category", mediaCategory);
    form.append("media", new Blob([bytes], { type: mimeType }), fileName);
    const res = await this.xFetch(session, "/2/media/upload", { method: "POST", body: form });
    const id = res?.data?.id;
    if (typeof id !== "string" || !MEDIA_ID_RE.test(id)) {
      throw new XMediaError("x_media_invalid_response", "X simple media upload did not return a valid media id.");
    }
    return { mediaId: id, mediaKey: res?.data?.media_key || null, expiresAfterSecs: res?.data?.expires_after_secs ?? null };
  }

  async uploadChunked(session, { source, mimeType, fileName, totalBytes, mediaCategory, onProgress }) {
    const initRes = await this.xFetch(session, "/2/media/upload/initialize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        media_type: mimeType,
        total_bytes: totalBytes,
        media_category: mediaCategory,
      }),
    });
    const mediaId = initRes?.data?.id;
    if (typeof mediaId !== "string" || !MEDIA_ID_RE.test(mediaId)) {
      throw new XMediaError("x_media_invalid_response", "X INIT did not return a valid media id.");
    }
    this.audit("init", { fileName, mediaCategory, totalBytes }, session.lastToken);

    let uploaded = 0;
    for await (const { index, chunk } of iterateChunks(source, totalBytes, this.chunkBytes)) {
      if (index > X_MEDIA_LIMITS.maxSegmentIndex) {
        throw new XMediaError("x_media_too_many_segments", "File exceeds X's maximum 10,000 chunk segments.");
      }
      const form = new FormData();
      form.append("segment_index", String(index));
      form.append("media", new Blob([chunk], { type: "application/octet-stream" }), fileName);
      await this.xFetch(session, `/2/media/upload/${mediaId}/append`, {
        method: "POST",
        body: form,
      });
      uploaded += chunk.length;
      if (typeof onProgress === "function") {
        onProgress({ phase: "append", segmentIndex: index, uploadedBytes: uploaded, totalBytes });
      }
    }

    const finRes = await this.xFetch(session, `/2/media/upload/${mediaId}/finalize`, {
      method: "POST",
    });
    let processing = finRes?.data?.processing_info || null;
    let polls = 0;
    while (processing && (processing.state === "pending" || processing.state === "in_progress")) {
      polls++;
      if (polls > this.maxStatusPolls) {
        throw new XMediaError("x_media_processing_timeout", "Timed out waiting for X to process uploaded media.");
      }
      const waitSec = Math.max(1, Number(processing.check_after_secs || 1));
      if (typeof onProgress === "function") {
        onProgress({
          phase: "processing",
          state: processing.state,
          progressPercent: processing.progress_percent ?? 0,
        });
      }
      await this.sleep(waitSec * 1000, session.controller.signal);
      const statusRes = await this.xFetch(
        session,
        `/2/media/upload?media_id=${encodeURIComponent(mediaId)}&command=STATUS`,
        { method: "GET" },
      );
      processing = statusRes?.data?.processing_info || null;
    }

    if (processing && processing.state === "failed") {
      const reason = processing.error?.message || "X media processing failed.";
      throw new XMediaError("x_media_processing_failed", scrubToken(reason, session.lastToken));
    }

    this.audit("finalized", { fileName, mediaCategory, totalBytes }, session.lastToken);
    return {
      mediaId,
      mediaKey: finRes?.data?.media_key || initRes?.data?.media_key || null,
      expiresAfterSecs: finRes?.data?.expires_after_secs ?? initRes?.data?.expires_after_secs ?? null,
    };
  }

  async attachAltText(session, mediaId, altText) {
    await this.xFetch(session, "/2/media/metadata", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: mediaId,
        metadata: {
          alt_text: { text: altText },
        },
      }),
    });
    this.audit("metadata_alt_text", { mediaId, length: [...altText].length }, session.lastToken);
  }

  async attachSubtitles(session, { videoMediaId, videoMediaCategory, captionTrack }) {
    const targetCategory = subtitleTargetCategoryFor(videoMediaCategory);
    if (!targetCategory) {
      throw new XMediaError("x_media_caption_unsupported", `Subtitles are not supported for ${videoMediaCategory}.`);
    }
    const subtitleMime = normalizeSubtitleMime(captionTrack.mimeType);
    const languageCode = normalizeLanguageCode(captionTrack.languageCode);
    const displayName = String(captionTrack.displayName || "").trim() || LANGUAGE_DISPLAY_NAMES[languageCode] || languageCode;

    const subtitleUpload = await this.uploadChunked(session, {
      source: captionTrack.source,
      mimeType: subtitleMime,
      fileName: captionTrack.fileName,
      totalBytes: captionTrack.sizeBytes,
      mediaCategory: "subtitles",
    });

    await this.xFetch(session, "/2/media/subtitles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: videoMediaId,
        media_category: targetCategory,
        subtitles: {
          id: subtitleUpload.mediaId,
          language_code: languageCode,
          display_name: displayName,
        },
      }),
    });
    this.audit(
      "subtitles_attached",
      { videoMediaId, targetCategory, subtitleMediaId: subtitleUpload.mediaId, languageCode },
      session.lastToken,
    );
    return { subtitleMediaId: subtitleUpload.mediaId, languageCode, displayName, targetCategory };
  }

  /**
   * Uploads an approved set of media attachments strictly from this device.
   * Requires `approved === true` so callers can never bypass the approval card.
   */
  async uploadApprovedMedia(
    items,
    { approved = false, action = "post", accountTier = "default", onProgress } = {},
  ) {
    if (!this.enabled) {
      throw new XMediaError("x_media_disabled", "X media upload is disabled (feature flag off).");
    }
    if (approved !== true) {
      throw new XMediaError(
        "x_media_approval_required",
        "Media upload requires explicit user approval on the approval card.",
      );
    }

    // Resolve sizeBytes from local file paths when not explicitly supplied.
    const resolved = [];
    for (const raw of items || []) {
      let sizeBytes = raw.sizeBytes;
      if (!sizeBytes && typeof raw.source === "string") {
        sizeBytes = (await fsp.stat(raw.source)).size;
      } else if (!sizeBytes && (raw.source instanceof Uint8Array || Buffer.isBuffer(raw.source))) {
        sizeBytes = raw.source.byteLength;
      }
      let captionTrack = raw.captionTrack || null;
      if (captionTrack) {
        let capSize = captionTrack.sizeBytes;
        if (!capSize && typeof captionTrack.source === "string") {
          capSize = (await fsp.stat(captionTrack.source)).size;
        } else if (!capSize && (captionTrack.source instanceof Uint8Array || Buffer.isBuffer(captionTrack.source))) {
          capSize = captionTrack.source.byteLength;
        }
        captionTrack = { ...captionTrack, sizeBytes: capSize };
      }
      resolved.push({ ...raw, sizeBytes, captionTrack });
    }

    const { warnings } = validateXMediaSet(resolved, { action, accountTier });

    this.revoked = false;
    const controller = new AbortController();
    const generation =
      typeof this.tokenProvider.getRevocationGeneration === "function" ? this.tokenProvider.getRevocationGeneration() : 0;
    const session = { controller, generation, lastToken: "" };
    this.activeControllers.add(controller);

    try {
      const results = [];
      for (const item of resolved) {
        const mimeType = String(item.mimeType).trim().toLowerCase();
        const mediaCategory = item.mediaCategory || inferMediaCategory(mimeType, { animated: Boolean(item.animated), action });
        const kind = kindForCategory(mediaCategory);
        const useChunked = kind !== "image" || item.sizeBytes > X_MEDIA_LIMITS.defaultChunkBytes || item.forceChunked === true;

        const uploaded = useChunked
          ? await this.uploadChunked(session, {
              source: item.source,
              mimeType,
              fileName: item.fileName,
              totalBytes: item.sizeBytes,
              mediaCategory,
              onProgress,
            })
          : await this.uploadSimple(session, {
              source: item.source,
              mimeType,
              fileName: item.fileName,
              mediaCategory,
            });

        let altTextAttached = false;
        if (typeof item.altText === "string" && item.altText.trim().length > 0) {
          await this.attachAltText(session, uploaded.mediaId, item.altText.trim());
          altTextAttached = true;
        }

        let subtitles = null;
        if (item.captionTrack) {
          subtitles = await this.attachSubtitles(session, {
            videoMediaId: uploaded.mediaId,
            videoMediaCategory: mediaCategory,
            captionTrack: item.captionTrack,
          });
        }

        results.push({
          fileName: item.fileName,
          mimeType,
          sizeBytes: item.sizeBytes,
          mediaCategory,
          mediaId: uploaded.mediaId,
          mediaKey: uploaded.mediaKey,
          uploadMode: useChunked ? "chunked" : "simple",
          altTextAttached,
          subtitles,
        });
      }
      return {
        mediaIds: results.map((r) => r.mediaId),
        items: results,
        warnings,
      };
    } finally {
      this.activeControllers.delete(controller);
    }
  }
}

/**
 * Resolves a Ditto Video Studio cut's local MP4 + SRT files into an uploadable
 * local item plus a cloud-safe approval-card descriptor (no raw filesystem paths
 * in the cloud descriptor).
 */
async function buildVideoStudioXMediaItem(videoService, { slug, repo, languageCode = "EN", displayName = "English" } = {}) {
  const pair = await videoService.resolveXMediaPair({ slug, repo, languageCode, displayName });
  return {
    localUploadItem: {
      source: pair.mp4Path,
      fileName: pair.descriptor.fileName,
      mimeType: pair.descriptor.mimeType,
      sizeBytes: pair.descriptor.sizeBytes,
      mediaCategory: "tweet_video",
      durationSec: pair.descriptor.durationSec,
      captionTrack: pair.srtPath
        ? {
            source: pair.srtPath,
            fileName: pair.descriptor.captionTrack.fileName,
            mimeType: "text/srt",
            sizeBytes: pair.descriptor.captionTrack.sizeBytes,
            languageCode: pair.descriptor.captionTrack.languageCode,
            displayName: pair.descriptor.captionTrack.displayName,
          }
        : null,
    },
    cloudDescriptor: pair.descriptor,
  };
}

module.exports = {
  X_API_ORIGIN,
  X_MEDIA_LIMITS,
  XMediaError,
  XMediaUploader,
  assertXApiUrl,
  buildVideoStudioXMediaItem,
  classifyPostMediaError,
  formatBytes,
  inferMediaCategory,
  normalizeLanguageCode,
  normalizeSubtitleMime,
  scrubToken,
  subtitleTargetCategoryFor,
  validateXMediaSet,
};
