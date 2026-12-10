/**
 * Device-local Instagram publish protocol for Ditto Desktop.
 *
 * The signed-in session stays inside the Ditto-owned Chrome profile
 * (`BrowserRuntime` user-data-dir). This module builds a page script that
 * uses the browser's own `fetch(..., { credentials: "include" })` so Chrome
 * attaches cookies. The script's return value is a sanitized receipt.
 * Cookies, CSRF tokens, passwords, and session ids are never returned,
 * logged, or written outside the profile.
 */

export const INSTAGRAM_CAPTION_MAX = 2200
export const INSTAGRAM_MIN_IMAGES = 1
export const INSTAGRAM_MAX_IMAGES = 10
export const INSTAGRAM_MAX_IMAGE_BYTES = 8 * 1024 * 1024
export const INSTAGRAM_SCHEDULE_MIN_LEAD_MS = 10 * 60 * 1000
export const INSTAGRAM_SCHEDULE_MAX_LEAD_MS = 75 * 24 * 60 * 60 * 1000
export const INSTAGRAM_WEB_APP_ID = "936619743392459"
export const INSTAGRAM_HOME_URL = "https://www.instagram.com/"

export const INSTAGRAM_PAGE_HOSTS = [
  "www.instagram.com",
  "instagram.com",
] as const

const FORBIDDEN_RESULT_KEYS = new Set([
  "cookie",
  "cookies",
  "csrftoken",
  "csrf",
  "x-csrftoken",
  "sessionid",
  "session_id",
  "ds_user_id",
  "authorization",
  "password",
  "passwd",
  "token",
  "access_token",
  "set-cookie",
  "setcookie",
  "email",
  "phone",
])

export type InstagramPageOp = "status" | "publish"

export interface InstagramImagePayload {
  readonly name: string
  readonly mimeType: "image/jpeg" | "image/png" | "image/webp"
  readonly base64: string
  readonly width?: number
  readonly height?: number
}

export interface InstagramPublishPayload {
  readonly caption: string
  readonly images: readonly InstagramImagePayload[]
  readonly scheduledPublishTime?: number
  readonly reuseUploadIds?: readonly string[]
}

export interface InstagramPageResult {
  readonly ok: boolean
  readonly code: string
  readonly signedIn?: boolean
  readonly username?: string
  readonly mediaId?: string
  readonly permalink?: string
  readonly scheduled?: boolean
  readonly uploadIds?: readonly string[]
}

/**
 * Runs inside the Instagram tab. `env.cookieHeader` is read only to attach
 * Instagram's CSRF header on the same page request. It is never returned.
 */
