/**
 * `dse1` (Ditto Sync Envelope v1) sealing and opening, plus the signed device
 * roster every envelope is checked against (DITTO-3566, design doc section 4).
 *
 * The wire format is the relay's (`pkg/services/sovereignsync/dse1`): a
 * deterministic CBOR map with integer keys 0..12. The relay parses only the
 * outer routing header and checks the device signature against the signed
 * roster; it never has the epoch key. Every header field is bound into the
 * AES-256-GCM AAD, so the relay cannot move ciphertext between users,
 * namespaces, tables or epochs, and each inner payload carries the SHA-256 of
 * the same device's previous envelope, so a dropped envelope is detected.
 */
import type { RosterEntryWire } from "@/api/sovereignMemory"
import {
  alloc,
  bind,
  type Bytes,
  concat,
  copyBytes,
  equalBytes,
  fromB64,
  fromB64u,
  fromHex,
  fromUtf8,
  toB64,
  toB64u,
  toHex,
  u16be,
  u32be,
  u64be,
  u8,
  utf8,
  zeroize,
} from "./bytes"
import {
  aesGcmOpen,
  aesGcmSeal,
  hkdfExpand,
  KEY_BYTES,
  sha256,
  sign,
  type SigningKeyPair,
  verify,
} from "./crypto"

export type SyncErrorCode =
  | "ERR_SYNC_GHOST_DEVICE"
  | "ERR_SYNC_REVOKED_DEVICE"
  | "ERR_SYNC_BAD_SIGNATURE"
  | "ERR_SYNC_AAD_MISMATCH"
  | "ERR_SYNC_NO_EPOCH_KEY"
  | "ERR_SYNC_CHAIN_GAP"
  | "ERR_SYNC_REPLAY"
  | "ERR_SYNC_MALFORMED"
  | "ERR_SYNC_CURSOR_STALLED"
  /** An agent has access again after the relay showed it without. Its space
   *  can't be written until the owner removes it. */
  | "ERR_SYNC_AGENT_RETURNED"
  | "ERR_ROSTER_MALFORMED"
  | "ERR_ROSTER_BROKEN_CHAIN"
  | "ERR_ROSTER_BAD_SIGNATURE"
  | "ERR_ROSTER_UNAUTHORIZED_SIGNER"

export class SyncError extends Error {
  constructor(
    readonly code: SyncErrorCode,
    message: string = code
  ) {
    super(message)
    this.name = "SyncError"
  }
}

export const OP_DELTA_BATCH = 1
export const OP_TOMBSTONE = 2
export const OP_SNAPSHOT_CHUNK = 3
export const OP_EPOCH_ROTATE = 4
export type OpKind = 1 | 2 | 3 | 4

/** Tables the relay accepts in the outer header. */
export const SYNC_TABLES = [
  "memory_pairs",
  "subjects",
  "subject_memory_pair_links",
  "local_channel_messages",
  "tombstones",
  "snapshot_chunk",
  "device_roster",
  "opaque",
] as const
export type SyncTable = (typeof SYNC_TABLES)[number]

export const ZERO_HASH = "0".repeat(64)
const CIPHER_SUITE_AES256GCM = 1
const NONCE_BYTES = 12
const SIGNATURE_BYTES = 64
const NAMESPACE_BYTES = 32
const DEVICE_ID_BYTES = 16
/** Largest padded plaintext the relay accepts (1 MiB). */
export const MAX_PADDED_PAYLOAD = 1024 * 1024
/** Encoded-envelope bound, matching the relay's `MaxEnvelopeSize`. */
const MAX_ENVELOPE_BYTES = MAX_PADDED_PAYLOAD + 64 * 1024

// ---------------------------------------------------------------------------
// Device ids: `dev_` + 32 lowercase hex on the roster, 16 raw bytes in headers
// ---------------------------------------------------------------------------

const DEVICE_ID_PATTERN = /^dev_[0-9a-f]{32}$/

export const isDeviceId = (value: string) => DEVICE_ID_PATTERN.test(value)

export const deviceIdFromBytes = (raw: Uint8Array) => `dev_${toHex(raw)}`

export function deviceIdBytes(deviceId: string): Bytes {
  if (!isDeviceId(deviceId)) throw new SyncError("ERR_SYNC_MALFORMED")
  return fromHex(deviceId.slice(4))
}

// ---------------------------------------------------------------------------
// Envelope model and deterministic CBOR (RFC 8949 core deterministic)
// ---------------------------------------------------------------------------

