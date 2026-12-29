/**
 * The look an agent was given before Pixel. Agents still have it stored, and
 * `pixelLookFor` turns it into a Pixel that stays recognisable.
 */
export type PaperLook = {
  body: number
  tint: number
  eyewear: number
  headwear: number
  extra: number
}

const inRange = (value: unknown, size: number) =>
  typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value % size
    : undefined

/** A persisted look, if the metadata carries a valid one. */
export function storedPaperLook(value: unknown): Partial<PaperLook> {
  if (!value || typeof value !== "object") return {}
  const look = value as Record<string, unknown>
  return {
    body: inRange(look.body, 7),
    tint: inRange(look.tint, 5),
    eyewear: inRange(look.eyewear, 4),
    headwear: inRange(look.headwear, 7),
    extra: inRange(look.extra, 4),
  }
}
