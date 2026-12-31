import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

/**
 * Sovereign Memory relay client: `/api/v6/sovereign/*` (DITTO-3566).
 *
 * The contract is the backend's `pkg/services/sovereignsync` handlers
 * (backend PR #6205). The relay is an authenticated mailbox: every request
 * body below is public key material, a signature, or AES-256-GCM / HPKE
 * ciphertext made on the device by `src/lib/sovereign/`. No request carries a
 * passphrase, a recovery code, a passkey PRF output, the root key or an epoch
 * key. Every route answers 404 while the `sovereign_memory` flag is off.
 *
 * Wire conventions (Go `encoding/json`):
 *   - binary fields are `[]byte`, so standard padded base64
 *   - `deviceId` is `dev_` + 32 lowercase hex characters
 *   - `namespaceId` is base64 in bodies, 64 lowercase hex in paths, queries
 *     and `status`; roster heads are hex SHA-256
 *   - request decoding uses `DisallowUnknownFields`, so a body must not carry
 *     a field the handler does not declare
 *
 * Responses are parsed strictly: a shape this client does not understand is
 * an error, never "not enrolled".
 */

export const b64 = z
  .string()
  .regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/)
const hex64 = z.string().regex(/^[0-9a-f]{64}$/)
export const deviceIdSchema = z.string().regex(/^dev_[0-9a-f]{32}$/)
const count = z.number().int().nonnegative()

/** `RosterEntryJSON`: one signed ADD or REVOKE. */
export const RosterEntryWireSchema = z.object({
  deviceId: deviceIdSchema,
  action: z.enum(["ADD", "REVOKE"]),
  prevHash: b64,
  deviceSignPub: b64,
  deviceKemPub: b64,
  signerPub: b64,
  signature: b64,
  entrySeq: count,
})
export type RosterEntryWire = z.infer<typeof RosterEntryWireSchema>

/** `EpochKeybagJSON`: an epoch key HPKE-sealed to one active device. */
export const EpochKeybagWireSchema = z.object({
  targetDeviceId: deviceIdSchema,
  hpkeEnc: b64,
  hpkeCt: b64,
  /** Opaque to the relay; this client seals it to the recovery key. */
  recoveryWrappedEk: b64.optional(),
})
export type EpochKeybagWire = z.infer<typeof EpochKeybagWireSchema>

/** `EpochKeybagRow`: a stored epoch keybag as `GET /keybag` returns it. */
export const EpochKeybagRowSchema = EpochKeybagWireSchema.extend({
  namespaceId: b64,
  rosterEntrySeq: count,
  epoch: z.number().int().positive(),
})
export type EpochKeybagRow = z.infer<typeof EpochKeybagRowSchema>

/** `AgentGrantJSON`: one approval of an agent, for one space and epoch. */
export const AgentGrantWireSchema = z.object({
  agentId: deviceIdSchema,
  grantorDeviceId: deviceIdSchema,
  namespaceId: b64,
  signPub: b64,
  kemPub: b64,
  /** The sealed epoch key, which only the agent itself gets back. */
  hpkeEnc: b64.optional(),
  hpkeCt: b64.optional(),
  keyHash: b64.optional(),
  signature: b64,
  epoch: z.number().int().positive(),
})
export type AgentGrantWire = z.infer<typeof AgentGrantWireSchema>

/** `POST /namespaces` (`sovereignsync.AddNamespaceRequest`). */
export interface AddNamespaceRequest {
  deviceId: string
  /** An active device signs `addNamespaceMessage`. */
  signature: string
  namespaceId: string
  keybags: EpochKeybagWire[]
}

export const NamespaceStatusSchema = z.object({
  namespaceId: hex64,
  epoch: z.number().int().positive(),
})
export type NamespaceStatus = z.infer<typeof NamespaceStatusSchema>

/** `mpcbroker.BrokerInfo`. */
export const BrokerSchema = z.object({
  id: z.string().min(1),
  zone: z.string(),
  publicKey: b64,
})
export type Broker = z.infer<typeof BrokerSchema>

/** `GET /status` (`sovereignsync.Status`). */
export const SovereignStatusSchema = z.object({
  serverRecoveryDestroyedAt: z.string().optional(),
  rosterHead: hex64.optional(),
  namespaces: z.array(NamespaceStatusSchema),
  mpcBrokers: z.array(BrokerSchema),
  envelopes: count,
  mpcQuorums: count,
  activeDevices: count,
  rootVersion: z.number().int().positive().optional(),
  /** About the whole account; see `spacesOnly`. */
  enrolled: z.boolean(),
  /** The account has keys for its sovereign spaces, and nothing else changed. */
  spacesOnly: z.boolean().optional(),
  privateRecall: z.boolean().optional(),
  /** False for every enrolled user; the relay re-reads it on every call. */
  legacyServerWrapPresent: z.boolean(),
  mpcAvailable: z.boolean(),
})
export type SovereignStatus = z.infer<typeof SovereignStatusSchema>

