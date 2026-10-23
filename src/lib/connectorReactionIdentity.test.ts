import { expect, it } from "vitest"
import {
  connectorReactionCanAdd,
  groupMeReactionSprite,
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
  expect(groupMeReactionSprite(reaction("groupme:emoji:2:52"))).toBeUndefined()
  expect(connectorReactionCanAdd(reaction("opaque-id"))).toBe(false)
  expect(connectorReactionCanAdd(reaction("groupme:emoji:2:52"))).toBe(true)
})
