/**
 * In-memory Sovereign Memory relay for tests. It mirrors the backend's
 * `pkg/services/sovereignsync` service rule for rule (backend PR #6205): the
 * same request shapes (unknown fields refused, as `DisallowUnknownFields`
 * does), the same roster verification, dse1 parsing and device-signature
 * check, per-device monotonic sequence numbers, current-epoch checks,
 * rotation deleting older keybags and quorums, and the same `sovereign_*`
 * error codes, thrown as the `DittoBackendError` the HTTP client produces.
 *
 * It holds nothing but ciphertext and public keys. Tests reach into `state`
 * to play a malicious relay, and `failBefore` / `failAfter` inject a failure
 * before a call changes anything or after it has committed.
 */
import type {
  AgentGrantWire,
  AppendResult,
  Broker,
  EnrollReceipt,
  EnrollRequest,
  EpochKeybagWire,
  Keybag,
  MpcEnrollRequest,
  MpcEnrollResult,
  PasskeysWire,
  PullResponse,
  PushResponse,
  RosterEntryWire,
  RotateRequest,
  RotateResult,
  ShredResult,
  SovereignStatus,
  SovereignTransport,
} from "@/api/sovereignMemory"
import {
  addNamespaceMessage,
  agentGrantMessage,
  agentKeyHash,
} from "@/lib/sovereign/agents"
import {
  type Bytes,
  fromB64,
  fromHex,
  toB64,
  toHex,
} from "@/lib/sovereign/bytes"
import {
  decodeEnvelope,
  rosterEntryHash,
  SyncError,
  type VerifiedRoster,
  verifyEnvelopeSignature,
  verifyRoster,
} from "@/lib/sovereign/dse1"
import {
  type DeviceRecord,
  emptyVaultState,
  type LocalMemory,
  normalizeVaultState,
  type SovereignDeviceStore,
  type VaultState,
} from "@/lib/sovereign/opfsStore"
import { keybagCommitment, rotationMessage } from "@/lib/sovereign/vault"
import { passkeysMessage } from "@/lib/sovereign/passkeys"
import { sha256, verify } from "@/lib/sovereign/crypto"
import { mpcEnrollMessage } from "@/lib/sovereign/deviceProof"
import { DittoBackendError } from "@/types/errors"

type Route = keyof SovereignTransport

export interface StoredKeybagRow {
  namespaceId: string
  epoch: number
  targetDeviceId: string
  hpkeEnc: string
  hpkeCt: string
  recoveryWrappedEk?: string
  rosterEntrySeq: number
}

export interface StoredEnvelope {
  relayCursor: number
  namespaceId: string
  epoch: number
  deviceId: string
  seq: number
  table: string
  opKind: number
  /** Base64 CBOR, exactly as pushed. */
  envelope: string
  sha256: string
}

export interface RelayState {
  uid: string
  root: Omit<EnrollRequest, "genesis" | "namespaceId" | "epochKeybags"> | null
  /** Null until the list first changes. */
  passkeys: PasskeysWire | null
  roster: RosterEntryWire[]
  keybags: StoredKeybagRow[]
  agents: AgentGrantWire[]
  envelopes: StoredEnvelope[]
  quorums: { namespaceId: string; epoch: number; request: MpcEnrollRequest }[]
  /** Configured MPC brokers; empty means MPC answers 503 as in production. */
  brokers: Broker[]
  /** A Standard Protection account has Ditto's server wrapping until enroll. */
  legacyServerWrapPresent: boolean
  shredded: string[]
  /** Every request body the relay saw, to prove no secret was sent. */
  wire: string[]
  failBefore: Partial<Record<Route, Error>>
  failAfter: Partial<Record<Route, Error>>
}

const fail = (status: number, code: string) =>
  new DittoBackendError({ status, message: code, code })

const invalid = () => fail(400, "sovereign_invalid_request")

