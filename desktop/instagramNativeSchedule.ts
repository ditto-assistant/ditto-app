/**
 * Instagram-held scheduling for Ditto Desktop (DITTO-3681).
 *
 * Gated by `instagram_native_schedule` (OFF by default, verified in the main
 * process). When on, a `schedule_post` first asks Instagram itself to hold the
 * post (`scheduled_publish_time` on the web configure endpoint), so it goes out
 * even while this computer is off. If Instagram cannot hold it, the post falls
 * back to the device-local scheduler in `instagramWriteService.ts`.
 *
 * The page scripts below run inside the signed-in instagram.com tab of Ditto
 * Desktop's local Chrome profile and use the page's own same-origin `fetch`, so
 * Chrome attaches the session cookies itself.
 *
 * Narrow exception to the "never read `document.cookie`" invariant in
 * `docs/instagram-local-desktop.md`: the upload and configure scripts read only
 * the `csrftoken` value, because Instagram rejects writes without a matching
 * `X-CSRFToken` header. The value is used as that header on the same request
 * and is never returned to Electron, logged, or stored. HttpOnly session
 * cookies (`sessionid`, `ds_user_id`, ...) are not readable from the page at
 * all. Results crossing back into Electron go through
 * `sanitizeNativeScheduleResult`, an allowlist of ids, sizes, a permalink and
 * a status code.
 */

export const INSTAGRAM_WEB_APP_ID = "936619743392459"
/** Instagram feed photos must be between 4:5 portrait and 1.91:1 landscape. */
export const INSTAGRAM_MIN_ASPECT = 4 / 5
export const INSTAGRAM_MAX_ASPECT = 1.91
/** Longest edge Ditto uploads; Instagram serves feed photos at most 1440 wide. */
export const INSTAGRAM_UPLOAD_MAX_EDGE = 1440
/** Instagram's web scheduler requires some lead time; keep a safe margin. */
export const INSTAGRAM_NATIVE_MIN_LEAD_MS = 20 * 60 * 1000

/** Raw base64 above this is refused in the page (8 MB image ≈ 10.7 MB). */
const MAX_BASE64_CHARS = 12_000_000

export type InstagramNativeUploadCode =
  | "uploaded"
  | "wrong_host"
  | "needs_sign_in"
  | "invalid_media"
  | "unsupported_aspect"
  | "upload_failed"

export type InstagramNativeConfigureCode =
  | "scheduled"
  | "published_immediately"
  | "schedule_unsupported"
  | "configure_failed"
  | "configure_uncertain"
  | "wrong_host"
  | "needs_sign_in"

export interface InstagramNativeUploadResult {
  readonly ok: boolean
  readonly code: InstagramNativeUploadCode
  readonly uploadId?: string
  readonly width?: number
  readonly height?: number
}

export interface InstagramNativeConfigureResult {
  readonly ok: boolean
  readonly code: InstagramNativeConfigureCode
  readonly mediaId?: string
  readonly postUrl?: string
}

export interface InstagramNativeUploadedPhoto {
  readonly uploadId: string
  readonly width: number
  readonly height: number
}

const UPLOAD_CODES = new Set<string>([
  "uploaded",
  "wrong_host",
  "needs_sign_in",
  "invalid_media",
  "unsupported_aspect",
  "upload_failed",
])

const CONFIGURE_CODES = new Set<string>([
  "scheduled",
  "published_immediately",
  "schedule_unsupported",
  "configure_failed",
  "configure_uncertain",
  "wrong_host",
  "needs_sign_in",
])

/**
 * Shared page helpers. `dittoCsrf` returns only the csrftoken value and is the
 * single place the page reads `document.cookie`.
 */
const PAGE_HELPERS = `
const dittoHostOk = () => location.hostname === "www.instagram.com" || location.hostname === "instagram.com";
const dittoCsrf = () => {
  const raw = typeof document.cookie === "string" ? document.cookie : "";
  for (const part of raw.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    if (part.slice(0, eq).trim() !== "csrftoken") continue;
    const value = part.slice(eq + 1).trim();
    return /^[A-Za-z0-9_-]{8,128}$/.test(value) ? value : "";
  }
  return "";
};
const dittoHeaders = (csrf) => ({
  "X-CSRFToken": csrf,
  "X-IG-App-ID": ${JSON.stringify(INSTAGRAM_WEB_APP_ID)},
  "X-Requested-With": "XMLHttpRequest",
  "X-Instagram-AJAX": "1",
});
`

/**
 * Builds a page expression that converts one image to JPEG inside the page
 * (Instagram's web uploader only accepts JPEG), checks the feed aspect ratio,
 * and uploads it with Instagram's resumable photo endpoint. Returns an upload
 * id and the uploaded dimensions. Nothing is published by this step.
 */
