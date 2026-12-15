import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

/**
 * Sovereign Memory relay client: `/api/v6/sovereign/*` (DITTO-3566).
 *
 * The relay is an authenticated mailbox. Every body below is either public
 * key material, a signature, or AES-256-GCM / HPKE ciphertext produced on the
 * device by `src/lib/sovereign/`. No request ever carries a passphrase, a
 * recovery code, a passkey PRF output, the root key or an epoch key.
 *
 * Wire conventions:
 *   - binary fields are base64url without padding (`b64u`)
 *   - `namespaceId` is 64 lowercase hex chars, HMAC-SHA256(metaKey, kgId)
 *   - `deviceId` is 32 lowercase hex chars (16 random bytes)
 *   - hashes are 64 lowercase hex chars (SHA-256)
 *
 * Responses are parsed strictly: a shape this client does not understand is an
 * error, never "not enrolled".
 */

const b64u = z.string().regex(/^[A-Za-z0-9_-]*$/)
const hex64 = z.string().regex(/^[0-9a-f]{64}$/)
const deviceIdSchema = z.string().regex(/^[0-9a-f]{32}$/)
/** SHA-384 launch measurement (AMD SEV-SNP / TDX style), lowercase hex. */
const measureSchema = z.string().regex(/^[0-9a-f]{64,128}$/)

export const DevicePlatformSchema = z.enum(["web", "desktop", "android", "ios"])
export type DevicePlatform = z.infer<typeof DevicePlatformSchema>

export const RosterEntrySchema = z.object({
  seq: z.number().int().nonnegative(),
  prevHash: hex64,
  action: z.enum(["add", "revoke"]),
  deviceId: deviceIdSchema,
  platform: DevicePlatformSchema,
  signPub: b64u,
  kemPub: b64u,
  signerPub: b64u,
  createdAt: z.string(),
  signature: b64u,
})
export type RosterEntry = z.infer<typeof RosterEntrySchema>

export const WrappedKeySchema = z.object({
  nonce: b64u,
  ciphertext: b64u,
})

export const PassphraseKdfSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("argon2id"),
    t: z.number().int().positive(),
    m: z.number().int().positive(),
    p: z.number().int().positive(),
    salt: b64u,
  }),
  z.object({
    kind: z.literal("pbkdf2-sha256"),
    iterations: z.number().int().positive(),
    salt: b64u,
  }),
])

export const KeybagFactorSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("passkey_prf"),
    credentialId: b64u,
    salt: b64u,
    rpId: z.string(),
    wrapped: WrappedKeySchema,
  }),
  z.object({
    kind: z.literal("passphrase"),
    kdf: PassphraseKdfSchema,
    wrapped: WrappedKeySchema,
  }),
  z.object({ kind: z.literal("recovery"), wrapped: WrappedKeySchema }),
])
export type KeybagFactor = z.infer<typeof KeybagFactorSchema>

const HpkeSealedSchema = z.object({ enc: b64u, ciphertext: b64u })

/** An epoch key sealed (HPKE) to one device, or to the recovery key. */
export const EpochKeyWrapSchema = z.object({
  namespaceId: hex64,
  epoch: z.number().int().positive(),
  /** A device id, or `"recovery"` for the wrap only the root key can open. */
  target: z.union([deviceIdSchema, z.literal("recovery")]),
  sealed: HpkeSealedSchema,
})
export type EpochKeyWrap = z.infer<typeof EpochKeyWrapSchema>

export const KeybagSchema = z.object({
  rootVersion: z.number().int().positive(),
  identityPub: b64u,
  recoveryKemPub: b64u,
  factors: z.array(KeybagFactorSchema),
  roster: z.array(RosterEntrySchema),
  epochKeys: z.array(EpochKeyWrapSchema),
})
export type Keybag = z.infer<typeof KeybagSchema>

export const BrokerSchema = z.object({
  brokerId: z.string().min(1),
  region: z.string(),
  status: z.enum(["healthy", "degraded", "offline"]),
  kemPub: b64u,
  launchMeasure: measureSchema,
  attestedAt: z.string().nullable(),
})
export type Broker = z.infer<typeof BrokerSchema>