/** `POST /enroll` (`sovereignsync.EnrollRequest`). */
export interface EnrollRequest {
  /** Client-defined JSON (KDF parameters, passkey credential id). */
  kdfParams?: Record<string, unknown>
  genesis: RosterEntryWire
  rootIdentityPub: string
  wrappedPasskeyPrf?: string
  passkeyPrfSalt?: string
  wrappedPassphrase?: string
  passphraseSalt?: string
  wrappedRecovery: string
  /** Left out with `spacesOnly`: each space is added on its own. */
  namespaceId?: string
  epochKeybags?: EpochKeybagWire[]
  rootVersion: number
  /** Always true: Ditto will hold no key that can recover what these protect. */
  acknowledgeServerRecoveryDestroyed: true
  /** Keys for sovereign spaces alone. The rest of the account stays as it is. */
  spacesOnly?: true
}

/** `sovereignsync.Receipt`: everything in it is recomputable by the client. */
export const EnrollReceiptSchema = z.object({
  /** Missing when the keys are for spaces only. `namespaceId` is then "" and
   * `epoch` 0: the server always sends both. */
  serverRecoveryDestroyedAt: z.string().optional(),
  spacesOnly: z.boolean().optional(),
  issuedAt: z.string(),
  version: z.literal("dsr1"),
  userId: z.string().min(1),
  keybagCommitment: hex64,
  rosterHead: hex64,
  namespaceId: hex64.or(z.literal("")),
  rootVersion: z.number().int().positive(),
  epoch: count,
  legacyServerWrapRemoved: z.boolean(),
  serverWrapPresent: z.boolean(),
})
export type EnrollReceipt = z.infer<typeof EnrollReceiptSchema>

/** `sovereignsync.PasskeysJSON`: all the passkeys, signed by the root key. */
export const PasskeysWireSchema = z.object({
  passkeys: z.array(
    z.object({
      credentialId: z.string().min(1),
      rpId: z.string().min(1),
      name: z.string(),
      salt: b64,
      wrapped: b64,
      /** Unix seconds. */
      addedAt: count,
    })
  ),
  version: z.number().int().positive(),
  signature: b64,
})
export type PasskeysWire = z.infer<typeof PasskeysWireSchema>
export type PasskeyWire = PasskeysWire["passkeys"][number]

/** `GET /keybag` (`sovereignsync.KeybagResponse`). */
export const KeybagSchema = z.object({
  kdfParams: z.unknown(),
  walletCryptoType: z.string(),
  rootIdentityPub: b64,
  wrappedPasskeyPrf: b64.optional(),
  passkeyPrfSalt: b64.optional(),
  wrappedPassphrase: b64.optional(),
  passphraseSalt: b64.optional(),
  wrappedRecovery: b64,
  wrappedEd25519: b64.optional(),
  walletPubKey: b64.optional(),
  roster: z.array(RosterEntryWireSchema),
  epochKeybags: z.array(EpochKeybagRowSchema),
  /** Agents of every space. Missing from a relay that has none yet. */
  agents: z.array(AgentGrantWireSchema).optional(),
  /** Missing until the list first changes: then the enrolment's is the only one. */
  passkeys: PasskeysWireSchema.optional(),
  rootVersion: z.number().int().positive(),
})
export type Keybag = z.infer<typeof KeybagSchema>

/** `POST /roster` answer (`sovereignsync.AppendResult`). */
export const AppendResultSchema = z.object({
  headHash: hex64,
  entrySeq: count,
})
export type AppendResult = z.infer<typeof AppendResultSchema>

/** `POST /sync/push` answer: one result per envelope, in order. */
export const PushResponseSchema = z.object({
  results: z.array(
    z.object({
      relayCursor: z.number().int().positive(),
      duplicate: z.boolean(),
    })
  ),
})
export type PushResponse = z.infer<typeof PushResponseSchema>

export const SnapshotRefSchema = z.object({
  storageKey: z.string(),
  sha256: b64,
  sizeBytes: z.number().int().positive(),
  epoch: z.number().int().positive(),
})

/** `GET /sync/pull` answer (`sovereignsync.PullResult`). */
export const PullResponseSchema = z.object({
  latestSnapshot: SnapshotRefSchema.optional(),
  envelopes: z.array(
    z.object({
      deviceId: deviceIdSchema,
      table: z.string(),
      /** The CBOR envelope bytes; the header fields alongside are routing only. */
      envelope: b64,
      relayCursor: z.number().int().positive(),
      seq: count,
      epoch: z.number().int().positive(),
      opKind: z.number().int(),
    })
  ),
  nextCursor: count,
  currentEpoch: count,
})
export type PullResponse = z.infer<typeof PullResponseSchema>

/** `POST /epochs/rotate` (`sovereignsync.RotateRequest`). */
export interface RotateRequest {
  revoke?: RosterEntryWire
  /** An active device signs `rotationMessage`. Earlier apps leave these out. */
  deviceId?: string
  signature?: string
  namespaceId: string
  keybags: EpochKeybagWire[]
  /** Agents that keep their access. Every other one of the space loses it. */
  agents?: AgentGrantWire[]
  newEpoch: number
  purgeOldEnvelopes: false
}