export function buildNativeUploadExpression(input: {
  readonly base64: string
  readonly mimeType: "image/jpeg" | "image/png" | "image/webp"
  readonly isSidecar: boolean
}): string {
  if (
    typeof input.base64 !== "string" ||
    input.base64.length === 0 ||
    input.base64.length > MAX_BASE64_CHARS ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(input.base64)
  ) {
    throw new Error("Invalid Instagram upload payload.")
  }
  const payload = JSON.stringify({
    base64: input.base64,
    mimeType: input.mimeType,
    isSidecar: input.isSidecar === true,
  })
  return `(async () => {
${PAGE_HELPERS}
const input = ${payload};
if (!dittoHostOk()) return { ok: false, code: "wrong_host" };
const csrf = dittoCsrf();
if (!csrf) return { ok: false, code: "needs_sign_in" };
let bitmap;
try {
  const bin = atob(input.base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  bitmap = await createImageBitmap(new Blob([bytes], { type: input.mimeType }));
} catch (e) {
  return { ok: false, code: "invalid_media" };
}
const ratio = bitmap.width / bitmap.height;
if (!(ratio >= ${INSTAGRAM_MIN_ASPECT} - 0.01 && ratio <= ${INSTAGRAM_MAX_ASPECT} + 0.01)) {
  return { ok: false, code: "unsupported_aspect" };
}
const scale = Math.min(1, ${INSTAGRAM_UPLOAD_MAX_EDGE} / Math.max(bitmap.width, bitmap.height));
const width = Math.max(1, Math.round(bitmap.width * scale));
const height = Math.max(1, Math.round(bitmap.height * scale));
let jpeg;
try {
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);
  jpeg = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.92 });
} catch (e) {
  return { ok: false, code: "invalid_media" };
}
const uploadId = String(Date.now()) + String(Math.floor(Math.random() * 1000)).padStart(3, "0");
const entity = "fb_uploader_" + uploadId;
const params = { media_type: 1, upload_id: uploadId, upload_media_height: height, upload_media_width: width };
if (input.isSidecar) params.is_sidecar = "1";
let res;
try {
  res = await fetch("/rupload_igphoto/" + entity, {
    method: "POST",
    credentials: "include",
    headers: Object.assign(dittoHeaders(csrf), {
      "X-Instagram-Rupload-Params": JSON.stringify(params),
      "X-Entity-Name": entity,
      "X-Entity-Length": String(jpeg.size),
      "X-Entity-Type": "image/jpeg",
      "Offset": "0",
      "Content-Type": "image/jpeg",
    }),
    body: jpeg,
  });
} catch (e) {
  return { ok: false, code: "upload_failed" };
}
if (res.status === 401 || res.status === 403) return { ok: false, code: "needs_sign_in" };
if (!res.ok) return { ok: false, code: "upload_failed" };
return { ok: true, code: "uploaded", uploadId: uploadId, width: width, height: height };
})()`
}

/**
 * Builds a page expression that asks Instagram to create the post from earlier
 * uploads with `scheduled_publish_time`. This is the only step that can create
 * anything on Instagram, so its classification is deliberately strict:
 *
 * - `scheduled`: Instagram accepted and returned media that is not yet live.
 * - `published_immediately`: Instagram accepted but the media is already live
 *   (it ignored the schedule). Never retried.
 * - `schedule_unsupported` / `configure_failed`: Instagram answered a 4xx with
 *   a readable `status: "fail"` body, so nothing was created.
 * - `configure_uncertain`: anything else (network error, 5xx, unreadable
 *   body). The post may exist; callers must not retry or fall back.
 */