export const EnclaveStatusSchema = z.object({
  available: z.boolean(),
  /** Measurement the relay reports for the running open-source enclave build. */
  launchMeasure: measureSchema,
  sourceUrl: z.string(),
  mpcEnrolled: z.boolean(),
  quorum: z.object({
    threshold: z.number().int().positive(),
    total: z.number().int().positive(),
    brokers: z.array(BrokerSchema),
  }),
})
export type EnclaveStatus = z.infer<typeof EnclaveStatusSchema>

export const NamespaceStatusSchema = z.object({
  namespaceId: hex64,
  epoch: z.number().int().positive(),
  envelopeCount: z.number().int().nonnegative(),
  latestCursor: z.number().int().nonnegative(),
})

export const SovereignStatusSchema = z.object({
  tier: z.enum(["standard", "sovereign"]),
  enrolled: z.boolean(),
  /** True once Ditto deleted its own recovery wrap for this account. */
  serverRecoveryWrapDestroyed: z.boolean(),
  rootVersion: z.number().int().nonnegative(),
  activeDeviceCount: z.number().int().nonnegative(),
  namespaces: z.array(NamespaceStatusSchema),
  enclave: EnclaveStatusSchema.nullable(),
})
export type SovereignStatus = z.infer<typeof SovereignStatusSchema>

export const SYNC_TABLES = [
  "memory_pairs",
  "subjects",
  "subject_memory_pair_links",
  "local_channel_messages",
  "tombstones",
  "snapshot_chunk",
  "device_roster",
] as const
export type SyncTable = (typeof SYNC_TABLES)[number]

/** `dse1` envelope, JSON wire form of the RFC's CBOR map. */
export const Dse1EnvelopeSchema = z.object({
  magic: z.literal("dse1"),
  version: z.literal(1),
  cipherSuite: z.literal(1),
  userId: z.string().min(1),
  namespaceId: hex64,
  epoch: z.number().int().positive(),
  deviceId: deviceIdSchema,
  seq: z.number().int().nonnegative(),
  table: z.enum(SYNC_TABLES),
  opKind: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  nonce: b64u,
  ciphertext: b64u,
  deviceSig: b64u,
})
export type Dse1Envelope = z.infer<typeof Dse1EnvelopeSchema>

export const EnrollRequestSchema = z.object({
  rootVersion: z.number().int().positive(),
  identityPub: b64u,
  recoveryKemPub: b64u,
  factors: z.array(KeybagFactorSchema).min(1),
  roster: z.array(RosterEntrySchema).length(1),
  epochKeys: z.array(EpochKeyWrapSchema).min(1),
  /** Always true: completing setup removes Ditto's own recovery wrap. */
  destroyServerRecoveryWrap: z.literal(true),
})
export type EnrollRequest = z.infer<typeof EnrollRequestSchema>

export const RosterAppendRequestSchema = z.object({
  entry: RosterEntrySchema,
  /** Epoch keys sealed to the device being added (empty for a revoke). */
  epochKeys: z.array(EpochKeyWrapSchema),
})
export type RosterAppendRequest = z.infer<typeof RosterAppendRequestSchema>

export const RosterResponseSchema = z.object({
  roster: z.array(RosterEntrySchema),
})

export const PushResponseSchema = z.object({
  accepted: z.array(
    z.object({
      deviceId: deviceIdSchema,
      seq: z.number().int().nonnegative(),
      cursor: z.number().int().positive(),
    })
  ),
})
export type PushResponse = z.infer<typeof PushResponseSchema>

export const PullResponseSchema = z.object({
  envelopes: z.array(
    z.object({
      cursor: z.number().int().positive(),
      envelope: Dse1EnvelopeSchema,
    })
  ),
  nextCursor: z.number().int().nonnegative(),
  hasMore: z.boolean(),
})
export type PullResponse = z.infer<typeof PullResponseSchema>

export const RotateRequestSchema = z.object({
  namespaceId: hex64,
  epoch: z.number().int().positive(),
  revoke: RosterEntrySchema.nullable(),
  epochKeys: z.array(EpochKeyWrapSchema).min(1),
})
export type RotateRequest = z.infer<typeof RotateRequestSchema>

export const RotateResponseSchema = z.object({
  namespaceId: hex64,
  epoch: z.number().int().positive(),
})

export const ShredResponseSchema = z.object({
  namespaceId: hex64,
  shredded: z.literal(true),
})