export const INSTAGRAM_PAGE_RUNTIME = `
function dittoReadCsrf(cookieHeader) {
  if (typeof cookieHeader !== "string" || cookieHeader.length > 8192) return "";
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    if (trimmed.slice(0, eq) !== "csrftoken") continue;
    try {
      return decodeURIComponent(trimmed.slice(eq + 1));
    } catch {
      return "";
    }
  }
  return "";
}

function dittoSafeMediaCode(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,32}$/.test(value) ? value : "";
}

function dittoSafeId(value) {
  if (typeof value === "number" && Number.isFinite(value)) return String(Math.trunc(value));
  if (typeof value === "string" && /^[0-9]{1,24}$/.test(value)) return value;
  return "";
}

function dittoUploadId(index) {
  var n = 0;
  try {
    if (typeof crypto !== "undefined" && crypto.getRandomValues) {
      var buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      n = buf[0];
    } else {
      n = Math.floor(Math.random() * 4294967296);
    }
  } catch (e) {
    n = Math.floor(Math.random() * 4294967296);
  }
  return String(Date.now()) + String(index) + String(n);
}

function dittoDecodeBase64(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > 12000000) return null;
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

async function dittoInstagramCall(op, payload, env) {
  const hostname = typeof env.hostname === "string" ? env.hostname : "";
  const allowed = Array.isArray(env.allowedHosts) ? env.allowedHosts : [];
  if (!allowed.includes(hostname)) return { ok: false, code: "wrong_host" };
  const csrf = dittoReadCsrf(env.cookieHeader);
  const headers = {
    "X-IG-App-ID": ${JSON.stringify(INSTAGRAM_WEB_APP_ID)},
    "X-Requested-With": "XMLHttpRequest",
  };
  if (op === "status") {
    if (!csrf) return { ok: true, signedIn: false, code: "needs_sign_in" };
    const res = await env.fetch("/api/v1/accounts/current_user/?edit=true", {
      credentials: "include",
      headers: Object.assign({}, headers, { "X-CSRFToken": csrf }),
    });
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        return { ok: true, signedIn: false, code: "needs_sign_in" };
      }
      return { ok: false, code: "status_unavailable" };
    }
    let json = {};
    try { json = await res.json(); } catch { json = {}; }
    const rawName = json && json.user && typeof json.user.username === "string" ? json.user.username : "";
    const username = rawName.replace(/[^A-Za-z0-9._]/g, "").slice(0, 30);
    return {
      ok: true,
      signedIn: username.length > 0,
      username: username,
      code: username ? "signed_in" : "needs_sign_in",
    };
  }
  if (op !== "publish") return { ok: false, code: "unknown_op" };
  if (!csrf) return { ok: false, code: "needs_sign_in" };
  const images = payload && Array.isArray(payload.images) ? payload.images : [];
  const reuse = payload && Array.isArray(payload.reuseUploadIds)
    ? payload.reuseUploadIds.filter((id) => /^[0-9]{1,32}$/.test(String(id))).map(String)
    : [];
  if (reuse.length < 1 && (images.length < 1 || images.length > 10)) {
    return { ok: false, code: "invalid_media" };
  }
  const caption = typeof payload.caption === "string" ? payload.caption : "";
  const uploads = [];
  if (reuse.length > 0) {
    for (const id of reuse) uploads.push(String(id));
  }
  for (let i = 0; reuse.length === 0 && i < images.length; i++) {
    const image = images[i] || {};
    const bytes = dittoDecodeBase64(image.base64);
    if (!bytes) return { ok: false, code: "invalid_media" };
    const uploadId = dittoUploadId(i);
    const name = "ditto_" + uploadId + ".jpg";
    const params = {
      media_type: 1,
      upload_id: uploadId,
      upload_media_height: image.height || 1080,
      upload_media_width: image.width || 1080,
    };
    if (images.length > 1) params.is_sidecar = "1";
    const res = await env.fetch("https://i.instagram.com/rupload_igphoto/" + name, {
      method: "POST",
      credentials: "include",
      headers: {
        "X-CSRFToken": csrf,
        "X-Instagram-Rupload-Params": JSON.stringify(params),
        "X-Entity-Name": name,
        "X-Entity-Length": String(bytes.byteLength),
        "Offset": "0",
        "X-IG-App-ID": ${JSON.stringify(INSTAGRAM_WEB_APP_ID)},
        "Content-Type": "application/octet-stream",
      },
      body: bytes,
    });
    if (!res.ok) return { ok: false, code: "upload_failed" };
    uploads.push(uploadId);
  }
  const sidecar = uploads.length > 1;
  const body = new URLSearchParams();
  body.set("caption", caption);
  body.set("upload_id", uploads[0]);
  body.set("source_type", "4");
  if (sidecar) {
    body.set("client_sidecar_id", uploads[0]);
    body.set("children_metadata", JSON.stringify(uploads.map((id) => ({ upload_id: id }))));
  }
  if (payload.scheduledPublishTime) {
    body.set("scheduled_publish_time", String(payload.scheduledPublishTime));
  }
  const configurePath = sidecar ? "/api/v1/media/configure_sidecar/" : "/api/v1/media/configure/";
  const conf = await env.fetch("https://www.instagram.com" + configurePath, {
    method: "POST",
    credentials: "include",
    headers: Object.assign({
      "Content-Type": "application/x-www-form-urlencoded",
      "X-CSRFToken": csrf,
    }, headers),
    body: body.toString(),
  });
  let parsed = false;
  let json = {};
  try {
    json = await conf.json();
    parsed = true;
  } catch { parsed = false; }
  if (!parsed) return { ok: false, code: "configure_uncertain" };
  const media = json && json.media ? json.media : {};
  const mediaCode = dittoSafeMediaCode(media.code);
  const mediaId = dittoSafeId(media.pk || media.id);
  const message = typeof json.message === "string" ? json.message.toLowerCase() : "";
  if (conf.ok && json.status === "ok" && (mediaId || mediaCode)) {
    return {
      ok: true,
      code: payload.scheduledPublishTime ? "scheduled" : "posted",
      mediaId: mediaId,
      permalink: mediaCode ? "https://www.instagram.com/p/" + mediaCode + "/" : "",
      scheduled: Boolean(payload.scheduledPublishTime),
    };
  }
  if (message.indexOf("schedule") !== -1) {
    return { ok: false, code: "schedule_unavailable", uploadIds: uploads };
  }
  if (!conf.ok && (json.status === "fail" || message)) {
    return { ok: false, code: "configure_failed", uploadIds: uploads };
  }
  return { ok: false, code: "configure_uncertain" };
}
`

