// Ditto Edge `edge/v1` for the desktop shell (SN-481): a port of the reference
// implementation in ditto-subnet packages/ditto-edge-protocol (limits.py,
// paths.py, signing.py, proofs.py, wire.py, ledger.py, store.py, transport.py
// and node.py at 72ff52a43). tests/fixtures/edge-conformance_v1.json pins it to
// the reference byte for byte; keep the two in step when either changes.
//
// Shadow only. A node holds content-addressed public objects Platform assigns
// to it, answers Platform's challenges from bytes on disk, and acknowledges
// what it holds. Nothing pays. It only makes outbound requests to Platform,
// signed with a device key that never leaves this computer. It never sends a
// hotkey binding; `bindingMessage` exists for the conformance vectors only.
const crypto = require("node:crypto")
const fs = require("node:fs")
const fsp = require("node:fs/promises")
const path = require("node:path")

// -- limits.py ----------------------------------------------------------------

const PROTOCOL = "edge/v1"
const MIB = 1024 * 1024
const GIB = 1024 * MIB
const MAX_OBJECT_BYTES_CEILING = 50 * MIB
const MAX_POSSESSION_RANGE = 64 * 1024
const MAX_RETRIEVAL_RANGE = 256 * 1024
const REQUEST_SKEW_SECONDS = 120
const NONCE_BYTES = 16
const CHALLENGE_NONCE_BYTES = 32
const MAX_ACK_ITEMS = 512
const MAX_ASSIGNMENTS_PER_POLL = 1024
const MAX_CHALLENGES_PER_POLL = 128
const MEDIA_TYPES = new Set([
  "application/json",
  "application/octet-stream",
  "application/pdf",
  "font/woff2",
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
  "text/css",
  "text/csv",
  "text/html",
  "text/javascript",
  "text/markdown",
  "text/plain",
])

// -- paths.py -----------------------------------------------------------------

const PREFIX = "/api/v1/edge"
const PATHS = Object.freeze({
  PREFIX,
  ENROLL: `${PREFIX}/nodes`,
  STATUS: `${PREFIX}/nodes/me`,
  LEAVE: `${PREFIX}/nodes/me/leave`,
  POLL: `${PREFIX}/poll`,
  ACK: `${PREFIX}/ack`,
  object: (digest) => `${PREFIX}/objects/${digest}`,
  answer: (challengeId) => `${PREFIX}/challenges/${challengeId}`,
})

// -- signing.py ---------------------------------------------------------------

const REQUEST_DOMAIN = "ditto-edge-request:v1"
const BIND_DOMAIN = "ditto-edge-bind:v1"
const HEADER_NODE = "X-Ditto-Edge-Node"
const HEADER_TIMESTAMP = "X-Ditto-Edge-Timestamp"
const HEADER_NONCE = "X-Ditto-Edge-Nonce"
const HEADER_SIGNATURE = "X-Ditto-Edge-Signature"

const HEX_KEY = /^[0-9a-f]{64}$/
const HEX_NONCE = new RegExp(`^[0-9a-f]{${NONCE_BYTES * 2}}$`)
const HEX_CHALLENGE_NONCE = new RegExp(
  `^[0-9a-f]{${CHALLENGE_NONCE_BYTES * 2}}$`
)
const REQUEST_PATH = /^\/[!-~]*$/
// The DER wrappers around a raw Ed25519 seed (PKCS #8) and public key (SPKI).
const PKCS8_ED25519_PREFIX = Buffer.from(
  "302e020100300506032b657004220420",
  "hex"
)
const SPKI_ED25519_PREFIX = Buffer.from("302a300506032b6570032100", "hex")

class SignatureError extends Error {
  constructor(message) {
    super(message)
    this.name = "SignatureError"
  }
}

const isAscii = (text) => Buffer.byteLength(text, "utf8") === text.length
const sha256Hex = (data) =>
  crypto.createHash("sha256").update(data).digest("hex")

function toBytes(body) {
  if (body === undefined || body === null) return Buffer.alloc(0)
  if (typeof body === "string") return Buffer.from(body, "utf8")
  return Buffer.from(body.buffer, body.byteOffset, body.byteLength)
}

/** `edn_` + the first 32 hex characters of SHA-256(raw public key). */
function nodeIdFor(publicKeyHex) {
  if (typeof publicKeyHex !== "string" || !HEX_KEY.test(publicKeyHex))
    throw new SignatureError("public key must be 32 bytes of lowercase hex")
  return `edn_${sha256Hex(Buffer.from(publicKeyHex, "hex")).slice(0, 32)}`
}

/**
 * The exact bytes a request signature covers. `path` is the request path as
 * sent; edge/v1 takes no query string, so one is refused rather than left
 * unsigned.
 */
function canonicalRequest({
  method,
  path: requestPath,
  timestamp,
  nonceHex,
  body,
}) {
  if (
    typeof requestPath !== "string" ||
    !REQUEST_PATH.test(requestPath) ||
    requestPath.includes("?")
  )
    throw new SignatureError("path must be an absolute path without a query")
  if (typeof nonceHex !== "string" || !HEX_NONCE.test(nonceHex))
    throw new SignatureError(
      `nonce must be ${NONCE_BYTES} bytes of lowercase hex`
    )
  if (!Number.isSafeInteger(timestamp) || timestamp < 0)
    throw new SignatureError("timestamp must be a non-negative unix time")
  const text = [
    REQUEST_DOMAIN,
    String(method).toUpperCase(),
    requestPath,
    String(timestamp),
    nonceHex,
    sha256Hex(toBytes(body)),
  ].join("\n")
  if (!isAscii(text)) throw new SignatureError("a signed request is ascii")
  return Buffer.from(text, "ascii")
}

const newNonce = () => crypto.randomBytes(NONCE_BYTES).toString("hex")

function signedHeaders(signed) {
  return {
    [HEADER_NODE]: signed.nodeId,
    [HEADER_TIMESTAMP]: String(signed.timestamp),
    [HEADER_NONCE]: signed.nonceHex,
    [HEADER_SIGNATURE]: signed.signatureHex,
  }
}