export const MpcEnrollRequestSchema = z.object({
  namespaceId: hex64,
  epoch: z.number().int().positive(),
  threshold: z.number().int().min(2),
  total: z.number().int().min(2),
  launchMeasure: measureSchema,
  shares: z.array(
    z.object({
      brokerId: z.string().min(1),
      x: z.number().int().min(1).max(255),
      sealed: HpkeSealedSchema,
    })
  ),
})
export type MpcEnrollRequest = z.infer<typeof MpcEnrollRequestSchema>

export const MpcEnrollResponseSchema = z.object({
  mpcEnrolled: z.literal(true),
  quorum: EnclaveStatusSchema.shape.quorum,
})
export type MpcEnrollResponse = z.infer<typeof MpcEnrollResponseSchema>

export const SOVEREIGN_BASE = "/api/v6/sovereign"
export const SOVEREIGN_STATUS_URL = `${SOVEREIGN_BASE}/status`
export const SOVEREIGN_KEYBAG_URL = `${SOVEREIGN_BASE}/keybag`

/**
 * The calls the vault engine makes. `sovereignHttpTransport` is the real one;
 * tests pass an in-memory relay that enforces the same contract.
 */
export interface SovereignTransport {
  status(): Promise<SovereignStatus>
  enroll(body: EnrollRequest): Promise<SovereignStatus>
  keybag(): Promise<Keybag>
  appendRoster(body: RosterAppendRequest): Promise<RosterEntry[]>
  push(envelopes: Dse1Envelope[]): Promise<PushResponse>
  pull(
    namespaceId: string,
    after: number,
    limit?: number
  ): Promise<PullResponse>
  rotate(body: RotateRequest): Promise<{ namespaceId: string; epoch: number }>
  shred(namespaceId: string): Promise<void>
  mpcEnroll(body: MpcEnrollRequest): Promise<MpcEnrollResponse>
}

export const getSovereignStatus = () =>
  fetchDittoAPIOrThrow(SOVEREIGN_STATUS_URL, SovereignStatusSchema)

export const enrollSovereign = (body: EnrollRequest) =>
  fetchDittoAPIOrThrow(`${SOVEREIGN_BASE}/enroll`, SovereignStatusSchema, {
    method: "POST",
    body: EnrollRequestSchema.parse(body),
  })

export const getSovereignKeybag = () =>
  fetchDittoAPIOrThrow(SOVEREIGN_KEYBAG_URL, KeybagSchema)

export const appendSovereignRoster = async (body: RosterAppendRequest) =>
  (
    await fetchDittoAPIOrThrow(
      `${SOVEREIGN_BASE}/roster`,
      RosterResponseSchema,
      {
        method: "POST",
        body: RosterAppendRequestSchema.parse(body),
      }
    )
  ).roster

export const pushSovereignEnvelopes = (envelopes: Dse1Envelope[]) =>
  fetchDittoAPIOrThrow(`${SOVEREIGN_BASE}/sync/push`, PushResponseSchema, {
    method: "POST",
    body: { envelopes },
  })

export const pullSovereignEnvelopes = (
  namespaceId: string,
  after: number,
  limit = 200
) => {
  const params = new URLSearchParams({
    ns: namespaceId,
    after: String(after),
    limit: String(limit),
  })
  return fetchDittoAPIOrThrow(
    `${SOVEREIGN_BASE}/sync/pull?${params}`,
    PullResponseSchema
  )
}

export const rotateSovereignEpoch = (body: RotateRequest) =>
  fetchDittoAPIOrThrow(
    `${SOVEREIGN_BASE}/epochs/rotate`,
    RotateResponseSchema,
    {
      method: "POST",
      body: RotateRequestSchema.parse(body),
    }
  )

export const shredSovereignNamespace = async (namespaceId: string) => {
  if (!/^[0-9a-f]{64}$/.test(namespaceId)) throw new Error("bad namespace id")
  await fetchDittoAPIOrThrow(
    `${SOVEREIGN_BASE}/namespaces/${namespaceId}/shred`,
    ShredResponseSchema,
    { method: "DELETE" }
  )
}

export const enrollSovereignMpc = (body: MpcEnrollRequest) =>
  fetchDittoAPIOrThrow(
    `${SOVEREIGN_BASE}/mpc/enroll`,
    MpcEnrollResponseSchema,
    {
      method: "POST",
      body: MpcEnrollRequestSchema.parse(body),
    }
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
}
