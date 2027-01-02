/**
 * Sovereign Memory vault engine (DITTO-3566): enrollment, unlock, sync,
 * fresh-device restore, revocation and epoch rotation, against the relay
 * contract in `@/api/sovereignMemory` (backend `pkg/services/sovereignsync`).
 *
 * Key tree (design doc section 2):
 *
 *   LFRK (32 random bytes, RAM only during setup / restore)
 *     ├─ wrapped by the recovery-code KEK, passkey PRF KEK, passphrase KEK
 *     ├─ HKDF → root identity Ed25519 key (signs the genesis roster entry)
 *     ├─ HKDF → metaKey (HMAC graph id → opaque namespace id)
 *     └─ HKDF → recovery X25519 key (any device can seal new epoch keys to it;
 *                only the root key can open them)
 *   EK[ns, epoch] (32 random bytes) HPKE-sealed to each active device, with a
 *   recovery wrap beside each; each device ratchets its own send chain from it.
 *
 * The relay holds one namespace for the main memory graph and one for each
 * sovereign space (`spaces.ts`); rotation deletes older epoch keybags, so the device that rotates re-publishes its
 * merged memories as a snapshot in the new epoch.
 */
import type {
  AgentGrantWire,
  Broker,
  EnrollReceipt,
  EnrollRequest,
  EpochKeybagRow,
  EpochKeybagWire,
  Keybag,
  MpcEnrollRequest,
  MpcEnrollResult,
  PullResponse,
  RosterEntryWire,
  RotateRequest,
  SovereignTransport,
} from "@/api/sovereignMemory"
import { z } from "zod"
import { PassphraseKdfSchema } from "./kdfParams"
import {
  alloc,
  bind,
  type Bytes,
  copyBytes,
  equalBytes,
  fromB64,
  fromB64u,
  fromHex,
  randomBytes,
  toB64,
  toHex,
  u32be,
  utf8,
  zeroize,
} from "./bytes"
import {
  buildAgentGrant,
  recordAgentWatermarks,
  SPACE_INFO_ID,
  SPACE_INFO_PREFIX,
  type SpaceAgent,
  verifiedAgents,
  verifiedSpaceInfo,
  withAgents,
} from "./agents"
import { countAgentEnvelope, isStopped, loadAgentChains } from "./agentChains"
import { signMpcEnroll } from "./deviceProof"
import {
  namespaceId as deriveNamespaceId,
  derivePassphraseKek,
  derivePassphraseKekWithFallback,
  derivePrfKek,
  deriveRecoveryKek,
  deriveRecoveryKem,
  deriveRootKeys,
  epochKeybagInfo,
  epochRecoveryInfo,
  generateKemKey,
  generateRootKey,
  generateSigningKey,
  hpkeBlob,
  hpkeFromBlob,
  hpkeOpen,
  hpkeSeal,
  type KemKeyPair,
  KEY_BYTES,
  type PassphraseKdf,
  type RootKeys,
  rootWrapAAD,
  sha256,
  sign,
  unwrapRoot,
  wireBytes,
  wrapRoot,
} from "./crypto"
import {
  buildRosterEntry,
  decodeEnvelope,
  deviceIdFromBytes,
  type Dse1Envelope,
  emptyRoster,
  type LogicalOp,
  newSenderState,
  OP_DELTA_BATCH,
  OP_SNAPSHOT_CHUNK,
  openEnvelope,
  receiverKey,
  type RosterDevice,
  rosterEntryHash,
  sealEnvelope,
  SyncError,
  type SyncTable,
  type VerifiedRoster,
  verifyEnvelopeSignature,
  verifyRoster,
} from "./dse1"
import {
  COPY_DETAIL_PREFIX,
  type DevicePlatform,
  type DeviceRecord,
  emptyVaultState,
  type LocalMemory,
  type SovereignDeviceStore,
  storeEpochKey,
  type VaultState,
} from "./opfsStore"
import { buildQuorumEnrollment } from "./shamir"

export const ROOT_VERSION = 1
/** `sovereignsync.MaxPushBatch`. */
const MAX_PUSH_BATCH = 16
/** Plaintext budget per snapshot envelope, well under the 1 MiB bucket. */
const SNAPSHOT_CHUNK_BYTES = 255 * 1024

export type VaultErrorCode =
  | "keybag_mismatch"
  | "receipt_mismatch"
  | "already_enrolled_here"
  | "earlier_setup_here"
  | "no_tab_lock"
  | "no_matching_factor"
  | "not_enrolled_here"
  | "device_revoked"
  | "cannot_revoke_self"
  | "unknown_device"
  | "no_epoch_key"
  | "roster_rejected_new_device"
  | "quorum_reseal_unavailable"
  | "rotation_incomplete"
  | "unknown_space"
  | "bad_connect_code"

export class VaultError extends Error {
  constructor(
    readonly code: VaultErrorCode,
    options: { cause?: unknown } = {}
  ) {
    super(code, options)
    this.name = "VaultError"
  }
}

// ---------------------------------------------------------------------------
// Epoch keybags
// ---------------------------------------------------------------------------

/**
 * Seal an epoch key to one device (`EpochKeybagInfo`), with the recovery wrap
 * beside it so the recovery PDF can open the epoch on a fresh device.
 */
export async function sealEpochKeybag(input: {
  uid: string
  namespaceId: string
  epoch: number
  targetDeviceId: string
  targetKemPub: Bytes
  recoveryKemPub: Bytes
  epochKey: Bytes
}): Promise<EpochKeybagWire> {
  const ns = fromHex(input.namespaceId)
  const sealed = await hpkeSeal(
    input.targetKemPub,
    epochKeybagInfo(input.uid, ns, input.epoch, input.targetDeviceId),
    alloc(0),
    input.epochKey
  )
  const recovery = await hpkeSeal(
    input.recoveryKemPub,
    epochRecoveryInfo(input.uid, ns, input.epoch),
    alloc(0),
    input.epochKey
  )
  return {
    targetDeviceId: input.targetDeviceId,
    hpkeEnc: toB64(sealed.enc),
    hpkeCt: toB64(sealed.ciphertext),
    recoveryWrappedEk: toB64(hpkeBlob(recovery)),
  }
}

export const rowNamespace = (row: EpochKeybagRow) =>
  toHex(wireBytes(row.namespaceId))

/** Open a keybag row sealed to this device. */
export async function openEpochKeybag(
  row: EpochKeybagRow,
  uid: string,
  device: { deviceId: string; kem: KemKeyPair }
): Promise<Bytes> {
  const key = await hpkeOpen(
    device.kem,
    { enc: wireBytes(row.hpkeEnc), ciphertext: wireBytes(row.hpkeCt) },
    epochKeybagInfo(
      uid,
      wireBytes(row.namespaceId),
      row.epoch,
      device.deviceId
    ),
    alloc(0)
  )
  if (key.length !== KEY_BYTES) throw new VaultError("no_epoch_key")
  return key
}

/** Open a row's recovery wrap with the root-derived recovery key. */
export async function openRecoveryWrap(
  row: EpochKeybagRow,
  uid: string,
  recoveryKem: KemKeyPair
): Promise<Bytes> {
  if (!row.recoveryWrappedEk) throw new VaultError("no_epoch_key")
  const key = await hpkeOpen(
    recoveryKem,
    hpkeFromBlob(wireBytes(row.recoveryWrappedEk)),
    epochRecoveryInfo(uid, wireBytes(row.namespaceId), row.epoch),
    alloc(0)
  )
  if (key.length !== KEY_BYTES) throw new VaultError("no_epoch_key")
  return key
}