export function buildNativeConfigureExpression(input: {
  readonly caption: string
  readonly uploads: readonly InstagramNativeUploadedPhoto[]
  readonly scheduledPublishTimeSec: number
}): string {
  if (
    !Array.isArray(input.uploads) ||
    input.uploads.length < 1 ||
    input.uploads.length > 10 ||
    input.uploads.some(
      (u) =>
        !/^[0-9]{6,32}$/.test(u.uploadId) ||
        !Number.isInteger(u.width) ||
        !Number.isInteger(u.height)
    ) ||
    !Number.isInteger(input.scheduledPublishTimeSec) ||
    input.scheduledPublishTimeSec <= 0
  ) {
    throw new Error("Invalid Instagram configure payload.")
  }
  const payload = JSON.stringify({
    caption: input.caption,
    uploads: input.uploads.map((u) => ({
      uploadId: u.uploadId,
      width: u.width,
      height: u.height,
    })),
    scheduledPublishTimeSec: input.scheduledPublishTimeSec,
  })
  return `(async () => {
${PAGE_HELPERS}
const input = ${payload};
if (!dittoHostOk()) return { ok: false, code: "wrong_host" };
const csrf = dittoCsrf();
if (!csrf) return { ok: false, code: "needs_sign_in" };
const sidecar = input.uploads.length > 1;
const body = new URLSearchParams();
body.set("caption", input.caption);
body.set("source_type", "library");
body.set("disable_comments", "0");
body.set("like_and_view_counts_disabled", "0");
body.set("scheduled_publish_time", String(input.scheduledPublishTimeSec));
if (sidecar) {
  body.set("client_sidecar_id", input.uploads[0].uploadId);
  body.set("children_metadata", JSON.stringify(input.uploads.map((u) => ({
    upload_id: u.uploadId,
    source_type: "library",
  }))));
} else {
  body.set("upload_id", input.uploads[0].uploadId);
}
let res;
try {
  res = await fetch(sidecar ? "/api/v1/media/configure_sidecar/" : "/api/v1/media/configure/", {
    method: "POST",
    credentials: "include",
    headers: Object.assign(dittoHeaders(csrf), {
      "Content-Type": "application/x-www-form-urlencoded",
    }),
    body: body.toString(),
  });
} catch (e) {
  return { ok: false, code: "configure_uncertain" };
}
let json = null;
try { json = await res.json(); } catch (e) { json = null; }
if (!json || typeof json !== "object") return { ok: false, code: "configure_uncertain" };
const media = json.media && typeof json.media === "object" ? json.media : null;
const message = typeof json.message === "string" ? json.message.toLowerCase() : "";
if (res.ok && json.status === "ok" && media) {
  const code = typeof media.code === "string" && /^[A-Za-z0-9_-]{4,64}$/.test(media.code) ? media.code : "";
  const rawId = media.pk != null ? media.pk : media.id;
  const mediaId = typeof rawId === "number" || typeof rawId === "string" ? String(rawId).split("_")[0] : "";
  const takenAt = typeof media.taken_at === "number" ? media.taken_at : 0;
  const nowSec = Math.floor(Date.now() / 1000);
  const live = takenAt > 0 && takenAt < input.scheduledPublishTimeSec - 300 && Math.abs(takenAt - nowSec) < 900;
  return {
    ok: true,
    code: live ? "published_immediately" : "scheduled",
    mediaId: /^[0-9]{1,32}$/.test(mediaId) ? mediaId : "",
    postUrl: code ? "https://www.instagram.com/p/" + code + "/" : "",
  };
}
if (res.status >= 400 && res.status < 500 && json.status === "fail") {
  if (res.status === 401 || res.status === 403 || message.indexOf("login") !== -1) {
    return { ok: false, code: "needs_sign_in" };
  }
  return { ok: false, code: message.indexOf("schedul") !== -1 ? "schedule_unsupported" : "configure_failed" };
}
return { ok: false, code: "configure_uncertain" };
})()`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

/** Allowlist sanitizer for the upload page script's return value. */
export function sanitizeNativeUploadResult(
  raw: unknown
): InstagramNativeUploadResult {
  if (!isRecord(raw)) return { ok: false, code: "upload_failed" }
  const code =
    typeof raw.code === "string" && UPLOAD_CODES.has(raw.code)
      ? (raw.code as InstagramNativeUploadCode)
      : "upload_failed"
  if (raw.ok !== true || code !== "uploaded") {
    return { ok: false, code: code === "uploaded" ? "upload_failed" : code }
  }
  const uploadId =
    typeof raw.uploadId === "string" && /^[0-9]{6,32}$/.test(raw.uploadId)
      ? raw.uploadId
      : ""
  const width = typeof raw.width === "number" ? raw.width : 0
  const height = typeof raw.height === "number" ? raw.height : 0
  if (
    !uploadId ||
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return { ok: false, code: "upload_failed" }
  }
  return { ok: true, code, uploadId, width, height }
}

/**
 * Allowlist sanitizer for the configure page script's return value. Anything
 * unrecognised is treated as uncertain, never as a definitive failure.
 */
export function sanitizeNativeConfigureResult(
  raw: unknown
): InstagramNativeConfigureResult {
  if (!isRecord(raw)) return { ok: false, code: "configure_uncertain" }
  const code =
    typeof raw.code === "string" && CONFIGURE_CODES.has(raw.code)
      ? (raw.code as InstagramNativeConfigureCode)
      : "configure_uncertain"
  const success = code === "scheduled" || code === "published_immediately"
  if (success !== (raw.ok === true)) {
    return { ok: false, code: "configure_uncertain" }
  }
  const mediaId =
    typeof raw.mediaId === "string" && /^[0-9]{1,32}$/.test(raw.mediaId)
      ? raw.mediaId
      : undefined
  const postUrl =
    typeof raw.postUrl === "string" &&
    /^https:\/\/www\.instagram\.com\/p\/[A-Za-z0-9_-]{4,64}\/$/.test(
      raw.postUrl
    )
      ? raw.postUrl
      : undefined
  return {
    ok: success,
    code,
    ...(mediaId ? { mediaId } : {}),
    ...(postUrl ? { postUrl } : {}),
  }
}
