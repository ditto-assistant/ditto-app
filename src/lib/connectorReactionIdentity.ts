import type { ConnectorReaction } from "@/api/connectors"

/** GroupMe's typed reaction key; bounds match the SDK's admitted wire input. */
export function parseGroupMeReactionKey(value: string) {
  const match = /^groupme:emoji:(0|[1-9]\d{0,6}):(0|[1-9]\d{0,3})$/.exec(value)
  if (!match || match[0] !== value) return undefined
  const pack = Number(match[1]),
    index = Number(match[2])
  if (pack > 1_000_000 || index > 4095) return undefined
  return { pack, index }
}

/** Custom identity must survive canonical acknowledgements and optimistic rows. */
export const connectorReactionIdentity = (reaction: ConnectorReaction) =>
  reaction.customEmojiId || reaction.emoji

export const connectorReactionCanAdd = (reaction: ConnectorReaction) =>
  reaction.customEmojiId
    ? !!parseGroupMeReactionKey(reaction.customEmojiId)
    : !!reaction.emoji

// Observed contiguous cells in GroupMe's native More reactions catalog.
// Only these fixed public packs may become CSS URLs.
const groupMeSpritePackLengths: Readonly<Record<number, number>> = {
  1: 84,
  2: 85,
  3: 101,
  4: 37,
  5: 34,
  9: 45,
  10: 42,
  18: 47,
  19: 29,
  20: 45,
}

/** Public 40px cells scaled to the same 16px artwork as message reactions. */
export function groupMeReactionSprite(
  reaction: Pick<ConnectorReaction, "customEmojiId">
) {
  const key = parseGroupMeReactionKey(reaction.customEmojiId)
  return key && key.index < (groupMeSpritePackLengths[key.pack] ?? 0)
    ? {
        url: `https://powerups.s3.amazonaws.com/emoji/${key.pack}/inline.xhdpi.40x40.png`,
        offset: -16 * key.index,
      }
    : undefined
}
