import { z } from "zod"
import { PeerPriceSchema } from "@/lib/peerPrice"

/**
 * What the owner's published agents earned, and what the account paid other
 * people's agents (DITTO-2182). Earned credits land in the normal balance and
 * can only be spent in Ditto.
 */

/** How many of the most recent entries the card lists; the totals count all. */
export const PEER_EARNINGS_LIMIT = 50
export const PEER_EARNINGS_URL = `/api/v5/peer/earnings?limit=${PEER_EARNINGS_LIMIT}`

export const PeerEarningKindSchema = z.enum([
  "fee_earned",
  "fee_paid",
  "turn_paid",
  "turn_refund",
  "turn_reimbursed",
])
export type PeerEarningKind = z.infer<typeof PeerEarningKindSchema>

export const PeerEarningEntrySchema = z.object({
  at: z.coerce.date(),
  /** Kept as a string so a kind added later still parses. */
  kind: PeerEarningKindSchema.or(z.string()),
  credits: z.number().int(),
  price: PeerPriceSchema,
  label: z.string(),
  agent: z.string().optional().default(""),
  counterparty: z.string().optional().default(""),
  /** Whether the entry added credits to this account; the backend decides. */
  direction: z.enum(["in", "out"]),
})
export type PeerEarningEntry = z.infer<typeof PeerEarningEntrySchema>

export const PeerEarningsResponseSchema = z.object({
  balance_effect: z.object({
    earned: PeerPriceSchema,
    spent: PeerPriceSchema,
  }),
  entries: z.array(PeerEarningEntrySchema).default([]),
})
export type PeerEarningsResponse = z.infer<typeof PeerEarningsResponseSchema>

/**
 * Whether an entry added credits to this account (+) or took them (-). Only
 * the backend's `direction` decides: a refund is incoming for the account that
 * paid and outgoing for the owner returning it, so the kind cannot tell.
 */
export function earningDirection(entry: {
  direction: "in" | "out"
}): "in" | "out" {
  return entry.direction
}