export interface EnvelopeHeader {
  userId: string
  /** 64 lowercase hex characters. */
  namespaceId: string
  epoch: number
  /** `dev_` + 32 lowercase hex characters. */
  deviceId: string
  seq: number
  table: SyncTable
  opKind: OpKind
}

export interface Dse1Envelope extends EnvelopeHeader {
  nonce: Bytes
  ciphertext: Bytes
  deviceSig: Bytes
}

const MAJOR_UINT = 0
const MAJOR_BYTES = 2
const MAJOR_TEXT = 3
const MAJOR_MAP = 5

function cborHead(major: number, value: number): Bytes {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new SyncError("ERR_SYNC_MALFORMED")
  const m = major << 5
  if (value < 24) return u8(m | value)
  if (value < 0x100) return concat(u8(m | 24), u8(value))
  if (value < 0x10000) return concat(u8(m | 25), u16be(value))
  if (value < 0x100000000) return concat(u8(m | 26), u32be(value))
  return concat(u8(m | 27), u64be(value))
}

const cborUint = (value: number) => cborHead(MAJOR_UINT, value)
const cborBytes = (value: Uint8Array) =>
  concat(cborHead(MAJOR_BYTES, value.length), value)
const cborText = (value: string) => {
  const bytes = utf8(value)
  return concat(cborHead(MAJOR_TEXT, bytes.length), bytes)
}

/** Encode exactly as the relay's `dse1.Seal` does (keys 0..12, shortest form). */
export function encodeEnvelope(envelope: Dse1Envelope): Bytes {
  const fields: [number, Bytes][] = [
    [0, cborBytes(utf8("dse1"))],
    [1, cborUint(1)],
    [2, cborUint(CIPHER_SUITE_AES256GCM)],
    [3, cborText(envelope.userId)],
    [4, cborBytes(fromHex(envelope.namespaceId))],
    [5, cborUint(envelope.epoch)],
    [6, cborBytes(deviceIdBytes(envelope.deviceId))],
    [7, cborUint(envelope.seq)],
    [8, cborText(envelope.table)],
    [9, cborUint(envelope.opKind)],
    [10, cborBytes(envelope.nonce)],
    [11, cborBytes(envelope.ciphertext)],
    [12, cborBytes(envelope.deviceSig)],
  ]
  return concat(
    cborHead(MAJOR_MAP, fields.length),
    ...fields.flatMap(([key, value]) => [cborUint(key), value])
  )
}

type CborValue =
  | { major: typeof MAJOR_UINT; value: number }
  | { major: typeof MAJOR_BYTES; value: Bytes }
  | { major: typeof MAJOR_TEXT; value: string }

class CborReader {
  offset = 0
  constructor(readonly data: Bytes) {}

  private take(length: number): Bytes {
    if (this.offset + length > this.data.length)
      throw new SyncError("ERR_SYNC_MALFORMED")
    const out = this.data.subarray(this.offset, this.offset + length)
    this.offset += length
    return out
  }

  head(): { major: number; value: number } {
    const first = this.take(1)[0]!
    const major = first >> 5
    const info = first & 0x1f
    if (info < 24) return { major, value: info }
    const width = info === 24 ? 1 : info === 25 ? 2 : info === 26 ? 4 : 0
    if (info === 27) {
      const big = new DataView(copyBytes(this.take(8)).buffer).getBigUint64(0)
      if (big > BigInt(Number.MAX_SAFE_INTEGER) || big < 0x100000000n)
        throw new SyncError("ERR_SYNC_MALFORMED")
      return { major, value: Number(big) }
    }
    // 28..31 are reserved or indefinite-length, which the relay forbids.
    if (width === 0) throw new SyncError("ERR_SYNC_MALFORMED")
    const bytes = this.take(width)
    let value = 0
    for (const byte of bytes) value = value * 256 + byte
    // Only the shortest form is accepted: the envelope hash chains the exact
    // bytes, so a relay re-encoding a signed envelope (same fields, longer
    // heads) would otherwise break the next envelope's chain.
    const floor = width === 1 ? 24 : width === 2 ? 0x100 : 0x10000
    if (value < floor) throw new SyncError("ERR_SYNC_MALFORMED")
    return { major, value }
  }