export interface InstagramPageEnv {
  readonly fetch: typeof fetch
  readonly cookieHeader: string
  readonly hostname: string
  readonly allowedHosts: readonly string[]
}

export async function runInstagramPageCall(
  op: InstagramPageOp,
  payload: InstagramPublishPayload | Record<string, never>,
  env: InstagramPageEnv
): Promise<unknown> {
  const AsyncFunction = Object.getPrototypeOf(async function () {})
    .constructor as new (
    ...args: string[]
  ) => (op: string, payload: unknown, env: InstagramPageEnv) => Promise<unknown>
  const fn = new AsyncFunction(
    "op",
    "payload",
    "env",
    `${INSTAGRAM_PAGE_RUNTIME}\nreturn dittoInstagramCall(op, payload, env);`
  )
  return fn(op, payload, env)
}

export function assertNoSecretFields(value: unknown, path = "payload"): void {
  if (!value || typeof value !== "object") return
  if (Array.isArray(value)) {
    for (const item of value) assertNoSecretFields(item, path)
    return
  }
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_RESULT_KEYS.has(key.toLowerCase())) {
      throw new Error(`secret field refused at ${path}.${key}`)
    }
    assertNoSecretFields(child, `${path}.${key}`)
  }
}

export function sanitizeInstagramResult(value: unknown): InstagramPageResult {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, code: "invalid_response" }
  }
  const record = value as Record<string, unknown>
  for (const key of Object.keys(record)) {
    if (FORBIDDEN_RESULT_KEYS.has(key.toLowerCase())) {
      return { ok: false, code: "unsafe_response" }
    }
  }
  const code = typeof record.code === "string" ? record.code.slice(0, 64) : ""
  if (!/^[a-z0-9_]+$/.test(code)) return { ok: false, code: "invalid_response" }
  const username =
    typeof record.username === "string"
      ? record.username.replace(/[^A-Za-z0-9._]/g, "").slice(0, 30)
      : undefined
  const mediaId =
    typeof record.mediaId === "string" && /^[0-9]{1,24}$/.test(record.mediaId)
      ? record.mediaId
      : undefined
  const permalink =
    typeof record.permalink === "string" &&
    /^https:\/\/www\.instagram\.com\/p\/[A-Za-z0-9_-]{1,32}\/$/.test(
      record.permalink
    )
      ? record.permalink
      : undefined
  const uploadIds = numericIds(record.uploadIds)
  return {
    ok: record.ok === true,
    code,
    ...(typeof record.signedIn === "boolean"
      ? { signedIn: record.signedIn }
      : {}),
    ...(username ? { username } : {}),
    ...(mediaId ? { mediaId } : {}),
    ...(permalink ? { permalink } : {}),
    ...(record.scheduled === true ? { scheduled: true } : {}),
    ...(uploadIds.length > 0 ? { uploadIds } : {}),
  }
}

