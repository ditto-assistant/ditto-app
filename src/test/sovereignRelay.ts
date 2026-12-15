/**
 * In-memory Sovereign Memory relay for tests: enforces the
 * `/api/v6/sovereign/*` contract the way the backend must (caller owns the
 * user id, only active roster devices push, per-device seq is monotonic,
 * roster entries chain), while holding nothing but ciphertext and public
 * keys. Tests reach into `state` to play a malicious relay.
 */
import type {
  Dse1Envelope,
  EnclaveStatus,
  EnrollRequest,
  EpochKeyWrap,
  Keybag,
  MpcEnrollRequest,
  RosterEntry,
  SovereignStatus,
  SovereignTransport,
} from "@/api/sovereignMemory"
import { rosterEntryHash } from "@/lib/sovereign/dse1"
import type {
  DeviceRecord,
  LocalMemory,
  SovereignDeviceStore,
  VaultState,
} from "@/lib/sovereign/opfsStore"
import { emptyVaultState } from "@/lib/sovereign/opfsStore"

export interface RelayState {
  uid: string
  keybag: Keybag | null
  serverRecoveryWrapDestroyed: boolean
  envelopes: { cursor: number; envelope: Dse1Envelope }[]
  epochs: Map<string, number>
  mpc: MpcEnrollRequest[]
  shredded: string[]
  /** What `status` reports for Path B; tests set it. */
  enclave: EnclaveStatus | null
  /** Every request body the relay saw, to prove no secret was sent. */
  wire: string[]
}

export class RelayError extends Error {
  constructor(
    readonly status: number,
    readonly code: string
  ) {
    super(code)
  }
}