const ENROLL_FIELDS = new Set([
  "kdfParams",
  "genesis",
  "walletCryptoType",
  "rootIdentityPub",
  "wrappedPasskeyPrf",
  "passkeyPrfSalt",
  "wrappedPassphrase",
  "passphraseSalt",
  "wrappedRecovery",
  "wrappedEd25519",
  "walletPubKey",
  "namespaceId",
  "epochKeybags",
  "rootVersion",
  "acknowledgeServerRecoveryDestroyed",
  "spacesOnly",
])
const ROSTER_FIELDS = new Set([
  "deviceId",
  "action",
  "prevHash",
  "deviceSignPub",
  "deviceKemPub",
  "signerPub",
  "signature",
  "entrySeq",
])
const KEYBAG_FIELDS = new Set([
  "targetDeviceId",
  "hpkeEnc",
  "hpkeCt",
  "recoveryWrappedEk",
])
const ROTATE_FIELDS = new Set([
  "revoke",
  "deviceId",
  "signature",
  "snapshot",
  "namespaceId",
  "keybags",
  "agents",
  "newEpoch",
  "purgeOldEnvelopes",
])
const NAMESPACE_FIELDS = new Set([
  "deviceId",
  "signature",
  "namespaceId",
  "keybags",
])
const GRANT_FIELDS = new Set([
  "agentId",
  "grantorDeviceId",
  "namespaceId",
  "signPub",
  "kemPub",
  "hpkeEnc",
  "hpkeCt",
  "keyHash",
  "signature",
  "epoch",
])
const MPC_FIELDS = new Set([
  "deviceId",
  "signature",
  "namespaceId",
  "pinnedLaunchMeasure",
  "shares",
  "epoch",
  "threshold",
  "totalNodes",
])

/** `json.Decoder.DisallowUnknownFields`, after a JSON round trip. */
function strictBody<T>(body: T, fields: Set<string>): T {
  const parsed = JSON.parse(JSON.stringify(body)) as Record<string, unknown>
  for (const key of Object.keys(parsed)) if (!fields.has(key)) throw invalid()
  return parsed as T
}

const bytes = (value: string | undefined): Bytes => {
  if (value === undefined) return fromB64("")
  try {
    return fromB64(value)
  } catch {
    throw invalid()
  }
}