// A crash must never leave a seed whose directory entry was not written.
function fsyncDirectory(directory) {
  let fd
  try {
    fd = fs.openSync(directory, "r")
  } catch (error) {
    if (process.platform === "win32") return
    throw error
  }
  try {
    fs.fsyncSync(fd)
  } catch (error) {
    if (process.platform !== "win32") throw error
  } finally {
    fs.closeSync(fd)
  }
}

/**
 * An Ed25519 device key held only on this computer. The seed is kept in a
 * private field, so neither logging nor serializing a key can reveal it.
 */
class DeviceKey {
  #privateKey

  constructor(privateKey) {
    this.#privateKey = privateKey
    const spki = crypto
      .createPublicKey(privateKey)
      .export({ format: "der", type: "spki" })
    this.publicKeyHex = spki
      .subarray(SPKI_ED25519_PREFIX.length)
      .toString("hex")
    this.nodeId = nodeIdFor(this.publicKeyHex)
  }

  /** A key from its 32-byte seed (the RFC 8032 private key). */
  static fromSeed(seed) {
    if (!(seed instanceof Uint8Array) || seed.length !== 32)
      throw new SignatureError("an Ed25519 seed is exactly 32 bytes")
    return new DeviceKey(
      crypto.createPrivateKey({
        key: Buffer.concat([PKCS8_ED25519_PREFIX, seed]),
        format: "der",
        type: "pkcs8",
      })
    )
  }

  static generate() {
    return DeviceKey.fromSeed(crypto.randomBytes(32))
  }

  /** Reads the hex seed at `file`; a malformed file is a SignatureError. */
  static load(file) {
    const raw = fs.readFileSync(file)
    const text = raw.toString("latin1")
    if (!isAscii(text) || !HEX_KEY.test(text.trim()))
      throw new SignatureError(`${file} does not hold a 32-byte hex seed`)
    return DeviceKey.fromSeed(Buffer.from(text.trim(), "hex"))
  }

  /**
   * Reads the seed at `file`, creating it (mode 0600) if absent. A new seed is
   * written and fsynced to a private temporary file, then published with a
   * hard link that never overwrites, so a crash never leaves half a seed and
   * two racing creators both end up with the winner's key.
   */
  static loadOrCreate(file) {
    if (fs.existsSync(file)) return DeviceKey.load(file)
    const seed = crypto.randomBytes(32)
    const key = DeviceKey.fromSeed(seed)
    const directory = path.dirname(file)
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 })
    const temporary = path.join(
      directory,
      `.${path.basename(file)}.${crypto.randomBytes(8).toString("hex")}.tmp`
    )
    const fd = fs.openSync(
      temporary,
      fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL,
      0o600
    )
    try {
      try {
        fs.writeSync(fd, `${seed.toString("hex")}\n`)
        fs.fsyncSync(fd)
      } finally {
        fs.closeSync(fd)
      }
      try {
        fs.linkSync(temporary, file)
      } catch (error) {
        if (error?.code === "EEXIST") return DeviceKey.load(file)
        throw error
      }
      fsyncDirectory(directory)
    } finally {
      fs.rmSync(temporary, { force: true })
    }
    return key
  }

  sign(message) {
    return crypto.sign(null, toBytes(message), this.#privateKey).toString("hex")
  }

  signRequest({ method, path: requestPath, body, timestamp, nonceHex }) {
    const nonce = nonceHex ?? newNonce()
    const message = canonicalRequest({
      method,
      path: requestPath,
      timestamp,
      nonceHex: nonce,
      body,
    })
    return {
      nodeId: this.nodeId,
      timestamp,
      nonceHex: nonce,
      signatureHex: this.sign(message),
    }
  }

  toJSON() {
    return { nodeId: this.nodeId, publicKeyHex: this.publicKeyHex }
  }
}

/** What an SN118 hotkey signs to vouch for a device. Desktop never sends it. */
function bindingMessage({ nodeId, hotkeySs58, issuedAt }) {
  if (
    typeof nodeId !== "string" ||
    typeof hotkeySs58 !== "string" ||
    !nodeId.startsWith("edn_") ||
    hotkeySs58.includes(":")
  )
    throw new SignatureError("malformed node id or hotkey")
  if (!isAscii(nodeId) || !isAscii(hotkeySs58))
    throw new SignatureError("node id and hotkey must be ascii")
  if (!Number.isSafeInteger(issuedAt))
    throw new SignatureError("issued_at must be an integer")
  return Buffer.from(
    `${BIND_DOMAIN}:${nodeId}:${hotkeySs58}:${issuedAt}`,
    "ascii"
  )
}

// -- proofs.py ----------------------------------------------------------------

class ProofError extends Error {
  constructor(message) {
    super(message)
    this.name = "ProofError"
  }
}

/** The object's name on the wire: lowercase hex SHA-256 of its bytes. */
const digestOf = (data) => sha256Hex(toBytes(data))

function checkRange({ size, offset, length, kind }) {
  const limit =
    kind === "possession" ? MAX_POSSESSION_RANGE : MAX_RETRIEVAL_RANGE
  if (size < 1) throw new ProofError("object is empty")
  if (!(length >= 1 && length <= limit))
    throw new ProofError(`${kind} range length must be 1..${limit}`)
  if (offset < 0 || offset + length > size)
    throw new ProofError("range falls outside the object")
}

/** `sha256(nonce || data[offset:offset+length])` as lowercase hex. */
function possessionProof({ nonceHex, data, offset, length }) {
  if (typeof nonceHex !== "string" || !HEX_CHALLENGE_NONCE.test(nonceHex))
    throw new ProofError(
      `challenge nonce must be ${CHALLENGE_NONCE_BYTES} bytes of lowercase hex`
    )
  const bytes = toBytes(data)
  checkRange({ size: bytes.length, offset, length, kind: "possession" })
  return crypto
    .createHash("sha256")
    .update(Buffer.from(nonceHex, "hex"))
    .update(bytes.subarray(offset, offset + length))
    .digest("hex")
}

