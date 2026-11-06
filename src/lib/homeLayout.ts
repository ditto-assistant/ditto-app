import { z } from "zod"
import { type HomePanel, HomePanelSchema } from "@/lib/homePanels"

export const HOME_SECTIONS = [
  "conversation",
  "activity",
  "world",
  "image",
  "document",
] as const
export type HomeSection = (typeof HOME_SECTIONS)[number]

const layoutSchema = z
  .object({
    version: z.literal(1),
    hidden: z.array(z.enum(HOME_SECTIONS)).max(5),
    pins: z.array(HomePanelSchema).max(12),
  })
  .strict()
export type HomeLayout = z.infer<typeof layoutSchema>
export const emptyHomeLayout = (): HomeLayout => ({
  version: 1,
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
    const parsed = layoutSchema.safeParse(JSON.parse(raw))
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

export function pinHomePanel(layout: HomeLayout, panel: HomePanel): HomeLayout {
  if (
    layout.pins.some((pin) => pin.id === panel.id) ||
    layout.pins.length >= 12
  )
    return layout
  return { ...layout, pins: [...layout.pins, panel] }
}
