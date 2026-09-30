import { describe, expect, it } from "vitest"
import {
  canLinkMemoryInGraph,
  findMemoryLinks,
  memoryComposerMentions,
  memoryMentionShareIds,
  parseMemoryShareLink,
  pasteMemoryLinks,
} from "@/lib/memoryLinks"

const ID = "Ab3xYz9K2m"

describe("parseMemoryShareLink", () => {
  it("accepts share links on production, the QA lane and previews", () => {
    for (const host of [
      "share.heyditto.ai",
      "staging-share.heyditto.ai",
      "pr-3138-share.heyditto.ai",
      "be-42-share.heyditto.ai",
    ]) {
      expect(parseMemoryShareLink(`https://${host}/s/${ID}`)).toBe(ID)
    }
    expect(parseMemoryShareLink(` https://share.heyditto.ai/s/${ID}/ `)).toBe(
      ID
    )
  })

  it("rejects look-alike hosts, other schemes, paths and malformed ids", () => {
    for (const href of [
      `https://share.heyditto.ai.evil.com/s/${ID}`,
      `https://evilshare.heyditto.ai/s/${ID}`,
      `http://share.heyditto.ai/s/${ID}`,
      `https://share.heyditto.ai/@user/${ID}`,
      `https://share.heyditto.ai/s/${ID}/extra`,
      "https://share.heyditto.ai/s/Ab3xYz9K2", // 9 chars
      "https://share.heyditto.ai/s/Ab3xYz9K2l", // "l" is not in the alphabet
      "https://app.heyditto.ai/s/Ab3xYz9K2m",
      "not a url",
    ]) {
      expect(parseMemoryShareLink(href)).toBeNull()
    }
  })
})

describe("findMemoryLinks", () => {
  it("finds share and ditto://memory links, excluding sentence punctuation", () => {
    const text = `Compare https://share.heyditto.ai/s/${ID}. with ditto://memory/pair-123, please`
    expect(findMemoryLinks(text)).toEqual([
      { kind: "share", shareId: ID, start: 8, end: 46 },
      { kind: "pair", pairId: "pair-123", start: 53, end: 76 },
    ])
  })

  it("ignores other links, including other ditto:// kinds", () => {
    expect(
      findMemoryLinks(
        "https://example.com/s/Ab3xYz9K2m ditto://artifact/main/x ditto://subject/y"
      )
    ).toEqual([])
  })
})

describe("memory tokens", () => {
  it("derives unique references from the text itself", () => {
    const text = `@memory:${ID} and @memory:${ID} and @memory:Zz9xYz9K2m, not @memory:${ID}x`
    expect(memoryMentionShareIds(text)).toEqual([ID, "Zz9xYz9K2m"])
    // Mid-word is not a reference: nothing is sent for it.
    expect(memoryMentionShareIds(`email@memory:${ID}`)).toEqual([])
    expect(memoryComposerMentions(`see @memory:${ID}`)).toEqual([
      {
        mention: { type: "memory", id: ID, token: `@memory:${ID}` },
        displayToken: `@memory:${ID}`,
      },
    ])
  })
})

describe("pasteMemoryLinks", () => {
  it("replaces a pasted link with its token and a trailing space", () => {
    const pasted = `https://share.heyditto.ai/s/${ID}`
    expect(
      pasteMemoryLinks({
        value: "see ",
        start: 4,
        end: 4,
        pasted,
        links: findMemoryLinks(pasted),
        shareIds: [ID],
      })
    ).toEqual({ message: `see @memory:${ID} `, caret: 23 })
  })

  it("keeps tokens word-separated from surrounding text", () => {
    const pasted = `x https://share.heyditto.ai/s/${ID}`
    const result = pasteMemoryLinks({
      value: "ab",
      start: 1,
      end: 1,
      pasted: pasted.slice(2),
      links: findMemoryLinks(pasted.slice(2)),
      shareIds: [ID],
    })
    expect(result.message).toBe(`a @memory:${ID} b`)
  })

  it("replaces the selection and keeps an unresolved link as text", () => {
    const pasted = `ditto://memory/pair-1 and https://share.heyditto.ai/s/${ID}`
    const result = pasteMemoryLinks({
      value: "before SELECTED after",
      start: 7,
      end: 15,
      pasted,
      links: findMemoryLinks(pasted),
      shareIds: [null, ID],
    })
    expect(result.message).toBe(
      `before ditto://memory/pair-1 and @memory:${ID} after`
    )
    expect(result.caret).toBe(
      `before ditto://memory/pair-1 and @memory:${ID}`.length
    )
  })
})

describe("canLinkMemoryInGraph", () => {
  it("allows only the viewer's personal main graph", () => {
    expect(canLinkMemoryInGraph(undefined, "u1")).toBe(true)
    expect(canLinkMemoryInGraph("", "u1")).toBe(true)
    expect(canLinkMemoryInGraph("user_memories_u1", "u1")).toBe(true)
    expect(canLinkMemoryInGraph("user_memories_u2", "u1")).toBe(false)
    expect(canLinkMemoryInGraph("app_team_u1", "u1")).toBe(false)
  })
})