/** The exact bytes a retrieval challenge asks for. */
function retrievalSlice({ data, offset, length }) {
  const bytes = toBytes(data)
  checkRange({ size: bytes.length, offset, length, kind: "retrieval" })
  return bytes.subarray(offset, offset + length)
}

// -- wire.py ------------------------------------------------------------------
// Responses are checked the way the reference's pydantic models check them:
// unknown fields are ignored, every bound is enforced, and anything malformed
// fails the whole response.

class WireError extends Error {
  constructor(message) {
    super(message)
    this.name = "WireError"
  }
}

const DIGEST = /^[0-9a-f]{64}$/
const NODE_ID = /^edn_[0-9a-f]{32}$/
const CHALLENGE_ID = /^[0-9a-f]{32}$/
const NODE_STATUSES = ["active", "suspended", "retired"]
const LANE_MODES = ["off", "shadow"]

function wireObject(value, name) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new WireError(`${name} must be an object`)
  return value
}

function wireInteger(value, name, min = -Infinity, max = Infinity) {
  if (!Number.isSafeInteger(value) || value < min || value > max)
    throw new WireError(`${name} must be an integer in ${min}..${max}`)
  return value
}

function wireChoice(value, name, choices) {
  if (!choices.includes(value))
    throw new WireError(`${name} must be one of ${choices.join(", ")}`)
  return value
}

function wirePattern(value, name, pattern) {
  if (typeof value !== "string" || !pattern.test(value))
    throw new WireError(`${name} is malformed`)
  return value
}

function wireList(value, name, maxLength, parseItem) {
  if (!Array.isArray(value) || value.length > maxLength)
    throw new WireError(`${name} must be a list of at most ${maxLength}`)
  return value.map((item, index) => parseItem(item, `${name}[${index}]`))
}

function parseLaneLimits(value, name = "limits") {
  const limits = wireObject(value, name)
  return {
    mode: wireChoice(limits.mode, `${name}.mode`, LANE_MODES),
    poll_interval_seconds: wireInteger(
      limits.poll_interval_seconds,
      `${name}.poll_interval_seconds`,
      5,
      3600
    ),
    lease_seconds: wireInteger(
      limits.lease_seconds,
      `${name}.lease_seconds`,
      60,
      86_400
    ),
    max_object_bytes: wireInteger(
      limits.max_object_bytes,
      `${name}.max_object_bytes`,
      1,
      MAX_OBJECT_BYTES_CEILING
    ),
    node_quota_cap_bytes: wireInteger(
      limits.node_quota_cap_bytes,
      `${name}.node_quota_cap_bytes`,
      0
    ),
    challenge_deadline_seconds: wireInteger(
      limits.challenge_deadline_seconds,
      `${name}.challenge_deadline_seconds`,
      5,
      3600
    ),
  }
}

function parseAssignment(value, name) {
  const assignment = wireObject(value, name)
  if (!MEDIA_TYPES.has(assignment.media_type))
    throw new WireError(`${name}.media_type is not allowed`)
  return {
    digest: wirePattern(assignment.digest, `${name}.digest`, DIGEST),
    size_bytes: wireInteger(
      assignment.size_bytes,
      `${name}.size_bytes`,
      1,
      MAX_OBJECT_BYTES_CEILING
    ),
    media_type: assignment.media_type,
    lease_expires_at: wireInteger(
      assignment.lease_expires_at,
      `${name}.lease_expires_at`
    ),
  }
}

/** A possession challenge needs a nonce and a range a proof may hash. */
function parseChallenge(value, name) {
  const challenge = wireObject(value, name)
  const nonce = challenge.nonce_hex ?? null
  const parsed = {
    challenge_id: wirePattern(
      challenge.challenge_id,
      `${name}.challenge_id`,
      CHALLENGE_ID
    ),
    kind: wireChoice(challenge.kind, `${name}.kind`, [
      "possession",
      "retrieval",
    ]),
    digest: wirePattern(challenge.digest, `${name}.digest`, DIGEST),
    nonce_hex:
      nonce === null
        ? null
        : wirePattern(nonce, `${name}.nonce_hex`, HEX_CHALLENGE_NONCE),
    offset: wireInteger(challenge.offset, `${name}.offset`, 0),
    length: wireInteger(
      challenge.length,
      `${name}.length`,
      1,
      MAX_RETRIEVAL_RANGE
    ),
    deadline_at: wireInteger(challenge.deadline_at, `${name}.deadline_at`),
  }
  if (parsed.kind === "possession") {
    if (parsed.nonce_hex === null)
      throw new WireError(`${name}: a possession challenge carries a nonce`)
    if (parsed.length > MAX_POSSESSION_RANGE)
      throw new WireError(
        `${name}: a possession range is at most ${MAX_POSSESSION_RANGE} bytes`
      )
  }
  return parsed
}

function parseEnrollResponse(value) {
  const response = wireObject(value, "enroll response")
  return {
    node_id: wirePattern(response.node_id, "node_id", NODE_ID),
    status: wireChoice(response.status, "status", NODE_STATUSES),
    limits: parseLaneLimits(response.limits),
    server_time: wireInteger(response.server_time, "server_time"),
  }
}

function parsePollResponse(value) {
  const response = wireObject(value, "poll response")
  return {
    server_time: wireInteger(response.server_time, "server_time"),
    window_index: wireInteger(response.window_index, "window_index"),
    status: wireChoice(response.status, "status", NODE_STATUSES),
    limits: parseLaneLimits(response.limits),
    assignments: wireList(
      response.assignments,
      "assignments",
      MAX_ASSIGNMENTS_PER_POLL,
      parseAssignment
    ),
    revocations: wireList(
      response.revocations,
      "revocations",
      MAX_ASSIGNMENTS_PER_POLL,
      (digest, name) => wirePattern(digest, name, DIGEST)
    ),
    challenges: wireList(
      response.challenges,
      "challenges",
      MAX_CHALLENGES_PER_POLL,
      parseChallenge
    ),
    next_poll_seconds: wireInteger(
      response.next_poll_seconds,
      "next_poll_seconds",
      1
    ),
  }
}

