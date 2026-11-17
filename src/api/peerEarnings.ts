import { z } from "zod"
import { PeerPriceSchema } from "@/lib/peerPrice"

/**
 * What the owner's published agents earned, and what the account paid other
 * people's agents (DITTO-2182). Earned credits land in the normal balance and
 * can only be spent in Ditto.
 */

export const PEER_EARNINGS_URL = "/api/v5/peer/earnings?limit=50"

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
  direction: z.enum(["in", "out"]).optional(),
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
 * Whether an entry added credits to this account (+) or took them (-). The
 * backend's `direction` decides: a refund is incoming for the account that
 * paid and outgoing for the owner returning it. The kind is a fallback for an
 * entry without one.
 */
export function earningDirection(entry: {
  kind: string
  direction?: "in" | "out"
}): "in" | "out" {
  if (entry.direction) return entry.direction
  return entry.kind === "fee_earned" || entry.kind === "turn_reimbursed"
    ? "in"
    : "out"
}
