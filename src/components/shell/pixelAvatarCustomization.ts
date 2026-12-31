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

/**
 * The shapes agents get by themselves, picked by id. Adding one here would
 * change how existing agents look.
 */
export const PIXEL_AUTO_SHAPES = [
  "round",
  "squircle",
  "tall",
  "wide",
  "drop",
  "ears",
  "bean",
] as const

/** Every shape people can pick. The server has the same list. */
export const PIXEL_SHAPES = [
  ...PIXEL_AUTO_SHAPES,
  "alien",
  "robot",
  "bunny",
  "bear",
  "dragon",
  "mushroom",
  "sprout",
  "axolotl",
  "unicorn",
  "deer",
  "sheep",
  "pineapple",
  "fringe",
  "curls",
  "mohawk",
  "ponytail",
] as const

export type PixelShape = (typeof PIXEL_SHAPES)[number]

/** What agents can wear. */
export const PIXEL_PROPS = [
  "none",
  "headset",
  "readers",
  "beret",
  "cansmax",
  "bowtie",
  "scholar",
  "tie",
  "hoodie",
  "toque",
  "hardhat",
] as const

export type PixelProp = (typeof PIXEL_PROPS)[number]

/** Explicit user-selected Pixel customization persisted on chat_agents.metadata.avatar. */
export type PixelAvatarCustomization = {
  color?: PixelColor
  shape?: PixelShape
  /** Clothes picked by hand. "none" is a pick too. */
  outfit?: PixelProp
}

const PIXEL_COLOR_SET = new Set<string>(PIXEL_COLORS)
const PIXEL_SHAPE_SET = new Set<string>(PIXEL_SHAPES)
const PIXEL_PROP_SET = new Set<string>(PIXEL_PROPS)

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
  const outfit =
    typeof record.outfit === "string" && PIXEL_PROP_SET.has(record.outfit)
      ? (record.outfit as PixelProp)
      : undefined
  if (!color && !shape && !outfit) return undefined
  return {
    ...(color ? { color } : {}),
    ...(shape ? { shape } : {}),
    ...(outfit ? { outfit } : {}),
  }
}

/**
 * Clothes to change into: a random pick of what has not been tried yet. Once
 * everything has been, it starts over without what the agent has on.
 */
export function nextOutfit(tried: readonly PixelProp[]): PixelProp {
  const fresh = PIXEL_PROPS.filter((prop) => !tried.includes(prop))
  const options = fresh.length
    ? fresh
    : PIXEL_PROPS.filter((prop) => prop !== tried.at(-1))
  return options[Math.floor(Math.random() * options.length)]
}