function parseAckResponse(value) {
  const response = wireObject(value, "ack response")
  return {
    accepted: wireInteger(response.accepted, "accepted"),
    ignored: wireInteger(response.ignored, "ignored"),
  }
}

/** A receipt only: Platform never tells a node whether an answer passed. */
function parseAnswerResponse(value) {
  const response = wireObject(value, "answer response")
  if (typeof response.received !== "boolean")
    throw new WireError("received must be a boolean")
  return { received: response.received }
}

function parseNodeStatusResponse(value) {
  const response = wireObject(value, "status response")
  const window = response.current_window ?? null
  let currentWindow = null
  if (window !== null) {
    const summary = wireObject(window, "current_window")
    currentWindow = {
      window_index: wireInteger(
        summary.window_index,
        "current_window.window_index"
      ),
      scheduled: wireInteger(summary.scheduled, "current_window.scheduled"),
      passed: wireInteger(summary.passed, "current_window.passed"),
      missed: wireInteger(summary.missed, "current_window.missed"),
      failed: wireInteger(summary.failed, "current_window.failed"),
    }
  }
  if ((response.payouts ?? "none") !== "none")
    throw new WireError("payouts must be none")
  return {
    node_id: wirePattern(response.node_id, "node_id", NODE_ID),
    status: wireChoice(response.status, "status", NODE_STATUSES),
    mode: wireChoice(response.mode, "mode", LANE_MODES),
    held_objects: wireInteger(response.held_objects, "held_objects"),
    held_bytes: wireInteger(response.held_bytes, "held_bytes"),
    current_window: currentWindow,
    payouts: "none",
  }
}

function boundedString(value, name, min, max) {
  if (typeof value !== "string" || value.length < min || value.length > max)
    throw new WireError(`${name} must be ${min}..${max} characters`)
  return value
}

/** The enroll body, with the reference's field order and bounds. */
function enrollRequest({ publicKeyHex, quotaBytes, client, platform = {} }) {
  const request = {
    protocol: PROTOCOL,
    public_key_hex: wirePattern(publicKeyHex, "public_key_hex", HEX_KEY),
    quota_bytes: wireInteger(quotaBytes, "quota_bytes", 0),
    client: {
      name: boundedString(client?.name, "client.name", 1, 64),
      version: boundedString(client?.version, "client.version", 1, 32),
    },
    platform: {
      os: boundedString(platform.os ?? "", "platform.os", 0, 32),
      arch: boundedString(platform.arch ?? "", "platform.arch", 0, 16),
      model: boundedString(platform.model ?? "", "platform.model", 0, 64),
    },
  }
  if (platform.memory_gb !== undefined && platform.memory_gb !== null)
    request.platform.memory_gb = wireInteger(
      platform.memory_gb,
      "platform.memory_gb",
      0,
      4096
    )
  return request
}

// -- ledger.py ----------------------------------------------------------------
// The shadow ledger rules. Desktop never scores anything; these exist so the
// conformance vectors can prove this port derives the same rows as Platform.

const PRECISION = 9
const COUNTED = new Set([
  "passed",
  "failed",
  "missed",
  "refilled",
  "refused",
  "pending",
])
const ALLOWED = {
  possession: new Set([...COUNTED, "void"]),
  retrieval: new Set([...COUNTED, "void"]),
  revoked: new Set(["refused_ok", "violation", "missed", "pending", "void"]),
}

/**
 * Python's `round(value, digits)`: the exact binary value rounded half to even
 * at `digits` decimals, then read back as the nearest double.
 */
function pythonRound(value, digits = PRECISION) {
  if (!Number.isFinite(value) || value === 0 || Math.abs(value) >= 1e21)
    return value
  const exact = Math.abs(value).toFixed(100)
  const [whole, fraction] = exact.split(".")
  const kept = fraction.slice(0, digits)
  const rest = fraction.slice(digits)
  const first = rest.charCodeAt(0) - 48
  const lastKept = Number((kept || whole).at(-1))
  const roundUp =
    first > 5 ||
    (first === 5 && (/[1-9]/.test(rest.slice(1)) || lastKept % 2 === 1))
  const scaled = BigInt(whole + kept) + (roundUp ? 1n : 0n)
  const digitsText = scaled.toString().padStart(digits + 1, "0")
  const rounded = Number(
    digits
      ? `${digitsText.slice(0, -digits)}.${digitsText.slice(-digits)}`
      : digitsText
  )
  return value < 0 ? -rounded : rounded
}

/**
 * Python's built-in `sum()` over floats: CPython 3.12+ (which generated the
 * vectors) adds them with Neumaier compensation.
 */
function pythonSum(values) {
  let total = 0
  let compensation = 0
  let first = true
  for (const value of values) {
    if (first) {
      total = 0 + value
      first = false
      continue
    }
    const next = total + value
    if (Math.abs(total) >= Math.abs(value)) compensation += total - next + value
    else compensation += value - next + total
    total = next
  }
  if (compensation !== 0 && Number.isFinite(compensation)) total += compensation
  return total
}

function heldGibHours(holds, windowStart, windowEnd) {
  let total = 0
  for (const hold of holds) {
    const start = Math.max(hold.start, windowStart)
    const end =
      hold.end === null || hold.end === undefined
        ? windowEnd
        : Math.min(hold.end, windowEnd)
    if (end > start) total += hold.size_bytes * (end - start)
  }
  return total / 3600 / GIB
}