export function createMemoryRelay(uid: string) {
  const state: RelayState = {
    uid,
    root: null,
    passkeys: null,
    roster: [],
    keybags: [],
    agents: [],
    envelopes: [],
    quorums: [],
    brokers: [],
    legacyServerWrapPresent: true,
    shredded: [],
    wire: [],
    failBefore: {},
    failAfter: {},
  }
  let cursor = 0
  const record = (body: unknown) => state.wire.push(JSON.stringify(body))
  const before = (route: Route) => {
    const error = state.failBefore[route]
    if (error) {
      delete state.failBefore[route]
      throw error
    }
  }
  const after = (route: Route) => {
    const error = state.failAfter[route]
    if (error) {
      delete state.failAfter[route]
      throw error
    }
  }
  const requireRoot = () => {
    if (!state.root) throw fail(404, "sovereign_not_enrolled")
    return state.root
  }
  const verified = async (
    entries: RosterEntryWire[] = state.roster
  ): Promise<VerifiedRoster> => {
    const root = requireRoot()
    try {
      return await verifyRoster(entries, bytes(root.rootIdentityPub), uid)
    } catch (error) {
      if (error instanceof SyncError)
        throw fail(409, "sovereign_roster_rejected")
      throw error
    }
  }
  const currentEpoch = (ns: string) =>
    Math.max(
      0,
      ...state.keybags
        .filter((row) => row.namespaceId === ns)
        .map((row) => row.epoch)
    )
  const checkNamespace = (value: string) => {
    const ns = bytes(value)
    if (ns.length !== 32) throw invalid()
    return toHex(ns)
  }
  const checkKeybags = (keybags: EpochKeybagWire[], roster: VerifiedRoster) => {
    if (keybags.length === 0 || keybags.length > 64) throw invalid()
    const seen = new Set<string>()
    for (const keybag of keybags) {
      strictBody(keybag, KEYBAG_FIELDS)
      if (seen.has(keybag.targetDeviceId)) throw invalid()
      seen.add(keybag.targetDeviceId)
      if (roster.devices.get(keybag.targetDeviceId)?.status !== "active")
        throw fail(403, "sovereign_device_inactive")
      const ct = bytes(keybag.hpkeCt)
      if (
        bytes(keybag.hpkeEnc).length !== 32 ||
        ct.length < 48 ||
        ct.length > 256
      )
        throw invalid()
      if (keybag.recoveryWrappedEk !== undefined) {
        const wrap = bytes(keybag.recoveryWrappedEk)
        if (wrap.length < 60 || wrap.length > 256) throw invalid()
      }
    }
  }
  const insertKeybags = (
    ns: string,
    epoch: number,
    rosterEntrySeq: number,
    keybags: EpochKeybagWire[]
  ) => {
    for (const keybag of keybags)
      state.keybags.push({
        namespaceId: ns,
        epoch,
        rosterEntrySeq,
        targetDeviceId: keybag.targetDeviceId,
        hpkeEnc: keybag.hpkeEnc,
        hpkeCt: keybag.hpkeCt,
        recoveryWrappedEk: keybag.recoveryWrappedEk,
      })
  }

  /** A device that is active now signed `message`. */
  const checkSigner = async (
    req: { deviceId?: string; signature?: string },
    message: Bytes,
    roster?: VerifiedRoster
  ) => {
    if (!req.deviceId || !req.signature)
      throw fail(400, "sovereign_bad_signature")
    const devices = (roster ?? (await verified())).devices
    const signer = devices.get(req.deviceId)
    if (signer?.status !== "active")
      throw fail(403, "sovereign_device_inactive")
    if (!(await verify(bytes(signer.signPub), bytes(req.signature), message)))
      throw fail(400, "sovereign_bad_signature")
  }

  /** `checkGrant`: well formed, and signed by a device that is active now. */
  const checkGrant = async (grant: AgentGrantWire, roster: VerifiedRoster) => {
    strictBody(grant, GRANT_FIELDS)
    checkNamespace(grant.namespaceId)
    const keyHash = toB64(
      await agentKeyHash(bytes(grant.hpkeEnc), bytes(grant.hpkeCt))
    )
    if (grant.keyHash !== undefined && grant.keyHash !== keyHash)
      throw invalid()
    await checkSigner(
      { deviceId: grant.grantorDeviceId, signature: grant.signature },
      agentGrantMessage(uid, { ...grant, keyHash }),
      roster
    )
    return { ...grant, keyHash }
  }

  const status = async (): Promise<SovereignStatus> => {
    const base: SovereignStatus = {
      namespaces: [],
      mpcBrokers: structuredClone(state.brokers),
      envelopes: 0,
      mpcQuorums: 0,
      activeDevices: 0,
      enrolled: false,
      legacyServerWrapPresent: state.legacyServerWrapPresent,
      mpcAvailable: state.brokers.length > 0,
    }
    if (!state.root) return base
    const roster = await verified()
    const namespaces = [...new Set(state.keybags.map((row) => row.namespaceId))]
    return {
      ...base,
      ...(state.root.spacesOnly
        ? { spacesOnly: true }
        : {
            enrolled: true,
            serverRecoveryDestroyedAt: "2026-12-15T00:00:00Z",
          }),
      rootVersion: state.root.rootVersion,
      rosterHead: roster.headHash,
      activeDevices: [...roster.devices.values()].filter(
        (device) => device.status === "active"
      ).length,
      namespaces: namespaces.map((namespaceId) => ({
        namespaceId,
        epoch: currentEpoch(namespaceId),
      })),
      envelopes: state.envelopes.length,
      mpcQuorums: state.quorums.length,
    }
  }

  const transport: SovereignTransport = {
    async status() {
      before("status")
      return status()
    },

    async enroll(raw): Promise<EnrollReceipt> {
      before("enroll")
      record(raw)
      const req = strictBody(raw, ENROLL_FIELDS)
      strictBody(req.genesis, ROSTER_FIELDS)
      const identity = bytes(req.rootIdentityPub)
      const recovery = bytes(req.wrappedRecovery)
      const pair = (a?: string, b?: string) =>
        (bytes(a).length === 0) === (bytes(b).length === 0)
      if (
        req.acknowledgeServerRecoveryDestroyed !== true ||
        req.rootVersion < 1 ||
        identity.length !== 32 ||
        recovery.length < 60 ||
        recovery.length > 512 ||
        !pair(req.wrappedPasskeyPrf, req.passkeyPrfSalt) ||
        !pair(req.wrappedPassphrase, req.passphraseSalt) ||
        JSON.stringify(req.kdfParams ?? {}).length > 1024
      )
        throw invalid()
      if (req.spacesOnly && (req.namespaceId || req.epochKeybags))
        throw invalid()
      const ns = req.spacesOnly ? "" : checkNamespace(req.namespaceId ?? "")
      if (state.root) throw fail(409, "sovereign_already_enrolled")
      let roster: VerifiedRoster
      try {
        roster = await verifyRoster([req.genesis], identity, uid)
      } catch {
        throw fail(409, "sovereign_roster_rejected")
      }
      if (!req.spacesOnly) checkKeybags(req.epochKeybags ?? [], roster)
      const { genesis, namespaceId: _ns, epochKeybags, ...root } = req
      state.root = { ...root, kdfParams: req.kdfParams ?? {} }
      state.roster = [genesis]
      if (!req.spacesOnly) {
        insertKeybags(ns, 1, genesis.entrySeq, epochKeybags ?? [])
        state.legacyServerWrapPresent = false
      }
      const receipt: EnrollReceipt = {
        version: "dsr1",
        userId: uid,
        rootVersion: req.rootVersion,
        keybagCommitment: await keybagCommitment({
          uid,
          rootVersion: req.rootVersion,
          rootIdentityPub: identity,
          wrappedPasskeyPrf: req.wrappedPasskeyPrf
            ? bytes(req.wrappedPasskeyPrf)
            : undefined,
          passkeyPrfSalt: req.passkeyPrfSalt
            ? bytes(req.passkeyPrfSalt)
            : undefined,
          wrappedPassphrase: req.wrappedPassphrase
            ? bytes(req.wrappedPassphrase)
            : undefined,
          passphraseSalt: req.passphraseSalt
            ? bytes(req.passphraseSalt)
            : undefined,
          wrappedRecovery: recovery,
        }),
        rosterHead: roster.headHash,
        namespaceId: ns,
        epoch: req.spacesOnly ? 0 : 1,
        ...(req.spacesOnly
          ? { spacesOnly: true }
          : { serverRecoveryDestroyedAt: "2026-12-15T00:00:00Z" }),
        legacyServerWrapRemoved: !req.spacesOnly,
        serverWrapPresent: state.legacyServerWrapPresent,
        issuedAt: "2026-12-15T00:00:00Z",
      }
      after("enroll")
      return receipt
    },

    async keybag(): Promise<Keybag> {
      before("keybag")
      const root = requireRoot()
      return structuredClone({
        kdfParams: root.kdfParams ?? {},
        walletCryptoType: "",
        rootIdentityPub: root.rootIdentityPub,
        ...(root.wrappedPasskeyPrf
          ? {
              wrappedPasskeyPrf: root.wrappedPasskeyPrf,
              passkeyPrfSalt: root.passkeyPrfSalt,
            }
          : {}),
        ...(root.wrappedPassphrase
          ? {
              wrappedPassphrase: root.wrappedPassphrase,
              passphraseSalt: root.passphraseSalt,
            }
          : {}),
        wrappedRecovery: root.wrappedRecovery,
        roster: state.roster,
        epochKeybags: state.keybags.map((row) => ({
          ...row,
          namespaceId: toB64(fromHex(row.namespaceId)),
        })),
        agents: state.agents.map(
          ({ hpkeEnc: _enc, hpkeCt: _ct, ...grant }) => grant
        ),
        ...(state.passkeys ? { passkeys: state.passkeys } : {}),
        rootVersion: root.rootVersion,
      })
    },

    async replacePasskeys(raw): Promise<PasskeysWire> {
      before("replacePasskeys")
      record(raw)
      const root = requireRoot()
      const list = strictBody(
        raw,
        new Set(["passkeys", "version", "signature"])
      )
      const ids = new Set(list.passkeys.map((p) => p.credentialId))
      if (
        list.passkeys.length > 10 ||
        ids.size !== list.passkeys.length ||
        list.passkeys.some((p) => bytes(p.salt).length !== 32)
      )
        throw invalid()
      if (
        !(await verify(
          bytes(root.rootIdentityPub),
          bytes(list.signature),
          passkeysMessage(uid, list)
        ))
      )
        throw fail(400, "sovereign_bad_signature")
      if (list.version !== (state.passkeys?.version ?? 0) + 1)
        throw fail(409, "sovereign_passkeys_changed")
      if (!list.passkeys.some((p) => p.wrapped === root.wrappedPasskeyPrf)) {
        const { passkey: _passkey, ...kdfParams } = root.kdfParams as Record<
          string,
          unknown
        >
        Object.assign(root, {
          wrappedPasskeyPrf: undefined,
          passkeyPrfSalt: undefined,
          kdfParams,
        })
      }
      state.passkeys = list
      after("replacePasskeys")
      return list
    },

    async appendRoster(raw): Promise<AppendResult> {
      before("appendRoster")
      record(raw)
      const entry = strictBody(raw, ROSTER_FIELDS)
      const roster = await verified([...state.roster, entry])
      state.roster.push(entry)
      after("appendRoster")
      return { headHash: roster.headHash, entrySeq: entry.entrySeq }
    },

    async push(envelopes): Promise<PushResponse> {
      before("push")
      record({ envelopes })
      if (envelopes.length === 0 || envelopes.length > 16) throw invalid()
      const parsed = envelopes.map((raw) => {
        try {
          return { raw, envelope: decodeEnvelope(fromB64(raw)) }
        } catch {
          throw invalid()
        }
      })
      for (const { envelope } of parsed)
        if (envelope.userId !== uid) throw fail(403, "sovereign_not_owner")
      const roster = await verified()
      // One transaction: stage everything, commit only if all pass.
      const staged: StoredEnvelope[] = []
      const results: PushResponse["results"] = []
      let next = cursor
      for (const { raw, envelope } of parsed) {
        const device = roster.devices.get(envelope.deviceId)
        if (device?.status !== "active")
          throw fail(403, "sovereign_device_inactive")
        if (!(await verifyEnvelopeSignature(envelope, fromB64(device.signPub))))
          throw fail(400, "sovereign_bad_signature")
        const current = currentEpoch(envelope.namespaceId)
        if (current === 0) throw fail(404, "sovereign_unknown_namespace")
        if (envelope.epoch !== current) throw fail(409, "sovereign_stale_epoch")
        const sum = toHex(await sha256(fromB64(raw)))
        const prior = [...state.envelopes, ...staged].filter(
          (row) =>
            row.namespaceId === envelope.namespaceId &&
            row.epoch === current &&
            row.deviceId === envelope.deviceId
        )
        const last = Math.max(-1, ...prior.map((row) => row.seq))
        if (envelope.seq <= last) {
          const same = prior.find((row) => row.seq === envelope.seq)
          if (!same || same.sha256 !== sum)
            throw fail(409, "sovereign_seq_conflict")
          results.push({ relayCursor: same.relayCursor, duplicate: true })
          continue
        }
        if (envelope.seq !== last + 1) throw fail(409, "sovereign_seq_conflict")
        next += 1
        staged.push({
          relayCursor: next,
          namespaceId: envelope.namespaceId,
          epoch: current,
          deviceId: envelope.deviceId,
          seq: envelope.seq,
          table: envelope.table,
          opKind: envelope.opKind,
          envelope: raw,
          sha256: sum,
        })
        results.push({ relayCursor: next, duplicate: false })
      }
      state.envelopes.push(...staged)
      cursor = next
      after("push")
      return { results }
    },

    async pull(namespaceId, afterCursor, limit = 100): Promise<PullResponse> {
      before("pull")
      requireRoot()
      if (!/^[0-9a-f]{64}$/.test(namespaceId)) throw invalid()
      const rows = state.envelopes
        .filter(
          (row) =>
            row.namespaceId === namespaceId &&
            row.relayCursor > Math.max(afterCursor, 0)
        )
        .sort((a, b) => a.relayCursor - b.relayCursor)
        .slice(0, Math.min(limit <= 0 ? 100 : limit, 200))
      return structuredClone({
        envelopes: rows.map((row) => ({
          deviceId: row.deviceId,
          table: row.table,
          envelope: row.envelope,
          relayCursor: row.relayCursor,
          seq: row.seq,
          epoch: row.epoch,
          opKind: row.opKind,
        })),
        nextCursor: rows.at(-1)?.relayCursor ?? Math.max(afterCursor, 0),
        currentEpoch: currentEpoch(namespaceId),
      })
    },

    async rotate(raw): Promise<RotateResult> {
      before("rotate")
      record(raw)
      const req = strictBody(raw, ROTATE_FIELDS) as RotateRequest
      const ns = checkNamespace(req.namespaceId)
      let roster = await verified()
      const current = currentEpoch(ns)
      if (current === 0) throw fail(404, "sovereign_unknown_namespace")
      if (req.newEpoch !== current + 1) throw fail(409, "sovereign_stale_epoch")
      const entries = [...state.roster]
      if (req.revoke) {
        strictBody(req.revoke, ROSTER_FIELDS)
        if (req.revoke.action !== "REVOKE") throw invalid()
        entries.push(req.revoke)
        roster = await verified(entries)
      }
      if (req.purgeOldEnvelopes) throw invalid()
      if (!req.revoke || req.deviceId || req.signature) {
        await checkSigner(req, rotationMessage(uid, req), roster)
      }
      checkKeybags(req.keybags, roster)
      const renewed: AgentGrantWire[] = []
      for (const grant of req.agents ?? []) {
        const had = state.agents.some(
          (row) =>
            row.namespaceId === grant.namespaceId &&
            row.agentId === grant.agentId &&
            row.epoch === current &&
            row.signPub === grant.signPub &&
            row.kemPub === grant.kemPub
        )
        if (
          !had ||
          grant.namespaceId !== req.namespaceId ||
          grant.epoch !== req.newEpoch
        )
          throw invalid()
        renewed.push(await checkGrant(grant, roster))
      }
      state.agents.push(...renewed)
      const keybagsBefore = state.keybags.length
      const quorumsBefore = state.quorums.length
      state.roster = entries
      state.keybags = state.keybags.filter(
        (row) => row.namespaceId !== ns || row.epoch >= req.newEpoch
      )
      const deletedEpochKeybags = keybagsBefore - state.keybags.length
      insertKeybags(ns, req.newEpoch, roster.nextSeq - 1, req.keybags)
      state.quorums = state.quorums.filter(
        (quorum) => quorum.namespaceId !== ns || quorum.epoch >= req.newEpoch
      )
      after("rotate")
      return {
        epoch: req.newEpoch,
        rosterHead: roster.headHash,
        deletedEpochKeybags,
        deletedEnvelopes: 0,
        deletedSnapshots: 0,
        deletedMpcQuorums: quorumsBefore - state.quorums.length,
      }
    },

    async shred(namespaceId): Promise<ShredResult> {
      before("shred")
      record({ shred: namespaceId })
      if (!/^[0-9a-f]{64}$/.test(namespaceId)) throw invalid()
      const count = <T>(list: T[], keep: (row: T) => boolean) => {
        const kept = list.filter(keep)
        return { kept, removed: list.length - kept.length }
      }
      const envelopes = count(
        state.envelopes,
        (row) => row.namespaceId !== namespaceId
      )
      const keybags = count(
        state.keybags,
        (row) => row.namespaceId !== namespaceId
      )
      const quorums = count(
        state.quorums,
        (row) => row.namespaceId !== namespaceId
      )
      state.envelopes = envelopes.kept
      state.keybags = keybags.kept
      state.quorums = quorums.kept
      state.shredded.push(namespaceId)
      return {
        snapshotStorageKeys: null,
        envelopes: envelopes.removed,
        snapshots: 0,
        epochKeybags: keybags.removed,
        mpcQuorums: quorums.removed,
      }
    },

    async addNamespace(raw) {
      before("addNamespace")
      record(raw)
      const req = strictBody(raw, NAMESPACE_FIELDS)
      const ns = checkNamespace(req.namespaceId)
      const roster = await verified()
      await checkSigner(req, addNamespaceMessage(uid, req), roster)
      checkKeybags(req.keybags, roster)
      if (req.keybags.some((keybag) => !keybag.recoveryWrappedEk))
        throw invalid()
      if (currentEpoch(ns)) throw fail(409, "sovereign_namespace_exists")
      insertKeybags(ns, 1, roster.nextSeq - 1, req.keybags)
      after("addNamespace")
      return { namespaceId: ns, epoch: 1 }
    },

    async addAgent(raw) {
      before("addAgent")
      record(raw)
      const grant = await checkGrant(raw, await verified())
      const current = currentEpoch(checkNamespace(grant.namespaceId))
      if (current === 0) throw fail(404, "sovereign_unknown_namespace")
      if (grant.epoch !== current) throw fail(409, "sovereign_stale_epoch")
      if (state.agents.some((row) => row.agentId === grant.agentId))
        throw fail(409, "sovereign_agent_exists")
      state.agents.push(grant)
      after("addAgent")
    },

    async mpcEnroll(raw): Promise<MpcEnrollResult> {
      before("mpcEnroll")
      record(raw)
      if (state.brokers.length === 0)
        throw fail(503, "sovereign_mpc_unavailable")
      const req = strictBody(raw, MPC_FIELDS)
      const ns = checkNamespace(req.namespaceId)
      if (
        req.threshold < 2 ||
        req.threshold > req.totalNodes ||
        req.totalNodes > 16 ||
        bytes(req.pinnedLaunchMeasure).length !== 48 ||
        req.shares.length !== req.totalNodes
      )
        throw invalid()
      await checkSigner(req, mpcEnrollMessage(uid, req))
      const seen = new Set<string>()
      const perZone = new Map<string, number>()
      const brokers: Broker[] = []
      for (const share of req.shares) {
        const broker = state.brokers.find((b) => b.id === share.brokerId)
        if (!broker || seen.has(share.brokerId)) throw invalid()
        seen.add(share.brokerId)
        const held = (perZone.get(broker.zone) ?? 0) + 1
        if (held >= req.threshold) throw invalid()
        perZone.set(broker.zone, held)
        const ct = bytes(share.hpkeCt)
        if (
          bytes(share.hpkeEnc).length !== 32 ||
          ct.length < 33 ||
          ct.length > 256
        )
          throw invalid()
        brokers.push(broker)
      }
      await verified()
      const current = currentEpoch(ns)
      if (current === 0) throw fail(404, "sovereign_unknown_namespace")
      if (req.epoch !== current) throw fail(409, "sovereign_stale_epoch")
      if (
        state.quorums.some((q) => q.namespaceId === ns && q.epoch === req.epoch)
      )
        throw fail(409, "sovereign_mpc_quorum_exists")
      state.quorums.push({ namespaceId: ns, epoch: req.epoch, request: req })
      after("mpcEnroll")
      return {
        brokers,
        epoch: req.epoch,
        threshold: req.threshold,
        total: req.totalNodes,
      }
    },
  }
  /** `AgentPush`: an approved agent adds changes to its own space. */
  const agentPush = async (raw: string) => {
    const envelope = decodeEnvelope(fromB64(raw))
    const current = currentEpoch(envelope.namespaceId)
    const grant = state.agents.find(
      (row) =>
        row.agentId === envelope.deviceId &&
        row.epoch === current &&
        toHex(bytes(row.namespaceId)) === envelope.namespaceId
    )
    if (!grant) throw fail(403, "sovereign_agent_removed")
    if (!(await verifyEnvelopeSignature(envelope, bytes(grant.signPub))))
      throw fail(400, "sovereign_bad_signature")
    if (envelope.epoch !== current) throw fail(409, "sovereign_stale_epoch")
    const hash = toHex(await sha256(fromB64(raw)))
    const sent = state.envelopes.filter(
      (row) =>
        row.namespaceId === envelope.namespaceId &&
        row.epoch === current &&
        row.deviceId === envelope.deviceId
    )
    if (sent.some((row) => row.seq === envelope.seq && row.sha256 === hash))
      return // a retry
    if (envelope.seq !== sent.length) throw fail(409, "sovereign_seq_conflict")
    cursor += 1
    state.envelopes.push({
      relayCursor: cursor,
      namespaceId: envelope.namespaceId,
      epoch: envelope.epoch,
      deviceId: envelope.deviceId,
      seq: envelope.seq,
      table: envelope.table,
      opKind: envelope.opKind,
      envelope: raw,
      sha256: hash,
    })
  }
  return { state, transport, agentPush }
}

