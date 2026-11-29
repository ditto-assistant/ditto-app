import { z } from "zod"

const homeTurnCardPanelSchema = z.object({
  id: z.string().min(1).max(80),
  title: z
    .string()
    .max(160)
    .refine((text) => text.trim().length > 0),
  layout: z.string().max(32).default("brief"),
  body: z.string().max(2000).optional(),
})

const homeTurnCardPlanSchema = z.object({
  message: z
    .string()
    .max(2000)
    .refine((text) => text.trim().length > 0),
  panels: z
    .array(homeTurnCardPanelSchema)
    .max(6)
    .refine(
      (panels) =>
        new Set(panels.map((panel) => panel.id)).size === panels.length,
      "Duplicate panel IDs"
    ),
})

const homeTurnRecordSchema = z.object({
  plan: homeTurnCardPlanSchema,
})

export type HomeTurnCardPanel = z.infer<typeof homeTurnCardPanelSchema>
export type HomeTurnCardPlan = z.infer<typeof homeTurnCardPlanSchema>
export type HomeTurnRecord = z.infer<typeof homeTurnRecordSchema>

/**
 * Historical cards of a Home turn saved in Main's chat (DITTO-3053): a
 * `ditto_card` part whose content is `{kind: "home_panels", data}`. Null for
 * any other card or a malformed one, in which case the turn's text part is
 * drawn instead.
 */
export function homeTurnCardRecord(content: string): HomeTurnRecord | null {
  let card: unknown
  try {
    card = JSON.parse(content)
  } catch {
    return null
  }
  if (
    !card ||
    typeof card !== "object" ||
    (card as { kind?: unknown }).kind !== "home_panels"
  )
    return null
  const parsed = homeTurnRecordSchema.safeParse(
    (card as { data?: unknown }).data
  )
  return parsed.success ? parsed.data : null
}