  value(): CborValue {
    const { major, value } = this.head()
    if (major === MAJOR_UINT) return { major, value }
    if (major === MAJOR_BYTES)
      return { major, value: copyBytes(this.take(value)) }
    if (major === MAJOR_TEXT) {
      try {
        return { major, value: fromUtf8(this.take(value)) }
      } catch {
        throw new SyncError("ERR_SYNC_MALFORMED")
      }
    }
    throw new SyncError("ERR_SYNC_MALFORMED")
  }
}

/**
 * Parse an envelope with the relay's shape rules (`dse1.Parse`). Verifies
 * nothing cryptographic.
 */
export function decodeEnvelope(raw: Bytes): Dse1Envelope {
  if (raw.length === 0 || raw.length > MAX_ENVELOPE_BYTES)
    throw new SyncError("ERR_SYNC_MALFORMED")
  const reader = new CborReader(raw)
  const map = reader.head()
  // Exactly the relay's 13 keys, in ascending order (core deterministic).
  if (map.major !== MAJOR_MAP || map.value !== 13)
    throw new SyncError("ERR_SYNC_MALFORMED")
  const fields = new Map<number, CborValue>()
  for (let i = 0; i < map.value; i++) {
    const key = reader.head()
    if (key.major !== MAJOR_UINT || key.value !== i)
      throw new SyncError("ERR_SYNC_MALFORMED")
    fields.set(key.value, reader.value())
  }
  if (reader.offset !== raw.length) throw new SyncError("ERR_SYNC_MALFORMED")
  const get = <M extends CborValue["major"]>(key: number, major: M) => {
    const field = fields.get(key)
    if (!field || field.major !== major)
      throw new SyncError("ERR_SYNC_MALFORMED")
    return field.value as Extract<CborValue, { major: M }>["value"]
  }
  const magic = get(0, MAJOR_BYTES)
  const table = get(8, MAJOR_TEXT)
  const namespaceId = get(4, MAJOR_BYTES)
  const deviceId = get(6, MAJOR_BYTES)
  const userId = get(3, MAJOR_TEXT)
  const envelope = {
    userId,
    namespaceId: toHex(namespaceId),
    epoch: get(5, MAJOR_UINT),
    deviceId: deviceIdFromBytes(deviceId),
    seq: get(7, MAJOR_UINT),
    table: table as SyncTable,
    opKind: get(9, MAJOR_UINT) as OpKind,
    nonce: get(10, MAJOR_BYTES),
    ciphertext: get(11, MAJOR_BYTES),
    deviceSig: get(12, MAJOR_BYTES),
  }
  if (
    fromUtf8(magic) !== "dse1" ||
    get(1, MAJOR_UINT) !== 1 ||
    get(2, MAJOR_UINT) !== CIPHER_SUITE_AES256GCM ||
    userId.length === 0 ||
    utf8(userId).length > 256 ||
    namespaceId.length !== NAMESPACE_BYTES ||
    deviceId.length !== DEVICE_ID_BYTES ||
    envelope.epoch < 1 ||
    envelope.epoch > 0xffffffff ||
    !(SYNC_TABLES as readonly string[]).includes(table) ||
    envelope.opKind < OP_DELTA_BATCH ||
    envelope.opKind > OP_EPOCH_ROTATE ||
    envelope.nonce.length !== NONCE_BYTES ||
    envelope.deviceSig.length !== SIGNATURE_BYTES ||
    envelope.ciphertext.length < 16
  )
    throw new SyncError("ERR_SYNC_MALFORMED")
  return envelope
}

/** Length-prefixed AAD field: uint16_be(len) || bytes || 0x00. */
const field = (value: Bytes) => concat(u16be(value.length), value, alloc(1))

/**
 * Canonical AAD (`dse1.AAD`):
 * "dse1" 0x00 | lp(user_id) | lp(namespace_id) | lp(device_id) | lp(table)
 * | u32(epoch) 0x00 | u64(seq) 0x00 | u8(op_kind) 0x00 | u8(cipher_suite)
 */
export function envelopeAAD(header: EnvelopeHeader): Bytes {
  return concat(
    utf8("dse1"),
    alloc(1),
    field(utf8(header.userId)),
    field(fromHex(header.namespaceId)),
    field(deviceIdBytes(header.deviceId)),
    field(utf8(header.table)),
    u32be(header.epoch),
    alloc(1),
    u64be(header.seq),
    alloc(1),
    u8(header.opKind),
    alloc(1),
    u8(CIPHER_SUITE_AES256GCM)
  )
}

