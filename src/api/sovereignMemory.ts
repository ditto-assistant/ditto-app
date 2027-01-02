import { z } from "zod"
import {
  type AddNamespaceRequest,
  type AgentGrantWire,
  AppendResultSchema,
  b64,
  EnrollReceiptSchema,
  type EnrollRequest,
  HybridPolicySchema,
  KeybagSchema,
  type MpcEnrollRequest,
  MpcEnrollResultSchema,
  NamespaceStatusSchema,
  PullResponseSchema,
  PushResponseSchema,
  type RosterEntryWire,
  RosterEntryWireSchema,
  type RotateRequest,
  RotateResultSchema,
  ShredResultSchema,
  SovereignStatusSchema,
  type SovereignTransport,
} from "@heyditto/sovereign-memory/wire"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

/**
 * Ditto's HTTP side of the Sovereign Memory relay. The wire contract is in
 * `packages/sovereign-memory/src/wire.ts`.
 */
export * from "@heyditto/sovereign-memory/wire"

export const SOVEREIGN_BASE = "/api/v6/sovereign"
export const SOVEREIGN_STATUS_URL = `${SOVEREIGN_BASE}/status`
export const SOVEREIGN_KEYBAG_URL = `${SOVEREIGN_BASE}/keybag`

const assertHexNamespace = (namespaceId: string) => {
  if (!/^[0-9a-f]{64}$/.test(namespaceId)) throw new Error("bad namespace id")
}

export const getSovereignStatus = (expectedUserID?: string) =>
  fetchDittoAPIOrThrow(SOVEREIGN_STATUS_URL, SovereignStatusSchema, {
    expectedUserID,
    cache: "no-store",
  })

export const enrollSovereign = (body: EnrollRequest, expectedUserID?: string) =>
  fetchDittoAPIOrThrow(`${SOVEREIGN_BASE}/enroll`, EnrollReceiptSchema, {
    method: "POST",
    body,
    expectedUserID,
  })

export const getSovereignKeybag = () =>
  fetchDittoAPIOrThrow(SOVEREIGN_KEYBAG_URL, KeybagSchema)

export const appendSovereignRoster = (entry: RosterEntryWire) =>
  fetchDittoAPIOrThrow(`${SOVEREIGN_BASE}/roster`, AppendResultSchema, {
    method: "POST",
    body: RosterEntryWireSchema.parse(entry),
  })

export const pushSovereignEnvelopes = (envelopes: string[]) =>
  fetchDittoAPIOrThrow(`${SOVEREIGN_BASE}/sync/push`, PushResponseSchema, {
    method: "POST",
    body: { envelopes },
  })

export const pullSovereignEnvelopes = (
  namespaceId: string,
  afterCursor: number,
  limit = 200
) => {
  assertHexNamespace(namespaceId)
  const params = new URLSearchParams({
    ns: namespaceId,
    after_cursor: String(afterCursor),
    limit: String(limit),
  })
  return fetchDittoAPIOrThrow(
    `${SOVEREIGN_BASE}/sync/pull?${params}`,
    PullResponseSchema
  )
}

export const rotateSovereignEpoch = (body: RotateRequest) =>
  fetchDittoAPIOrThrow(`${SOVEREIGN_BASE}/epochs/rotate`, RotateResultSchema, {
    method: "POST",
    body,
  })

export const shredSovereignNamespace = (namespaceId: string) => {
  assertHexNamespace(namespaceId)
  return fetchDittoAPIOrThrow(
    `${SOVEREIGN_BASE}/namespaces/${namespaceId}/shred`,
    ShredResultSchema,
    { method: "DELETE" }
  )
}

export const enrollSovereignMpc = (body: MpcEnrollRequest) =>
  fetchDittoAPIOrThrow(`${SOVEREIGN_BASE}/mpc/enroll`, MpcEnrollResultSchema, {
    method: "POST",
    body,
  })

export const addSovereignNamespace = (body: AddNamespaceRequest) =>
  fetchDittoAPIOrThrow(`${SOVEREIGN_BASE}/namespaces`, NamespaceStatusSchema, {
    method: "POST",
    body,
  })

export const addSovereignAgent = async (grant: AgentGrantWire) => {
  // 204: there is nothing to read.
  await fetchDittoAPIOrThrow(`${SOVEREIGN_BASE}/agents`, z.unknown(), {
    method: "POST",
    body: grant,
  })
}

export const getSovereignHybridPolicy = (model: string) =>
  fetchDittoAPIOrThrow(
    `${SOVEREIGN_BASE}/hybrid/policy?${new URLSearchParams({ model })}`,
    HybridPolicySchema
  )

export const sovereignHttpTransport: SovereignTransport = {
  status: getSovereignStatus,
  enroll: enrollSovereign,
  keybag: getSovereignKeybag,
  appendRoster: appendSovereignRoster,
  push: pushSovereignEnvelopes,
  pull: pullSovereignEnvelopes,
  rotate: rotateSovereignEpoch,
  shred: shredSovereignNamespace,
  mpcEnroll: enrollSovereignMpc,
  addNamespace: addSovereignNamespace,
  addAgent: addSovereignAgent,
}

export function requestLegacyImport(
  deviceId: string,
  timestamp: number,
  signature: string,
  expectedUserID: string
) {
  return fetchDittoAPIOrThrow(
    SOVEREIGN_BASE + "/legacy-import",
    z.object({ enc: b64, ciphertext: b64 }).strict(),
    { expectedUserID, method: "POST", body: { deviceId, timestamp, signature } }
  )
}

export function recordDeviceRecall(
  deviceId: string,
  actionId: string,
  timestamp: number,
  signature: string,
  expectedUserID: string
) {
  return fetchDittoAPIOrThrow(
    SOVEREIGN_BASE + "/device-recall",
    z.object({ status: z.literal("completed") }).strict(),
    {
      expectedUserID,
      method: "POST",
      body: { deviceId, actionId, timestamp, signature },
    }
  )
}
