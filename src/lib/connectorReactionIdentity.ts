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

/** The verified public pack has 84 vertically stacked 40px cells. */
export function groupMeReactionSprite(
  reaction: Pick<ConnectorReaction, "customEmojiId">
) {
  const key = parseGroupMeReactionKey(reaction.customEmojiId)
  return key?.pack === 1 && key.index < 84
    ? {
        url: "https://powerups.s3.amazonaws.com/emoji/1/inline.xhdpi.40x40.png",
        offset: -16 * key.index,
      }
    : undefined
}