/** Roster hash for a wire entry, as the relay reports a head. */
export async function entryHead(entry: RosterEntryWire, uid: string) {
  const { signature: _signature, ...unsigned } = entry
  return toHex(await rosterEntryHash(unsigned, uid))
}

/** A device keystore that lives in a Map, for vault-engine tests. */
export function createMemoryDeviceStore(): SovereignDeviceStore & {
  devices: Map<string, DeviceRecord>
} {
  const devices = new Map<string, DeviceRecord>()
  const states = new Map<string, string>()
  const memories = new Map<string, LocalMemory[]>()
  return {
    devices,
    async loadDevice(uid) {
      return devices.get(uid) ?? null
    },
    async saveDevice(record, state) {
      devices.set(record.uid, record)
      if (state) states.set(record.uid, JSON.stringify(state))
    },
    async loadState(uid): Promise<VaultState> {
      const raw = states.get(uid)
      return raw
        ? normalizeVaultState(JSON.parse(raw) as Partial<VaultState>)
        : emptyVaultState()
    },
    async saveState(uid, value) {
      states.set(uid, JSON.stringify(value))
    },
    async readMemories(uid) {
      return structuredClone(memories.get(uid) ?? [])
    },
    async writeMemories(uid, value) {
      memories.set(uid, structuredClone(value))
    },
    async storageTier() {
      return { backend: "indexeddb", persisted: false, ephemeral: true }
    },
    async wipe(uid) {
      devices.delete(uid)
      states.delete(uid)
      memories.delete(uid)
    },
  }
}

