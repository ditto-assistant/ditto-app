const { createHash, randomUUID } = require("node:crypto");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");

// Device-local X media uploader (Option 2 — pure local x.com browser session
// via Ditto Desktop's XLocalAuthManager in desktop/xLocalAuth.ts).
//
// Security invariants (Peyton's device-only security model):
// - Zero X Developer Portal app, zero OAuth 2.0 PKCE client_id, zero X API
//   fees, zero cloud credential custody.
// - Runs strictly inside Electron main process and routes every HTTP request
//   through XLocalAuthManager.executeAuthorizedXRequest({ url, method, headers,
//   body, signal, mutating, userApproved, presenceReason }), which seals
//   x.com session cookies (auth_token, ct0) in OS Keychain (safeStorage) and
//   enforces HTTPS to allowed X hosts only.
// - Main-process approval integrity binding: prepareApproval() resolves local
//   paths inside allowedRoots (refusing symlinks/traversal), measures actual
//   sizeBytes + sha256 on disk, validates against verified X limits, and mints
//   a single-use approvalId. uploadApprovedTicket(approvalId) claims the
//   ticket once and re-verifies actual size + sha256 before the first byte is
//   transmitted.
// - Honors XLocalAuthManager.getSessionPolicy() ("always_ask" default vs opt-in
//   "allow_autonomous") and propagates OS user presence & disconnect/quit
//   AbortSignals immediately.
// - Feature flag `isEnabled()` defaults to FALSE (fail-closed).
//
// Verified against X media docs & OpenAPI v2.175 on 2026-12-05 and aligned with
// merged Option 2 XLocalAuthManager (ditto-app#4831) on 2026-12-08.

const X_UPLOAD_ORIGIN = "https://upload.x.com";
const ALLOWED_X_MEDIA_HOSTS = new Set([
  "upload.x.com",
  "upload.twitter.com",
  "api.x.com",
  "x.com",
]);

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
  maxPostVideoBytesPremium: 16 * 1024 * 1024 * 1024, // 16 GB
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
const RECOGNIZED_PROCESSING_STATES = new Set(["pending", "in_progress", "succeeded", "failed"]);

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

