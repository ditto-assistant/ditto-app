/** Pixel avatar metadata shared by the UI and non-DOM simulator runners. */
export const PIXEL_COLORS = [
  "tide",
  "signal",
  "amber",
  "coral",
  "violet",
  "sky",
  "rose",
  "silver",
] as const

export type PixelColor = (typeof PIXEL_COLORS)[number]

export const PIXEL_SHAPES = [
  "round",
  "squircle",
  "tall",
  "wide",
  "drop",
  "ears",
  "bean",
] as const

export type PixelShape = (typeof PIXEL_SHAPES)[number]

/** Explicit user-selected Pixel customization persisted on chat_agents.metadata.avatar. */
export type PixelAvatarCustomization = {
  color?: PixelColor
  shape?: PixelShape
}

const PIXEL_COLOR_SET = new Set<string>(PIXEL_COLORS)
const PIXEL_SHAPE_SET = new Set<string>(PIXEL_SHAPES)

/** Read an explicit Pixel avatar customization from agent metadata, ignoring invalid values. */
export function storedPixelLook(
  value: unknown
): PixelAvatarCustomization | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return undefined
  const record = value as Record<string, unknown>
  const color =
    typeof record.color === "string" && PIXEL_COLOR_SET.has(record.color)
      ? (record.color as PixelColor)
      : undefined
  const shape =
    typeof record.shape === "string" && PIXEL_SHAPE_SET.has(record.shape)
      ? (record.shape as PixelShape)
      : undefined
  if (!color && !shape) return undefined
  return { ...(color ? { color } : {}), ...(shape ? { shape } : {}) }
}
