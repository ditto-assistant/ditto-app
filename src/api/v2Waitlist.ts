import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"

// Ditto V2 early-access waitlist.
//
// The gate sits after sign-in, so these routes are always called with an
// authenticated user. The join endpoint takes NO body on purpose: the backend
// reads the address off the caller's own user row, so the client cannot put an
// arbitrary email on the list.

export const V2WaitlistStatusSchema = z.object({
  /** The address an invite would go to. Server-supplied, never client input. */
  email: z.string().default(""),
  /** RFC3339; empty when `joined` is false. */
  joinedAt: z.string().default(""),
  /** 1-based place in line; 0 when not joined. */
  position: z.number().default(0),
  /** Size of the whole list — the social-proof number on the screen. */
  total: z.number().default(0),
  joined: z.boolean().default(false),
  /**
   * The resolved `v2` flag, mirrored from the same evaluator the gate reads.
   * Lets the screen self-correct if access is granted while it is open.
   */
  v2Enabled: z.boolean().default(false),
})
export type V2WaitlistStatus = z.infer<typeof V2WaitlistStatusSchema>

/**
 * Claim a seat on the V2 waitlist. Idempotent — joining twice returns the
 * original row, so a double-tap cannot move the caller in the queue.
 *
 * Goes through `fetchDittoAPI` rather than raw `fetchWithDittoHeaders`: that is
 * the layer the simulator's route table hooks, so this call is mockable in the
 * harness instead of escaping to a real backend.
 */
export async function joinV2Waitlist(): Promise<Result<V2WaitlistStatus>> {
  return fetchDittoAPI("/api/v5/v2-waitlist", V2WaitlistStatusSchema, {
    method: "POST",
  })
}

/**
 * The pre-auth door's answer for one typed address.
 *
 * `allowed` decides which SCREEN to show, not what anyone can reach — the
 * backend treats it the same way. The real gate still runs after sign-in
 * against the verified account.
 */
export const V2AccessSchema = z.object({
  email: z.string().default(""),
  joinedAt: z.string().default(""),
  position: z.number().default(0),
  total: z.number().default(0),
  allowed: z.boolean().default(false),
  joined: z.boolean().default(false),
})
export type V2Access = z.infer<typeof V2AccessSchema>

/**
 * Ask whether an address is let through to the sign-in screen. Unauthenticated
 * — this is the default screen, so there is no session yet. When the answer is
 * no, the backend puts the address on the waitlist in the same call.
 */
export async function checkV2Access(email: string): Promise<Result<V2Access>> {
  return fetchDittoAPI("/api/v5/v2-access", V2AccessSchema, {
    method: "POST",
    body: { email },
  })
}