/** `dse1.SigDigest`: SHA-256("dse1-sig" 0x00 || AAD || nonce || ciphertext). */
const signingInput = (aad: Bytes, nonce: Bytes, ciphertext: Bytes) =>
  sha256(concat(utf8("dse1-sig"), alloc(1), aad, nonce, ciphertext))

/** `Envelope.VerifyDeviceSignature`: the relay's only cryptographic check. */
export async function verifyEnvelopeSignature(
  envelope: Dse1Envelope,
  signPub: Bytes
): Promise<boolean> {
  return verify(
    signPub,
    envelope.deviceSig,
    await signingInput(
      envelopeAAD(envelope),
      envelope.nonce,
      envelope.ciphertext
    )
  )
}

/** SHA-256 of the encoded envelope: what the next envelope chains to. */
export async function envelopeHash(raw: Bytes): Promise<string> {
  return toHex(await sha256(raw))
}

// ---------------------------------------------------------------------------
// Per-device sender ratchet (forward secrecy within an epoch)
// ---------------------------------------------------------------------------

/**
 * `dse1.MessageKey` chain start:
 * CK_0 = HKDF-Expand(EK, Bind("ditto-sync-chain-v1", uid, ns, u32(epoch), device)).
 */
export function initialChainKey(
  epochKey: Bytes,
  userId: string,
  namespaceId: string,
  epoch: number,
  deviceId: string
): Promise<Bytes> {
  if (epochKey.length !== KEY_BYTES) throw new SyncError("ERR_SYNC_MALFORMED")
  return hkdfExpand(
    epochKey,
    bind(
      "ditto-sync-chain-v1",
      utf8(userId),
      fromHex(namespaceId),
      u32be(epoch),
      deviceIdBytes(deviceId)
    ),
    32
  )
}

/** MK[i] = Expand(CK[i], "msg"), CK[i+1] = Expand(CK[i], "step"). */
export async function ratchetStep(chainKey: Bytes) {
  const messageKey = await hkdfExpand(chainKey, utf8("msg"), 32)
  const nextChainKey = await hkdfExpand(chainKey, utf8("step"), 32)
  return { messageKey, nextChainKey }
}

/** What a device persists to keep sending: never an old chain key. */
export interface SenderState {
  namespaceId: string
  epoch: number
  nextSeq: number
  chainKey: string
  prevHash: string
}

export async function newSenderState(
  epochKey: Bytes,
  userId: string,
  namespaceId: string,
  epoch: number,
  deviceId: string
): Promise<SenderState> {
  const ck = await initialChainKey(
    epochKey,
    userId,
    namespaceId,
    epoch,
    deviceId
  )
  try {
    return {
      namespaceId,
      epoch,
      nextSeq: 0,
      chainKey: toB64u(ck),
      prevHash: ZERO_HASH,
    }
  } finally {
    zeroize(ck)
  }
}

// ---------------------------------------------------------------------------
// Inner payload, padding
// ---------------------------------------------------------------------------

export interface Hlc {
  physicalMs: number
  logical: number
  deviceId: string
}

export interface LogicalOp {
  /** Stable row id the CRDT merges on. */
  id: string
  /** Column group values; `null` with `deleted` for a tombstone. */
  value: Record<string, unknown> | null
  deleted?: boolean
  /** Snapshot ops keep the original write time and writer. */
  at?: number
  by?: string
}

export interface InnerPayload {
  hlc: Hlc
  prevEnvHash: string
  schemaVersion: number
  ops: LogicalOp[]
}

/** The fields callers read; anything else is a malformed (if signed) envelope. */
function isInnerPayload(value: unknown): value is InnerPayload {
  const p = value as InnerPayload | null
  return (
    typeof p === "object" &&
    p !== null &&
    typeof p.hlc === "object" &&
    p.hlc !== null &&
    Number.isFinite(p.hlc.physicalMs) &&
    typeof p.prevEnvHash === "string" &&
    Array.isArray(p.ops) &&
    p.ops.every(
      (op) =>
        typeof op === "object" &&
        op !== null &&
        typeof op.id === "string" &&
        (op.value === null || typeof op.value === "object") &&
        (op.at === undefined || Number.isFinite(op.at)) &&
        (op.by === undefined || typeof op.by === "string")
    )
  )
}

