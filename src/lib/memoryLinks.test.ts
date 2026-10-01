import { describe, expect, it } from "vitest"
import { serializedContextMentionPattern } from "@/lib/contextMentionPresentation"
import {
  canLinkMemoryInGraph,
  findMemoryLinks,
  memoryComposerMentions,
  memoryMentionPattern,
  memoryMentionShareIds,
  memoryMentionTokenSource,
  parseMemoryShareLink,
  pasteMemoryLinks,
  revertPastedMemoryLink,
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
    ).toEqual({
      message: `see @memory:${ID} `,
      caret: 23,
      inserted: [{ text: `@memory:${ID} `, at: 4 }],
    })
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
    // What replaced the link, separators included, so it can be put back.
    expect(result.inserted).toEqual([{ text: ` @memory:${ID} `, at: 1 }])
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

describe("pasteMemoryLinks punctuation", () => {
  it.each([".", ",", "!", "?"])(
    "keeps a trailing %s attached to the token, which still parses",
    (mark) => {
      const pasted = `see https://share.heyditto.ai/s/${ID}${mark}`
      const result = pasteMemoryLinks({
        value: "",
        start: 0,
        end: 0,
        pasted,
        links: findMemoryLinks(pasted),
        shareIds: [ID],
      })
      // At the end of the composer typing continues after a space.
      expect(result.message).toBe(`see @memory:${ID}${mark} `)
      expect(memoryMentionShareIds(result.message)).toEqual([ID])
    }
  )

  it("takes the added space back out when the link is reverted", () => {
    const link = `https://share.heyditto.ai/s/${ID}`
    const pasted = `see ${link}.`
    const result = pasteMemoryLinks({
      value: "",
      start: 0,
      end: 0,
      pasted,
      links: findMemoryLinks(pasted),
      shareIds: [ID],
    })
    expect(result.message).toBe(`see @memory:${ID}. `)
    expect(
      revertPastedMemoryLink(
        result.message,
        result.inserted[0]!,
        `@memory:${ID}`,
        link
      )
    ).toBe(pasted)
  })

  it("adds no space after the punctuation when text follows the paste", () => {
    const pasted = `https://share.heyditto.ai/s/${ID}.`
    const result = pasteMemoryLinks({
      value: "see  then",
      start: 4,
      end: 4,
      pasted,
      links: findMemoryLinks(pasted),
      shareIds: [ID],
    })
    expect(result.message).toBe(`see @memory:${ID}. then`)
  })
})

describe("regex compatibility", () => {
  // WebViews before iOS 16.4 reject lookbehind; the app supports iOS 15, and
  // one unsupported pattern stops the module (and the composer) from loading.
  it("uses no lookbehind in the shared memory patterns", () => {
    for (const source of [
      memoryMentionPattern.source,
      memoryMentionTokenSource,
      serializedContextMentionPattern.source,
    ]) {
      expect(source).not.toMatch(/\(\?<[=!]/)
    }
  })

  it("still finds adjacent references and skips mid-word ones", () => {
    expect(
      memoryMentionShareIds(
        `@memory:${ID} @memory:Zz9xYz9K2m\n@memory:Qq9xYz9K2m`
      )
    ).toEqual([ID, "Zz9xYz9K2m", "Qq9xYz9K2m"])
    expect(memoryMentionShareIds(`(@memory:${ID})`)).toEqual([])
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

describe("revertPastedMemoryLink", () => {
  const token = `@memory:${ID}`
  const link = `https://share.heyditto.ai/s/${ID}`

  it("puts back the pasted occurrence, not an earlier identical one", () => {
    const text = `${token} and ${token} `
    expect(
      revertPastedMemoryLink(
        text,
        { text: `${token} `, at: 18 + 5 },
        token,
        link
      )
    ).toBe(`${token} and ${link}`)
  })

  it("follows the reference when the text before it was edited", () => {
    // Pasted at 4, then "Hello " was typed at the start.
    const text = `Hello see ${token} or ${token} `
    expect(
      revertPastedMemoryLink(text, { text: `${token} `, at: 4 }, token, link)
    ).toBe(`Hello see ${link}or ${token} `)
  })

  it("falls back to the bare token when its separators were edited", () => {
    expect(
      revertPastedMemoryLink(
        `x ${token}y`,
        { text: ` ${token} `, at: 1 },
        token,
        link
      )
    ).toBe(`x ${link}y`)
  })

  it("restores the pasted text literally, $ sequences included", () => {
    const original = "ditto://memory/a$&b$'c$$"
    expect(
      revertPastedMemoryLink(
        `${token} `,
        { text: `${token} `, at: 0 },
        token,
        original
      )
    ).toBe(original)
  })

  it("leaves the text alone once the reference is gone", () => {
    expect(
      revertPastedMemoryLink(
        "deleted",
        { text: `${token} `, at: 0 },
        token,
        link
      )
    ).toBe("deleted")
  })
})