async function newDevice(
  uid: string,
  platform: DevicePlatform,
  identityPub: Bytes,
  recoveryKemPub: Bytes,
  now: Date
): Promise<DeviceRecord> {
  return {
    uid,
    deviceId: deviceIdFromBytes(randomBytes(16)),
    platform,
    signing: await generateSigningKey(),
    kem: await generateKemKey(),
    identityPub: toB64(identityPub),
    recoveryKemPub: toB64(recoveryKemPub),
    createdAt: now.toISOString(),
  }
}

// ---------------------------------------------------------------------------
// Keybag parameters (`kdfParams`, client-defined JSON the relay stores)
// ---------------------------------------------------------------------------

const KeybagParamsSchema = z.object({
  v: z.literal(1),
  passphrase: PassphraseKdfSchema.optional(),
  passkey: z
    .object({ credentialId: z.string().min(1), rpId: z.string().min(1) })
    .optional(),
})
export type KeybagParams = z.infer<typeof KeybagParamsSchema>

/** The keybag's client parameters, or `{ v: 1 }` when they don't parse. */
export function keybagParams(keybag: Pick<Keybag, "kdfParams">): KeybagParams {
  const parsed = KeybagParamsSchema.safeParse(keybag.kdfParams)
  return parsed.success ? parsed.data : { v: 1 }
}

/**
 * `sovereignsync.KeybagCommitment`: SHA-256 over every stored wrapping, so the
 * client can check the relay stored exactly what it sent.
 */
export async function keybagCommitment(input: {
  uid: string
  rootVersion: number
  rootIdentityPub: Bytes
  wrappedPasskeyPrf?: Bytes
  passkeyPrfSalt?: Bytes
  wrappedPassphrase?: Bytes
  passphraseSalt?: Bytes
  wrappedRecovery: Bytes
}): Promise<string> {
  const empty = alloc(0)
  return toHex(
    await sha256(
      bind(
        "ditto-sovereign-keybag-v1",
        utf8(input.uid),
        utf8(String(input.rootVersion)),
        input.rootIdentityPub,
        input.wrappedPasskeyPrf ?? empty,
        input.passkeyPrfSalt ?? empty,
        input.wrappedPassphrase ?? empty,
        input.passphraseSalt ?? empty,
        input.wrappedRecovery,
        empty,
        empty
      )
    )
  )
}

// ---------------------------------------------------------------------------
// Enrollment
// ---------------------------------------------------------------------------

export interface PasskeyFactorInput {
  credentialId: string
  salt: Bytes
  rpId: string
  prfOutput: Bytes
}

/** Path B quorum: every configured broker gets one share. */
export interface QuorumInput {
  threshold: number
  brokers: readonly Broker[]
  /** Lowercase hex SHA-384 this build pins (`pinnedLaunchMeasure()`). */
  pinnedMeasure: string
}

export interface EnrollInput {
  uid: string
  transport: SovereignTransport
  store: SovereignDeviceStore
  platform: DevicePlatform
  /**
   * The graph to protect: the main memory graph. Left out, the keys are for
   * sovereign spaces alone and the rest of the account stays as it is.
   */
  kgId?: string
  recoveryCode: string
  passphrase?: string
  passkey?: PasskeyFactorInput
  quorum?: QuorumInput
  now?: () => Date
}

export interface EnrollResult {
  receipt: EnrollReceipt
  deviceId: string
  /** `null` when the keys are for spaces only. */
  namespaceId: string | null
  mpc: MpcEnrollResult | null
  /** Set when the vault enrolled but the optional quorum step failed. */
  mpcError: unknown
}

/**
 * Create the vault on this device and enroll it. The relay removes Ditto's
 * own recovery wrap in the same transaction, which is what makes this the
 * Sovereign tier rather than Standard Protection. The receipt is checked
 * against what was sent.
 */
/**
 * What is known about the device here.
 * - `confirmed`: it belongs to a vault. Nothing ever replaces it by itself.
 * - `pending`: this app marked it before asking the relay, and got no answer.
 * - `unknown`: an app from before DITTO-4637 made it and it holds nothing. It can
 *   be a setup that failed, or a real vault that is still empty.
 */
export async function deviceStanding(
  store: SovereignDeviceStore,
  device: DeviceRecord
): Promise<"confirmed" | "pending" | "unknown"> {
  const state = await store.loadState(device.uid)
  if (
    state.confirmedDevice === device.deviceId ||
    Object.keys(state.receivers).length ||
    Object.values(state.cursors).some((cursor) => cursor > 0) ||
    (await store.readMemories(device.uid)).length
  )
    return "confirmed"
  return state.pendingJoin === device.deviceId ? "pending" : "unknown"
}

/** The verified device list of the vault has this device. */
function confirmDevice(state: VaultState, deviceId: string) {
  state.confirmedDevice = deviceId
  if (state.pendingJoin === deviceId) delete state.pendingJoin
}