/**
 * Stand-in for `fetchDittoAPIOrThrow` that serves `/api/v6/sovereign/*` from a
 * memory relay with the backend's route table (`Handler.Routes`): same
 * methods, paths and query names. Bodies go through a JSON round trip and
 * every response through the caller's Zod schema, as on the wire.
 */
export async function routeSovereignRequest(
  transport: SovereignTransport,
  url: string,
  schema: { parse: (value: unknown) => unknown },
  options: { method?: string; body?: unknown } = {}
): Promise<unknown> {
  const parsed = new URL(url, "https://api.test")
  const path = parsed.pathname.replace(/^\/api\/v6\/sovereign/, "")
  const method = options.method ?? "GET"
  const body =
    options.body === undefined
      ? undefined
      : JSON.parse(JSON.stringify(options.body))
  const query = parsed.searchParams
  let result: unknown
  const shred = /^\/namespaces\/([^/]+)\/shred$/.exec(path)
  if (method === "GET" && path === "/status") result = await transport.status()
  else if (method === "POST" && path === "/enroll")
    result = await transport.enroll(body)
  else if (method === "GET" && path === "/keybag")
    result = await transport.keybag()
  else if (method === "PUT" && path === "/passkeys")
    result = await transport.replacePasskeys(body)
  else if (method === "POST" && path === "/roster")
    result = await transport.appendRoster(body)
  else if (method === "POST" && path === "/sync/push") {
    const push = strictBody(
      body as { envelopes: string[] },
      new Set(["envelopes"])
    )
    result = await transport.push(push.envelopes)
  } else if (method === "GET" && path === "/sync/pull")
    result = await transport.pull(
      query.get("ns") ?? "",
      Number(query.get("after_cursor") ?? 0),
      Number(query.get("limit") ?? 0)
    )
  else if (method === "POST" && path === "/epochs/rotate")
    result = await transport.rotate(body)
  else if (method === "DELETE" && shred)
    result = await transport.shred(shred[1] ?? "")
  else if (method === "POST" && path === "/namespaces")
    result = await transport.addNamespace(body)
  else if (method === "POST" && path === "/agents")
    result = await transport.addAgent(body)
  else if (method === "POST" && path === "/mpc/enroll")
    result = await transport.mpcEnroll(body)
  else throw fail(404, "route_not_found")
  return schema.parse(JSON.parse(JSON.stringify(result ?? null)))
}