/** ISO/IEC 7816-4 padding up to 256 B, then powers of two (max 1 MiB). */
export function pad(data: Bytes): Bytes {
  let bucket = 256
  while (bucket < data.length + 1) bucket *= 2
  if (bucket > MAX_PADDED_PAYLOAD) throw new SyncError("ERR_SYNC_MALFORMED")
  const out = alloc(bucket)
  out.set(data)
  out[data.length] = 0x80
  return out
}

export function unpad(data: Bytes): Bytes {
  for (let i = data.length - 1; i >= 0; i--) {
    if (data[i] === 0x80) return data.slice(0, i)
    if (data[i] !== 0) break
  }
  throw new SyncError("ERR_SYNC_MALFORMED")
}

// ---------------------------------------------------------------------------
// Seal / open
// ---------------------------------------------------------------------------

export interface SealInput {
  header: Omit<EnvelopeHeader, "seq" | "epoch" | "namespaceId">
  sender: SenderState
  signingKey: SigningKeyPair
  ops: LogicalOp[]
  now?: number
  schemaVersion?: number
}

/**
 * Seal the next envelope for this device and advance its ratchet. The
 * returned `sender` replaces the caller's stored state; the used chain and
 * message keys are wiped. `raw` is the CBOR the relay stores.
 */
export async function sealEnvelope(
  input: SealInput
): Promise<{ envelope: Dse1Envelope; raw: Bytes; sender: SenderState }> {
  const { sender } = input
  const header: EnvelopeHeader = {
    ...input.header,
    namespaceId: sender.namespaceId,
    epoch: sender.epoch,
    seq: sender.nextSeq,
  }
  const payload: InnerPayload = {
    hlc: {
      physicalMs: input.now ?? Date.now(),
      logical: 0,
      deviceId: header.deviceId,
    },
    prevEnvHash: sender.prevHash,
    schemaVersion: input.schemaVersion ?? 1,
    ops: input.ops,
  }
  const chainKey = fromB64u(sender.chainKey)
  const { messageKey, nextChainKey } = await ratchetStep(chainKey)
  const aad = envelopeAAD(header)
  try {
    const { nonce, ciphertext } = await aesGcmSeal(
      messageKey,
      pad(utf8(JSON.stringify(payload))),
      aad
    )
    const deviceSig = await sign(
      input.signingKey.privateKey,
      await signingInput(aad, nonce, ciphertext)
    )
    const envelope: Dse1Envelope = { ...header, nonce, ciphertext, deviceSig }
    const raw = encodeEnvelope(envelope)
    return {
      envelope,
      raw,
      sender: {
        ...sender,
        nextSeq: sender.nextSeq + 1,
        chainKey: toB64u(nextChainKey),
        prevHash: await envelopeHash(raw),
      },
    }
  } finally {
    zeroize(chainKey, messageKey, nextChainKey)
  }
}

/** Receiving side for one sending device in one (namespace, epoch). */
export interface ReceiverState {
  deviceId: string
  epoch: number
  nextSeq: number
  chainKey: string
  prevHash: string
}

export const receiverKey = (
  namespaceId: string,
  epoch: number,
  deviceId: string
) => `${namespaceId}:${epoch}:${deviceId}`

export interface OpenContext {
  userId: string
  roster: VerifiedRoster
  /** Epoch key for `envelope.epoch`; undefined when this device has none. */
  epochKey: (epoch: number) => Bytes | undefined
  receivers: Map<string, ReceiverState>
  /**
   * For a revoked device: the first sequence number this device will NOT
   * accept from it in that (namespace, epoch). It is a receiver-side
   * watermark taken when this device first saw the revocation, so a revoked
   * device that still holds an old epoch key cannot backdate new envelopes.
   * Undefined means nothing from that device in that epoch is accepted.
   */
  revokedCutoff: (key: string) => number | undefined
}

/**
 * Verify and decrypt one envelope, in relay order. Rejects devices that are
 * not in the verified roster, revoked devices past their watermark, bad
 * signatures, AAD tampering, replays, and gaps in a device's hash chain.
 */