function scrubSecrets(text, secrets = []) {
  let out = String(text || "");
  // Scrub any cookie-like auth_token/ct0/Bearer values defensively.
  out = out.replace(/(auth_token|ct0|twid|kdt)=[^;\s"'&]+/gi, "$1=[redacted]");
  out = out.replace(/Bearer\s+[A-Za-z0-9%._~+/-]+=*/gi, "Bearer [redacted]");
  for (const secret of secrets) {
    if (typeof secret === "string" && secret.length >= 4) {
      out = out.split(secret).join("[redacted]");
    }
  }
  return out;
}

function assertAllowedXMediaUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new XMediaError("x_media_invalid_url", "Refused malformed upload URL.");
  }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol !== "https:" || !ALLOWED_X_MEDIA_HOSTS.has(host) || parsed.port !== "") {
    throw new XMediaError(
      "x_media_forbidden_host",
      "Refused to send X session credentials to a non-X host.",
    );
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

function inferMediaCategory(mimeType, { animated, action = "post" } = {}) {
  const m = String(mimeType || "")
    .trim()
    .toLowerCase();
  const isDm = action === "dm";
  if (m === "image/gif" && animated !== false) return isDm ? "dm_gif" : "tweet_gif";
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
    const category = item.mediaCategory || inferMediaCategory(mimeType, { animated: item.animated, action });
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
      if (
        item.width > 0 &&
        item.height > 0 &&
        item.frames > 0 &&
        item.width * item.height * item.frames > X_MEDIA_LIMITS.recommendedGifMaxPixels
      ) {
        warnings.push(`${fileName} exceeds X's recommended 300M total pixel budget for animated GIFs.`);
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
      if (item.durationSec !== undefined && item.durationSec !== null) {
        if (typeof item.durationSec !== "number" || !Number.isFinite(item.durationSec) || item.durationSec < 0) {
          throw new XMediaError("x_media_duration_invalid", `"${fileName}" durationSec must be a non-negative number.`);
        }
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
            `X caption tracks apply to TweetVideo and AmplifyVideo, not ${category}.`,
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
      const charCount = [...item.altText.trim()].length;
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
 * a finalized media_id to a Post.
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

async function resolveConfinedFilePath(filePath, allowedRoots) {
  if (typeof filePath !== "string" || !filePath.trim() || !path.isAbsolute(filePath)) {
    throw new XMediaError("x_media_path_refused", "Local file path must be an absolute path.");
  }
  if (!Array.isArray(allowedRoots) || allowedRoots.length === 0) {
    throw new XMediaError(
      "x_media_path_refused",
      "Local file uploads require explicit main-process allowedRoots confinement.",
    );
  }
  const lstat = await fsp.lstat(filePath).catch(() => null);
  if (!lstat || lstat.isSymbolicLink() || !lstat.isFile()) {
    throw new XMediaError("x_media_path_refused", "Refused missing, symlinked, or non-file media path.");
  }
  const realFile = await fsp.realpath(filePath);
  for (const root of allowedRoots) {
    if (typeof root !== "string" || !path.isAbsolute(root)) continue;
    let realRoot;
    try {
      realRoot = await fsp.realpath(root);
    } catch {
      continue;
    }
    if (realFile === realRoot || realFile.startsWith(realRoot + path.sep)) {
      return realFile;
    }
  }
  throw new XMediaError("x_media_path_refused", "Refused local file outside approved upload roots.");
}

const OPEN_NOFOLLOW_FLAGS = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0);
const HASH_READ_CHUNK_BYTES = 64 * 1024;
const DEFAULT_MAX_PENDING_BUFFER_BYTES = 64 * 1024 * 1024; // 64 MiB

async function hashFileHandle(handle, expectedSize) {
  const hash = createHash("sha256");
  const buf = Buffer.allocUnsafe(HASH_READ_CHUNK_BYTES);
  let offset = 0;
  while (true) {
    const { bytesRead } = await handle.read(buf, 0, buf.length, offset);
    if (bytesRead <= 0) break;
    hash.update(buf.subarray(0, bytesRead));
    offset += bytesRead;
    if (expectedSize !== null && offset > expectedSize) {
      throw new XMediaError("x_media_integrity_mismatch", "Approved file size grew during verification.");
    }
  }
  if (expectedSize !== null && offset !== expectedSize) {
    throw new XMediaError("x_media_integrity_mismatch", "Approved file size changed during verification.");
  }
  return { sha256: hash.digest("hex"), bytesRead: offset };
}

async function measureAndHashPayload({ filePath, bytes }, allowedRoots, declaredSize) {
  if (bytes instanceof Uint8Array || Buffer.isBuffer(bytes)) {
    const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (declaredSize != null && Number(declaredSize) !== buf.byteLength) {
      throw new XMediaError("x_media_size_mismatch", "Declared sizeBytes does not match local byte buffer.");
    }
    const sha256 = createHash("sha256").update(buf).digest("hex");
    return { bytes: buf, filePath: null, sizeBytes: buf.byteLength, sha256 };
  }
  if (typeof filePath === "string") {
    const confined = await resolveConfinedFilePath(filePath, allowedRoots);
    let handle;
    try {
      handle = await fsp.open(confined, OPEN_NOFOLLOW_FLAGS);
    } catch {
      throw new XMediaError("x_media_path_refused", "Refused missing, symlinked, or unreadable media path.");
    }
    try {
      const stat = await handle.stat();
      if (!stat.isFile()) {
        throw new XMediaError("x_media_path_refused", "Refused non-regular media path.");
      }
      if (declaredSize != null && Number(declaredSize) !== stat.size) {
        throw new XMediaError("x_media_size_mismatch", "Declared sizeBytes does not match the local file.");
      }
      const { sha256 } = await hashFileHandle(handle, stat.size);
      return { bytes: null, filePath: confined, sizeBytes: stat.size, sha256 };
    } finally {
      await handle.close().catch(() => {});
    }
  }
  throw new XMediaError("x_media_invalid_source", "Media item must specify local filePath or bytes.");
}

/**
 * Opens an approved local payload once with `O_NOFOLLOW`, verifies its regular
 * file status, byte size, and SHA-256 directly on that open descriptor, and
 * returns the pinned FileHandle so chunked upload reads from the exact verified
 * inode (eliminating path-swap / symlink TOCTOU between verification and send).
 */
async function openAndVerifyBoundPayload(bound) {
  if (bound.bytes) {
    const digest = createHash("sha256").update(bound.bytes).digest("hex");
    if (bound.bytes.byteLength !== bound.sizeBytes || digest !== bound.sha256) {
      throw new XMediaError("x_media_integrity_mismatch", "Media buffer changed after approval.");
    }
    return { handle: null, close: async () => {} };
  }
  let handle;
  try {
    handle = await fsp.open(bound.filePath, OPEN_NOFOLLOW_FLAGS);
  } catch {
    throw new XMediaError("x_media_integrity_mismatch", "Approved file is no longer a regular local file.");
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) {
      throw new XMediaError("x_media_integrity_mismatch", "Approved file is no longer a regular local file.");
    }
    if (stat.size !== bound.sizeBytes) {
      throw new XMediaError("x_media_integrity_mismatch", "Approved file size changed before upload.");
    }
    const { sha256 } = await hashFileHandle(handle, bound.sizeBytes);
    if (sha256 !== bound.sha256) {
      throw new XMediaError("x_media_integrity_mismatch", "Approved file contents changed before upload.");
    }
    return {
      handle,
      close: async () => {
        await handle.close().catch(() => {});
      },
    };
  } catch (err) {
    await handle.close().catch(() => {});
    throw err;
  }
}

async function* iterateChunks(bound, chunkSize, fileHandle = null) {
  if (bound.bytes) {
    let offset = 0;
    let index = 0;
    while (offset < bound.bytes.length) {
      const end = Math.min(offset + chunkSize, bound.bytes.length);
      yield { index, chunk: bound.bytes.subarray(offset, end) };
      offset = end;
      index++;
    }
    return;
  }
  const ownHandle = !fileHandle;
  const handle = fileHandle || (await fsp.open(bound.filePath, OPEN_NOFOLLOW_FLAGS));
  try {
    let offset = 0;
    let index = 0;
    while (offset < bound.sizeBytes) {
      const len = Math.min(chunkSize, bound.sizeBytes - offset);
      const buf = Buffer.allocUnsafe(len);
      const { bytesRead } = await handle.read(buf, 0, len, offset);
      if (bytesRead <= 0) {
        throw new XMediaError("x_media_integrity_mismatch", "Approved file was truncated during upload.");
      }
      yield { index, chunk: buf.subarray(0, bytesRead) };
      offset += bytesRead;
      index++;
    }
  } finally {
    if (ownHandle) {
      await handle.close().catch(() => {});
    }
  }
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

function extractMediaId(parsed) {
  const id = parsed?.media_id_string ?? parsed?.data?.id ?? (parsed?.media_id != null ? String(parsed.media_id) : null);
  return typeof id === "string" && MEDIA_ID_RE.test(id) ? id : null;
}

function extractProcessingInfo(parsed) {
  return parsed?.processing_info ?? parsed?.data?.processing_info ?? null;
}

/**
 * Device-local X media upload service built directly on Ditto Desktop's
 * Option 2 `XLocalAuthManager` (`desktop/xLocalAuth.ts`).
 *
 * `xLocalAuth` interface (Electron main process only):
 *   - status(): { connected: boolean, policy: { writeApprovalMode, requireUserPresence } }
 *   - getSessionPolicy(): { writeApprovalMode: "always_ask" | "allow_autonomous", requireUserPresence: boolean }
 *   - executeAuthorizedXRequest(options): Promise<Response>
 */
class XMediaUploader {
  constructor({
    xLocalAuth,
    isEnabled = () => false,
    uploadOrigin = X_UPLOAD_ORIGIN,
    sleepImpl = sleepAbortable,
    chunkBytes = X_MEDIA_LIMITS.defaultChunkBytes,
    maxStatusPolls = 120,
    ticketTtlMs = 15 * 60 * 1000,
    maxPendingBufferBytes = DEFAULT_MAX_PENDING_BUFFER_BYTES,
    now = () => Date.now(),
    onAudit = () => {},
  } = {}) {
    if (!xLocalAuth || typeof xLocalAuth.executeAuthorizedXRequest !== "function") {
      throw new XMediaError(
        "x_media_misconfigured",
        "xLocalAuth (XLocalAuthManager) with executeAuthorizedXRequest() is required.",
      );
    }
    this.uploadOrigin = assertAllowedXMediaUrl(`${uploadOrigin.replace(/\/+$/, "")}/i/media/upload.json`).replace(
      /\/i\/media\/upload\.json$/,
      "",
    );
    this.xLocalAuth = xLocalAuth;
    this.isEnabledFn = typeof isEnabled === "function" ? isEnabled : () => isEnabled === true;
    this.sleep = sleepImpl;
    this.chunkBytes = Math.min(Math.max(1024, chunkBytes), X_MEDIA_LIMITS.maxServerSegmentBytes);
    this.maxStatusPolls = maxStatusPolls;
    this.ticketTtlMs = ticketTtlMs;
    this.maxPendingBufferBytes = maxPendingBufferBytes;
    this.now = now;
    this.onAudit = onAudit;
    this.activeControllers = new Set();
    this.pendingTickets = new Map();
    this.pendingBufferBytes = 0;
    this.closed = false;
  }

  isEnabled() {
    return !this.closed && this.isEnabledFn() === true;
  }

  removePendingTicket(id) {
    const ticket = this.pendingTickets.get(id);
    if (!ticket) return null;
    if (ticket.expiryTimer) {
      clearTimeout(ticket.expiryTimer);
    }
    this.pendingTickets.delete(id);
    this.pendingBufferBytes = Math.max(0, this.pendingBufferBytes - (ticket.bufferBytes || 0));
    return ticket;
  }

  /**
   * Immediately aborts every active upload and clears pending approval tickets
   * (called on X disconnect, flag kill-switch, Ditto sign-out, or app quit).
   */
  abortAll(reason = "x_auth_revoked") {
    for (const controller of this.activeControllers) {
      controller.abort(reason);
    }
    this.activeControllers.clear();
    for (const id of [...this.pendingTickets.keys()]) {
      this.removePendingTicket(id);
    }
  }

  close() {
    this.closed = true;
    this.abortAll("x_media_closed");
  }

  pruneExpiredTickets() {
    const cutoff = this.now();
    for (const [id, ticket] of [...this.pendingTickets.entries()]) {
      if (ticket.expiresAt <= cutoff) this.removePendingTicket(id);
    }
  }

  audit(event, details = {}) {
    const safe = JSON.parse(scrubSecrets(JSON.stringify(details)));
    this.onAudit({ event, ...safe });
  }

  /**
   * Main-process approval preparation: confines every local path to
   * `allowedRoots`, measures actual file size and SHA-256 on disk, validates
   * against verified X limits, and mints a single-use `approvalId` bound to
   * those exact bytes. Returns cloud-safe descriptors (zero host paths).
   */
  async prepareApproval({ items, allowedRoots = [], action = "post", accountTier = "default" } = {}) {
    if (!this.isEnabled()) {
      throw new XMediaError("x_media_disabled", "X media upload is disabled (feature flag off).");
    }
    if (!Array.isArray(items) || items.length === 0) {
      throw new XMediaError("x_media_empty", "At least one media attachment is required.");
    }

    const boundItems = [];
    const validatedInput = [];
    const cloudDescriptors = [];

    for (const raw of items) {
      const fileName = String(raw?.fileName || "").trim();
      const mimeType = String(raw?.mimeType || "")
        .trim()
        .toLowerCase();
      const measured = await measureAndHashPayload(
        { filePath: raw.filePath, bytes: raw.bytes },
        allowedRoots,
        raw.sizeBytes,
      );

      let boundCaption = null;
      let validatedCaption = null;
      let cloudCaption = null;
      if (raw.captionTrack) {
        const capRaw = raw.captionTrack;
        const capMeasured = await measureAndHashPayload(
          { filePath: capRaw.filePath, bytes: capRaw.bytes },
          allowedRoots,
          capRaw.sizeBytes,
        );
        const normMime = normalizeSubtitleMime(capRaw.mimeType);
        const normLang = normalizeLanguageCode(capRaw.languageCode);
        const displayName =
          String(capRaw.displayName || "").trim() || (normLang ? LANGUAGE_DISPLAY_NAMES[normLang] : "") || normLang;
        validatedCaption = {
          fileName: String(capRaw.fileName || "").trim(),
          mimeType: capRaw.mimeType,
          sizeBytes: capMeasured.sizeBytes,
          languageCode: capRaw.languageCode,
          displayName,
        };
        boundCaption = {
          filePath: capMeasured.filePath,
          bytes: capMeasured.bytes,
          fileName: validatedCaption.fileName,
          mimeType: normMime,
          sizeBytes: capMeasured.sizeBytes,
          sha256: capMeasured.sha256,
          languageCode: normLang,
          displayName,
          origin: capRaw.origin || raw.origin || "local_file",
        };
        cloudCaption = {
          ...(capRaw.fileId ? { fileId: capRaw.fileId } : {}),
          fileName: validatedCaption.fileName,
          mimeType: normMime || capRaw.mimeType,
          sizeBytes: capMeasured.sizeBytes,
          sha256: capMeasured.sha256,
          languageCode: normLang || capRaw.languageCode,
          displayName,
          origin: boundCaption.origin,
          ...(capRaw.videoSlug ? { videoSlug: capRaw.videoSlug } : {}),
        };
      }

      const category = raw.mediaCategory || inferMediaCategory(mimeType, { animated: raw.animated, action });
      validatedInput.push({
        fileName,
        mimeType,
        sizeBytes: measured.sizeBytes,
        mediaCategory: category,
        animated: raw.animated,
        durationSec: raw.durationSec,
        width: raw.width,
        height: raw.height,
        frames: raw.frames,
        altText: raw.altText,
        captionTrack: validatedCaption,
      });

      boundItems.push({
        filePath: measured.filePath,
        bytes: measured.bytes,
        fileName,
        mimeType,
        sizeBytes: measured.sizeBytes,
        sha256: measured.sha256,
        mediaCategory: category,
        altText: typeof raw.altText === "string" ? raw.altText.trim() : "",
        origin: raw.origin || "local_file",
        captionTrack: boundCaption,
      });

      cloudDescriptors.push({
        ...(raw.fileId ? { fileId: raw.fileId } : {}),
        fileName,
        mimeType,
        sizeBytes: measured.sizeBytes,
        sha256: measured.sha256,
        origin: raw.origin || "local_file",
        ...(raw.videoSlug ? { videoSlug: raw.videoSlug } : {}),
        mediaCategory: category,
        ...(raw.animated !== undefined ? { animated: raw.animated } : {}),
        ...(raw.durationSec !== undefined ? { durationSec: raw.durationSec } : {}),
        ...(typeof raw.altText === "string" && raw.altText.trim() ? { altText: raw.altText.trim() } : {}),
        ...(cloudCaption ? { captionTrack: cloudCaption } : {}),
      });
    }

    const { warnings } = validateXMediaSet(validatedInput, { action, accountTier });
    this.pruneExpiredTickets();
    let bufferBytes = 0;
    for (const item of boundItems) {
      if (item.bytes) bufferBytes += item.bytes.byteLength;
      if (item.captionTrack?.bytes) bufferBytes += item.captionTrack.bytes.byteLength;
    }
    if (bufferBytes > 0 && this.pendingBufferBytes + bufferBytes > this.maxPendingBufferBytes) {
      throw new XMediaError(
        "x_media_memory_budget_exceeded",
        `Pending in-memory media buffer limit (${formatBytes(this.maxPendingBufferBytes)}) exceeded; upload or discard existing items first.`,
      );
    }
    const approvalId = `xmedia_${randomUUID().replace(/-/g, "")}`;
    let expiryTimer = null;
    if (Number.isFinite(this.ticketTtlMs) && this.ticketTtlMs > 0) {
      expiryTimer = setTimeout(() => {
        this.removePendingTicket(approvalId);
      }, this.ticketTtlMs);
      expiryTimer.unref?.();
    }
    this.pendingTickets.set(approvalId, {
      id: approvalId,
      action,
      accountTier,
      items: boundItems,
      warnings,
      bufferBytes,
      expiryTimer,
      expiresAt: this.now() + this.ticketTtlMs,
    });
    this.pendingBufferBytes += bufferBytes;
    return { approvalId, cloudDescriptors, warnings };
  }

  translateAuthError(
    err,
    signal,
    { fallbackCode = "x_media_network_error", fallbackMessage = "Network error talking to X." } = {},
  ) {
    if (signal?.aborted) {
      return new XMediaError("x_auth_revoked", "Local X connection was disconnected; upload aborted.");
    }
    const code = err?.code;
    if (code === "not_connected" || code === "stopped" || code === "cancelled") {
      return new XMediaError("x_auth_revoked", scrubSecrets(err?.message || "Local X session is disconnected."));
    }
    if (code === "approval_required") {
      return new XMediaError("x_media_approval_required", "X write approval is required before uploading.");
    }
    if (code === "user_presence_denied" || code === "user_presence_unavailable") {
      return new XMediaError(`x_media_${code}`, scrubSecrets(err?.message || "User presence check failed."));
    }
    if (code === "disallowed_host") {
      return new XMediaError("x_media_forbidden_host", "Refused to send X credentials to a non-X host.");
    }
    return new XMediaError(fallbackCode, scrubSecrets(err?.message || fallbackMessage));
  }

  async xRequest(session, pathname, { method = "POST", headers = {}, body, mutating = true, presenceReason } = {}) {
    if (!this.isEnabled()) {
      throw new XMediaError("x_media_disabled", "X media upload is disabled (feature flag off).");
    }
    if (session.controller.signal.aborted) {
      throw new XMediaError("x_auth_revoked", "Local X upload was aborted.");
    }
    const url = assertAllowedXMediaUrl(`${this.uploadOrigin}${pathname}`);

    let response;
    try {
      response = await this.xLocalAuth.executeAuthorizedXRequest({
        url,
        method,
        headers,
        body,
        signal: session.controller.signal,
        mutating,
        userApproved: session.userApproved,
        presenceReason,
        ...(session.presenceGrant ? { presenceGrant: session.presenceGrant } : {}),
      });
    } catch (err) {
      throw this.translateAuthError(err, session.controller.signal);
    }

    const rawText = await response.text().catch(() => "");
    let parsed = null;
    try {
      parsed = rawText ? JSON.parse(rawText) : null;
    } catch {
      parsed = null;
    }

    if (!response.ok) {
      const detail = scrubSecrets(
        parsed?.detail ||
          parsed?.title ||
          parsed?.error ||
          parsed?.errors?.[0]?.message ||
          rawText.slice(0, 300) ||
          `HTTP ${response.status}`,
      );
      if (response.status === 401 || response.status === 403) {
        throw new XMediaError(
          "x_media_auth_rejected",
          `X rejected media request (HTTP ${response.status}): ${detail}`,
          { status: response.status },
        );
      }
      throw new XMediaError("x_media_api_error", `X media request failed (HTTP ${response.status}): ${detail}`, {
        status: response.status,
      });
    }
    return parsed;
  }

  async uploadChunked(session, { bound, fileHandle = null, mimeType, fileName, mediaCategory, onProgress, presenceReason }) {
    const initParams = new URLSearchParams({
      command: "INIT",
      total_bytes: String(bound.sizeBytes),
      media_type: mimeType,
      media_category: mediaCategory,
    });
    const initRes = await this.xRequest(session, `/i/media/upload.json?${initParams.toString()}`, {
      method: "POST",
      mutating: true,
      presenceReason,
    });
    const mediaId = extractMediaId(initRes);
    if (!mediaId) {
      throw new XMediaError("x_media_invalid_response", "X INIT did not return a valid media_id.");
    }
    this.audit("init", { fileName, mediaCategory, totalBytes: bound.sizeBytes });

    let uploaded = 0;
    for await (const { index, chunk } of iterateChunks(bound, this.chunkBytes, fileHandle)) {
      if (index > X_MEDIA_LIMITS.maxSegmentIndex) {
        throw new XMediaError("x_media_too_many_segments", "File exceeds X's maximum 10,000 chunk segments.");
      }
      const appendParams = new URLSearchParams({
        command: "APPEND",
        media_id: mediaId,
        segment_index: String(index),
      });
      const form = new FormData();
      form.append("media", new Blob([chunk], { type: "application/octet-stream" }), fileName);
      await this.xRequest(session, `/i/media/upload.json?${appendParams.toString()}`, {
        method: "POST",
        body: form,
        mutating: true,
      });
      uploaded += chunk.length;
      if (typeof onProgress === "function") {
        onProgress({ phase: "append", segmentIndex: index, uploadedBytes: uploaded, totalBytes: bound.sizeBytes });
      }
    }

    const finParams = new URLSearchParams({
      command: "FINALIZE",
      media_id: mediaId,
    });
    const finRes = await this.xRequest(session, `/i/media/upload.json?${finParams.toString()}`, {
      method: "POST",
      mutating: true,
    });

    let processing = extractProcessingInfo(finRes);
    let polls = 0;
    while (processing && (processing.state === "pending" || processing.state === "in_progress")) {
      polls++;
      if (polls > this.maxStatusPolls) {
        throw new XMediaError("x_media_processing_timeout", "Timed out waiting for X to process uploaded media.");
      }
      const rawWaitSec = Number(processing.check_after_secs);
      const waitSec = Number.isFinite(rawWaitSec) && rawWaitSec > 0 ? Math.max(1, rawWaitSec) : 1;
      if (typeof onProgress === "function") {
        onProgress({
          phase: "processing",
          state: processing.state,
          progressPercent: processing.progress_percent ?? 0,
        });
      }
      await this.sleep(waitSec * 1000, session.controller.signal);

      const statusParams = new URLSearchParams({
        command: "STATUS",
        media_id: mediaId,
      });
      const statusRes = await this.xRequest(session, `/i/media/upload.json?${statusParams.toString()}`, {
        method: "GET",
        mutating: false,
      });
      processing = extractProcessingInfo(statusRes);
      if (!processing || !RECOGNIZED_PROCESSING_STATES.has(processing.state)) {
        throw new XMediaError(
          "x_media_invalid_response",
          "X STATUS response missing a recognized processing_info.state.",
        );
      }
    }

    if (processing && processing.state === "failed") {
      const reason = processing.error?.message || "X media processing failed.";
      throw new XMediaError("x_media_processing_failed", scrubSecrets(reason));
    }

    this.audit("finalized", { fileName, mediaCategory, totalBytes: bound.sizeBytes });
    return {
      mediaId,
      mediaKey: finRes?.media_key || initRes?.media_key || finRes?.data?.media_key || null,
      expiresAfterSecs: finRes?.expires_after_secs ?? initRes?.expires_after_secs ?? null,
    };
  }

  async attachAltText(session, mediaId, altText) {
    await this.xRequest(session, "/i/media/metadata/create.json", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        media_id: mediaId,
        alt_text: { text: altText },
      }),
      mutating: true,
    });
    this.audit("metadata_alt_text", { mediaId, length: [...altText].length });
  }

  async attachSubtitles(session, { videoMediaId, videoMediaCategory, captionTrack, captionFileHandle = null }) {
    const targetCategory = subtitleTargetCategoryFor(videoMediaCategory);
    if (!targetCategory) {
      throw new XMediaError("x_media_caption_unsupported", `Subtitles are not supported for ${videoMediaCategory}.`);
    }
    const subtitleUpload = await this.uploadChunked(session, {
      bound: captionTrack,
      fileHandle: captionFileHandle,
      mimeType: captionTrack.mimeType,
      fileName: captionTrack.fileName,
      mediaCategory: "subtitles",
    });

    await this.xRequest(session, "/i/media/subtitles/create.json", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        media_id: videoMediaId,
        media_category: targetCategory,
        subtitle_info: {
          subtitles: [
            {
              media_id: subtitleUpload.mediaId,
              language_code: captionTrack.languageCode,
              display_name: captionTrack.displayName,
            },
          ],
        },
      }),
      mutating: true,
    });
    this.audit("subtitles_attached", {
      videoMediaId,
      targetCategory,
      subtitleMediaId: subtitleUpload.mediaId,
      languageCode: captionTrack.languageCode,
    });
    return {
      subtitleMediaId: subtitleUpload.mediaId,
      languageCode: captionTrack.languageCode,
      displayName: captionTrack.displayName,
      targetCategory,
    };
  }

  /**
   * Executes an integrity-bound main-process approval ticket minted by
   * `prepareApproval()`. Single-use: claims the ticket synchronously before
   * the first await, pins open descriptors (`O_NOFOLLOW`) and re-verifies file
   * size + SHA-256 on each descriptor, honors `XLocalAuthManager.getSessionPolicy()`
   * (`always_ask` vs opt-in `allow_autonomous`) with a single session-scoped
   * user-presence grant, and streams chunks directly to `https://upload.x.com`.
   */
  async uploadApprovedTicket(approvalId, { userApproved = false, onProgress, presenceReason } = {}) {
    if (!this.isEnabled()) {
      throw new XMediaError("x_media_disabled", "X media upload is disabled (feature flag off).");
    }
    this.pruneExpiredTickets();
    const ticket = this.pendingTickets.get(approvalId);
    if (!ticket) {
      throw new XMediaError(
        "x_media_approval_not_found",
        "Unknown or expired X media approval ticket; prepare approval again.",
      );
    }

    const policy =
      typeof this.xLocalAuth.getSessionPolicy === "function"
        ? this.xLocalAuth.getSessionPolicy()
        : { writeApprovalMode: "always_ask", requireUserPresence: false };

    if (policy.writeApprovalMode !== "allow_autonomous" && userApproved !== true) {
      throw new XMediaError(
        "x_media_approval_required",
        "Media upload requires explicit user approval on the approval card.",
      );
    }

    // Claim ticket atomically and register per-session AbortController BEFORE any await.
    this.removePendingTicket(approvalId);
    const controller = new AbortController();
    const session = {
      controller,
      userApproved: userApproved === true,
      presenceGrant: null,
    };
    this.activeControllers.add(controller);

    const openedHandles = new Map();
    const closers = [];

    try {
      // Open each file once with O_NOFOLLOW, verify size + SHA-256 on that
      // exact descriptor, and keep it pinned through the upload so no path
      // swap or symlink race can occur between verification and reading.
      for (const item of ticket.items) {
        if (controller.signal.aborted) {
          throw new XMediaError("x_auth_revoked", "Local X upload was aborted.");
        }
        const pinned = await openAndVerifyBoundPayload(item);
        closers.push(pinned.close);
        openedHandles.set(item, pinned.handle);
        if (item.captionTrack) {
          const pinnedCaption = await openAndVerifyBoundPayload(item.captionTrack);
          closers.push(pinnedCaption.close);
          openedHandles.set(item.captionTrack, pinnedCaption.handle);
        }
      }

      if (typeof this.xLocalAuth.beginMediaUploadPresenceSession === "function") {
        const defaultReason =
          ticket.items.length === 1
            ? `upload ${ticket.items[0].fileName} to X`
            : `upload ${ticket.items.length} media files to X`;
        try {
          session.presenceGrant = await this.xLocalAuth.beginMediaUploadPresenceSession({
            userApproved: session.userApproved,
            presenceReason: presenceReason || defaultReason,
          });
        } catch (err) {
          throw this.translateAuthError(err, controller.signal, {
            fallbackCode: "x_media_local_auth_error",
            fallbackMessage: "Local X authentication failed.",
          });
        }
      }

      const results = [];
      for (const item of ticket.items) {
        const uploaded = await this.uploadChunked(session, {
          bound: item,
          fileHandle: openedHandles.get(item) || null,
          mimeType: item.mimeType,
          fileName: item.fileName,
          mediaCategory: item.mediaCategory,
          onProgress,
          presenceReason: presenceReason || `upload ${item.fileName} to X`,
        });

        let altTextAttached = false;
        if (item.altText) {
          await this.attachAltText(session, uploaded.mediaId, item.altText);
          altTextAttached = true;
        }

        let subtitles = null;
        if (item.captionTrack) {
          subtitles = await this.attachSubtitles(session, {
            videoMediaId: uploaded.mediaId,
            videoMediaCategory: item.mediaCategory,
            captionTrack: item.captionTrack,
            captionFileHandle: openedHandles.get(item.captionTrack) || null,
          });
        }

        results.push({
          fileName: item.fileName,
          mimeType: item.mimeType,
          sizeBytes: item.sizeBytes,
          sha256: item.sha256,
          mediaCategory: item.mediaCategory,
          mediaId: uploaded.mediaId,
          mediaKey: uploaded.mediaKey,
          uploadMode: "chunked",
          altTextAttached,
          subtitles,
        });
      }

      return {
        mediaIds: results.map((r) => r.mediaId),
        items: results,
        warnings: ticket.warnings,
      };
    } finally {
      session.presenceGrant?.release?.();
      this.activeControllers.delete(controller);
      await Promise.allSettled(closers.map((close) => close()));
    }
  }
}