export async function enrollSovereignVault(
  input: EnrollInput
): Promise<EnrollResult> {
  // Copy the PRF output before the first await: the caller may wipe its own
  // buffer (an unmounting setup card) while this function is still running.
  const prfOutput = input.passkey ? copyBytes(input.passkey.prfOutput) : null
  const now = input.now ?? (() => new Date())
  const { uid } = input
  const lfrk = generateRootKey()
  const secrets: Bytes[] = [lfrk]
  if (prfOutput) secrets.push(prfOutput)
  let epochKey: Bytes | null = null
  try {
    const root = await deriveRootKeys(lfrk, uid)
    secrets.push(root.metaKey)
    const recoveryKem = await deriveRecoveryKem(lfrk, uid)
    const rootIdentityPub = root.identity.publicKey

    const recoveryKek = await deriveRecoveryKek(input.recoveryCode)
    secrets.push(recoveryKek)
    const wrappedRecovery = await wrapRoot(
      recoveryKek,
      lfrk,
      rootWrapAAD(uid, "recovery", ROOT_VERSION)
    )
    const params: KeybagParams = { v: 1 }
    let wrappedPasskeyPrf: Bytes | undefined
    let passkeyPrfSalt: Bytes | undefined
    if (input.passkey && prfOutput) {
      const kek = await derivePrfKek(prfOutput, uid)
      secrets.push(kek)
      wrappedPasskeyPrf = await wrapRoot(
        kek,
        lfrk,
        rootWrapAAD(uid, "passkey_prf", ROOT_VERSION)
      )
      passkeyPrfSalt = copyBytes(input.passkey.salt)
      params.passkey = {
        credentialId: input.passkey.credentialId,
        rpId: input.passkey.rpId,
      }
    }
    let wrappedPassphrase: Bytes | undefined
    let passphraseSalt: Bytes | undefined
    if (input.passphrase) {
      const derived = await derivePassphraseKekWithFallback(
        input.passphrase,
        uid
      )
      secrets.push(derived.kek)
      wrappedPassphrase = await wrapRoot(
        derived.kek,
        lfrk,
        rootWrapAAD(uid, "passphrase", ROOT_VERSION)
      )
      passphraseSalt = derived.salt
      params.passphrase = derived.params
    }

    const device = await newDevice(
      uid,
      input.platform,
      rootIdentityPub,
      recoveryKem.publicKey,
      now()
    )
    const genesis = await buildRosterEntry({
      roster: emptyRoster(),
      userId: uid,
      action: "ADD",
      deviceId: device.deviceId,
      signPub: toB64(device.signing.publicKey),
      kemPub: toB64(device.kem.publicKey),
      signer: root.identity,
    })
    let state = emptyVaultState()
    let ns: string | null = null
    let keybag: EpochKeybagWire | null = null
    let mpcRequest: MpcEnrollRequest | null = null
    if (input.kgId !== undefined) {
      ns = await deriveNamespaceId(root.metaKey, input.kgId)
      epochKey = randomBytes(KEY_BYTES)
      keybag = await sealEpochKeybag({
        uid,
        namespaceId: ns,
        epoch: 1,
        targetDeviceId: device.deviceId,
        targetKemPub: device.kem.publicKey,
        recoveryKemPub: recoveryKem.publicKey,
        epochKey,
      })
      // Build (and so validate) the quorum before anything reaches the relay:
      // a requested quorum that cannot be built stops enrollment here.
      if (input.quorum)
        mpcRequest = await buildQuorumEnrollment({
          userId: uid,
          namespaceId: ns,
          epoch: 1,
          epochKey,
          rootIdentityPub,
          ...input.quorum,
        })
      state = storeEpochKey(state, ns, 1, epochKey)
      state.senders[ns] = await newSenderState(
        epochKey,
        uid,
        ns,
        1,
        device.deviceId
      )
      state.namespaces[input.kgId] = ns
    }
    // Persist the device before the relay call so a crash between the two
    // never leaves an enrolled roster entry whose private keys are gone.
    const existing = await input.store.loadDevice(uid)
    if (existing) {
      const standing = await deviceStanding(input.store, existing)
      const status =
        standing === "confirmed" ? null : await input.transport.status(uid)
      if (!status || status.enrolled || status.spacesOnly)
        throw new VaultError("already_enrolled_here")
      // The relay's word alone is not enough to give up keys that may be real.
      if (standing === "unknown") throw new VaultError("earlier_setup_here")
    }
    state.pendingJoin = device.deviceId
    await input.store.saveDevice(device, state)

    const request: EnrollRequest = {
      kdfParams: params,
      genesis,
      rootIdentityPub: toB64(rootIdentityPub),
      wrappedPasskeyPrf: wrappedPasskeyPrf && toB64(wrappedPasskeyPrf),
      passkeyPrfSalt: passkeyPrfSalt && toB64(passkeyPrfSalt),
      wrappedPassphrase: wrappedPassphrase && toB64(wrappedPassphrase),
      passphraseSalt: passphraseSalt && toB64(passphraseSalt),
      wrappedRecovery: toB64(wrappedRecovery),
      ...(ns && keybag
        ? { namespaceId: toB64(fromHex(ns)), epochKeybags: [keybag] }
        : { spacesOnly: true as const }),
      rootVersion: ROOT_VERSION,
      acknowledgeServerRecoveryDestroyed: true,
    }
    // If this fails, the keys stay and are marked as unconfirmed: the relay may
    // have made the vault all the same.
    const receipt = await input.transport.enroll(request, uid)
    const expectedCommitment = await keybagCommitment({
      uid,
      rootVersion: ROOT_VERSION,
      rootIdentityPub,
      wrappedPasskeyPrf,
      passkeyPrfSalt,
      wrappedPassphrase,
      passphraseSalt,
      wrappedRecovery,
    })
    const { signature: _signature, ...unsignedGenesis } = genesis
    const expectedHead = toHex(await rosterEntryHash(unsignedGenesis, uid))
    if (
      receipt.userId !== uid ||
      receipt.namespaceId !== (ns ?? "") ||
      receipt.epoch !== (ns ? 1 : 0) ||
      (receipt.spacesOnly === true) !== (ns === null) ||
      receipt.rootVersion !== ROOT_VERSION ||
      // With keys for spaces only, the older vault rightly keeps its wrapping.
      (ns !== null && receipt.serverWrapPresent) ||
      receipt.rosterHead !== expectedHead ||
      receipt.keybagCommitment !== expectedCommitment
    )
      throw new VaultError("receipt_mismatch")
    confirmDevice(state, device.deviceId)
    // If this fails, the next pull confirms the device.
    await input.store.saveState(uid, state).catch(() => {})

    let mpc: MpcEnrollResult | null = null
    let mpcError: unknown = null
    if (mpcRequest) {
      try {
        mpc = await input.transport.mpcEnroll(
          await signMpcEnroll(uid, device, mpcRequest)
        )
      } catch (error) {
        mpcError = error
      }
    }
    return {
      receipt,
      deviceId: device.deviceId,
      namespaceId: ns,
      mpc,
      mpcError,
    }
  } finally {
    zeroize(...secrets, epochKey)
  }
}

// ---------------------------------------------------------------------------
// Unlock
// ---------------------------------------------------------------------------

export type UnlockFactor =
  | { kind: "recovery"; code: string }
  | { kind: "passphrase"; passphrase: string }
  | { kind: "passkey_prf"; prfOutput: Bytes }

/**
 * Unwrap the root key in RAM and check it matches the keybag's root identity,
 * so a relay cannot hand back a keybag built around a different root.
 * Callers must `zeroize` the returned `lfrk` and `root.metaKey`.
 */
export async function unlockRoot(
  keybag: Keybag,
  uid: string,
  factor: UnlockFactor
): Promise<{ lfrk: Bytes; root: RootKeys; recoveryKem: KemKeyPair }> {
  let kek: Bytes
  let wrapped: string | undefined
  if (factor.kind === "recovery") {
    wrapped = keybag.wrappedRecovery
    kek = await deriveRecoveryKek(factor.code)
  } else if (factor.kind === "passkey_prf") {
    wrapped = keybag.wrappedPasskeyPrf
    if (!wrapped) throw new VaultError("no_matching_factor")
    kek = await derivePrfKek(factor.prfOutput, uid)
  } else {
    wrapped = keybag.wrappedPassphrase
    const params: PassphraseKdf | undefined = keybagParams(keybag).passphrase
    if (!wrapped || !keybag.passphraseSalt || !params)
      throw new VaultError("no_matching_factor")
    kek = await derivePassphraseKek(
      factor.passphrase,
      params,
      wireBytes(keybag.passphraseSalt),
      uid
    )
  }
  let lfrk: Bytes
  try {
    lfrk = await unwrapRoot(
      kek,
      wrapped,
      rootWrapAAD(uid, factor.kind, keybag.rootVersion)
    )
  } finally {
    zeroize(kek)
  }
  const root = await deriveRootKeys(lfrk, uid)
  if (!equalBytes(root.identity.publicKey, wireBytes(keybag.rootIdentityPub))) {
    zeroize(lfrk, root.metaKey)
    throw new VaultError("keybag_mismatch")
  }
  return { lfrk, root, recoveryKem: await deriveRecoveryKem(lfrk, uid) }
}

// ---------------------------------------------------------------------------
// Sync
// ---------------------------------------------------------------------------

/** Last writer wins by (time, device id); a tombstone wins a tie. */
export function mergeMemories(
  current: readonly LocalMemory[],
  incoming: readonly LocalMemory[]
): LocalMemory[] {
  const key = (memory: LocalMemory) => memory.namespaceId + "\0" + memory.id
  const byId = new Map(current.map((memory) => [key(memory), memory]))
  for (const memory of incoming) {
    const existing = byId.get(key(memory))
    if (
      !existing ||
      memory.updatedAt > existing.updatedAt ||
      (memory.updatedAt === existing.updatedAt &&
        (memory.deleted ||
          (!existing.deleted && memory.deviceId > existing.deviceId)))
    )
      byId.set(key(memory), memory)
  }
  return [...byId.values()]
}

/**
 * The latest time that counts for something an agent wrote, so that a device
 * can always write a later one. It is fixed, not relative to a clock, because
 * every reader must order the same writes in the same way. The connector in
 * ditto-cli has the same limit.
 */
export const MAX_AGENT_TIME = Date.UTC(2100, 0)

