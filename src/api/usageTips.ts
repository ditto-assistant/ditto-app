import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

/** Suggestions on Settings > Receipts for making usage last longer. */
export const USAGE_TIPS_URL = "/api/v5/me/usage-tips"

/**
 * What agreeing saves. Usage a plan covers is a share of that plan and never
 * credits; credits are only for what is paid with credits.
 */
const UsageTipSavingSchema = z.object({
  basis: z.enum(["week", "period", "credits"]),
  percent: z.number().optional(),
  creditUnits: z.number().optional(),
})
export type UsageTipSaving = z.infer<typeof UsageTipSavingSchema>

const UsageTipSchema = z.object({
  id: z.string(),
  kind: z.enum([
    "failing_workflow",
    "unread_workflow",
    "chatty_agent",
    "expensive_model",
  ]),
  workflowId: z.string().optional(),
  workflowName: z.string().optional(),
  model: z.string().optional(),
  count: z.number(),
  answered: z.number().optional().default(0),
  saving: UsageTipSavingSchema.optional().catch(undefined),
})
export type UsageTip = z.infer<typeof UsageTipSchema>

export const UsageTipsResponseSchema = z.object({
  // A kind added later than this build is left out; the others still show.
  tips: z.array(z.unknown()).transform((tips) =>
    tips.flatMap((tip) => {
      const parsed = UsageTipSchema.safeParse(tip)
      return parsed.success ? [parsed.data] : []
    })
  ),
  windowDays: z.number(),
})

export type UsageTipAnswer = "approve" | "dismiss" | "undo"

export function answerUsageTip(
  id: string,
  answer: UsageTipAnswer
): Promise<void> {
  return fetchDittoAPIOrThrow(`${USAGE_TIPS_URL}/${answer}`, z.void(), {
    method: "POST",
    body: { id },
  })
}