function numericIds(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter(
    (item): item is string =>
      typeof item === "string" && /^[0-9]{1,32}$/.test(item)
  )
}

export function buildInstagramExpression(
  op: InstagramPageOp,
  payload: InstagramPublishPayload | Record<string, never>
): string {
  assertNoSecretFields(payload)
  const json = JSON.stringify(payload)
  return `(async () => {
${INSTAGRAM_PAGE_RUNTIME}
return dittoInstagramCall(${JSON.stringify(op)}, ${json}, {
  fetch: (...args) => fetch(...args),
  cookieHeader: document.cookie,
  hostname: location.hostname,
  allowedHosts: ${JSON.stringify([...INSTAGRAM_PAGE_HOSTS])},
});
})()`
}

export function validateCaption(caption: string): string {
  const text = caption.normalize("NFC")
  if ([...text].length > INSTAGRAM_CAPTION_MAX) {
    throw new Error("caption_too_long")
  }
  return text
}

export function validateScheduleAt(
  scheduleAt: string | undefined,
  nowMs: number
): number | undefined {
  if (!scheduleAt) return undefined
  const parsed = Date.parse(scheduleAt)
  if (!Number.isFinite(parsed)) throw new Error("invalid_schedule")
  const lead = parsed - nowMs
  if (lead < INSTAGRAM_SCHEDULE_MIN_LEAD_MS)
    throw new Error("schedule_too_soon")
  if (lead > INSTAGRAM_SCHEDULE_MAX_LEAD_MS) throw new Error("schedule_too_far")
  return Math.floor(parsed / 1000)
}

export function classifyImage(
  bytes: Uint8Array
): InstagramImagePayload["mimeType"] | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "image/png"
  }
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return "image/jpeg"
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp"
  }
  return null
}

export type InstagramScheduleStatus =
  | "pending"
  | "scheduled_on_instagram"
  | "posted"
  | "failed"
  | "cancelled"

export interface InstagramScheduleJob {
  readonly id: string
  readonly proposalId: string
  readonly caption: string
  readonly imagePaths: readonly string[]
  readonly publishAt: string
  readonly status: InstagramScheduleStatus
  readonly mediaId?: string
  readonly permalink?: string
  readonly errorCode?: string
  readonly uploadIds?: readonly string[]
}

export interface InstagramScheduleFile {
  readonly jobs: readonly InstagramScheduleJob[]
}

export function emptyScheduleFile(): InstagramScheduleFile {
  return { jobs: [] }
}

export function upsertScheduleJob(
  file: InstagramScheduleFile,
  job: InstagramScheduleJob
): InstagramScheduleFile {
  const jobs = file.jobs.filter(
    (row) => row.id !== job.id && row.proposalId !== job.proposalId
  )
  const next = [...jobs, job]
  const active = next.filter(
    (row) => row.status === "pending" || row.status === "scheduled_on_instagram"
  )
  const terminal = next.filter(
    (row) => row.status !== "pending" && row.status !== "scheduled_on_instagram"
  )
  const terminalLimit = Math.max(1, 200 - active.length)
  const kept = new Set([
    ...active,
    ...terminal.slice(Math.max(0, terminal.length - terminalLimit)),
  ])
  return { jobs: next.filter((row) => kept.has(row)) }
}

export function publicScheduleView(job: InstagramScheduleJob) {
  return {
    id: job.id,
    proposalId: job.proposalId,
    publishAt: job.publishAt,
    status: job.status,
    imageCount: job.imagePaths.length,
    ...(job.permalink ? { permalink: job.permalink } : {}),
    ...(job.errorCode ? { errorCode: job.errorCode } : {}),
  }
}