const toLocal = (
  namespaceId: string,
  deviceId: string,
  updatedAt: number,
  ops: readonly LogicalOp[],
  isDevice: (id: string) => boolean
): LocalMemory[] =>
  ops.map((op) => {
    const by = typeof op.by === "string" ? op.by : deviceId
    const at = typeof op.at === "number" ? op.at : updatedAt
    return {
      id: op.id,
      namespaceId,
      value: op.deleted ? null : op.value,
      deleted: op.deleted === true,
      // Also in a snapshot, which a device writes with the agent as `by`.
      updatedAt: isDevice(by) ? at : Math.min(at, MAX_AGENT_TIME),
      deviceId: by,
    }
  })

export async function requireDevice(store: SovereignDeviceStore, uid: string) {
  const device = await store.loadDevice(uid)
  if (!device) throw new VaultError("not_enrolled_here")
  return device
}

/**
 * Seal `ops` into as many envelopes as `chunks` says, advancing and saving
 * the ratchet before the network call (a retry must never reuse a message
 * key), then push them in relay-sized batches.
 */
async function sealAndPush(input: {
  uid: string
  transport: SovereignTransport
  store: SovereignDeviceStore
  device: DeviceRecord
  state: VaultState
  namespaceId: string
  table: SyncTable
  opKind: 1 | 3
  chunks: LogicalOp[][]
  now: number
}): Promise<number> {
  const raws: string[] = []
  for (const ops of input.chunks) {
    const sender = input.state.senders[input.namespaceId]
    if (!sender) throw new VaultError("no_epoch_key")
    const sealed = await sealEnvelope({
      header: {
        userId: input.uid,
        deviceId: input.device.deviceId,
        table: input.table,
        opKind: input.opKind,
      },
      sender,
      signingKey: input.device.signing,
      ops,
      now: input.now,
    })
    input.state.senders[input.namespaceId] = sealed.sender
    raws.push(toB64(sealed.raw))
  }
  if (input.opKind === OP_DELTA_BATCH) {
    input.state.pendingDelta = {
      namespace: input.namespaceId,
      epoch: input.state.epochs[input.namespaceId]!.epoch,
      envelopes: raws,
      chunks: input.chunks,
      now: input.now,
    }
    await input.store.saveState(input.uid, input.state)
    return flushDelta(input, input.state)
  }
  await input.store.saveState(input.uid, input.state)
  return sendBatches(input.transport, raws)
}

async function flushDelta(
  input: {
    uid: string
    store: SovereignDeviceStore
    transport: SovereignTransport
  },
  state: VaultState
) {
  const pending = state.pendingDelta
  if (!pending) return 0
  // Re-send identical ciphertext after an ambiguous response. The relay
  // deduplicates by sequence and digest. Never reuse the message key.
  const cursor = await sendBatches(input.transport, pending.envelopes)
  delete state.pendingDelta
  await input.store.saveState(input.uid, state)
  return cursor
}

async function sendBatches(transport: SovereignTransport, raws: string[]) {
  let cursor = 0
  for (let i = 0; i < raws.length; i += MAX_PUSH_BATCH) {
    const batch = raws.slice(i, i + MAX_PUSH_BATCH)
    const { results } = await transport.push(batch)
    if (results.length !== batch.length)
      throw new VaultError("receipt_mismatch")
    cursor = Math.max(cursor, ...results.map((row) => row.relayCursor))
  }
  return cursor
}

/** Split memories into snapshot ops that each fit one envelope comfortably. */
function snapshotChunks(memories: readonly LocalMemory[]): LogicalOp[][] {
  return chunkOps(
    memories.map((memory) => ({
      id: memory.id,
      value: memory.deleted ? null : memory.value,
      ...(memory.deleted ? { deleted: true } : {}),
      at: memory.updatedAt,
      by: memory.deviceId,
    }))
  )
}

/** Split ops into envelope-sized chunks (one op that alone is too big still fails). */
function chunkOps(ops: readonly LogicalOp[]): LogicalOp[][] {
  const chunks: LogicalOp[][] = []
  let current: LogicalOp[] = []
  let size = 0
  for (const op of ops) {
    const opSize = utf8(JSON.stringify(op)).length + 1 // and a comma
    if (current.length > 0 && size + opSize > SNAPSHOT_CHUNK_BYTES) {
      chunks.push(current)
      current = []
      size = 0
    }
    current.push(op)
    size += opSize
  }
  if (current.length > 0) chunks.push(current)
  return chunks
}

/**
 * Re-publish this device's merged memories for a namespace in its current
 * epoch. Rotation deletes older epoch keybags on the relay, so without this a
 * device restored later from the recovery PDF would see only new writes.
 */
async function pushSnapshot(input: {
  uid: string
  transport: SovereignTransport
  store: SovereignDeviceStore
  device: DeviceRecord
  state: VaultState
  namespaceId: string
}) {
  const memories = (await input.store.readMemories(input.uid)).filter(
    (memory) => memory.namespaceId === input.namespaceId
  )
  await sealAndPush({
    ...input,
    table: "snapshot_chunk",
    opKind: OP_SNAPSHOT_CHUNK,
    chunks: snapshotChunks(memories),
    now: Date.now(),
  })
  input.state.pendingSnapshots = input.state.pendingSnapshots.filter(
    (ns) => ns !== input.namespaceId
  )
  await input.store.saveState(input.uid, input.state)
}

/**
 * Seal one batch of memory ops for `kgId` and push it to the relay. It is dated
 * after what this device holds under the same ids, whatever the clocks of the
 * other writers say. Pull first, or it can lose to a write not read yet.
 */
export async function pushMemories(input: {
  uid: string
  transport: SovereignTransport
  store: SovereignDeviceStore
  kgId: string
  ops: LogicalOp[]
  now?: () => number
}): Promise<{ cursor: number }> {
  const device = await requireDevice(input.store, input.uid)
  const state = await input.store.loadState(input.uid)
  const ns = state.namespaces[input.kgId]
  if (!ns || !state.senders[ns]) throw new VaultError("no_epoch_key")
  // What was written since may be newer than what this device read.
  if (state.agentChains?.[ns]?.stopped)
    throw new SyncError("ERR_SYNC_AGENT_RETURNED")
  await flushDelta(input, state)
  if (state.pendingSnapshots.includes(ns))
    await pushSnapshot({ ...input, device, state, namespaceId: ns })
  const local = await input.store.readMemories(input.uid)
  const ids = new Set(input.ops.map((op) => op.id))
  const now = local.reduce(
    (time, memory) =>
      memory.namespaceId === ns && ids.has(memory.id)
        ? Math.max(time, memory.updatedAt + 1)
        : time,
    input.now?.() ?? Date.now()
  )
  const cursor = await sealAndPush({
    ...input,
    device,
    state,
    namespaceId: ns,
    table: "memory_pairs",
    opKind: OP_DELTA_BATCH,
    chunks: chunkOps(input.ops),
    now,
  })
  await input.store.writeMemories(
    input.uid,
    mergeMemories(
      local,
      toLocal(ns, device.deviceId, now, input.ops, () => true)
    )
  )
  return { cursor }
}

/**
 * First sighting of a revocation: freeze what this device already accepted
 * from the revoked device, per (namespace, epoch). Anything later from it is
 * refused even under an epoch key it still holds.
 */
function recordRevocationWatermarks(state: VaultState, roster: VerifiedRoster) {
  const devices = [...roster.devices.values()]
  const revoked = new Set(
    devices.filter((d) => d.status !== "active").map((d) => d.deviceId)
  )
  // A device id the roster added again is a new enrollment: its earlier
  // watermark must not cap what it writes now, and a later revocation takes
  // a fresh one.
  const active = new Set(
    devices.filter((d) => d.status === "active").map((d) => d.deviceId)
  )
  for (const key of Object.keys(state.revokedCutoffs))
    if (active.has(key.slice(key.lastIndexOf(":") + 1)))
      delete state.revokedCutoffs[key]
  for (const [key, receiver] of Object.entries(state.receivers))
    if (revoked.has(receiver.deviceId) && !(key in state.revokedCutoffs))
      state.revokedCutoffs[key] = receiver.nextSeq
}

