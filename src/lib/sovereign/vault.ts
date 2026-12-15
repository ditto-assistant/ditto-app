/**
 * Sovereign Memory vault engine (DITTO-3566): enrollment, unlock, sync,
 * fresh-device restore, revocation and epoch rotation.
 *
 * Key tree (design doc section 2):
 *
 *   LFRK (32 random bytes, RAM only during setup / restore)
 *     ├─ wrapped by passkey PRF KEK, passphrase KEK, recovery-code KEK
 *     ├─ HKDF → root identity Ed25519 key (signs the device roster)
 *     ├─ HKDF → metaKey (HMAC graph id → opaque namespace id)
 *     └─ HKDF → recovery X25519 key (any device can seal new epoch keys to it;
 *                only the root key can open them)
 *   EK[ns, epoch] (32 random bytes) sealed by HPKE to each active device and to
 *   the recovery key; each device ratchets its own send chain from it.
 *
 * The transport is the relay contract in `@/api/sovereignMemory`; the store is
 * this device's keystore and local memory copy.
 */
import type {
  Broker,
  DevicePlatform,
  EpochKeyWrap,
  Keybag,
  KeybagFactor,
  MpcEnrollResponse,
  RosterEntry,
  SovereignStatus,
  SovereignTransport,
} from "@/api/sovereignMemory"
import {
  alloc,
  type Bytes,
  concat,
  copyBytes,
  fromB64u,
  randomBytes,
  toB64u,
  toHex,
  utf8,
  zeroize,
} from "./bytes"
import {
  namespaceId as deriveNamespaceId,
  derivePassphraseKek,
  derivePassphraseKekWithFallback,
  derivePrfKek,
  deriveRecoveryKek,
  deriveRootKeys,
  generateKemKey,
  generateRootKey,
  generateSigningKey,
  hkdf,
  hpkeOpen,
  hpkeSeal,
  type KemKeyPair,
  KEY_BYTES,
  type RootKeys,
  rootWrapAAD,
  unwrapKey,
  wrapKey,
  x25519FromSeed,
} from "./crypto"
import {
  buildRosterEntry,
  emptyRoster,
  type LogicalOp,
  newSenderState,
  OP_DELTA_BATCH,
  openEnvelope,
  sealEnvelope,
  type VerifiedRoster,
  verifyRoster,
} from "./dse1"
import {
  type DeviceRecord,
  emptyVaultState,
  type LocalMemory,
  type SovereignDeviceStore,
  storeEpochKey,
  type VaultState,
} from "./opfsStore"
import { buildQuorumEnrollment } from "./shamir"

export const ROOT_VERSION = 1

export type VaultErrorCode =
  | "keybag_mismatch"
  | "no_matching_factor"
  | "not_enrolled_here"
  | "device_revoked"
  | "cannot_revoke_self"
  | "unknown_device"
  | "no_epoch_key"
  | "roster_rejected_new_device"

export class VaultError extends Error {
  constructor(
    readonly code: VaultErrorCode,
    message: string = code
  ) {
    super(message)
    this.name = "VaultError"
  }
}

// ---------------------------------------------------------------------------
// Epoch keys
// ---------------------------------------------------------------------------

const EPOCH_INFO = utf8("ditto-sovereign-epoch-v1")

const epochAAD = (
  uid: string,
  namespaceId: string,
  epoch: number,
  target: string
) =>
  concat(
    utf8("ditto-sovereign-epoch-key"),
    alloc(1),
    utf8(uid),
    alloc(1),
    utf8(namespaceId),
    alloc(1),
    utf8(String(epoch)),
    alloc(1),
    utf8(target)
  )

export async function sealEpochKey(input: {
  uid: string
  namespaceId: string
  epoch: number
  target: string
  recipientKemPub: Bytes
  epochKey: Bytes
}): Promise<EpochKeyWrap> {
  return {
    namespaceId: input.namespaceId,
    epoch: input.epoch,
    target: input.target,
    sealed: await hpkeSeal(
      input.recipientKemPub,
      EPOCH_INFO,
      epochAAD(input.uid, input.namespaceId, input.epoch, input.target),
      input.epochKey
    ),
  }
}

