import type { User } from "firebase/auth"
import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

const amount = z.string().regex(/^\d+$/)
const integer = z.number().int().safe().nonnegative()
export const WalletCallSchema: z.ZodType<WalletCall> = z.lazy(() =>
  z.object({
    module: z.string(),
    function: z.string(),
    args: z.record(z.string(), z.unknown()),
  })
)
export type WalletCall = {
  module: string
  function: string
  args: Record<string, unknown>
}
export const LiveCryptoIntentSchema = z.object({
  id: z.string(),
  status: z.enum([
    "quote_pending",
    "ready",
    "payment_finalized",
    "stake_submitted",
    "staked",
    "needs_review",
    "expired",
  ]),
  asset: z.enum(["tao", "alpha"]),
  netuid: integer.nullable().optional(),
  amount: z.string(),
  usdCents: integer.optional(),
  method: z.enum(["wallet", "deposit"]),
  senderAddress: z.string().nullable().optional(),
  sourceHotkey: z.string().nullable().optional(),
  depositAddress: z.string().nullable().optional(),
  transactionHash: z.string().nullable().optional(),
  prepared: z
    .object({
      chain: z.object({
        rpc: z.string(),
        genesis: z.string(),
        runtimeSpec: integer.optional(),
        transactionVersion: integer.optional(),
        runtimeCodeHash: z.string().optional(),
        metadataSha256: z.string().optional(),
      }),
      treasuryAddress: z.string(),
      validatorHotkey: z.string(),
      targetNetuid: z.literal(118),
      quote: z.object({
        blockHash: z.string(),
        blockNumber: integer,
        expiresAt: z.string(),
        taoRao: amount,
        usdCents: integer,
        minDittoRao: amount,
        feeRao: amount,
        payerFeeRao: amount.optional(),
        maxSlippageBps: integer,
        taoUsdMicros: amount,
      }),
      walletCall: WalletCallSchema.nullable().optional(),
    })
    .nullable()
    .optional(),
})
export const LiveCryptoStatusSchema = z.object({
  mode: z.enum(["live", "unavailable"]),
  enabled: z.boolean(),
  reason: z.string().optional(),
  methods: z.array(z.enum(["wallet", "deposit"])).default([]),
  treasuryAddress: z.string().nullable().optional(),
  validatorHotkey: z.string().nullable().optional(),
  targetNetuid: z.literal(118).optional(),
  intents: z.array(LiveCryptoIntentSchema).default([]),
})
export type LiveCryptoIntent = z.infer<typeof LiveCryptoIntentSchema>
export type LiveCryptoStatus = z.infer<typeof LiveCryptoStatusSchema>
export type CreateLiveCryptoIntent = {
  asset: "tao" | "alpha"
  netuid?: number
  sourceHotkey?: string
  senderAddress?: string
  method: "wallet" | "deposit"
  usdCents: number
  idempotencyKey: string
}
export const getLiveCryptoStatus = (user: User, signal?: AbortSignal) =>
  fetchDittoAPIOrThrow("/api/v5/crypto/live", LiveCryptoStatusSchema, {
    user,
    signal,
  })
export const createLiveCryptoIntent = (
  user: User,
  request: CreateLiveCryptoIntent
) =>
  fetchDittoAPIOrThrow("/api/v5/crypto/intents", z.object({ id: z.string() }), {
    user,
    method: "POST",
    body: request,
  })
export const recordCryptoTransaction = (
  user: User,
  id: string,
  txHash: string
) =>
  fetchDittoAPIOrThrow(
    `/api/v5/crypto/intents/${encodeURIComponent(id)}/transaction`,
    z.object({ accepted: z.boolean() }),
    { user, method: "POST", body: { txHash } }
  )

/** Exact decimal USD input, with no arbitrary purchase ceiling or float conversion. */
export function parseCreditUsdCents(value: string): number | null {
  const match = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(value)
  if (!match) return null
  const cents =
    BigInt(match[1]!) * 100n + BigInt((match[2] ?? "").padEnd(2, "0"))
  return cents > 0n && cents <= BigInt(Number.MAX_SAFE_INTEGER)
    ? Number(cents)
    : null
}
export function formatRao(value: string): string {
  const n = BigInt(value),
    whole = n / 1_000_000_000n,
    fraction = (n % 1_000_000_000n)
      .toString()
      .padStart(9, "0")
      .replace(/0+$/, "")
  return `${whole}${fraction ? `.${fraction}` : ""}`
}