/**
 * Learn which space a namespace belongs to. Only the root key can work that
 * out, so the device that made the space wrote it down. What is known here
 * already is never replaced.
 */
async function adoptSpaceInfo(
  device: DeviceRecord,
  state: VaultState,
  ns: string,
  incoming: readonly LocalMemory[]
) {
  if (Object.values(state.namespaces).includes(ns)) return
  for (const memory of incoming) {
    if (memory.id !== SPACE_INFO_ID) continue
    const kgId = await verifiedSpaceInfo(
      device.uid,
      fromB64(device.identityPub),
      ns,
      memory.value
    )
    if (!kgId || Object.hasOwn(state.namespaces, kgId)) continue
    state.namespaces[kgId] = ns
    return
  }
}

const decodeRow = (raw: string): Dse1Envelope | null => {
  try {
    return decodeEnvelope(wireBytes(raw))
  } catch {
    return null // opening it says what is wrong
  }
}

/** The agent of this space that signed an envelope, if one did. */
async function signingAgent(
  envelope: Dse1Envelope,
  uid: string,
  ns: string,
  agents: ReadonlyMap<string, SpaceAgent>
): Promise<SpaceAgent | undefined> {
  const agent = agents.get(envelope.deviceId)
  if (!agent || envelope.userId !== uid || envelope.namespaceId !== ns) return
  const signed = await verifyEnvelopeSignature(
    envelope,
    fromB64(agent.signPub)
  ).catch(() => false)
  return signed ? agent : undefined
}

/**
 * Whether an envelope that failed to open may be skipped instead of stopping
 * the pull. The relay is not trusted, so this reads the envelope's own signed
 * header and never the relay's columns beside it (`row.deviceId`, `row.epoch`).
 */
function maySkip(
  error: unknown,
  envelope: Dse1Envelope,
  newest: number,
  /** The agent that signed the envelope, if one did. */
  agent: SpaceAgent | null | undefined,
  /** The agent that the envelope names. */
  named: SpaceAgent | undefined
): boolean {
  if (!(error instanceof SyncError)) return false
  // A revoked device's envelopes past its watermark. Nothing from it is merged,
  // and hiding another device's envelope this way still breaks that one's chain.
  // The relay takes an agent's envelope only after its approval for that epoch,
  // and keeps every approval, so a missing one means that the relay hides it.
  if (error.code === "ERR_SYNC_REVOKED_DEVICE")
    return (
      !named ||
      // Not what the agent signed, so the relay changed it or hides its keys.
      ((!!agent || !!named.conflicted) && envelope.epoch <= named.epoch)
    )
  // History from before this device's oldest key: rotation deleted those
  // keybags. `openEnvelope` checks the signature before it looks for a key.
  // A newer epoch without a key means that the relay held the keybag back.
  if (error.code === "ERR_SYNC_NO_EPOCH_KEY") return envelope.epoch < newest
  // An agent that sends something broken must not stop the space for everyone.
  // Its own chain ends there. What the relay left out was noticed before.
  return !!agent
}

export interface PullResult {
  merged: number
  /** Envelopes skipped: unreadable older epochs, or a revoked device's. */
  skipped: number
}

/**
 * Pull, verify and decrypt every new envelope for every namespace this
 * device holds a key for, and merge them into the local store. Adopts a
 * newer epoch sealed to this device by another device's rotation.
 */