/** Score one closed window for one node (ledger.score_window). */
function scoreWindow({ observations, holds, windowStart, windowEnd, params }) {
  for (const observation of observations) {
    const allowed = Object.hasOwn(ALLOWED, observation.purpose)
      ? ALLOWED[observation.purpose]
      : new Set()
    if (!allowed.has(observation.outcome))
      throw new Error(
        `a ${observation.purpose} slot cannot end ${JSON.stringify(observation.outcome)}`
      )
  }
  let passed = 0
  let failed = 0
  let missed = 0
  let refilled = 0
  let refused = 0
  let revocationChecks = 0
  let violations = 0
  for (const { purpose, outcome } of observations) {
    if (purpose === "revoked") {
      if (outcome === "refused_ok" || outcome === "violation") {
        revocationChecks += 1
        if (outcome === "violation") violations += 1
      } else if (outcome === "missed" || outcome === "pending") {
        missed += 1
      }
      continue
    }
    if (!COUNTED.has(outcome)) continue
    if (outcome === "passed") passed += 1
    else if (outcome === "failed") failed += 1
    else if (outcome === "refilled") refilled += 1
    else if (outcome === "refused") refused += 1
    else missed += 1
  }
  const scheduled = passed + failed + missed + refilled + refused
  const availability = scheduled ? pythonRound(passed / scheduled) : 0
  const held = pythonRound(heldGibHours(holds, windowStart, windowEnd))
  const reasons = []
  // A correctly refused revocation check proves the node was there to answer,
  // so it counts toward the minimum, though not toward availability.
  if (scheduled + revocationChecks < params.min_challenges)
    reasons.push("too_few_challenges")
  if (failed) reasons.push("integrity_failure")
  if (violations) reasons.push("revocation_violation")
  if (scheduled && availability < params.availability_floor)
    reasons.push("availability_below_floor")
  if (held <= 0) reasons.push("nothing_held")
  const eligible = reasons.length === 0
  return {
    scheduled,
    passed,
    failed,
    missed,
    refilled,
    refused,
    revocation_checks: revocationChecks,
    revocation_violations: violations,
    held_gib_hours: held,
    availability,
    eligible,
    verified_units: eligible ? pythonRound(held * availability) : 0,
    reasons,
  }
}

/**
 * Each node's share of a window's verified units, summing to 1 or 0. The
 * rounding residual goes to the largest share (ties broken by key).
 */
function hypotheticalShares(units) {
  const entries = units instanceof Map ? [...units] : Object.entries(units)
  const total = pythonSum(
    entries.map(([, value]) => value).filter((value) => value > 0)
  )
  if (total <= 0) return new Map(entries.map(([key]) => [key, 0]))
  const shares = new Map(
    entries.map(([key, value]) => [
      key,
      value > 0 ? pythonRound(value / total) : 0,
    ])
  )
  const residual = pythonRound(1 - pythonSum(shares.values()))
  if (residual) {
    let largest = null
    for (const [key, share] of shares) {
      if (!(share > 0)) continue
      const best = largest === null ? null : shares.get(largest)
      if (largest === null || share > best || (share === best && key > largest))
        largest = key
    }
    shares.set(largest, pythonRound(shares.get(largest) + residual))
  }
  return shares
}

// -- store.py -----------------------------------------------------------------

class StoreError extends Error {
  constructor(message) {
    super(message)
    this.name = "StoreError"
  }
}

/** Bytes are stored only under their own digest. */
function checkObject(digest, data) {
  if (typeof digest !== "string" || !DIGEST.test(digest))
    throw new StoreError("malformed digest")
  if (digestOf(data) !== digest)
    throw new StoreError("bytes do not match their digest")
}

const TEMP_PREFIX = ".fill-"
/** A fill takes seconds; a temporary this old lost its writer to a crash. */
const STALE_TEMP_SECONDS = 3600
const MISSING = new Set(["ENOENT", "ENOTDIR", "ELOOP"])

async function listDirectory(directory) {
  try {
    return await fsp.readdir(directory)
  } catch (error) {
    if (MISSING.has(error?.code)) return []
    throw error
  }
}

/**
 * Objects at `root/<first two hex>/<digest>`, written atomically through a
 * `.fill-` temporary and a rename, mode 0600 in a 0700 tree. Nothing outside
 * the root is touched. Every method is asynchronous so a large object never
 * blocks the Electron main process.
 */
class DirectoryStore {
  constructor(root) {
    this.root = root
  }

  static async open(root) {
    await fsp.mkdir(root, { recursive: true, mode: 0o700 })
    const store = new DirectoryStore(await fsp.realpath(root))
    await store.sweepStaleTemporaries()
    return store
  }