export function createMemoryRelay(uid: string) {
  const state: RelayState = {
    uid,
    keybag: null,
    serverRecoveryWrapDestroyed: false,
    envelopes: [],
    epochs: new Map(),
    mpc: [],
    shredded: [],
    enclave: null,
    wire: [],
  }
  let cursor = 0
  const record = (body: unknown) => state.wire.push(JSON.stringify(body))
  const requireKeybag = () => {
    if (!state.keybag) throw new RelayError(404, "not_enrolled")
    return state.keybag
  }
  const activeDevices = () => {
    const active = new Set<string>()
    for (const entry of requireKeybag().roster)
      if (entry.action === "add") active.add(entry.deviceId)
      else active.delete(entry.deviceId)
    return active
  }
  const appendEntry = async (entry: RosterEntry) => {
    const keybag = requireKeybag()
    const last = keybag.roster.at(-1)
    const expected = last ? await rosterEntryHash(last) : "0".repeat(64)
    if (entry.seq !== keybag.roster.length || entry.prevHash !== expected)
      throw new RelayError(409, "roster_conflict")
    keybag.roster.push(entry)
  }
  const addWraps = (wraps: EpochKeyWrap[]) => {
    requireKeybag().epochKeys.push(...wraps)
  }
  const status = (): SovereignStatus => ({
    tier: state.keybag ? "sovereign" : "standard",
    enrolled: !!state.keybag,
    serverRecoveryWrapDestroyed: state.serverRecoveryWrapDestroyed,
    rootVersion: state.keybag?.rootVersion ?? 0,
    activeDeviceCount: state.keybag ? activeDevices().size : 0,
    namespaces: [...state.epochs].map(([namespaceId, epoch]) => ({
      namespaceId,
      epoch,
      envelopeCount: state.envelopes.filter(
        (row) => row.envelope.namespaceId === namespaceId
      ).length,
      latestCursor: cursor,
    })),
    enclave: state.enclave,
  })

  const transport: SovereignTransport = {
    async status() {
      return status()
    },
    async enroll(body: EnrollRequest) {
      record(body)
      if (state.keybag) throw new RelayError(409, "already_enrolled")
      state.keybag = {
        rootVersion: body.rootVersion,
        identityPub: body.identityPub,
        recoveryKemPub: body.recoveryKemPub,
        factors: body.factors,
        roster: [],
        epochKeys: [],
      }
      for (const entry of body.roster) await appendEntry(entry)
      addWraps(body.epochKeys)
      for (const wrap of body.epochKeys)
        state.epochs.set(wrap.namespaceId, wrap.epoch)
      state.serverRecoveryWrapDestroyed = body.destroyServerRecoveryWrap
      return status()
    },
    async keybag() {
      return structuredClone(requireKeybag())
    },
    async appendRoster(body) {
      record(body)
      await appendEntry(body.entry)
      addWraps(body.epochKeys)
      return structuredClone(requireKeybag().roster)
    },
    async push(envelopes) {
      record({ envelopes })
      const active = activeDevices()
      const accepted = []
      for (const envelope of envelopes) {
        if (envelope.userId !== uid) throw new RelayError(403, "wrong_user")
        if (!active.has(envelope.deviceId))
          throw new RelayError(403, "device_not_active")
        const last = state.envelopes
          .filter(
            (row) =>
              row.envelope.deviceId === envelope.deviceId &&
              row.envelope.namespaceId === envelope.namespaceId &&
              row.envelope.epoch === envelope.epoch
          )
          .at(-1)
        const expected = last ? last.envelope.seq + 1 : 0
        if (envelope.seq !== expected) throw new RelayError(409, "seq_conflict")
        cursor += 1
        state.envelopes.push({ cursor, envelope })
        accepted.push({
          deviceId: envelope.deviceId,
          seq: envelope.seq,
          cursor,
        })
      }
      return { accepted }
    },
    async pull(namespaceId, after, limit = 200) {
      const rows = state.envelopes
        .filter(
          (row) =>
            row.envelope.namespaceId === namespaceId && row.cursor > after
        )
        .slice(0, limit)
      return {
        envelopes: structuredClone(rows),
        nextCursor: rows.at(-1)?.cursor ?? after,
        hasMore:
          state.envelopes.filter(
            (row) =>
              row.envelope.namespaceId === namespaceId && row.cursor > after
          ).length > rows.length,
      }
    },
    async rotate(body) {
      record(body)
      if (body.revoke) await appendEntry(body.revoke)
      addWraps(body.epochKeys)
      state.epochs.set(body.namespaceId, body.epoch)
      return { namespaceId: body.namespaceId, epoch: body.epoch }
    },
    async shred(namespaceId) {
      record({ shred: namespaceId })
      state.shredded.push(namespaceId)
      state.envelopes = state.envelopes.filter(
        (row) => row.envelope.namespaceId !== namespaceId
      )
      const keybag = requireKeybag()
      keybag.epochKeys = keybag.epochKeys.filter(
        (wrap) => wrap.namespaceId !== namespaceId
      )
    },
    async mpcEnroll(body) {
      record(body)
      state.mpc.push(body)
      return {
        mpcEnrolled: true,
        quorum: { threshold: body.threshold, total: body.total, brokers: [] },
      }
    },
  }
  return { state, transport }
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
    async saveDevice(record) {
      devices.set(record.uid, record)
    },
    async loadState(uid): Promise<VaultState> {
      const raw = states.get(uid)
      return raw ? (JSON.parse(raw) as VaultState) : emptyVaultState()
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
 * memory relay. Bodies go through a JSON round trip and every response through
 * the caller's Zod schema, as on the wire.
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
      : (JSON.parse(JSON.stringify(options.body)) as never)
  let result: unknown
  if (method === "GET" && path === "/status") result = await transport.status()
  else if (method === "POST" && path === "/enroll")
    result = await transport.enroll(body as never)
  else if (method === "GET" && path === "/keybag")
    result = await transport.keybag()
  else if (method === "POST" && path === "/roster")
    result = { roster: await transport.appendRoster(body as never) }
  else if (method === "POST" && path === "/sync/push")
    result = await transport.push(
      (body as unknown as { envelopes: never }).envelopes
    )
  else if (method === "GET" && path === "/sync/pull")
    result = await transport.pull(
      parsed.searchParams.get("ns") ?? "",
      Number(parsed.searchParams.get("after") ?? 0),
      Number(parsed.searchParams.get("limit") ?? 200)
    )
  else if (method === "POST" && path === "/epochs/rotate")
    result = await transport.rotate(body as never)
  else if (method === "DELETE" && path.endsWith("/shred")) {
    const namespaceId = path.split("/")[2] ?? ""
    await transport.shred(namespaceId)
    result = { namespaceId, shredded: true }
  } else if (method === "POST" && path === "/mpc/enroll")
    result = await transport.mpcEnroll(body as never)
  else throw new RelayError(404, "route_not_found")
  return schema.parse(JSON.parse(JSON.stringify(result)))
}