export const RotateResultSchema = z.object({
  rosterHead: hex64,
  deletedEpochKeybags: count,
  deletedEnvelopes: count,
  deletedSnapshots: count,
  deletedMpcQuorums: count,
  epoch: z.number().int().positive(),
})
export type RotateResult = z.infer<typeof RotateResultSchema>

/** `DELETE /namespaces/{ns}/shred` answer. A nil Go slice arrives as null. */
export const ShredResultSchema = z.object({
  snapshotStorageKeys: z.array(z.string()).nullable(),
  envelopes: count,
  snapshots: count,
  epochKeybags: count,
  mpcQuorums: count,
})
export type ShredResult = z.infer<typeof ShredResultSchema>

/** `POST /mpc/enroll` (`sovereignsync.MPCEnrollRequest`). */
export interface MpcEnrollRequest {
  /** An active device signs `mpcEnrollMessage`. */
  deviceId?: string
  signature?: string
  namespaceId: string
  /** SHA-384 launch measurement (48 bytes) this build pins. */
  pinnedLaunchMeasure: string
  shares: { brokerId: string; hpkeEnc: string; hpkeCt: string }[]
  epoch: number
  threshold: number
  totalNodes: number
}

export const MpcEnrollResultSchema = z.object({
  brokers: z.array(BrokerSchema),
  epoch: z.number().int().positive(),
  threshold: z.number().int().min(2),
  total: z.number().int().min(2),
})
export type MpcEnrollResult = z.infer<typeof MpcEnrollResultSchema>

/** `GET /hybrid/policy?model=`: 409 `sovereign_model_not_zdr` refuses. */
export const HybridPolicySchema = z.object({
  model: z.string(),
  dataCollection: z.literal("deny"),
  zdr: z.literal(true),
  allowFallbacks: z.literal(false),
  nativeVendorRoute: z.literal(false),
  persistTrace: z.literal(false),
})
export type HybridPolicy = z.infer<typeof HybridPolicySchema>

export const SOVEREIGN_BASE = "/api/v6/sovereign"
export const SOVEREIGN_STATUS_URL = `${SOVEREIGN_BASE}/status`
export const SOVEREIGN_KEYBAG_URL = `${SOVEREIGN_BASE}/keybag`

/** Relay error codes (`WithCode`) the client acts on. */
export const SOVEREIGN_ERROR_CODES = [
  "sovereign_invalid_request",
  "sovereign_not_enrolled",
  "sovereign_already_enrolled",
  "sovereign_not_owner",
  "sovereign_device_inactive",
  "sovereign_bad_signature",
  "sovereign_roster_rejected",
  "sovereign_seq_conflict",
  "sovereign_stale_epoch",
  "sovereign_unknown_namespace",
  "sovereign_mpc_unavailable",
  "sovereign_mpc_quorum_exists",
  "sovereign_mpc_no_quorum",
  "sovereign_mpc_quorum_unavailable",
  "sovereign_model_not_zdr",
  "sovereign_legacy_wallet_challenge",
  "sovereign_encrypted_content",
  "sovereign_account_leaving",
  "sovereign_recent_sign_in_required",
  "sovereign_device_proof_required",
  "sovereign_namespace_exists",
  "sovereign_agent_exists",
  "sovereign_failed",
] as const
export type SovereignErrorCode = (typeof SOVEREIGN_ERROR_CODES)[number]

/**
 * The calls the vault engine makes, in wire form. `sovereignHttpTransport` is
 * the real one; tests pass an in-memory relay that enforces the same contract.
 */
export interface SovereignTransport {
  /** `expectedUserID` drops the call if another account became active. */
  status(expectedUserID?: string): Promise<SovereignStatus>
  enroll(body: EnrollRequest, expectedUserID?: string): Promise<EnrollReceipt>
  keybag(): Promise<Keybag>
  appendRoster(entry: RosterEntryWire): Promise<AppendResult>
  /** Base64 CBOR envelopes, at most 16 per call. */
  push(envelopes: string[]): Promise<PushResponse>
  pull(
    namespaceId: string,
    afterCursor: number,
    limit?: number
  ): Promise<PullResponse>
  rotate(body: RotateRequest): Promise<RotateResult>
  shred(namespaceId: string): Promise<ShredResult>
  mpcEnroll(body: MpcEnrollRequest): Promise<MpcEnrollResult>
  addNamespace(body: AddNamespaceRequest): Promise<NamespaceStatus>
  addAgent(grant: AgentGrantWire): Promise<void>
  replacePasskeys(list: PasskeysWire): Promise<PasskeysWire>
}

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

export const replaceSovereignPasskeys = (body: PasskeysWire) =>
  fetchDittoAPIOrThrow(`${SOVEREIGN_BASE}/passkeys`, PasskeysWireSchema, {
    method: "PUT",
    body,
  })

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
  replacePasskeys: replaceSovereignPasskeys,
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