/**
 * Resolves a Ditto Video Studio cut's local MP4 + SRT files into an uploadable
 * local item (with confined `allowedRoots`) plus a cloud-safe approval-card
 * descriptor (zero raw filesystem paths).
 */
async function buildVideoStudioXMediaItem(
  videoService,
  { slug, repo, languageCode = "EN", displayName = "English" } = {},
) {
  const pair = await videoService.resolveXMediaPair({ slug, repo, languageCode, displayName });
  return {
    allowedRoots: [pair.workDir],
    localUploadItem: {
      filePath: pair.mp4Path,
      fileName: pair.descriptor.fileName,
      mimeType: pair.descriptor.mimeType,
      sizeBytes: pair.descriptor.sizeBytes,
      origin: "video_studio",
      videoSlug: pair.descriptor.videoSlug,
      mediaCategory: "tweet_video",
      durationSec: pair.descriptor.durationSec,
      captionTrack: pair.srtPath
        ? {
            filePath: pair.srtPath,
            fileName: pair.descriptor.captionTrack.fileName,
            mimeType: "text/srt",
            sizeBytes: pair.descriptor.captionTrack.sizeBytes,
            languageCode: pair.descriptor.captionTrack.languageCode,
            displayName: pair.descriptor.captionTrack.displayName,
            origin: "video_studio",
            videoSlug: pair.descriptor.videoSlug,
          }
        : null,
    },
    cloudDescriptor: pair.descriptor,
  };
}

module.exports = {
  ALLOWED_X_MEDIA_HOSTS,
  X_MEDIA_LIMITS,
  X_UPLOAD_ORIGIN,
  XMediaError,
  XMediaUploader,
  assertAllowedXMediaUrl,
  buildVideoStudioXMediaItem,
  classifyPostMediaError,
  formatBytes,
  inferMediaCategory,
  normalizeLanguageCode,
  normalizeSubtitleMime,
  scrubSecrets,
  subtitleTargetCategoryFor,
  validateXMediaSet,
};