  async #shards() {
    const shards = []
    for (const name of await listDirectory(this.root)) {
      if (name.length !== 2) continue
      const shard = path.join(this.root, name)
      try {
        if ((await fsp.stat(shard)).isDirectory()) shards.push({ name, shard })
      } catch (error) {
        if (!MISSING.has(error?.code)) throw error
      }
    }
    return shards
  }

  /** Deletes fill temporaries a crash left; a young one may be in flight. */
  async sweepStaleTemporaries({ olderThanSeconds = STALE_TEMP_SECONDS } = {}) {
    const cutoff = Date.now() - olderThanSeconds * 1000
    let removed = 0
    for (const { shard } of await this.#shards()) {
      for (const name of await listDirectory(shard)) {
        if (!name.startsWith(TEMP_PREFIX)) continue
        const entry = path.join(shard, name)
        try {
          if ((await fsp.stat(entry)).mtimeMs < cutoff) {
            await fsp.unlink(entry)
            removed += 1
          }
        } catch (error) {
          if (error?.code !== "ENOENT") throw error
        }
      }
    }
    return removed
  }

  #path(digest) {
    if (typeof digest !== "string" || !DIGEST.test(digest))
      throw new StoreError("malformed digest")
    return path.join(this.root, digest.slice(0, 2), digest)
  }

  async has(digest) {
    try {
      return (await fsp.stat(this.#path(digest))).isFile()
    } catch (error) {
      if (MISSING.has(error?.code)) return false
      throw error
    }
  }

  async read(digest) {
    try {
      return await fsp.readFile(this.#path(digest))
    } catch (error) {
      if (error?.code === "ENOENT") return null
      throw error
    }
  }

  async put(digest, data) {
    checkObject(digest, data)
    const target = this.#path(digest)
    await fsp.mkdir(path.dirname(target), { recursive: true, mode: 0o700 })
    const temporary = path.join(
      path.dirname(target),
      `${TEMP_PREFIX}${crypto.randomBytes(8).toString("hex")}`
    )
    let handle
    try {
      handle = await fsp.open(temporary, "wx", 0o600)
      await handle.writeFile(toBytes(data))
      await handle.sync()
      await handle.close()
      handle = undefined
      await fsp.chmod(temporary, 0o600)
      await fsp.rename(temporary, target)
    } catch (error) {
      await handle?.close().catch(() => {})
      await fsp.rm(temporary, { force: true })
      throw error
    }
  }

  async delete(digest) {
    try {
      await fsp.unlink(this.#path(digest))
      return true
    } catch (error) {
      if (error?.code === "ENOENT") return false
      throw error
    }
  }

  async digests() {
    const found = new Set()
    for (const { name, shard } of await this.#shards()) {
      for (const entry of await listDirectory(shard))
        if (DIGEST.test(entry) && entry.slice(0, 2) === name) found.add(entry)
    }
    return found
  }

  async usedBytes() {
    return (await this.stats()).bytes
  }

  /** The objects held and their total size, in one pass. */
  async stats() {
    const digests = await this.digests()
    let bytes = 0
    for (const digest of digests)
      bytes += (await fsp.stat(this.#path(digest))).size
    return { objects: digests.size, bytes }
  }

  /** Deletes every stored object (leaving the network). */
  async wipe() {
    for (const digest of await this.digests()) await this.delete(digest)
    await this.sweepStaleTemporaries()
  }
}

// -- transport.py -------------------------------------------------------------

/** Platform refused a request (`status` > 0) or could not be reached (0). */
class TransportError extends Error {
  constructor(status, message, errorCode = null) {
    super(`${status}: ${message}`)
    this.name = "TransportError"
    this.status = status
    /** Platform's envelope `error_code`, when the refusal carried one. */
    this.errorCode = errorCode
  }
}

/** Platform answers 503 with this envelope code while the lane is `off`. */
const ERROR_CODE_LANE_OFF = 6001
const errorText = (error) =>
  error instanceof Error ? error.message : String(error)

const isLaneOff = (error) =>
  error instanceof TransportError &&
  error.status === 503 &&
  error.errorCode === ERROR_CODE_LANE_OFF

/**
 * Errors that end a step: no network, refused auth, the lane being off, or
 * anything that is not a refusal at all. Any other refusal is about one
 * object or one answer: Platform re-sends a pending challenge, and the next
 * poll lists the object again.
 */
const endsStep = (error) =>
  !(error instanceof TransportError) ||
  error.status === 0 ||
  error.status === 401 ||
  error.status === 403 ||
  isLaneOff(error)

const MAX_JSON_BYTES = 4 * MIB
const MAX_ERROR_BYTES = 2048
const MAX_LEAVE_BYTES = 4096
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"])
const USER_AGENT = "ditto-edge-node/1 (ditto-desktop)"

/** Platform's origin: https, or http on loopback only, and nothing else. */
function platformOrigin(apiUrl) {
  let url
  try {
    url = new URL(apiUrl)
  } catch {
    url = null
  }
  const loopback = url?.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname)
  const https = url?.protocol === "https:" && Boolean(url.hostname)
  if (
    !url ||
    !(https || loopback) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  )
    throw new TypeError(
      "Platform must be reached over https (http only on loopback)"
    )
  return url.origin
}

/**
 * Reads at most `limit` bytes of a body. Past the limit it either refuses the
 * response or, with `truncate`, keeps the first `limit` bytes and stops.
 */
async function readBody(response, limit, { truncate = false, onChunk } = {}) {
  const declared = Number(response.headers.get("content-length") ?? 0)
  if (!truncate && declared > limit) {
    await response.body?.cancel().catch(() => {})
    throw new TransportError(0, "response exceeded its size limit")
  }
  if (!response.body) return Buffer.alloc(0)
  const reader = response.body.getReader()
  const chunks = []
  let size = 0
  let finished = false
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) {
        finished = true
        break
      }
      onChunk?.()
      const chunk = Buffer.from(
        value.buffer,
        value.byteOffset,
        value.byteLength
      )
      if (size + chunk.length > limit) {
        if (!truncate)
          throw new TransportError(0, "response exceeded its size limit")
        chunks.push(chunk.subarray(0, limit - size))
        size = limit
        break
      }
      chunks.push(chunk)
      size += chunk.length
    }
  } finally {
    if (!finished) await reader.cancel().catch(() => {})
  }
  return Buffer.concat(chunks, size)
}

function envelopeCode(detail) {
  try {
    const code = JSON.parse(detail.toString("utf8"))?.error_code
    return Number.isSafeInteger(code) ? code : null
  } catch {
    return null
  }
}

function parseJson(data) {
  try {
    return JSON.parse(data.toString("utf8"))
  } catch {
    throw new WireError("response is not JSON")
  }
}

const encode = (value) => Buffer.from(JSON.stringify(value), "utf8")

/**
 * Signed requests to Platform over the global fetch. Redirects are refused,
 * every body is size-capped, and each request has a deadline; `signal` aborts
 * everything in flight when the node stops.
 */
class HttpTransport {
  constructor({
    apiUrl,
    key,
    fetch: fetchImpl = globalThis.fetch,
    clock = () => Date.now() / 1000,
    timeoutMs = 30_000,
    signal,
  }) {
    this.origin = platformOrigin(apiUrl)
    this.key = key
    this.fetch = fetchImpl
    this.clock = clock
    this.timeoutMs = timeoutMs
    this.signal = signal
  }

  async send(method, requestPath, body, limit, { truncate = false } = {}) {
    const payload = toBytes(body)
    const signed = this.key.signRequest({
      method,
      path: requestPath,
      body: payload,
      timestamp: Math.floor(this.clock()),
    })
    const headers = {
      ...signedHeaders(signed),
      Accept: "application/json",
      "User-Agent": USER_AGENT,
    }
    if (method === "POST") headers["Content-Type"] = "application/json"
    // An idle timeout, like the reference's per-socket-operation timeout: it
    // restarts when the headers arrive and on every body chunk, so a slow but
    // steady fill finishes, and only a stalled exchange is abandoned.
    const idle = new AbortController()
    let timer
    const touch = () => {
      clearTimeout(timer)
      timer = setTimeout(
        () => idle.abort(new Error(`no data for ${this.timeoutMs} ms`)),
        this.timeoutMs
      )
    }
    const signals = [idle.signal]
    if (this.signal) signals.push(this.signal)
    touch()
    try {
      let response
      try {
        response = await this.fetch(this.origin + requestPath, {
          method,
          headers,
          body: method === "POST" ? payload : undefined,
          redirect: "error",
          signal: AbortSignal.any(signals),
        })
      } catch (error) {
        throw new TransportError(
          0,
          error instanceof Error ? error.message : String(error)
        )
      }
      touch()
      if (!response.ok) {
        const detail = await readBody(response, MAX_ERROR_BYTES, {
          truncate: true,
          onChunk: touch,
        }).catch(() => Buffer.alloc(0))
        throw new TransportError(
          response.status,
          detail.toString("utf8"),
          envelopeCode(detail)
        )
      }
      try {
        return await readBody(response, limit, { truncate, onChunk: touch })
      } catch (error) {
        if (error instanceof TransportError) throw error
        throw new TransportError(
          0,
          error instanceof Error ? error.message : String(error)
        )
      }
    } finally {
      clearTimeout(timer)
    }
  }

  async enroll(request) {
    return parseEnrollResponse(
      parseJson(
        await this.send("POST", PATHS.ENROLL, encode(request), MAX_JSON_BYTES)
      )
    )
  }

  async poll(request) {
    return parsePollResponse(
      parseJson(
        await this.send("POST", PATHS.POLL, encode(request), MAX_JSON_BYTES)
      )
    )
  }

  /**
   * An object's bytes. Reads at most one byte more than `expectedSize`, so a
   * longer body fails verification like any other wrong length without being
   * buffered whole.
   */
  async fill(digest, expectedSize = MAX_OBJECT_BYTES_CEILING) {
    const limit = Math.min(MAX_OBJECT_BYTES_CEILING, expectedSize + 1)
    return this.send("GET", PATHS.object(digest), null, limit, {
      truncate: true,
    })
  }

  async ack(request) {
    return parseAckResponse(
      parseJson(
        await this.send("POST", PATHS.ACK, encode(request), MAX_JSON_BYTES)
      )
    )
  }

  async answer(challengeId, answer) {
    return parseAnswerResponse(
      parseJson(
        await this.send(
          "POST",
          PATHS.answer(challengeId),
          encode(answer),
          MAX_JSON_BYTES
        )
      )
    )
  }

  async status() {
    return parseNodeStatusResponse(
      parseJson(await this.send("GET", PATHS.STATUS, null, MAX_JSON_BYTES))
    )
  }

  async leave(request) {
    await this.send("POST", PATHS.LEAVE, encode(request), MAX_LEAVE_BYTES)
  }
}

// -- node.py ------------------------------------------------------------------

/**
 * The reference node. One `step()` is one poll, in this order:
 *
 * 1. Poll: report free quota; receive limits, assignments (each with a renewed
 *    lease), revocations and due challenges.
 * 2. Revoke: delete every revoked object, remember the digest, and report it
 *    released. Every later challenge for it is refused with `revoked`.
 * 3. Answer: answer each challenge from bytes already on disk. A node never
 *    downloads to answer; a missing object is refused as `not_held`.
 * 4. Fill: download each listed assignment not held yet, and check its size
 *    and SHA-256 before storing it.
 * 5. Expire: delete objects that are no longer listed once their lease lapsed.
 * 6. Acknowledge what was filled and verified, and what was released, at most
 *    MAX_ACK_ITEMS of each per request. Acknowledging is idempotent.
 */
class EdgeNode {
  constructor({
    transport,
    store,
    config,
    clock = () => Date.now() / 1000,
    warn = () => {},
  }) {
    this.transport = transport
    this.store = store
    this.config = config
    this.clock = clock
    this.warn = warn
    this.limits = null
    this.nodeId = null
    this.leases = new Map()
    this.revoked = new Set()
    this.acked = new Set()
  }

  async enroll() {
    const response = await this.transport.enroll(enrollRequest(this.config))
    this.nodeId = response.node_id
    this.limits = response.limits
    return response
  }

  async freeBytes() {
    let quota = this.config.quotaBytes
    if (this.limits !== null)
      quota = Math.min(quota, this.limits.node_quota_cap_bytes)
    return Math.max(0, quota - (await this.store.usedBytes()))
  }

  async step() {
    const report = {
      filled: [],
      released: [],
      answered: 0,
      refused: 0,
      rejectedFills: 0,
      /** Answers Platform did not take. It re-sends them until their deadline. */
      failedAnswers: 0,
      nextPollSeconds: 30,
    }
    let response
    try {
      response = await this.transport.poll({
        protocol: PROTOCOL,
        free_bytes: await this.freeBytes(),
      })
    } catch (error) {
      // The operator's kill switch. Revocations cannot reach this node while
      // the lane is off, so it holds nothing until it reopens.
      // A cleanup failure must not hide the lane-off: the host still waits for
      // the lane, and drops the cache again (logging any failure) as it does.
      if (isLaneOff(error))
        await this.dropCache().catch((cause) =>
          this.warn(`could not clear the cache: ${errorText(cause)}`)
        )
      throw error
    }
    this.limits = response.limits
    report.nextPollSeconds = response.next_poll_seconds

    for (const digest of response.revocations) {
      await this.#revoke(digest)
      report.released.push(digest)
    }

    for (const challenge of response.challenges) {
      const answer = await this.answerFor(challenge)
      report.answered += 1
      if (answer.outcome === "refused") report.refused += 1
      try {
        await this.transport.answer(challenge.challenge_id, answer)
      } catch (error) {
        if (endsStep(error)) throw error
        report.failedAnswers += 1
      }
    }

    // The reference re-reads free quota before every fill. Inside this loop
    // only a verified fill changes it, so it is read once, at the first fill,
    // and reduced by each one instead of rescanning the store each time.
    const budget = { free: null }
    const listed = new Set()
    for (const assignment of response.assignments) {
      listed.add(assignment.digest)
      if (this.revoked.has(assignment.digest)) continue
      const previous = this.leases.get(assignment.digest)
      if (previous !== undefined && previous <= response.server_time) {
        // The lease lapsed, by Platform's clock, before this poll. Platform
        // closed that span and opened a new one, which needs a fresh
        // acknowledgement even though the bytes never left the disk.
        this.acked.delete(assignment.digest)
      }
      this.leases.set(assignment.digest, assignment.lease_expires_at)
      if (!(await this.store.has(assignment.digest))) {
        let filled
        try {
          filled = await this.#fill(assignment, budget)
        } catch (error) {
          if (endsStep(error)) throw error
          filled = false // one object Platform cannot serve now
        }
        if (filled) report.filled.push(assignment.digest)
        else report.rejectedFills += 1
      }
    }

    // Leases are Platform's, so they expire by Platform's clock.
    const now = response.server_time
    for (const digest of await this.store.digests()) {
      if (listed.has(digest)) continue
      if ((this.leases.get(digest) ?? 0) <= now) {
        await this.store.delete(digest)
        this.leases.delete(digest)
        this.acked.delete(digest)
        report.released.push(digest)
      }
    }

    const held = []
    for (const digest of listed)
      if (!this.acked.has(digest) && (await this.store.has(digest)))
        held.push(digest)
    held.sort()
    const released = [...new Set(report.released)].sort()
    for (
      let start = 0;
      start < Math.max(held.length, released.length);
      start += MAX_ACK_ITEMS
    ) {
      const heldPart = held.slice(start, start + MAX_ACK_ITEMS)
      const releasedPart = released.slice(start, start + MAX_ACK_ITEMS)
      await this.transport.ack({ held: heldPart, released: releasedPart })
      for (const digest of heldPart) this.acked.add(digest)
    }
    return report
  }

  /** Deletes every cached object; the key and the opt-in stay. */
  async dropCache() {
    // Forget every lease and acknowledgement even if a delete fails, so a
    // later poll never trusts state about bytes that may be gone.
    this.leases.clear()
    this.acked.clear()
    let failure = null
    for (const digest of await this.store.digests()) {
      try {
        await this.store.delete(digest)
      } catch (error) {
        failure ??= error
      }
    }
    if (failure !== null) throw failure
  }

  async #revoke(digest) {
    await this.store.delete(digest)
    this.revoked.add(digest)
    this.leases.delete(digest)
    this.acked.delete(digest)
  }

  async #fill(assignment, budget) {
    if (
      this.limits !== null &&
      assignment.size_bytes > this.limits.max_object_bytes
    )
      return false
    budget.free ??= await this.freeBytes()
    if (assignment.size_bytes > budget.free) return false
    const data = await this.transport.fill(
      assignment.digest,
      assignment.size_bytes
    )
    if (
      data.length !== assignment.size_bytes ||
      digestOf(data) !== assignment.digest
    ) {
      this.warn(`filled bytes for ${assignment.digest} did not verify; dropped`)
      return false
    }
    try {
      await this.store.put(assignment.digest, data)
    } catch (error) {
      // A full or failing disk rejects this fill; the step still acknowledges
      // what the node does hold.
      this.warn(`could not store ${assignment.digest}: ${errorText(error)}`)
      return false
    }
    budget.free = Math.max(0, budget.free - data.length)
    return true
  }

  /** Answers from bytes on disk only; never downloads to answer. */
  async answerFor(challenge) {
    if (this.revoked.has(challenge.digest))
      return { outcome: "refused", refusal: "revoked" }
    const data = await this.store.read(challenge.digest)
    if (data === null) return { outcome: "refused", refusal: "not_held" }
    try {
      if (challenge.kind === "possession" && challenge.nonce_hex !== null)
        return {
          outcome: "proof",
          proof_hex: possessionProof({
            nonceHex: challenge.nonce_hex,
            data,
            offset: challenge.offset,
            length: challenge.length,
          }),
        }
      if (challenge.kind === "retrieval") {
        const window = data.subarray(
          challenge.offset,
          challenge.offset + challenge.length
        )
        if (window.length === challenge.length)
          return { outcome: "bytes", data_b64: window.toString("base64") }
      }
    } catch (error) {
      if (!(error instanceof ProofError)) throw error
    }
    return { outcome: "refused", refusal: "busy" }
  }

  /** Tells Platform to reassign everything, then deletes the cache. */
  async leave(reason = "") {
    await this.transport.leave({ reason: reason.slice(0, 200) })
    for (const digest of await this.store.digests())
      await this.store.delete(digest)
    this.leases.clear()
    this.acked.clear()
  }
}

