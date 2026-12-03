import { z } from "zod"
import { fetchDittoAPI, fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { getErrorStatus } from "@/types/errors"

/**
 * On-demand managed Bittensor spending wallets API (DITTO-3510 / DITTO-3515).
 *
 * Strictly separate from sign-in wallets (`src/api/bittensorAuth.ts`).
 * Every endpoint returns 404 while `managed_bittensor_wallet` is off.
 * Responses never include private keys, seeds, or mnemonics.
 */
const BASE = "/api/v5/managed-wallets"

export const MICRO_USD_PER_DOLLAR = 1_000_000

export const ManagedWalletSchema = z.object({
  id: z.string().min(1),
  walletKind: z.literal("managed"),
  ss58Address: z.string().min(1),
  cryptoType: z.string(),
  ss58Prefix: z.number().int(),
  label: z.string(),
  isDefault: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
  archivedAt: z.string().nullable().optional(),
})
export type ManagedWallet = z.infer<typeof ManagedWalletSchema>

export const ManagedWalletsListResponseSchema = z.object({
  wallets: z.array(ManagedWalletSchema),
  notice: z.string().optional(),
})

export const CreateManagedWalletResponseSchema = z.object({
  wallet: ManagedWalletSchema,
  funding: z.string().optional(),
})

export const ManagedWalletMutationResponseSchema = z.object({
  wallet: ManagedWalletSchema,
})

export const GammaDepositBalanceSchema = z.object({
  depositId: z.string(),
  netuid: z.number().int(),
  serviceId: z.string(),
  serviceHotkeySs58: z.string(),
  depositHotkeySs58: z.string(),
  balanceUnits: z.number(),
  balanceGamma: z.string(),
  spendableUnits: z.number(),
  spendableGamma: z.string(),
  dailySpendCapGamma: z.string().optional(),
})
export type GammaDepositBalance = z.infer<typeof GammaDepositBalanceSchema>

export const ManagedWalletBalanceSchema = z.object({
  walletId: z.string(),
  ss58Address: z.string(),
  freeTaoRao: z.number(),
  reservedTaoRao: z.number(),
  freeTao: z.string(),
  taoUsdMicros: z.number(),
  gammaDeposits: z.array(GammaDepositBalanceSchema),
  network: z.string(),
  balanceSource: z.string(),
})
export type ManagedWalletBalance = z.infer<typeof ManagedWalletBalanceSchema>

export const LimitConfigSchema = z.object({
  perPaymentThresholdMicros: z.number().int(),
  dailyCapMicros: z.number().int(),
  monthlyCapMicros: z.number().int(),
  perServiceDailyCapMicros: z.number().int(),
})
export type LimitConfig = z.infer<typeof LimitConfigSchema>

export const WalletLimitViewSchema = z.object({
  walletId: z.string(),
  perPaymentThresholdMicros: z.number().int().nullable().optional(),
  dailyCapMicros: z.number().int().nullable().optional(),
  monthlyCapMicros: z.number().int().nullable().optional(),
  perServiceDailyCapMicros: z.number().int().nullable().optional(),
  effective: LimitConfigSchema,
})
export type WalletLimitView = z.infer<typeof WalletLimitViewSchema>

export const AccountLimitsViewSchema = z.object({
  account: LimitConfigSchema,
  defaults: LimitConfigSchema,
  walletLimits: z.array(WalletLimitViewSchema),
  spentTodayMicros: z.number().int(),
  spentMonthMicros: z.number().int(),
})
export type AccountLimitsView = z.infer<typeof AccountLimitsViewSchema>

export const ManagedWalletPaymentSchema = z.object({
  id: z.string(),
  walletId: z.string(),
  depositId: z.string().nullable().optional(),
  idempotencyKey: z.string(),
  serviceId: z.string(),
  serviceUrl: z.string().optional(),
  payeeAddress: z.string(),
  netuid: z.number().int().nullable().optional(),
  asset: z.string(),
  actionKind: z.string(),
  amountUnits: z.number(),
  usdMicros: z.number().int(),
  status: z.string(),
  approvalId: z.string().nullable().optional(),
  memo: z.string().optional(),
  txHash: z.string().optional(),
  refusalReason: z.string().optional(),
  createdAt: z.string(),
  settledAt: z.string().nullable().optional(),
})
export type ManagedWalletPayment = z.infer<typeof ManagedWalletPaymentSchema>

export const ManagedWalletPaymentsResponseSchema = z.object({
  payments: z.array(ManagedWalletPaymentSchema),
})

export const ManagedWalletApprovalsResponseSchema = z.object({
  approvals: z.array(ManagedWalletPaymentSchema),
})

export const ApproveManagedWalletPaymentResponseSchema = z.object({
  payment: ManagedWalletPaymentSchema,
  status: z.string(),
  message: z.string().optional(),
})

export const DenyManagedWalletPaymentResponseSchema = z.object({
  payment: ManagedWalletPaymentSchema,
})

export const UpdateAccountLimitsResponseSchema = z.object({
  account: LimitConfigSchema,
})

export const UpdateWalletLimitsResponseSchema = z.object({
  walletLimits: WalletLimitViewSchema,
})

export interface UpdateLimitsPatch {
  perPaymentThresholdMicros?: number
  dailyCapMicros?: number
  monthlyCapMicros?: number
  perServiceDailyCapMicros?: number
  passkeyProof?: string
}

export interface ManagedWalletMutationOptions {
  /** Pin the mutation to the submitting user so an account switch drops the write. */
  expectedUserID?: string
}

export function formatMicroUSD(micros: number): string {
  const dollars = micros / MICRO_USD_PER_DOLLAR
  return `$${dollars.toFixed(2)}`
}

const BASE_UNITS_PER_WHOLE = 1_000_000_000

/**
 * Formats integer 9-decimal Bittensor base units (rao for TAO, gamma units for
 * per-subnet gamma) with exact 9 fractional digits so approvers always see the
 * true on-chain transfer quantity alongside USD estimates.
 */
export function formatAssetAmount(
  amountUnits: number,
  asset: string,
  netuid?: number | null
): string {
  const safe =
    Number.isFinite(amountUnits) && amountUnits > 0
      ? Math.trunc(amountUnits)
      : 0
  const whole = Math.floor(safe / BASE_UNITS_PER_WHOLE)
  const frac = String(safe % BASE_UNITS_PER_WHOLE).padStart(9, "0")
  const normalizedAsset = asset.trim().toLowerCase()
  const unitLabel = normalizedAsset === "gamma" ? "gamma" : asset.toUpperCase()
  const subnetSuffix =
    normalizedAsset === "gamma" && netuid && netuid > 0 ? ` on SN${netuid}` : ""
  return `${whole}.${frac} ${unitLabel}${subnetSuffix}`
}

const STRICT_USD_PATTERN = /^\d+(\.\d{1,6})?$/

export function usdStringToMicros(raw: string): number | null {
  const cleaned = raw.trim().replace(/^\$/, "")
  if (!STRICT_USD_PATTERN.test(cleaned)) return null
  const n = Number(cleaned)
  if (!Number.isFinite(n) || n <= 0) return null
  const micros = Math.round(n * MICRO_USD_PER_DOLLAR)
  return Number.isSafeInteger(micros) && micros > 0 ? micros : null
}

export async function listManagedWallets(
  includeArchived = false
): Promise<ManagedWallet[] | null> {
  const qs = includeArchived ? "?includeArchived=true" : ""
  const res = await fetchDittoAPI(
    () => `${BASE}${qs}`,
    ManagedWalletsListResponseSchema
  )
  if (res.ok) return res.ok.wallets
  if (getErrorStatus(res.err) === 404) return null
  throw res.err
}

export async function createManagedWallet(
  params: {
    label?: string
    idempotencyKey?: string
  },
  options?: ManagedWalletMutationOptions
): Promise<ManagedWallet> {
  const res = await fetchDittoAPIOrThrow(
    () => BASE,
    CreateManagedWalletResponseSchema,
    {
      method: "POST",
      body: params,
      expectedUserID: options?.expectedUserID,
    }
  )
  return res.wallet
}

export async function renameManagedWallet(
  walletId: string,
  label: string,
  options?: ManagedWalletMutationOptions
): Promise<ManagedWallet> {
  const res = await fetchDittoAPIOrThrow(
    () => `${BASE}/${encodeURIComponent(walletId)}`,
    ManagedWalletMutationResponseSchema,
    {
      method: "PATCH",
      body: { label },
      expectedUserID: options?.expectedUserID,
    }
  )
  return res.wallet
}

export async function setDefaultManagedWallet(
  walletId: string,
  options?: ManagedWalletMutationOptions
): Promise<ManagedWallet> {
  const res = await fetchDittoAPIOrThrow(
    () => `${BASE}/${encodeURIComponent(walletId)}/default`,
    ManagedWalletMutationResponseSchema,
    { method: "POST", expectedUserID: options?.expectedUserID }
  )
  return res.wallet
}

export async function archiveManagedWallet(
  walletId: string,
  options?: ManagedWalletMutationOptions
): Promise<ManagedWallet> {
  const res = await fetchDittoAPIOrThrow(
    () => `${BASE}/${encodeURIComponent(walletId)}/archive`,
    ManagedWalletMutationResponseSchema,
    { method: "POST", expectedUserID: options?.expectedUserID }
  )
  return res.wallet
}

export async function getManagedWalletBalance(
  walletId: string
): Promise<ManagedWalletBalance> {
  return fetchDittoAPIOrThrow(
    () => `${BASE}/${encodeURIComponent(walletId)}/balance`,
    ManagedWalletBalanceSchema
  )
}

export async function getManagedWalletLimits(): Promise<AccountLimitsView | null> {
  const res = await fetchDittoAPI(
    () => `${BASE}/limits`,
    AccountLimitsViewSchema
  )
  if (res.ok) return res.ok
  if (getErrorStatus(res.err) === 404) return null
  throw res.err
}

export async function updateManagedWalletAccountLimits(
  patch: UpdateLimitsPatch,
  options?: ManagedWalletMutationOptions
): Promise<LimitConfig> {
  const res = await fetchDittoAPIOrThrow(
    () => `${BASE}/limits`,
    UpdateAccountLimitsResponseSchema,
    {
      method: "PATCH",
      body: patch,
      expectedUserID: options?.expectedUserID,
    }
  )
  return res.account
}

export async function updateManagedWalletSingleLimits(
  walletId: string,
  patch: UpdateLimitsPatch,
  options?: ManagedWalletMutationOptions
): Promise<WalletLimitView> {
  const res = await fetchDittoAPIOrThrow(
    () => `${BASE}/${encodeURIComponent(walletId)}/limits`,
    UpdateWalletLimitsResponseSchema,
    {
      method: "PATCH",
      body: patch,
      expectedUserID: options?.expectedUserID,
    }
  )
  return res.walletLimits
}

export async function listManagedWalletPayments(
  walletId?: string
): Promise<ManagedWalletPayment[]> {
  const qs = walletId ? `?walletId=${encodeURIComponent(walletId)}` : ""
  const res = await fetchDittoAPIOrThrow(
    () => `${BASE}/payments${qs}`,
    ManagedWalletPaymentsResponseSchema
  )
  return res.payments
}

export async function listManagedWalletApprovals(): Promise<
  ManagedWalletPayment[]
> {
  const res = await fetchDittoAPIOrThrow(
    () => `${BASE}/approvals`,
    ManagedWalletApprovalsResponseSchema
  )
  return res.approvals
}

export async function approveManagedWalletPayment(
  paymentId: string,
  options?: ManagedWalletMutationOptions & { passkeyProof?: string }
): Promise<ManagedWalletPayment> {
  const res = await fetchDittoAPIOrThrow(
    () => `${BASE}/approvals/${encodeURIComponent(paymentId)}/approve`,
    ApproveManagedWalletPaymentResponseSchema,
    {
      method: "POST",
      body: options?.passkeyProof
        ? { passkeyProof: options.passkeyProof }
        : undefined,
      expectedUserID: options?.expectedUserID,
    }
  )
  return res.payment
}

export async function denyManagedWalletPayment(
  paymentId: string,
  reason?: string,
  options?: ManagedWalletMutationOptions
): Promise<ManagedWalletPayment> {
  const res = await fetchDittoAPIOrThrow(
    () => `${BASE}/approvals/${encodeURIComponent(paymentId)}/deny`,
    DenyManagedWalletPaymentResponseSchema,
    {
      method: "POST",
      body: { reason: reason ?? "" },
      expectedUserID: options?.expectedUserID,
    }
  )
  return res.payment
}