export async function pullAndMerge(input: {
  uid: string
  transport: SovereignTransport
  store: SovereignDeviceStore
  keybag?: Keybag
  /**
   * Spaces to read although an agent came back after the relay hid something of
   * it: they are about to get a new key, and that agent loses its access.
   */
  readStopped?: (namespaceId: string, state: VaultState) => boolean
  /** Extra epoch keys (history unlocked by the root key on restore). */
  epochKeys?: Map<string, Map<number, Bytes>>
}): Promise<PullResult> {
  const device = await requireDevice(input.store, input.uid)
  const state = await input.store.loadState(input.uid)
  // Ask for what is new together with the keybag, to save a round trip. It is
  // opened only after the roster is verified below. Not while a push is
  // pending: that goes first, so that this pull returns it.
  const early = new Map<string, Promise<PullResponse>>()
  if (!input.epochKeys && !state.pendingDelta)
    for (const ns of Object.keys(state.epochs)) {
      const page = input.transport.pull(ns, state.cursors[ns] ?? 0)
      page.catch(() => {})
      early.set(ns, page)
    }
  const keybag = input.keybag ?? (await input.transport.keybag())
  const roster = await verifyRoster(
    keybag.roster,
    fromB64(device.identityPub),
    input.uid
  )
  const self = roster.devices.get(device.deviceId)
  if (!self) throw new VaultError("not_enrolled_here")
  if (self.status !== "active") throw new VaultError("device_revoked")
  // The relay reads the roster before the keys. Keys from a later roster can
  // come with approvals of a device that is not in this one. The next pull works.
  if (keybag.epochKeybags.some((row) => row.rosterEntrySeq >= roster.nextSeq))
    throw new VaultError("keybag_mismatch")
  confirmDevice(state, device.deviceId)
  recordRevocationWatermarks(state, roster)

  const keys = new Map<string, Map<number, Bytes>>()
  const add = (ns: string, epoch: number, key: Bytes) => {
    const perNs = keys.get(ns) ?? new Map<number, Bytes>()
    const known = perNs.get(epoch)
    if (!known) perNs.set(epoch, key)
    keys.set(ns, perNs)
    if (!known) return
    const same = equalBytes(known, key)
    zeroize(key)
    if (!same) throw new VaultError("keybag_mismatch")
  }
  try {
    // What this device holds comes first. Anyone can seal a keybag to it, so one
    // for the same epoch has to agree.
    for (const [ns, entry] of Object.entries(state.epochs))
      for (const held of [entry, ...(state.replacedEpochs?.[ns] ?? [])])
        add(ns, held.epoch, fromB64u(held.key))
    for (const [ns, epochs] of input.epochKeys ?? [])
      for (const [epoch, key] of epochs) add(ns, epoch, copyBytes(key))
    for (const row of keybag.epochKeybags)
      if (row.targetDeviceId === device.deviceId)
        add(
          rowNamespace(row),
          row.epoch,
          await openEpochKeybag(row, input.uid, device)
        )

    // Begin counting before a newer epoch is adopted and saved below.
    const spaceAgents = new Map<string, SpaceAgent[]>()
    for (const [ns, perNs] of keys) {
      const newest = Math.max(...perNs.keys())
      const agents = await verifiedAgents(
        input.uid,
        roster,
        keybag.agents ?? [],
        ns,
        newest
      )
      spaceAgents.set(ns, agents)
      const epoch = state.epochs[ns]?.epoch ?? 0
      // The early page may have been read before the rotation, and miss what
      // came in between. Its keys are gone after this pull, so ask again.
      if (newest > epoch) early.delete(ns)
      state.agentChains = {
        ...state.agentChains,
        [ns]: loadAgentChains(state, ns, epoch, agents),
      }
    }

    // Another device rotated: adopt the newest epoch sealed to this one.
    for (const [ns, perNs] of keys) {
      const newest = Math.max(...perNs.keys())
      if (newest > (state.epochs[ns]?.epoch ?? 0)) {
        const key = perNs.get(newest)!
        Object.assign(state, storeEpochKey(state, ns, newest, key))
        state.senders[ns] = await newSenderState(
          key,
          input.uid,
          ns,
          newest,
          device.deviceId
        )
      }
    }

    const pending = state.pendingDelta
    // Envelope-only preview records must retry verbatim. flushDelta keeps
    // them on disk until the relay acknowledges the batch.
    if (
      pending?.chunks &&
      pending.now !== undefined &&
      state.epochs[pending.namespace]?.epoch !== pending.epoch
    ) {
      // The previous push may never have reached the relay. Keep the original
      // logical time so retrying cannot supersede a newer edit.
      await sealAndPush({
        ...input,
        device,
        state,
        namespaceId: pending.namespace,
        table: "memory_pairs",
        opKind: OP_DELTA_BATCH,
        chunks: pending.chunks,
        now: pending.now,
      })
    } else await flushDelta(input, state)
    const receivers = new Map(Object.entries(state.receivers))
    let merged = 0
    let skipped = 0
    for (const [ns, perNs] of keys) {
      const incoming: LocalMemory[] = []
      const newest = Math.max(...perNs.keys())
      let agents = spaceAgents.get(ns) ?? []
      const chains = loadAgentChains(state, ns, newest, agents)
      const stopped = isStopped(chains, newest, agents)
      if (stopped) {
        // Only this space stops, until its owner removes the agent.
        if (!input.readStopped?.(ns, state)) {
          state.agentChains = {
            ...state.agentChains,
            [ns]: { ...chains, stopped: newest },
          }
          continue
        }
        agents = agents.map((agent) =>
          chains.ended.includes(agent.agentId)
            ? { ...agent, active: false }
            : agent
        )
      }
      recordAgentWatermarks(state, ns, agents)
      const agentsById = new Map(agents.map((agent) => [agent.agentId, agent]))
      const writers = withAgents(roster, agents)
      let after = state.cursors[ns] ?? 0
      for (;;) {
        const page = await (early.get(ns) ?? input.transport.pull(ns, after))
        early.delete(ns)
        if (page.envelopes.length === 0) break
        if (page.nextCursor <= after)
          throw new SyncError("ERR_SYNC_CURSOR_STALLED")
        for (const row of page.envelopes) {
          const sent = decodeRow(row.envelope)
          const agent =
            sent && (await signingAgent(sent, input.uid, ns, agentsById))
          // One from an agent without access is skipped below, and noted.
          if (
            sent &&
            sent.epoch < chains.finishedEpoch &&
            (!agent || agent.active)
          )
            throw new SyncError("ERR_SYNC_REPLAY")
          if (sent && agent) countAgentEnvelope(chains, sent)
          try {
            const { envelope, payload } = await openEnvelope(
              wireBytes(row.envelope),
              {
                userId: input.uid,
                roster: writers,
                epochKey: (epoch) => perNs.get(epoch),
                receivers,
                revokedCutoff: (key) => state.revokedCutoffs[key],
              }
            )
            if (envelope.namespaceId !== ns)
              throw new SyncError("ERR_SYNC_AAD_MISMATCH")
            const fromAgent = agentsById.has(envelope.deviceId)
            if (fromAgent && envelope.opKind !== OP_DELTA_BATCH)
              throw new SyncError("ERR_SYNC_MALFORMED")
            incoming.push(
              ...toLocal(
                ns,
                envelope.deviceId,
                payload.hlc.physicalMs,
                fromAgent
                  ? payload.ops
                      .filter((op) => !op.id.startsWith(SPACE_INFO_PREFIX))
                      .map((op) => ({ ...op, by: envelope.deviceId }))
                  : payload.ops,
                (id) => roster.devices.has(id)
              )
            )
          } catch (error) {
            const named = sent ? agentsById.get(sent.deviceId) : undefined
            if (!sent || !maySkip(error, sent, newest, agent, named))
              throw error
            if (
              named &&
              error instanceof SyncError &&
              error.code === "ERR_SYNC_REVOKED_DEVICE"
            )
              chains.ended.push(named.agentId)
            skipped += 1
          }
        }
        after = page.nextCursor
      }
      await adoptSpaceInfo(device, state, ns, incoming)
      // Checkpoint each namespace: a later namespace failing must not send
      // this one back to its old cursor (and re-decrypt its history).
      // Usually nothing is new, or only this device's own last push came back.
      // Writing seals the whole vault again, so do it only for a change.
      if (incoming.length) {
        const local = await input.store.readMemories(input.uid)
        const next = mergeMemories(local, incoming)
        if (next.some((memory, index) => memory !== local[index]))
          await input.store.writeMemories(input.uid, next)
      }
      state.cursors[ns] = after
      if (state.replacedEpochs?.[ns]) {
        const { [ns]: _read, ...others } = state.replacedEpochs
        state.replacedEpochs = others
      }
      state.agentChains = {
        ...state.agentChains,
        [ns]: {
          ...chains,
          ended: [...new Set(chains.ended)],
          cursor: after,
          finishedEpoch: newest,
          stopped: stopped ? newest : undefined,
        },
      }
      state.receivers = Object.fromEntries(receivers)
      await input.store.saveState(input.uid, state)
      merged += incoming.length
    }
    state.receivers = Object.fromEntries(receivers)
    await input.store.saveState(input.uid, state)
    return { merged, skipped }
  } finally {
    for (const perNs of keys.values())
      for (const key of perNs.values()) zeroize(key)
  }
}

// ---------------------------------------------------------------------------
// Disaster restore (fresh device, recovery PDF)
// ---------------------------------------------------------------------------

export interface RestoreResult {
  deviceId: string
  restored: number
  namespaces: string[]
}

/**
 * Restore on a device that has nothing: unwrap the root key from the
 * recovery code in RAM, verify the roster, recover the current epoch keys
 * from their recovery wraps, add this device (signed by the root identity),
 * then pull and decrypt. The code never leaves this function.
 */
interface RestoreInput {
  uid: string
  transport: SovereignTransport
  store: SovereignDeviceStore
  platform: DevicePlatform
  current?: () => boolean
  /** Known graph ids, to map namespaces back to graphs on this device. */
  kgIds?: string[]
  now?: () => Date
}

export async function restoreFromRecovery(
  input: RestoreInput & { code: string }
) {
  return restoreWithFactor(input, await input.transport.keybag(), {
    kind: "recovery",
    code: input.code,
  })
}

