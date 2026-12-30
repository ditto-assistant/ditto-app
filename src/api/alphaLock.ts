import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { getErrorStatus } from "@/types/errors"

/**
 * Lock to subscribe (DITTO-5006, backend pkg/api/v5 alpha_lock.go). Both
 * endpoints answer 404 while `alpha_lock_subscriptions` is off for the caller,
 * which the app reads as "the card is hidden".
 *
 * `…Rao` is alpha as an integer string (1e9 per alpha); `…UsageUnits` is
 * credit (1e9 per US dollar).
 */
const BASE = "/api/v5/alpha-lock"

const Rao = z.string().regex(/^\d+$/)
const PlanKey = z.enum(["solo", "pro"])

export const AlphaLockStatusSchema = z.object({
  netuid: z.number().int(),
  genesisHash: z.string(),
  rpcUrl: z.string(),
  /** Empty while the chain could not be read. */
  lockHotkey: z.string(),
  chainAvailable: z.boolean(),
  alphaPriceUsd: z.number().nullable(),
  hasOtherPlan: z.boolean(),
  tiers: z.array(
    z.object({
      planKey: PlanKey,
      name: z.string(),
      lockRao: Rao,
      monthlyUsageUnits: z.number().int(),
      priceCents: z.number().int(),
    })
  ),
  maxRao: Rao,
  roomRao: Rao,
  stepRao: Rao,
  stepUsageUnits: z.number().int(),
  wallets: z.array(
    z.object({ address: z.string(), lockedRao: Rao, perpetual: z.boolean() })
  ),
  active: z
    .object({
      planKey: PlanKey,
      address: z.string(),
      lockedRao: Rao,
      minimumRao: Rao,
      monthlyUsageUnits: z.number().int(),
      perpetual: z.boolean(),
    })
    .nullable(),
  /** What a refresh did. A newer backend may add values. */
  result: z.string().optional(),
})
export type AlphaLockStatus = z.infer<typeof AlphaLockStatusSchema>

async function call(
  path: "status" | "refresh",
  method: "GET" | "POST"
): Promise<AlphaLockStatus | null> {
  const result = await fetchDittoAPI(
    () => `${BASE}/${path}`,
    AlphaLockStatusSchema,
    { method }
  )
  if (result.ok) return result.ok
  if (getErrorStatus(result.err) === 404) return null
  throw result.err
}

/** The offer and the caller's locks, or null when the feature is off. */
export const fetchAlphaLockStatus = () => call("status", "GET")

/** Checks the caller's lock now and applies it to their plan. */
export const refreshAlphaLock = () => call("refresh", "POST")
