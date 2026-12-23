import { expect, it } from "vitest"
import {
  connectorReactionCanAdd,
  discordReactionImageUrl,
  groupMeReactionSprite,
  parseDiscordReactionKey,
  parseGroupMeReactionKey,
} from "./connectorReactionIdentity"

it("admits only canonical bounded GroupMe typed keys", () => {
  for (const value of [
    "groupme:emoji:1:52",
    "groupme:emoji:1000000:4095",
    "groupme:emoji:0:0",
  ])
    expect(parseGroupMeReactionKey(value)).toBeDefined()
  for (const value of [
    "groupme:emoji:01:52",
    "groupme:emoji:1:-1",
    "groupme:emoji:1000001:0",
    "groupme:emoji:1:4096",
    "groupme:emoji:1:52\n",
    "https://example.com/emoji",
  ])
    expect(parseGroupMeReactionKey(value)).toBeUndefined()
})
it("uses only the verified fixed public sprite and bounded cells", () => {
  const reaction = (customEmojiId: string) => ({
    customEmojiId,
    emoji: "",
    count: 1,
    byMe: false,
  })
  expect(groupMeReactionSprite(reaction("groupme:emoji:1:52"))).toEqual({
    url: "https://powerups.s3.amazonaws.com/emoji/1/inline.xhdpi.40x40.png",
    offset: -832,
  })
  expect(groupMeReactionSprite(reaction("groupme:emoji:1:83"))?.offset).toBe(
    -1328
  )
  expect(groupMeReactionSprite(reaction("groupme:emoji:1:84"))).toBeUndefined()
  expect(groupMeReactionSprite(reaction("groupme:emoji:99:52"))).toBeUndefined()
  expect(connectorReactionCanAdd(reaction("opaque-id"))).toBe(false)
  expect(connectorReactionCanAdd(reaction("groupme:emoji:2:52"))).toBe(true)
})

it.each([
  [1, 84],
  [2, 85],
  [3, 101],
  [4, 37],
  [5, 34],
  [9, 45],
  [10, 42],
  [18, 47],
  [19, 29],
  [20, 45],
])(
  "renders only observed cells of public GroupMe pack %s (%s cells)",
  (pack, length) => {
    const sprite = (index: number) =>
      groupMeReactionSprite({ customEmojiId: `groupme:emoji:${pack}:${index}` })
    expect(sprite(0)).toEqual({
      url: `https://powerups.s3.amazonaws.com/emoji/${pack}/inline.xhdpi.40x40.png`,
      offset: -0,
    })
    expect(sprite(length - 1)?.offset).toBe(-16 * (length - 1))
    expect(sprite(length)).toBeUndefined()
    expect(sprite(-1)).toBeUndefined()
  }
)

it("parses and validates Discord custom emoji keys", () => {
  expect(
    parseDiscordReactionKey("discord:party_parrot:123456789012345678")
  ).toEqual({
    name: "party_parrot",
    id: "123456789012345678",
    animated: false,
  })
  expect(parseDiscordReactionKey("discord:a:wave:123456789012345678")).toEqual({
    name: "wave",
    id: "123456789012345678",
    animated: true,
  })
  expect(
    parseDiscordReactionKey("discord:../bad:123456789012345678")
  ).toBeUndefined()
  expect(parseDiscordReactionKey("discord:bad:notanumber")).toBeUndefined()

  expect(
    discordReactionImageUrl({
      customEmojiId: "discord:party:123456789012345678",
    })
  ).toBe("https://cdn.discordapp.com/emojis/123456789012345678.webp?size=48")
  expect(
    discordReactionImageUrl({
      customEmojiId: "discord:a:party:123456789012345678",
    })
  ).toBe("https://cdn.discordapp.com/emojis/123456789012345678.gif?size=48")
  expect(
    connectorReactionCanAdd({
      emoji: "",
      customEmojiId: "discord:party:123456789012345678",
      count: 1,
      byMe: false,
    })
  ).toBe(true)
})