export async function restoreWithFactor(
  input: RestoreInput,
  keybag: Keybag,
  factor: UnlockFactor
): Promise<RestoreResult> {
  const now = input.now ?? (() => new Date())
  const { lfrk, root, recoveryKem } = await unlockRoot(
    keybag,
    input.uid,
    factor
  )
  const history = new Map<string, Map<number, Bytes>>()
  try {
    const roster = await verifyRoster(
      keybag.roster,
      root.identity.publicKey,
      input.uid
    )
    const latestEpoch = new Map<string, number>()
    for (const row of keybag.epochKeybags) {
      const ns = rowNamespace(row)
      latestEpoch.set(ns, Math.max(latestEpoch.get(ns) ?? 0, row.epoch))
      const perNs = history.get(ns) ?? new Map<number, Bytes>()
      if (!perNs.has(row.epoch) && row.recoveryWrappedEk)
        perNs.set(
          row.epoch,
          await openRecoveryWrap(row, input.uid, recoveryKem)
        )
      history.set(ns, perNs)
    }
    for (const [ns, epoch] of latestEpoch)
      if (!history.get(ns)?.has(epoch)) throw new VaultError("no_epoch_key")

    let existing = await input.store.loadDevice(input.uid)
    if (existing && existing.identityPub !== keybag.rootIdentityPub) {
      // Left over from a setup that never became a vault: this one, which the
      // owner just opened, has another root and does not know the device.
      if (
        roster.devices.has(existing.deviceId) ||
        (await deviceStanding(input.store, existing)) === "confirmed"
      )
        throw new VaultError("keybag_mismatch")
      existing = null
    }
    const known = existing && roster.devices.get(existing.deviceId)
    if (known?.status === "active")
      throw new VaultError("already_enrolled_here")
    if (known && factor.kind === "passkey_prf")
      throw new VaultError("device_revoked")
    const retry =
      existing &&
      !known &&
      (await input.store.loadState(input.uid)).pendingJoin === existing.deviceId
    if (existing && !known && !retry) throw new VaultError("not_enrolled_here")
    const device =
      existing && retry
        ? existing
        : await newDevice(
            input.uid,
            input.platform,
            root.identity.publicKey,
            recoveryKem.publicKey,
            now()
          )
    const entry = await buildRosterEntry({
      roster,
      userId: input.uid,
      action: "ADD",
      deviceId: device.deviceId,
      signPub: toB64(device.signing.publicKey),
      kemPub: toB64(device.kem.publicKey),
      signer: root.identity,
    })

    let state = emptyVaultState()
    for (const [ns, perNs] of history) {
      const latest = Math.max(...perNs.keys())
      const ek = perNs.get(latest)!
      state = storeEpochKey(state, ns, latest, ek)
      state.senders[ns] = await newSenderState(
        ek,
        input.uid,
        ns,
        latest,
        device.deviceId
      )
    }
    for (const kgId of input.kgIds ?? []) {
      const ns = await deriveNamespaceId(root.metaKey, kgId)
      if (history.has(ns)) state.namespaces[kgId] = ns
    }

    // Verify every page before joining. A partial pull must leave the
    // restore form available and must not checkpoint into the real store.
    let memories: LocalMemory[] = []
    const staged: SovereignDeviceStore = {
      ...input.store,
      loadDevice: async () => device,
      loadState: async () => state,
      saveState: async (_, next) => {
        state = next
      },
      readMemories: async () => memories,
      writeMemories: async (_, next) => {
        memories = next
      },
    }
    await pullAndMerge({
      uid: input.uid,
      transport: input.transport,
      store: staged,
      keybag: {
        ...keybag,
        roster: [...keybag.roster, entry],
        epochKeybags: [],
      },
      epochKeys: history,
    })
    // Keep the private keys durable before the relay can accept the ADD,
    // including when the response is lost. A quota error must not add a peer.
    const local = await input.store.readMemories(input.uid)
    if (input.current && !input.current())
      throw new VaultError("not_enrolled_here")
    // The pull above checked a list that has this device only here.
    delete state.confirmedDevice
    state.pendingJoin = device.deviceId
    // The device first, as one that has read nothing yet. If the rest is lost,
    // the next try takes it up again and pulls the memories once more.
    await input.store.saveDevice(device, {
      ...state,
      cursors: {},
      receivers: {},
      agentChains: {},
    })
    await input.store.writeMemories(input.uid, mergeMemories(local, memories))
    await input.store.saveState(input.uid, state)
    const appended = await input.transport.appendRoster(entry)
    const { signature: _signature, ...unsigned } = entry
    if (
      appended.entrySeq !== entry.entrySeq ||
      appended.headHash !== toHex(await rosterEntryHash(unsigned, input.uid))
    )
      throw new VaultError("roster_rejected_new_device")

    confirmDevice(state, device.deviceId)
    // If this fails, the next pull confirms the device.
    await input.store.saveState(input.uid, state).catch(() => {})
    return {
      deviceId: device.deviceId,
      restored: memories.filter(
        (memory) => !memory.deleted && !memory.id.startsWith(COPY_DETAIL_PREFIX)
      ).length,
      namespaces: [...history.keys()],
    }
  } finally {
    zeroize(lfrk, root.metaKey)
    for (const perNs of history.values())
      for (const key of perNs.values()) zeroize(key)
  }
}

// ---------------------------------------------------------------------------
// Revoke + rotate, shred
// ---------------------------------------------------------------------------

export interface RevokeResult {
  rotated: Record<string, number>
  /** Quorum re-enrollment failures after a committed rotation. */
  mpcErrors: unknown[]
  /** Namespaces whose snapshot push failed; the next push retries it. */
  pendingSnapshots: string[]
}

/** What a device signs to rotate, as the relay reads it. */
export const rotationMessage = (uid: string, request: RotateRequest): Bytes =>
  bind(
    "ditto.sovereign.rotate.v1",
    utf8(uid),
    utf8(request.deviceId ?? ""),
    fromB64(request.namespaceId),
    u32be(request.newEpoch),
    ...request.keybags.flatMap((keybag) => [
      utf8(keybag.targetDeviceId),
      fromB64(keybag.hpkeEnc),
      fromB64(keybag.hpkeCt),
      fromB64(keybag.recoveryWrappedEk ?? ""),
    ])
  )

/**
 * Move one namespace to a fresh epoch, sealed to `peers` and to the agents that
 * keep their access. An agent that a device outside `peers` approved loses it:
 * whoever holds a lost device may have approved it.
 */
export async function rotateNamespace(input: {
  uid: string
  transport: SovereignTransport
  store: SovereignDeviceStore
  device: DeviceRecord
  state: VaultState
  keybag: Keybag
  roster: VerifiedRoster
  peers: readonly RosterDevice[]
  namespaceId: string
  revoke?: RosterEntryWire | null
  dropAgentId?: string
  quorum?: QuorumInput & { required: boolean }
  /** Changes the state that is saved once the relay has rotated. */
  committed?: () => void
}): Promise<{ epoch: number; mpcError?: unknown; snapshotPending: boolean }> {
  const { uid, device, state, keybag, namespaceId: ns, revoke } = input
  const relayEpoch = Math.max(
    0,
    ...keybag.epochKeybags
      .filter((row) => rowNamespace(row) === ns)
      .map((row) => row.epoch)
  )
  const epoch = Math.max(state.epochs[ns]?.epoch ?? 0, relayEpoch) + 1
  const trusted = new Set(input.peers.map((peer) => peer.deviceId))
  const ek = randomBytes(KEY_BYTES)
  try {
    const keybags: EpochKeybagWire[] = []
    for (const peer of input.peers)
      keybags.push(
        await sealEpochKeybag({
          uid,
          namespaceId: ns,
          epoch,
          targetDeviceId: peer.deviceId,
          targetKemPub: fromB64(peer.kemPub),
          recoveryKemPub: fromB64(device.recoveryKemPub),
          epochKey: ek,
        })
      )
    const agents: AgentGrantWire[] = []
    for (const agent of await verifiedAgents(
      uid,
      input.roster,
      keybag.agents ?? [],
      ns,
      epoch - 1
    ))
      if (
        agent.active &&
        agent.agentId !== input.dropAgentId &&
        // The relay hid something of it, so it can't go on.
        !state.agentChains?.[ns]?.ended.includes(agent.agentId) &&
        trusted.has(agent.grantorDeviceId)
      )
        agents.push(
          await buildAgentGrant({
            uid,
            device,
            namespaceId: ns,
            epoch,
            epochKey: ek,
            agent,
          })
        )
    let mpcRequest: MpcEnrollRequest | null = null
    if (input.quorum) {
      try {
        mpcRequest = await buildQuorumEnrollment({
          userId: uid,
          namespaceId: ns,
          epoch,
          epochKey: ek,
          rootIdentityPub: fromB64(device.identityPub),
          ...input.quorum,
        })
      } catch (error) {
        if (input.quorum.required)
          throw new VaultError("quorum_reseal_unavailable", { cause: error })
      }
    }
    const request: RotateRequest = {
      ...(revoke ? { revoke } : {}),
      ...(agents.length ? { agents } : {}),
      deviceId: device.deviceId,
      namespaceId: toB64(fromHex(ns)),
      keybags,
      newEpoch: epoch,
      purgeOldEnvelopes: false,
    }
    // The REVOKE entry has a signature of its own, but it says nothing about
    // the new keys.
    request.signature = toB64(
      await sign(device.signing.privateKey, rotationMessage(uid, request))
    )
    try {
      await input.transport.rotate(request)
    } catch (error) {
      // Before the REVOKE commits, the caller can simply try again. After,
      // the target is gone from the roster and only a resume finishes.
      if (revoke) throw error
      throw new VaultError("rotation_incomplete", { cause: error })
    }
    Object.assign(state, storeEpochKey(state, ns, epoch, ek))
    state.senders[ns] = await newSenderState(
      ek,
      uid,
      ns,
      epoch,
      device.deviceId
    )
    input.committed?.()
    if (!state.pendingSnapshots.includes(ns)) state.pendingSnapshots.push(ns)
    // No agent that the relay hid something of has this key.
    delete state.agentChains?.[ns]?.stopped
    await input.store.saveState(uid, state)
    // Optional follow-ups: the rotation is already durable here.
    let mpcError: unknown
    if (mpcRequest) {
      try {
        await input.transport.mpcEnroll(
          await signMpcEnroll(uid, device, mpcRequest)
        )
      } catch (error) {
        mpcError = error
      }
    }
    let snapshotPending = false
    try {
      await pushSnapshot({ ...input, device, state, namespaceId: ns })
    } catch {
      snapshotPending = true
    }
    return { epoch, mpcError, snapshotPending }
  } finally {
    zeroize(ek)
  }
}

