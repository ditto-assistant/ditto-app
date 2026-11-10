import { z } from "zod"
import { HomePanelSchema } from "@/lib/homePanels"
import { HomeDataRequestSchema } from "@/lib/homeDataRequests"

export const HOME_SECTIONS = [
  "conversation",
  "activity",
  "world",
  "image",
  "document",
  "link",
] as const
export type HomeSection = (typeof HOME_SECTIONS)[number]

export const HomePinnedPanelSchema = HomePanelSchema.extend({
  memorySearch: z
    .strictObject({
      query: z.string().trim().min(1).max(300),
      additionalQueries: z
        .array(z.string().trim().min(1).max(300))
        .max(3)
        .optional(),
      window: z
        .strictObject({
          since: z.string().datetime({ offset: true }),
          until: z.string().datetime({ offset: true }),
        })
        .refine(
          (value) => Date.parse(value.since) < Date.parse(value.until),
          "Invalid search window"
        )
        .optional(),
      rollingWindowMs: z
        .number()
        .int()
        .positive()
        .max(366 * 86_400_000)
        .optional(),
      media: z.literal("images").optional(),
      backend: z.string().url().max(300),
    })
    .optional(),
  dataRequests: z
    .array(
      z.strictObject({
        sourceId: z.string().min(1).max(200),
        request: HomeDataRequestSchema,
      })
    )
    .max(2)
    .optional(),
  dataBackend: z.string().url().max(300).optional(),
}).superRefine((panel, context) => {
  if (
    panel.dataRequests?.some(
      (entry) => !panel.sourceIds.includes(entry.sourceId)
    ) ||
    Boolean(panel.dataRequests?.length) !== Boolean(panel.dataBackend)
  ) {
    context.addIssue({
      code: "custom",
      message: "Invalid pinned data references",
    })
  }
})
export type HomePinnedPanel = z.infer<typeof HomePinnedPanelSchema>
const layoutSchema = z
  .object({
    version: z.literal(2),
    // Every section can be hidden; layouts saved before a section existed
    // still parse because the enum only grows.
    hidden: z.array(z.enum(HOME_SECTIONS)).max(HOME_SECTIONS.length),
    pins: z.array(HomePinnedPanelSchema).max(12),
  })
  .strict()
export type HomeLayout = z.infer<typeof layoutSchema>
export const emptyHomeLayout = (): HomeLayout => ({
  version: 2,
  hidden: [],
  pins: [],
})

export function homeLayoutKey(scope: string): string {
  return `ditto:home-layout:v1:${scope}`
}

/** Device-local preview storage, isolated by both principal and workspace. */
export function readHomeLayout(
  storage: Pick<Storage, "getItem">,
  scope: string
): HomeLayout {
  try {
    const raw = storage.getItem(homeLayoutKey(scope))
    if (!raw || raw.length > 100_000) return emptyHomeLayout()
    const saved = JSON.parse(raw)
    const parsed = layoutSchema.safeParse(
      saved?.version === 1 ? { ...saved, version: 2 } : saved
    )
    return parsed.success ? parsed.data : emptyHomeLayout()
  } catch {
    return emptyHomeLayout()
  }
}

export function writeHomeLayout(
  storage: Pick<Storage, "setItem">,
  scope: string,
  layout: HomeLayout
): boolean {
  try {
    storage.setItem(
      homeLayoutKey(scope),
      JSON.stringify(layoutSchema.parse(layout))
    )
    return true
  } catch {
    return false
  }
}

export function pinHomePanel(
  layout: HomeLayout,
  panel: HomePinnedPanel
): HomeLayout {
  if (
    layout.pins.some((pin) => pin.id === panel.id) ||
    layout.pins.length >= 12
  )
    return layout
  return { ...layout, pins: [...layout.pins, panel] }
}