module.exports = {
  PROTOCOL,
  MIB,
  GIB,
  MAX_OBJECT_BYTES_CEILING,
  MAX_POSSESSION_RANGE,
  MAX_RETRIEVAL_RANGE,
  REQUEST_SKEW_SECONDS,
  NONCE_BYTES,
  CHALLENGE_NONCE_BYTES,
  MAX_ACK_ITEMS,
  MAX_ASSIGNMENTS_PER_POLL,
  MAX_CHALLENGES_PER_POLL,
  MEDIA_TYPES,
  PATHS,
  REQUEST_DOMAIN,
  BIND_DOMAIN,
  HEADER_NODE,
  HEADER_TIMESTAMP,
  HEADER_NONCE,
  HEADER_SIGNATURE,
  SignatureError,
  nodeIdFor,
  canonicalRequest,
  signedHeaders,
  DeviceKey,
  bindingMessage,
  ProofError,
  digestOf,
  checkRange,
  possessionProof,
  retrievalSlice,
  WireError,
  parseLaneLimits,
  parseAssignment,
  parseChallenge,
  parseEnrollResponse,
  parsePollResponse,
  parseAckResponse,
  parseAnswerResponse,
  parseNodeStatusResponse,
  enrollRequest,
  pythonRound,
  pythonSum,
  scoreWindow,
  hypotheticalShares,
  StoreError,
  checkObject,
  STALE_TEMP_SECONDS,
  DirectoryStore,
  TransportError,
  ERROR_CODE_LANE_OFF,
  isLaneOff,
  endsStep,
  platformOrigin,
  HttpTransport,
  EdgeNode,
}