export async function openEpochKey(
  wrap: EpochKeyWrap,
  uid: string,
  recipient: KemKeyPair
): Promise<Bytes> {
  const key = await hpkeOpen(
    recipient,
    wrap.sealed,
    EPOCH_INFO,
    epochAAD(uid, wrap.namespaceId, wrap.epoch, wrap.target)
  )
  if (key.length !== KEY_BYTES) throw new VaultError("no_epoch_key")
  return key
}

/** The recovery X25519 key: derivable only from the root key. */
async function deriveRecoveryKem(
  lfrk: Bytes,
  uid: string
): Promise<KemKeyPair> {
  const seed = await hkdf(
    lfrk,
    utf8("ditto-sovereign-root-derive-v1"),
    `ditto-sovereign-epoch-recovery-v1|${uid}`
  )
  try {
    return await x25519FromSeed(seed)
  } finally {
    zeroize(seed)
  }
}

const newDeviceId = () => toHex(randomBytes(16))

async function newDevice(
  uid: string,
  platform: DevicePlatform,
  identityPub: string,
  recoveryKemPub: string,
  now: Date
): Promise<DeviceRecord> {
  return {
    uid,
    deviceId: newDeviceId(),
    platform,
    signing: await generateSigningKey(),
    kem: await generateKemKey(),
    identityPub,
    recoveryKemPub,
    createdAt: now.toISOString(),
  }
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

export interface QuorumInput {
  threshold: number
  brokers: readonly Broker[]
  reportedMeasure: string
  pinnedMeasure: string
}

export interface EnrollInput {
  uid: string
  transport: SovereignTransport
  store: SovereignDeviceStore
  platform: DevicePlatform
  /** Graph ids to protect; the first is the main memory graph. */
  kgIds: string[]
  recoveryCode: string
  passphrase?: string
  passkey?: PasskeyFactorInput
  quorum?: QuorumInput
  now?: () => Date
}

export interface EnrollResult {
  status: SovereignStatus
  deviceId: string
  namespaces: Record<string, string>
  mpc: MpcEnrollResponse | null
  /** Set when the vault enrolled but the optional quorum step failed. */
  mpcError: unknown
}

/**
 * Create the vault on this device and enroll it. The request tells the relay
 * to destroy Ditto's own recovery wrap, which is what makes this the
 * Sovereign tier rather than Standard Protection.
 */
export async function enrollSovereignVault(
  input: EnrollInput
): Promise<EnrollResult> {
  const now = input.now ?? (() => new Date())
  const { uid } = input
  const lfrk = generateRootKey()
  const kems: Bytes[] = []
  try {
    const root = await deriveRootKeys(lfrk, uid)
    const recoveryKem = await deriveRecoveryKem(lfrk, uid)
    const identityPub = toB64u(root.identity.publicKey)
    const recoveryKemPub = toB64u(recoveryKem.publicKey)

    const factors: KeybagFactor[] = []
    const recoveryKek = await deriveRecoveryKek(input.recoveryCode, uid)
    kems.push(recoveryKek)
    factors.push({
      kind: "recovery",
      wrapped: await wrapKey(
        recoveryKek,
        lfrk,
        rootWrapAAD(uid, "recovery", ROOT_VERSION)
      ),
    })
    if (input.passkey) {
      const kek = await derivePrfKek(input.passkey.prfOutput, uid)
      kems.push(kek)
      factors.push({
        kind: "passkey_prf",
        credentialId: input.passkey.credentialId,
        salt: toB64u(input.passkey.salt),
        rpId: input.passkey.rpId,
        wrapped: await wrapKey(
          kek,
          lfrk,
          rootWrapAAD(uid, "passkey_prf", ROOT_VERSION)
        ),
      })
    }
    if (input.passphrase) {
      const { kek, params } = await derivePassphraseKekWithFallback(
        input.passphrase,
        uid
      )
      kems.push(kek)
      factors.push({
        kind: "passphrase",
        kdf: params,
        wrapped: await wrapKey(
          kek,
          lfrk,
          rootWrapAAD(uid, "passphrase", ROOT_VERSION)
        ),
      })
    }

    const device = await newDevice(
      uid,
      input.platform,
      identityPub,
      recoveryKemPub,
      now()
    )
    const entry = await buildRosterEntry({
      roster: emptyRoster(),
      action: "add",
      deviceId: device.deviceId,
      platform: device.platform,
      signPub: toB64u(device.signing.publicKey),
      kemPub: toB64u(device.kem.publicKey),
      signer: root.identity,
      now: now(),
    })

    let state = emptyVaultState()
    const epochKeys: EpochKeyWrap[] = []
    const epochKeysByNs = new Map<string, Bytes>()
    for (const kgId of input.kgIds) {
      const ns = await deriveNamespaceId(root.metaKey, kgId)
      const ek = randomBytes(KEY_BYTES)
      epochKeysByNs.set(ns, ek)
      epochKeys.push(
        await sealEpochKey({
          uid,
          namespaceId: ns,
          epoch: 1,
          target: device.deviceId,
          recipientKemPub: device.kem.publicKey,
          epochKey: ek,
        }),
        await sealEpochKey({
          uid,
          namespaceId: ns,
          epoch: 1,
          target: "recovery",
          recipientKemPub: recoveryKem.publicKey,
          epochKey: ek,
        })
      )
      state = storeEpochKey(state, ns, 1, ek)
      state.senders[ns] = await newSenderState(ek, uid, ns, 1, device.deviceId)
      state.namespaces[kgId] = ns
    }
    zeroize(root.metaKey)

    // Persist the device before the relay call so a crash between the two
    // never leaves an enrolled roster entry whose private keys are gone.
    await input.store.saveDevice(device)
    await input.store.saveState(uid, state)

    const status = await input.transport.enroll({
      rootVersion: ROOT_VERSION,
      identityPub,
      recoveryKemPub,
      factors,
      roster: [entry],
      epochKeys,
      destroyServerRecoveryWrap: true,
    })

    let mpc: MpcEnrollResponse | null = null
    let mpcError: unknown = null
    const mainNs = state.namespaces[input.kgIds[0] ?? ""]
    if (input.quorum && mainNs) {
      try {
        mpc = await input.transport.mpcEnroll(
          await buildQuorumEnrollment({
            userId: uid,
            namespaceId: mainNs,
            epoch: 1,
            epochKey: epochKeysByNs.get(mainNs)!,
            ...input.quorum,
          })
        )
      } catch (error) {
        mpcError = error
      }
    }
    for (const ek of epochKeysByNs.values()) zeroize(ek)
    return {
      status,
      deviceId: device.deviceId,
      namespaces: { ...state.namespaces },
      mpc,
      mpcError,
    }
  } finally {
    zeroize(lfrk, ...kems)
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
 * Unwrap the root key in RAM and check it matches the keybag's public keys,
 * so a relay cannot hand back a keybag built around a different root.
 * Callers must `zeroize` the returned key.
 */
export async function unlockRoot(
  keybag: Keybag,
  uid: string,
  factor: UnlockFactor
): Promise<{ lfrk: Bytes; root: RootKeys; recoveryKem: KemKeyPair }> {
  const wrapped = keybag.factors.find((f) => f.kind === factor.kind)
  if (!wrapped) throw new VaultError("no_matching_factor")
  let kek: Bytes
  if (factor.kind === "recovery") {
    kek = await deriveRecoveryKek(factor.code, uid)
  } else if (factor.kind === "passkey_prf") {
    kek = await derivePrfKek(factor.prfOutput, uid)
  } else {
    if (wrapped.kind !== "passphrase")
      throw new VaultError("no_matching_factor")
    kek = await derivePassphraseKek(factor.passphrase, wrapped.kdf, uid)
  }
  let lfrk: Bytes
  try {
    lfrk = await unwrapKey(
      kek,
      wrapped.wrapped,
      rootWrapAAD(uid, factor.kind, keybag.rootVersion)
    )
  } finally {
    zeroize(kek)
  }
  const root = await deriveRootKeys(lfrk, uid)
  const recoveryKem = await deriveRecoveryKem(lfrk, uid)
  if (
    toB64u(root.identity.publicKey) !== keybag.identityPub ||
    toB64u(recoveryKem.publicKey) !== keybag.recoveryKemPub
  ) {
    zeroize(lfrk, root.metaKey)
    throw new VaultError("keybag_mismatch")
  }
  return { lfrk, root, recoveryKem }
}

// ---------------------------------------------------------------------------
// Sync
// ---------------------------------------------------------------------------

/** Last writer wins by (time, device id); a tombstone wins a tie. */
export function mergeMemories(
  current: readonly LocalMemory[],
  incoming: readonly LocalMemory[]
): LocalMemory[] {
  const byId = new Map(current.map((memory) => [memory.id, memory]))
  for (const memory of incoming) {
    const existing = byId.get(memory.id)
    if (
      !existing ||
      memory.updatedAt > existing.updatedAt ||
      (memory.updatedAt === existing.updatedAt &&
        (memory.deleted ||
          (!existing.deleted && memory.deviceId > existing.deviceId)))
    )
      byId.set(memory.id, memory)
  }
  return [...byId.values()]
}

const toLocal = (
  namespaceId: string,
  deviceId: string,
  updatedAt: number,
  ops: readonly LogicalOp[]
): LocalMemory[] =>
  ops.map((op) => ({
    id: op.id,
    namespaceId,
    value: op.deleted ? null : op.value,
    deleted: op.deleted === true,
    updatedAt,
    deviceId,
  }))

async function requireDevice(store: SovereignDeviceStore, uid: string) {
  const device = await store.loadDevice(uid)
  if (!device) throw new VaultError("not_enrolled_here")
  return device
}

/** Seal one batch of memory ops for `kgId` and push it to the relay. */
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
  const sender = ns ? state.senders[ns] : undefined
  if (!ns || !sender) throw new VaultError("no_epoch_key")
  const now = input.now?.() ?? Date.now()
  const { envelope, sender: next } = await sealEnvelope({
    header: {
      userId: input.uid,
      deviceId: device.deviceId,
      table: "memory_pairs",
      opKind: OP_DELTA_BATCH,
    },
    sender,
    signingKey: device.signing,
    ops: input.ops,
    now,
  })
  // Advance and persist the ratchet before the network call: a retry must
  // never reuse a message key.
  state.senders[ns] = next
  await input.store.saveState(input.uid, state)
  const result = await input.transport.push([envelope])
  const local = await input.store.readMemories(input.uid)
  await input.store.writeMemories(
    input.uid,
    mergeMemories(local, toLocal(ns, device.deviceId, now, input.ops))
  )
  const accepted = result.accepted.find(
    (row) => row.deviceId === device.deviceId && row.seq === envelope.seq
  )
  return { cursor: accepted?.cursor ?? 0 }
}

/**
 * Pull, verify and decrypt every new envelope for every namespace this
 * device holds a key for, and merge them into the local store.
 */
export async function pullAndMerge(input: {
  uid: string
  transport: SovereignTransport
  store: SovereignDeviceStore
  keybag?: Keybag
  /** Extra epoch keys (e.g. history unlocked by the root key on restore). */
  epochKeys?: Map<string, Map<number, Bytes>>
}): Promise<{ merged: number }> {
  const device = await requireDevice(input.store, input.uid)
  const keybag = input.keybag ?? (await input.transport.keybag())
  const roster = await verifyRoster(keybag.roster, device.identityPub)
  const self = roster.devices.get(device.deviceId)
  if (!self) throw new VaultError("not_enrolled_here")
  if (self.status !== "active") throw new VaultError("device_revoked")
  const state = await input.store.loadState(input.uid)

  // Epoch keys sealed to this device, plus any history the caller unlocked.
  const keys = new Map<string, Map<number, Bytes>>()
  for (const [ns, epochs] of input.epochKeys ?? [])
    keys.set(ns, new Map(epochs))
  for (const wrap of keybag.epochKeys) {
    if (wrap.target !== device.deviceId) continue
    const perNs = keys.get(wrap.namespaceId) ?? new Map<number, Bytes>()
    if (!perNs.has(wrap.epoch))
      perNs.set(wrap.epoch, await openEpochKey(wrap, input.uid, device.kem))
    keys.set(wrap.namespaceId, perNs)
  }
  for (const [ns, entry] of Object.entries(state.epochs)) {
    const perNs = keys.get(ns) ?? new Map<number, Bytes>()
    if (!perNs.has(entry.epoch)) perNs.set(entry.epoch, fromB64u(entry.key))
    keys.set(ns, perNs)
  }

  const receivers = new Map(Object.entries(state.receivers))
  const incoming: LocalMemory[] = []
  for (const [ns, perNs] of keys) {
    let after = state.cursors[ns] ?? 0
    for (;;) {
      const page = await input.transport.pull(ns, after)
      for (const { cursor, envelope } of page.envelopes) {
        const payload = await openEnvelope(envelope, {
          userId: input.uid,
          roster,
          epochKey: (epoch) => perNs.get(epoch),
          receivers,
          latestEpoch: Math.max(...perNs.keys()),
        })
        incoming.push(
          ...toLocal(ns, envelope.deviceId, payload.hlc.physicalMs, payload.ops)
        )
        after = Math.max(after, cursor)
      }
      if (!page.hasMore || page.envelopes.length === 0) break
    }
    state.cursors[ns] = after
  }
  state.receivers = Object.fromEntries(receivers)
  await input.store.saveState(input.uid, state)
  const local = await input.store.readMemories(input.uid)
  await input.store.writeMemories(input.uid, mergeMemories(local, incoming))
  for (const perNs of keys.values())
    for (const key of perNs.values()) zeroize(key)
  return { merged: incoming.length }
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
 * recovery code in RAM, verify the roster, enroll this device (signed by the
 * root identity), recover every epoch key from its recovery wrap, then pull
 * and decrypt the synced memories. The code never leaves this function.
 */
export async function restoreFromRecovery(input: {
  uid: string
  code: string
  transport: SovereignTransport
  store: SovereignDeviceStore
  platform: DevicePlatform
  /** Known graph ids, to map namespaces back to graphs on this device. */
  kgIds?: string[]
  now?: () => Date
}): Promise<RestoreResult> {
  const now = input.now ?? (() => new Date())
  const keybag = await input.transport.keybag()
  const { lfrk, root, recoveryKem } = await unlockRoot(keybag, input.uid, {
    kind: "recovery",
    code: input.code,
  })
  const history = new Map<string, Map<number, Bytes>>()
  try {
    const roster = await verifyRoster(keybag.roster, keybag.identityPub)
    for (const wrap of keybag.epochKeys) {
      if (wrap.target !== "recovery") continue
      const perNs = history.get(wrap.namespaceId) ?? new Map<number, Bytes>()
      perNs.set(wrap.epoch, await openEpochKey(wrap, input.uid, recoveryKem))
      history.set(wrap.namespaceId, perNs)
    }

    const device = await newDevice(
      input.uid,
      input.platform,
      keybag.identityPub,
      keybag.recoveryKemPub,
      now()
    )
    const entry = await buildRosterEntry({
      roster,
      action: "add",
      deviceId: device.deviceId,
      platform: device.platform,
      signPub: toB64u(device.signing.publicKey),
      kemPub: toB64u(device.kem.publicKey),
      signer: root.identity,
      now: now(),
    })

    let state = emptyVaultState()
    const wraps: EpochKeyWrap[] = []
    for (const [ns, perNs] of history) {
      const latest = Math.max(...perNs.keys())
      const ek = perNs.get(latest)!
      wraps.push(
        await sealEpochKey({
          uid: input.uid,
          namespaceId: ns,
          epoch: latest,
          target: device.deviceId,
          recipientKemPub: device.kem.publicKey,
          epochKey: ek,
        })
      )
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

    await input.store.saveDevice(device)
    await input.store.saveState(input.uid, state)
    const updated = await input.transport.appendRoster({
      entry,
      epochKeys: wraps,
    })
    const verified = await verifyRoster(updated, keybag.identityPub)
    if (verified.devices.get(device.deviceId)?.status !== "active")
      throw new VaultError("roster_rejected_new_device")

    const { merged } = await pullAndMerge({
      uid: input.uid,
      transport: input.transport,
      store: input.store,
      keybag: { ...keybag, roster: updated, epochKeys: [] },
      epochKeys: history,
    })
    return {
      deviceId: device.deviceId,
      restored: merged,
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

/**
 * Revoke a device and move every namespace this device holds to a fresh
 * epoch sealed only to the devices that remain (plus the recovery key). The
 * revoked device cannot read anything written after this.
 */
export async function revokeDeviceAndRotate(input: {
  uid: string
  transport: SovereignTransport
  store: SovereignDeviceStore
  targetDeviceId: string
  quorum?: QuorumInput & { enrolled: boolean }
  now?: () => Date
}): Promise<{ rotated: Record<string, number> }> {
  const now = input.now ?? (() => new Date())
  const device = await requireDevice(input.store, input.uid)
  if (input.targetDeviceId === device.deviceId)
    throw new VaultError("cannot_revoke_self")
  const keybag = await input.transport.keybag()
  const roster = await verifyRoster(keybag.roster, device.identityPub)
  if (roster.devices.get(device.deviceId)?.status !== "active")
    throw new VaultError("device_revoked")
  const target = roster.devices.get(input.targetDeviceId)
  if (!target || target.status !== "active")
    throw new VaultError("unknown_device")

  let revoke: RosterEntry | null = await buildRosterEntry({
    roster,
    action: "revoke",
    deviceId: target.deviceId,
    platform: target.platform,
    signPub: target.signPub,
    kemPub: target.kemPub,
    signer: device.signing,
    now: now(),
  })
  const remaining = [...roster.devices.values()].filter(
    (d) => d.status === "active" && d.deviceId !== target.deviceId
  )
  const state = await input.store.loadState(input.uid)
  const rotated: Record<string, number> = {}
  for (const [ns, current] of Object.entries(state.epochs)) {
    const epoch = current.epoch + 1
    const ek = randomBytes(KEY_BYTES)
    try {
      const epochKeys: EpochKeyWrap[] = []
      for (const peer of remaining)
        epochKeys.push(
          await sealEpochKey({
            uid: input.uid,
            namespaceId: ns,
            epoch,
            target: peer.deviceId,
            recipientKemPub: fromB64u(peer.kemPub),
            epochKey: ek,
          })
        )
      epochKeys.push(
        await sealEpochKey({
          uid: input.uid,
          namespaceId: ns,
          epoch,
          target: "recovery",
          recipientKemPub: fromB64u(keybag.recoveryKemPub),
          epochKey: ek,
        })
      )
      await input.transport.rotate({
        namespaceId: ns,
        epoch,
        revoke,
        epochKeys,
      })
      revoke = null
      Object.assign(state, storeEpochKey(state, ns, epoch, ek))
      state.senders[ns] = await newSenderState(
        ek,
        input.uid,
        ns,
        epoch,
        device.deviceId
      )
      rotated[ns] = epoch
      if (input.quorum?.enrolled) {
        await input.transport.mpcEnroll(
          await buildQuorumEnrollment({
            userId: input.uid,
            namespaceId: ns,
            epoch,
            epochKey: ek,
            ...input.quorum,
          })
        )
      }
    } finally {
      zeroize(ek)
    }
    await input.store.saveState(input.uid, state)
  }
  // No namespace to rotate here: the revoke still has to reach the roster.
  if (revoke)
    await input.transport.appendRoster({ entry: revoke, epochKeys: [] })
  return { rotated }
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
  const next: VaultState = {
    ...state,
    epochs: Object.fromEntries(
      Object.entries(state.epochs).filter(([ns]) => ns !== input.namespaceId)
    ),
    senders: Object.fromEntries(
      Object.entries(state.senders).filter(([ns]) => ns !== input.namespaceId)
    ),
    namespaces: Object.fromEntries(
      Object.entries(state.namespaces).filter(
        ([, ns]) => ns !== input.namespaceId
      )
    ),
  }
  await input.store.saveState(input.uid, next)
  const local = await input.store.readMemories(input.uid)
  await input.store.writeMemories(
    input.uid,
    local.filter((memory) => memory.namespaceId !== input.namespaceId)
  )
}

/** Verified roster for display, from this device's point of view. */
export async function loadVerifiedRoster(
  keybag: Keybag
): Promise<VerifiedRoster> {
  return verifyRoster(keybag.roster, keybag.identityPub)
}

export const randomPrfSalt = (): Bytes => randomBytes(32)
export const prfSaltFromWire = (salt: string): Bytes =>
  copyBytes(fromB64u(salt))
