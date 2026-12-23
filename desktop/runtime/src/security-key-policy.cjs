"use strict"

const crypto = require("node:crypto")
const net = require("node:net")

const MAX_CREDENTIALS_LIST = 64
const MIN_CHALLENGE_BYTES = 16
const MAX_CHALLENGE_BYTES = 256
const MAX_TIMEOUT_MS = 120_000
const DEFAULT_TIMEOUT_MS = 90_000

function platformName(platform = process.platform) {
  if (platform === "darwin") return "macOS"
  if (platform === "win32") return "Windows"
  if (platform === "linux") return "Linux"
  return String(platform || "unknown")
}

// Matches Grok Bot's platform support: enabled on macOS and Windows, not yet
// supported on Linux.
function isPlatformSupported(platform = process.platform) {
  return platform === "darwin" || platform === "win32"
}

function decodeBase64URL(value) {
  if (typeof value !== "string") return null
  const trimmed = value.trim().replace(/=+$/, "")
  if (!trimmed || trimmed.length % 4 === 1 || !/^[A-Za-z0-9_-]+$/.test(trimmed))
    return null
  try {
    return Buffer.from(trimmed, "base64url")
  } catch {
    return null
  }
}

function encodeBase64URL(buf) {
  return Buffer.from(buf).toString("base64url")
}

// Common multi-label public and shared-hosting suffixes that must never be
// accepted as a bare rpId on Desktop. (Ditto Backend also validates rpId
// against the full Mozilla Public Suffix List before relaying to Desktop.)
const MULTI_LABEL_PUBLIC_SUFFIXES = new Set([
  "co.uk",
  "org.uk",
  "ac.uk",
  "gov.uk",
  "com.au",
  "net.au",
  "org.au",
  "co.jp",
  "ne.jp",
  "or.jp",
  "co.nz",
  "com.br",
  "com.mx",
  "com.cn",
  "com.tw",
  "co.kr",
  "co.in",
  "com.sg",
  "com.hk",
  "co.za",
  "co.il",
  "github.io",
  "gitlab.io",
  "bitbucket.io",
  "web.app",
  "firebaseapp.com",
  "pages.dev",
  "workers.dev",
  "appspot.com",
  "run.app",
  "googleusercontent.com",
  "cloudfront.net",
  "amazonaws.com",
  "s3.amazonaws.com",
  "azurewebsites.net",
  "herokuapp.com",
  "vercel.app",
  "netlify.app",
  "onrender.com",
  "fly.dev",
  "railway.app",
  "up.railway.app",
  "replit.dev",
  "replit.app",
  "glitch.me",
  "surge.sh",
  "deno.dev",
  "supabase.co",
  "ngrok.io",
  "ngrok-free.app",
  "trycloudflare.com",
  "myshopify.com",
  "wixsite.com",
  "webflow.io",
  "notion.site",
  "carrd.co",
  "blogspot.com",
  "wordpress.com",
  "tumblr.com",
])

const VALID_USER_VERIFICATION = new Set(["required", "preferred", "discouraged"])
const VALID_ATTESTATION = new Set(["none", "indirect", "direct", "enterprise"])
const VALID_RESIDENT_KEY = new Set(["required", "preferred", "discouraged"])

function validateOriginAndRpId(rawOrigin, rawRpId) {
  if (typeof rawOrigin !== "string" || !rawOrigin.trim()) {
    return { ok: false, error: "WebAuthn origin is required." }
  }
  let url
  try {
    url = new URL(rawOrigin.trim())
  } catch {
    return { ok: false, error: "Malformed WebAuthn origin." }
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    (url.pathname && url.pathname !== "/") ||
    url.search ||
    url.hash
  ) {
    return { ok: false, error: "WebAuthn passthrough requires a clean https origin." }
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, "")
  if (
    !host ||
    host.length > 253 ||
    net.isIP(host) !== 0 ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".home.arpa")
  ) {
    return { ok: false, error: "WebAuthn origin must be a public DNS hostname." }
  }
  const canonicalOrigin = `https://${url.host.toLowerCase()}`
  const rpId = (typeof rawRpId === "string" ? rawRpId : "")
    .trim()
    .toLowerCase()
    .replace(/\.$/, "") || host

  if (rpId.length > 253 || net.isIP(rpId) !== 0 || !rpId.includes(".")) {
    return { ok: false, error: "Invalid WebAuthn relying party ID." }
  }
  if (MULTI_LABEL_PUBLIC_SUFFIXES.has(rpId)) {
    return { ok: false, error: "WebAuthn relying party ID cannot be a public suffix." }
  }
  if (rpId !== host && !host.endsWith(`.${rpId}`)) {
    return { ok: false, error: "WebAuthn relying party ID does not match site origin." }
  }
  return { ok: true, origin: canonicalOrigin, rpId }
}