export async function openEnvelope(
  raw: Bytes,
  context: OpenContext
): Promise<{ envelope: Dse1Envelope; payload: InnerPayload }> {
  const envelope = decodeEnvelope(raw)
  if (envelope.userId !== context.userId)
    throw new SyncError("ERR_SYNC_AAD_MISMATCH")
  const device = context.roster.devices.get(envelope.deviceId)
  if (!device) throw new SyncError("ERR_SYNC_GHOST_DEVICE")
  const key = receiverKey(
    envelope.namespaceId,
    envelope.epoch,
    envelope.deviceId
  )
  if (device.status !== "active") {
    const cutoff = context.revokedCutoff(key)
    if (cutoff === undefined || envelope.seq >= cutoff)
      throw new SyncError("ERR_SYNC_REVOKED_DEVICE")
  }
  const aad = envelopeAAD(envelope)
  if (
    !(await verify(
      fromB64(device.signPub),
      envelope.deviceSig,
      await signingInput(aad, envelope.nonce, envelope.ciphertext)
    ))
  )
    throw new SyncError("ERR_SYNC_BAD_SIGNATURE")

  let receiver = context.receivers.get(key)
  if (!receiver) {
    const epochKey = context.epochKey(envelope.epoch)
    if (!epochKey) throw new SyncError("ERR_SYNC_NO_EPOCH_KEY")
    const ck = await initialChainKey(
      epochKey,
      context.userId,
      envelope.namespaceId,
      envelope.epoch,
      envelope.deviceId
    )
    receiver = {
      deviceId: envelope.deviceId,
      epoch: envelope.epoch,
      nextSeq: 0,
      chainKey: toB64u(ck),
      prevHash: ZERO_HASH,
    }
    zeroize(ck)
  }
  if (envelope.seq < receiver.nextSeq) throw new SyncError("ERR_SYNC_REPLAY")
  if (envelope.seq > receiver.nextSeq) throw new SyncError("ERR_SYNC_CHAIN_GAP")

  const chainKey = fromB64u(receiver.chainKey)
  const { messageKey, nextChainKey } = await ratchetStep(chainKey)
  let payload: InnerPayload
  try {
    let plaintext: Bytes
    try {
      plaintext = await aesGcmOpen(
        messageKey,
        envelope.nonce,
        envelope.ciphertext,
        aad
      )
    } catch {
      throw new SyncError("ERR_SYNC_AAD_MISMATCH")
    }
    try {
      payload = JSON.parse(fromUtf8(unpad(plaintext))) as InnerPayload
    } catch {
      throw new SyncError("ERR_SYNC_MALFORMED")
    }
    if (!isInnerPayload(payload)) throw new SyncError("ERR_SYNC_MALFORMED")
  } finally {
    zeroize(chainKey, messageKey)
  }
  if (payload.prevEnvHash !== receiver.prevHash) {
    zeroize(nextChainKey)
    throw new SyncError("ERR_SYNC_CHAIN_GAP")
  }
  context.receivers.set(key, {
    ...receiver,
    nextSeq: receiver.nextSeq + 1,
    chainKey: toB64u(nextChainKey),
    prevHash: await envelopeHash(raw),
  })
  zeroize(nextChainKey)
  return { envelope, payload }
}

// ---------------------------------------------------------------------------
// Signed append-only device roster (`sovereigncrypto.VerifyRoster`)
// ---------------------------------------------------------------------------

export interface RosterDevice {
  /** `dev_` + 32 lowercase hex characters. */
  deviceId: string
  /** Standard base64, as on the wire. */
  signPub: string
  kemPub: string
  status: "active" | "revoked"
  addedSeq: number
  revokedSeq: number | null
  /** True when the root identity (not another device) signed the add. */
  addedByRoot: boolean
}

export interface VerifiedRoster {
  devices: Map<string, RosterDevice>
  /** Hex SHA-256 of the last entry, as the relay reports `rosterHead`. */
  headHash: string
  nextSeq: number
}

type UnsignedRosterEntry = Omit<RosterEntryWire, "signature">

function wire(value: string, length: number): Bytes {
  let bytes: Bytes
  try {
    bytes = fromB64(value)
  } catch {
    throw new SyncError("ERR_ROSTER_MALFORMED")
  }
  if (bytes.length !== length) throw new SyncError("ERR_ROSTER_MALFORMED")
  return bytes
}

/**
 * `RosterEntry.Hash`: SHA-256(Bind("ditto-sovereign-roster-v1", user, u64(seq),
 * prev, device, signPub, kemPub, action, signer)). The signature covers it.
 */
