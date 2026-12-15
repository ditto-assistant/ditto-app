/**
 * `dse1` (Ditto Sync Envelope v1) sealing and opening, plus the signed device
 * roster every envelope is checked against (DITTO-3566, design doc section 4).
 *
 * The relay sees only the outer routing header. Every header field is bound
 * into the AES-256-GCM AAD (length-prefixed, NUL-delimited), and the whole
 * envelope is signed with the sending device's Ed25519 key, so the relay
 * cannot move ciphertext between users, namespaces, tables or epochs, cannot
 * forge a device, and cannot silently drop an envelope: each inner payload
 * carries the SHA-256 of the same device's previous envelope.
 */
import type {
  DevicePlatform,
  Dse1Envelope,
  RosterEntry,
  SyncTable,
} from "@/api/sovereignMemory"
import {
  alloc,
  type Bytes,
  concat,
  equalBytes,
  fromB64u,
  fromHex,
  fromUtf8,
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
  | "ERR_SYNC_CHAIN_GAP"
  | "ERR_SYNC_REPLAY"
  | "ERR_SYNC_MALFORMED"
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

export const ZERO_HASH = "0".repeat(64)
const CIPHER_SUITE_AES256GCM = 1

/** Length-prefixed field: uint16_be(len) || bytes || 0x00. */
const field = (value: Bytes) => concat(u16be(value.length), value, alloc(1))

export interface EnvelopeHeader {
  userId: string
  namespaceId: string
  epoch: number
  deviceId: string
  seq: number
  table: SyncTable
  opKind: OpKind
}

/**
 * Canonical AAD (design doc 4.1):
 * "dse1" 0x00 | lp(user_id) | lp(namespace_id) | lp(device_id) | lp(table)
 * | u32(epoch) 0x00 | u64(seq) 0x00 | u8(op_kind) 0x00 | u8(cipher_suite)
 */
export function envelopeAAD(header: EnvelopeHeader): Bytes {
  return concat(
    utf8("dse1"),
    alloc(1),
    field(utf8(header.userId)),
    field(fromHex(header.namespaceId)),
    field(fromHex(header.deviceId)),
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

const signingInput = (aad: Bytes, nonce: Bytes, ciphertext: Bytes) =>
  sha256(concat(utf8("dse1-sig"), alloc(1), aad, nonce, ciphertext))

/** SHA-256 over the full signed envelope: what the next envelope chains to. */
export async function envelopeHash(envelope: Dse1Envelope): Promise<string> {
  return toHex(
    await sha256(
      concat(
        envelopeAAD(envelope),
        fromB64u(envelope.nonce),
        fromB64u(envelope.ciphertext),
        fromB64u(envelope.deviceSig)
      )
    )
  )
}

// ---------------------------------------------------------------------------
// Per-device sender ratchet (forward secrecy within an epoch)
// ---------------------------------------------------------------------------

/** CK[ns, e, d, 0] = HKDF-Expand(EK, "ditto-sync-chain-v1" | uid | ns | e | d). */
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
    concat(
      utf8("ditto-sync-chain-v1"),
      field(utf8(userId)),
      field(fromHex(namespaceId)),
      u32be(epoch),
      field(fromHex(deviceId))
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
  return {
    namespaceId,
    epoch,
    nextSeq: 0,
    chainKey: toB64u(ck),
    prevHash: ZERO_HASH,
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
}

export interface InnerPayload {
  hlc: Hlc
  prevEnvHash: string
  schemaVersion: number
  ops: LogicalOp[]
}

const MAX_ENVELOPE_PLAINTEXT = 1024 * 1024

/** ISO/IEC 7816-4 padding up to 256 B, then powers of two (max 1 MiB). */
export function pad(data: Bytes): Bytes {
  let bucket = 256
  while (bucket < data.length + 1) bucket *= 2
  if (bucket > MAX_ENVELOPE_PLAINTEXT) throw new SyncError("ERR_SYNC_MALFORMED")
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
 * message keys are wiped.
 */
export async function sealEnvelope(
  input: SealInput
): Promise<{ envelope: Dse1Envelope; sender: SenderState }> {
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
    const signature = await sign(
      input.signingKey.privateKey,
      await signingInput(aad, nonce, ciphertext)
    )
    const envelope: Dse1Envelope = {
      magic: "dse1",
      version: 1,
      cipherSuite: 1,
      ...header,
      nonce: toB64u(nonce),
      ciphertext: toB64u(ciphertext),
      deviceSig: toB64u(signature),
    }
    return {
      envelope,
      sender: {
        ...sender,
        nextSeq: sender.nextSeq + 1,
        chainKey: toB64u(nextChainKey),
        prevHash: await envelopeHash(envelope),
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

export interface OpenContext {
  userId: string
  roster: VerifiedRoster
  /** Epoch key for `envelope.epoch`; undefined when this device has none. */
  epochKey: (epoch: number) => Bytes | undefined
  receivers: Map<string, ReceiverState>
  /**
   * Newest epoch this device knows for the namespace. A revoked device's
   * envelopes are history only when they belong to an older epoch (rotation
   * follows every revoke) and were written before the revocation.
   */
  latestEpoch?: number
}

/**
 * Verify and decrypt one envelope, in relay order. Rejects devices that are
 * not active in the verified roster, bad signatures, AAD tampering, replays,
 * and gaps in a device's hash chain.
 */
export async function openEnvelope(
  envelope: Dse1Envelope,
  context: OpenContext
): Promise<InnerPayload> {
  if (envelope.userId !== context.userId)
    throw new SyncError("ERR_SYNC_AAD_MISMATCH")
  const device = context.roster.devices.get(envelope.deviceId)
  if (!device) throw new SyncError("ERR_SYNC_GHOST_DEVICE")
  const revoked = device.status !== "active"
  if (
    revoked &&
    (context.latestEpoch === undefined || envelope.epoch >= context.latestEpoch)
  )
    throw new SyncError("ERR_SYNC_REVOKED_DEVICE")
  const aad = envelopeAAD(envelope)
  const nonce = fromB64u(envelope.nonce)
  const ciphertext = fromB64u(envelope.ciphertext)
  if (
    !(await verify(
      fromB64u(device.signPub),
      fromB64u(envelope.deviceSig),
      await signingInput(aad, nonce, ciphertext)
    ))
  )
    throw new SyncError("ERR_SYNC_BAD_SIGNATURE")

  const key = `${envelope.namespaceId}:${envelope.epoch}:${envelope.deviceId}`
  let receiver = context.receivers.get(key)
  if (!receiver) {
    const epochKey = context.epochKey(envelope.epoch)
    if (!epochKey) throw new SyncError("ERR_SYNC_AAD_MISMATCH")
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
  }
  if (envelope.seq < receiver.nextSeq) throw new SyncError("ERR_SYNC_REPLAY")
  if (envelope.seq > receiver.nextSeq) throw new SyncError("ERR_SYNC_CHAIN_GAP")

  const chainKey = fromB64u(receiver.chainKey)
  const { messageKey, nextChainKey } = await ratchetStep(chainKey)
  let payload: InnerPayload
  try {
    let plaintext: Bytes
    try {
      plaintext = await aesGcmOpen(messageKey, nonce, ciphertext, aad)
    } catch {
      throw new SyncError("ERR_SYNC_AAD_MISMATCH")
    }
    try {
      payload = JSON.parse(fromUtf8(unpad(plaintext))) as InnerPayload
    } catch {
      throw new SyncError("ERR_SYNC_MALFORMED")
    }
  } finally {
    zeroize(chainKey, messageKey)
  }
  if (payload.prevEnvHash !== receiver.prevHash) {
    zeroize(nextChainKey)
    throw new SyncError("ERR_SYNC_CHAIN_GAP")
  }
  if (
    revoked &&
    device.revokedAt &&
    payload.hlc.physicalMs > Date.parse(device.revokedAt)
  ) {
    zeroize(nextChainKey)
    throw new SyncError("ERR_SYNC_REVOKED_DEVICE")
  }
  context.receivers.set(key, {
    ...receiver,
    nextSeq: receiver.nextSeq + 1,
    chainKey: toB64u(nextChainKey),
    prevHash: await envelopeHash(envelope),
  })
  zeroize(nextChainKey)
  return payload
}

// ---------------------------------------------------------------------------
// Signed append-only device roster
// ---------------------------------------------------------------------------

export interface RosterDevice {
  deviceId: string
  platform: DevicePlatform
  signPub: string
  kemPub: string
  status: "active" | "revoked"
  addedAt: string
  revokedAt: string | null
  /** True when the root identity (not another device) signed the add. */
  addedByRoot: boolean
}

export interface VerifiedRoster {
  devices: Map<string, RosterDevice>
  headHash: string
  nextSeq: number
}

type UnsignedRosterEntry = Omit<RosterEntry, "signature">

function rosterBytes(entry: UnsignedRosterEntry): Bytes {
  return concat(
    utf8("dse1-roster"),
    alloc(1),
    u32be(entry.seq),
    fromHex(entry.prevHash),
    field(utf8(entry.action)),
    field(fromHex(entry.deviceId)),
    field(utf8(entry.platform)),
    field(fromB64u(entry.signPub)),
    field(fromB64u(entry.kemPub)),
    field(fromB64u(entry.signerPub)),
    field(utf8(entry.createdAt))
  )
}

export async function rosterEntryHash(entry: RosterEntry): Promise<string> {
  return toHex(
    await sha256(concat(rosterBytes(entry), fromB64u(entry.signature)))
  )
}

export async function signRosterEntry(
  entry: UnsignedRosterEntry,
  signer: SigningKeyPair
): Promise<RosterEntry> {
  if (entry.signerPub !== toB64u(signer.publicKey))
    throw new SyncError("ERR_ROSTER_UNAUTHORIZED_SIGNER")
  const signature = await sign(signer.privateKey, rosterBytes(entry))
  return { ...entry, signature: toB64u(signature) }
}

/**
 * Walk the roster from seq 0. Each entry must chain to the previous hash and
 * be signed by the root identity or by a device that is active at that point.
 * The first entry must be signed by the root identity. A relay that inserts a
 * device, reorders entries, or drops one fails here, before any epoch key is
 * sealed to that device.
 */
export async function verifyRoster(
  entries: readonly RosterEntry[],
  identityPub: string
): Promise<VerifiedRoster> {
  const devices = new Map<string, RosterDevice>()
  let headHash = ZERO_HASH
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index]!
    if (entry.seq !== index || entry.prevHash !== headHash)
      throw new SyncError("ERR_ROSTER_BROKEN_CHAIN")
    const signerIsRoot = entry.signerPub === identityPub
    const signerDevice = [...devices.values()].find(
      (device) =>
        device.status === "active" && device.signPub === entry.signerPub
    )
    if (!signerIsRoot && (index === 0 || !signerDevice))
      throw new SyncError("ERR_ROSTER_UNAUTHORIZED_SIGNER")
    const { signature, ...unsigned } = entry
    if (
      !(await verify(
        fromB64u(entry.signerPub),
        fromB64u(signature),
        rosterBytes(unsigned)
      ))
    )
      throw new SyncError("ERR_ROSTER_BAD_SIGNATURE")
    if (entry.action === "add") {
      if (devices.has(entry.deviceId))
        throw new SyncError("ERR_ROSTER_BROKEN_CHAIN")
      devices.set(entry.deviceId, {
        deviceId: entry.deviceId,
        platform: entry.platform,
        signPub: entry.signPub,
        kemPub: entry.kemPub,
        status: "active",
        addedAt: entry.createdAt,
        revokedAt: null,
        addedByRoot: signerIsRoot,
      })
    } else {
      const existing = devices.get(entry.deviceId)
      if (!existing || existing.status !== "active")
        throw new SyncError("ERR_ROSTER_BROKEN_CHAIN")
      devices.set(entry.deviceId, {
        ...existing,
        status: "revoked",
        revokedAt: entry.createdAt,
      })
    }
    headHash = await rosterEntryHash(entry)
  }
  return { devices, headHash, nextSeq: entries.length }
}

export async function buildRosterEntry(input: {
  roster: VerifiedRoster
  action: "add" | "revoke"
  deviceId: string
  platform: DevicePlatform
  signPub: string
  kemPub: string
  signer: SigningKeyPair
  now?: Date
}): Promise<RosterEntry> {
  return signRosterEntry(
    {
      seq: input.roster.nextSeq,
      prevHash: input.roster.headHash,
      action: input.action,
      deviceId: input.deviceId,
      platform: input.platform,
      signPub: input.signPub,
      kemPub: input.kemPub,
      signerPub: toB64u(input.signer.publicKey),
      createdAt: (input.now ?? new Date()).toISOString(),
    },
    input.signer
  )
}

export const emptyRoster = (): VerifiedRoster => ({
  devices: new Map(),
  headHash: ZERO_HASH,
  nextSeq: 0,
})

export const sameKey = (a: string, b: Bytes) => equalBytes(fromB64u(a), b)