function validateDescriptors(list) {
  if (list === undefined || list === null) return { ok: true, value: [] }
  if (!Array.isArray(list) || list.length > MAX_CREDENTIALS_LIST) {
    return { ok: false, error: "Invalid WebAuthn credential descriptor list." }
  }
  const out = []
  for (const item of list) {
    if (!item || typeof item !== "object") {
      return { ok: false, error: "Malformed WebAuthn credential descriptor." }
    }
    if (item.type && item.type !== "public-key") {
      return { ok: false, error: "Unsupported WebAuthn credential type." }
    }
    const idBuf = decodeBase64URL(item.id)
    if (!idBuf || idBuf.length === 0 || idBuf.length > 1024) {
      return { ok: false, error: "Invalid WebAuthn credential ID." }
    }
    out.push({
      type: "public-key",
      id: encodeBase64URL(idBuf),
      ...(Array.isArray(item.transports)
        ? { transports: item.transports.filter((t) => typeof t === "string").slice(0, 8) }
        : {}),
    })
  }
  return { ok: true, value: out }
}

function validateWebAuthnRequest(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Malformed WebAuthn request." }
  }
  const requestId = typeof raw.requestId === "string" ? raw.requestId.trim() : ""
  if (!requestId || requestId.length > 128) {
    return { ok: false, error: "Missing WebAuthn requestId." }
  }
  const operation = raw.operation === "get" || raw.operation === "create" ? raw.operation : ""
  if (!operation) {
    return { ok: false, error: "Unsupported WebAuthn operation." }
  }
  const origCheck = validateOriginAndRpId(raw.origin, raw.rpId)
  if (!origCheck.ok) return origCheck

  let topOrigin = origCheck.origin
  let crossOrigin = false
  if (typeof raw.topOrigin === "string" && raw.topOrigin.trim()) {
    const topCheck = validateOriginAndRpId(raw.topOrigin, "")
    if (!topCheck.ok) {
      return { ok: false, error: "Invalid WebAuthn top-level origin." }
    }
    topOrigin = topCheck.origin
    crossOrigin = topOrigin !== origCheck.origin
  }

  const chalBuf = decodeBase64URL(raw.challenge)
  if (!chalBuf || chalBuf.length < MIN_CHALLENGE_BYTES || chalBuf.length > MAX_CHALLENGE_BYTES) {
    return { ok: false, error: "Invalid WebAuthn challenge." }
  }

  const allowRes = validateDescriptors(raw.allowCredentials)
  if (!allowRes.ok) return allowRes
  const exclRes = validateDescriptors(raw.excludeCredentials)
  if (!exclRes.ok) return exclRes

  let user
  if (operation === "create") {
    if (!raw.user || typeof raw.user !== "object") {
      return { ok: false, error: "WebAuthn registration requires user info." }
    }
    const uidBuf = decodeBase64URL(raw.user.id)
    const uname = typeof raw.user.name === "string" ? raw.user.name.trim().slice(0, 256) : ""
    if (!uidBuf || uidBuf.length === 0 || uidBuf.length > 64 || !uname) {
      return { ok: false, error: "Invalid WebAuthn registration user entity." }
    }
    user = {
      id: encodeBase64URL(uidBuf),
      name: uname,
      displayName:
        typeof raw.user.displayName === "string" && raw.user.displayName.trim()
          ? raw.user.displayName.trim().slice(0, 256)
          : uname,
    }
  }

  const timeoutMs =
    typeof raw.timeoutMs === "number" && Number.isFinite(raw.timeoutMs)
      ? Math.max(5_000, Math.min(Math.floor(raw.timeoutMs), MAX_TIMEOUT_MS))
      : DEFAULT_TIMEOUT_MS

  const pubKeyCredParams = Array.isArray(raw.pubKeyCredParams)
    ? raw.pubKeyCredParams
        .slice(0, 32)
        .filter((p) => p && typeof p.alg === "number" && Number.isInteger(p.alg))
        .map((p) => ({ type: "public-key", alg: p.alg }))
    : [
        { type: "public-key", alg: -7 },
        { type: "public-key", alg: -8 },
        { type: "public-key", alg: -257 },
      ]

  let userVerification = "preferred"
  if (raw.userVerification !== undefined && raw.userVerification !== null && raw.userVerification !== "") {
    if (typeof raw.userVerification !== "string" || !VALID_USER_VERIFICATION.has(raw.userVerification)) {
      return { ok: false, error: "Invalid WebAuthn userVerification policy." }
    }
    userVerification = raw.userVerification
  }

  let attestation = "none"
  if (raw.attestation !== undefined && raw.attestation !== null && raw.attestation !== "") {
    if (typeof raw.attestation !== "string" || !VALID_ATTESTATION.has(raw.attestation)) {
      return { ok: false, error: "Invalid WebAuthn attestation preference." }
    }
    attestation = raw.attestation
  }

  let authenticatorSelection
  if (raw.authenticatorSelection !== undefined && raw.authenticatorSelection !== null) {
    if (typeof raw.authenticatorSelection !== "object" || Array.isArray(raw.authenticatorSelection)) {
      return { ok: false, error: "Invalid WebAuthn authenticatorSelection." }
    }
    let selResidentKey
    if (
      raw.authenticatorSelection.residentKey !== undefined &&
      raw.authenticatorSelection.residentKey !== null &&
      raw.authenticatorSelection.residentKey !== ""
    ) {
      if (
        typeof raw.authenticatorSelection.residentKey !== "string" ||
        !VALID_RESIDENT_KEY.has(raw.authenticatorSelection.residentKey)
      ) {
        return { ok: false, error: "Invalid WebAuthn residentKey policy." }
      }
      selResidentKey = raw.authenticatorSelection.residentKey
    }
    let selUV
    if (
      raw.authenticatorSelection.userVerification !== undefined &&
      raw.authenticatorSelection.userVerification !== null &&
      raw.authenticatorSelection.userVerification !== ""
    ) {
      if (
        typeof raw.authenticatorSelection.userVerification !== "string" ||
        !VALID_USER_VERIFICATION.has(raw.authenticatorSelection.userVerification)
      ) {
        return { ok: false, error: "Invalid WebAuthn authenticatorSelection userVerification." }
      }
      selUV = raw.authenticatorSelection.userVerification
    }
    authenticatorSelection = {
      ...(raw.authenticatorSelection.authenticatorAttachment === "platform" ? { authenticatorAttachment: "platform" } : {}),
      residentKey: selResidentKey,
      requireResidentKey: Boolean(raw.authenticatorSelection.requireResidentKey),
      userVerification: selUV,
    }
  }

  return {
    ok: true,
    value: {
      requestId,
      operation,
      origin: origCheck.origin,
      topOrigin,
      crossOrigin,
      rpId: origCheck.rpId,
      rpName: typeof raw.rpName === "string" ? raw.rpName.trim().slice(0, 128) : origCheck.rpId,
      challenge: encodeBase64URL(chalBuf),
      timeoutMs,
      userVerification,
      attestation,
      allowCredentials: allowRes.value,
      excludeCredentials: exclRes.value,
      user,
      pubKeyCredParams,
      authenticatorSelection,
    },
  }
}