/**
 * Revoke a device and move every namespace to a fresh epoch sealed only to
 * the devices that remain, carrying the signed REVOKE in the first rotation
 * so the relay applies both in one transaction. The revoked device cannot
 * read anything written after this.
 *
 * Resumable: progress is saved per namespace, and calling again for a device
 * this one already revoked finishes the namespaces still pending. When the
 * account has an enclave quorum, each new epoch's shares are built before its
 * rotation is sent; if they cannot be built nothing is rotated, because a
 * rotation deletes the previous epoch's quorum.
 */
export async function revokeDeviceAndRotate(input: {
  uid: string
  transport: SovereignTransport
  store: SovereignDeviceStore
  targetDeviceId: string
  /** Required when the account has an enclave quorum (`mpcQuorums > 0`). */
  quorum?: QuorumInput & { required: boolean }
}): Promise<RevokeResult> {
  const device = await requireDevice(input.store, input.uid)
  if (input.targetDeviceId === device.deviceId)
    throw new VaultError("cannot_revoke_self")
  if (input.quorum?.required === true && input.quorum.brokers.length === 0)
    throw new VaultError("quorum_reseal_unavailable")

  // Catch up first: the snapshot published after rotation should hold
  // everything this device can read, and the epoch numbers must be current.
  const keybag = await input.transport.keybag()
  await pullAndMerge({ ...input, keybag, readStopped: () => true })
  const roster = await verifyRoster(
    keybag.roster,
    fromB64(device.identityPub),
    input.uid
  )
  if (roster.devices.get(device.deviceId)?.status !== "active")
    throw new VaultError("device_revoked")
  const state = await input.store.loadState(input.uid)
  const target = roster.devices.get(input.targetDeviceId)
  let revoke: RosterEntryWire | null = null
  let namespaces: string[]
  if (target?.status === "active") {
    revoke = await buildRosterEntry({
      roster,
      userId: input.uid,
      action: "REVOKE",
      deviceId: target.deviceId,
      signPub: target.signPub,
      kemPub: target.kemPub,
      signer: device.signing,
    })
    namespaces = Object.keys(state.epochs)
  } else if (
    target &&
    state.pendingRotation?.targetDeviceId === target.deviceId
  ) {
    namespaces = [...state.pendingRotation.namespaces]
  } else {
    throw new VaultError("unknown_device")
  }

  // Freeze what this device accepted from the target before it goes.
  for (const [key, receiver] of Object.entries(state.receivers))
    if (
      receiver.deviceId === input.targetDeviceId &&
      !(key in state.revokedCutoffs)
    )
      state.revokedCutoffs[key] = receiver.nextSeq
  state.pendingRotation = {
    targetDeviceId: input.targetDeviceId,
    namespaces,
  }
  await input.store.saveState(input.uid, state)

  const remaining = [...roster.devices.values()].filter(
    (d) => d.status === "active" && d.deviceId !== input.targetDeviceId
  )
  const result: RevokeResult = {
    rotated: {},
    mpcErrors: [],
    pendingSnapshots: [],
  }
  for (const ns of namespaces) {
    const done = await rotateNamespace({
      ...input,
      device,
      state,
      keybag,
      roster,
      peers: remaining,
      namespaceId: ns,
      revoke,
      committed: () => {
        state.pendingRotation = {
          targetDeviceId: input.targetDeviceId,
          namespaces: (state.pendingRotation?.namespaces ?? []).filter(
            (pending) => pending !== ns
          ),
        }
      },
    })
    revoke = null
    result.rotated[ns] = done.epoch
    if (done.mpcError !== undefined) result.mpcErrors.push(done.mpcError)
    if (done.snapshotPending) result.pendingSnapshots.push(ns)
  }
  // No namespace to rotate here: the revoke still has to reach the roster.
  if (revoke) await input.transport.appendRoster(revoke)
  state.pendingRotation = null
  await input.store.saveState(input.uid, state)
  return result
}

/** Ask the relay to delete a namespace's ciphertext and drop it here too. */
export async function shredNamespace(input: {
  uid: string
  transport: SovereignTransport
  store: SovereignDeviceStore
  namespaceId: string
}): Promise<void> {
  await input.transport.shred(input.namespaceId)
  const state = await input.store.loadState(input.uid)
  const keep = <T>(record: Record<string, T>, drop: (key: string) => boolean) =>
    Object.fromEntries(Object.entries(record).filter(([key]) => !drop(key)))
  const ns = input.namespaceId
  const next: VaultState = {
    ...state,
    epochs: keep(state.epochs, (key) => key === ns),
    senders: keep(state.senders, (key) => key === ns),
    cursors: keep(state.cursors, (key) => key === ns),
    agentChains: keep(state.agentChains ?? {}, (key) => key === ns),
    replacedEpochs: keep(state.replacedEpochs ?? {}, (key) => key === ns),
    receivers: keep(state.receivers, (key) => key.startsWith(`${ns}:`)),
    revokedCutoffs: keep(state.revokedCutoffs, (key) =>
      key.startsWith(`${ns}:`)
    ),
    namespaces: Object.fromEntries(
      Object.entries(state.namespaces).filter(([, value]) => value !== ns)
    ),
    pendingSnapshots: state.pendingSnapshots.filter((value) => value !== ns),
    // A shredded namespace must not be rotated (and so recreated) by a
    // revocation that resumes later.
    pendingRotation: state.pendingRotation && {
      ...state.pendingRotation,
      namespaces: state.pendingRotation.namespaces.filter(
        (value) => value !== ns
      ),
    },
  }
  if (next.pendingDelta?.namespace === ns) delete next.pendingDelta
  await input.store.saveState(input.uid, next)
  const local = await input.store.readMemories(input.uid)
  await input.store.writeMemories(
    input.uid,
    local.filter((memory) => memory.namespaceId !== ns)
  )
}

/** Verified roster for display, against the root identity this device pinned. */
export async function loadVerifiedRoster(
  keybag: Keybag,
  uid: string,
  pinnedIdentityPub?: string
): Promise<VerifiedRoster> {
  return verifyRoster(
    keybag.roster,
    fromB64(pinnedIdentityPub ?? keybag.rootIdentityPub),
    uid
  )
}

export { receiverKey }

export const randomPrfSalt = (): Bytes => randomBytes(32)
export const prfSaltFromWire = (salt: string): Bytes => copyBytes(fromB64(salt))