export async function rosterEntryHash(
  entry: UnsignedRosterEntry,
  userId: string
): Promise<Bytes> {
  if (
    !isDeviceId(entry.deviceId) ||
    (entry.action !== "ADD" && entry.action !== "REVOKE") ||
    !Number.isSafeInteger(entry.entrySeq) ||
    entry.entrySeq < 0
  )
    throw new SyncError("ERR_ROSTER_MALFORMED")
  return sha256(
    bind(
      "ditto-sovereign-roster-v1",
      utf8(userId),
      u64be(entry.entrySeq),
      wire(entry.prevHash, 32),
      utf8(entry.deviceId),
      wire(entry.deviceSignPub, 32),
      wire(entry.deviceKemPub, 32),
      utf8(entry.action),
      wire(entry.signerPub, 32)
    )
  )
}

export async function signRosterEntry(
  entry: UnsignedRosterEntry,
  signer: SigningKeyPair,
  userId: string
): Promise<RosterEntryWire> {
  if (entry.signerPub !== toB64(signer.publicKey))
    throw new SyncError("ERR_ROSTER_UNAUTHORIZED_SIGNER")
  const signature = await sign(
    signer.privateKey,
    await rosterEntryHash(entry, userId)
  )
  return { ...entry, signature: toB64(signature) }
}

/**
 * Replay the roster from genesis under the root identity key, with the
 * relay's rules: each entry extends the previous hash at the next sequence,
 * is signed by the root identity or a device active at that point (genesis by
 * the root, and it must ADD), ADDs only an inactive device and REVOKEs only an
 * active one. A relay that inserts, reorders, drops or edits an entry fails
 * here, before any epoch key is sealed to a device.
 */
export async function verifyRoster(
  entries: readonly RosterEntryWire[],
  identityPub: Bytes,
  userId: string
): Promise<VerifiedRoster> {
  if (identityPub.length !== 32) throw new SyncError("ERR_ROSTER_MALFORMED")
  const identity = toB64(identityPub)
  const devices = new Map<string, RosterDevice>()
  let head = alloc(32)
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index]!
    if (entry.entrySeq !== index || !equalBytes(wire(entry.prevHash, 32), head))
      throw new SyncError("ERR_ROSTER_BROKEN_CHAIN")
    const signer = wire(entry.signerPub, 32)
    const signerIsRoot = equalBytes(signer, identityPub)
    if (index === 0 && (!signerIsRoot || entry.action !== "ADD"))
      throw new SyncError("ERR_ROSTER_UNAUTHORIZED_SIGNER")
    if (
      !signerIsRoot &&
      ![...devices.values()].some(
        (device) =>
          device.status === "active" && device.signPub === entry.signerPub
      )
    )
      throw new SyncError("ERR_ROSTER_UNAUTHORIZED_SIGNER")
    const { signature, ...unsigned } = entry
    const hash = await rosterEntryHash(unsigned, userId)
    if (!(await verify(signer, wire(signature, 64), hash)))
      throw new SyncError("ERR_ROSTER_BAD_SIGNATURE")
    const existing = devices.get(entry.deviceId)
    if (entry.action === "ADD") {
      if (existing?.status === "active")
        throw new SyncError("ERR_ROSTER_BROKEN_CHAIN")
      devices.set(entry.deviceId, {
        deviceId: entry.deviceId,
        signPub: entry.deviceSignPub,
        kemPub: entry.deviceKemPub,
        status: "active",
        addedSeq: entry.entrySeq,
        revokedSeq: null,
        addedByRoot: entry.signerPub === identity,
      })
    } else {
      if (!existing || existing.status !== "active")
        throw new SyncError("ERR_ROSTER_BROKEN_CHAIN")
      devices.set(entry.deviceId, {
        ...existing,
        status: "revoked",
        revokedSeq: entry.entrySeq,
      })
    }
    head = hash
  }
  return { devices, headHash: toHex(head), nextSeq: entries.length }
}

export async function buildRosterEntry(input: {
  roster: VerifiedRoster
  userId: string
  action: "ADD" | "REVOKE"
  deviceId: string
  signPub: string
  kemPub: string
  signer: SigningKeyPair
}): Promise<RosterEntryWire> {
  return signRosterEntry(
    {
      entrySeq: input.roster.nextSeq,
      prevHash: toB64(fromHex(input.roster.headHash)),
      action: input.action,
      deviceId: input.deviceId,
      deviceSignPub: input.signPub,
      deviceKemPub: input.kemPub,
      signerPub: toB64(input.signer.publicKey),
    },
    input.signer,
    input.userId
  )
}

export const emptyRoster = (): VerifiedRoster => ({
  devices: new Map(),
  headHash: ZERO_HASH,
  nextSeq: 0,
})