// Reconstructs W3C WebAuthn clientDataJSON locally on Ditto Desktop from the
// validated origin shown to the user in the approval dialog so a compromised
// sandbox can never supply a forged clientDataHash.
function buildClientDataJSON({
  operation,
  challenge,
  origin,
  crossOrigin = false,
  topOrigin,
}) {
  const obj = {
    type: operation === "create" ? "webauthn.create" : "webauthn.get",
    challenge,
    origin,
    crossOrigin: Boolean(crossOrigin),
  }
  if (crossOrigin && typeof topOrigin === "string" && topOrigin) {
    obj.topOrigin = topOrigin
  }
  const clientDataJSON = Buffer.from(JSON.stringify(obj), "utf8")
  const clientDataHash = crypto.createHash("sha256").update(clientDataJSON).digest()
  return {
    clientDataJSON,
    clientDataJSONBase64URL: encodeBase64URL(clientDataJSON),
    clientDataHash,
    clientDataHashBase64URL: encodeBase64URL(clientDataHash),
  }
}

module.exports = {
  DEFAULT_TIMEOUT_MS,
  MAX_TIMEOUT_MS,
  platformName,
  isPlatformSupported,
  decodeBase64URL,
  encodeBase64URL,
  validateOriginAndRpId,
  validateWebAuthnRequest,
  buildClientDataJSON,
}
