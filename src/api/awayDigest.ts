/**
 * "While you were away" (DITTO-2887, behind `away_digest`). The app tells the
 * backend when the person is looking: `open` on launch and on coming back to
 * the foreground, `seen` as a heartbeat while visible and when hidden. On an
 * open after time away the backend writes one short message into Main chat
 * and returns it here, so Ditto can speak first instead of waiting for input.
 * Nothing happened → no message.
 */
import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"

export const AwayDigestMessageSchema = z.object({
  pairId: z.string(),
  text: z.string(),
  awaySince: z.string().optional(),
  createdAt: z.string(),
  counts: z
    .object({
      finishedJobs: z.number(),
      agentSends: z.number(),
      waitingChats: z.number(),
      needsYou: z.number(),
    })
    .optional(),
})

export type AwayDigestMessage = z.infer<typeof AwayDigestMessageSchema>

export const AwayDigestResultSchema = z.object({
  // new | recent | present | quiet | off. Unknown future states read as
  // "nothing to show" rather than failing the request.
  state: z.string(),
  message: AwayDigestMessageSchema.optional().nullable(),
})

export type AwayDigestResult = z.infer<typeof AwayDigestResultSchema>

/** The open/seen call. `owner` drops the request if another account is active. */
export async function postAwayDigest(
  event: "open" | "seen",
  opts: { owner?: string; keepalive?: boolean; minAwaySeconds?: number } = {}
): Promise<AwayDigestResult | null> {
  const body: Record<string, unknown> = { event }
  if (opts.minAwaySeconds) body.minAwaySeconds = opts.minAwaySeconds
  const result = await fetchDittoAPI(
    "/api/v5/home/away-digest",
    // "seen" answers 204 with no body.
    event === "seen" ? z.unknown() : AwayDigestResultSchema,
    {
      method: "POST",
      body,
      keepalive: opts.keepalive,
      expectedUserID: opts.owner,
    }
  )
  if (result.err) return null
  if (event === "seen") return null
  return (result.ok as AwayDigestResult | undefined) ?? null
}
