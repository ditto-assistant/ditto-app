import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { forgetAccountStorage } from "./accountStorage"
import {
  clearAllGenUIDrafts,
  clearGenUIDraft,
  genUIDraftFor,
  isEmptyGenUIDraft,
  saveGenUIDraft,
  setGenUIDraftAccount,
  settleUnownedGenUIDrafts,
} from "./genUIDrafts"

const KEY = "ditto:gen-ui-drafts:v2"
const UNOWNED = "ditto:gen-ui-drafts:v1"

beforeEach(() => setGenUIDraftAccount("a"))
afterEach(() => {
  clearAllGenUIDrafts()
  setGenUIDraftAccount("")
})

describe("gen UI drafts", () => {
  it("keeps what was typed under the card's id", () => {
    saveGenUIDraft("ui_1", { fields: { budget: ["450000"] } })
    saveGenUIDraft("ui_1", { reply: "half typed" })

    flush()
    expect(genUIDraftFor("ui_1")).toMatchObject({
      fields: { budget: ["450000"] },
      reply: "half typed",
    })
    expect(genUIDraftFor("ui_other")).toBeUndefined()
  })

  it("survives a reload of the module in the same tab", () => {
    saveGenUIDraft("ui_reload", { fields: { city: ["fort-collins"] } })

    // The signal is module state; sessionStorage is what actually crosses a
    // reload, so read it the way a fresh module instance would.
    flush()
    const raw = sessionStorage.getItem(KEY)
    expect(raw).toBeTruthy()
    expect(JSON.parse(raw ?? "{}")).toMatchObject({
      a: { ui_reload: { fields: { city: ["fort-collins"] } } },
    })
  })

  it("treats a cleared field as an edit, not as an absent draft", () => {
    // The card seeds this field from `input.value`; if emptying it dropped
    // the draft entirely, the seed would reappear on the next open.
    saveGenUIDraft("ui_cleared", { fields: { name: [] } })

    flush()
    expect(genUIDraftFor("ui_cleared")?.fields).toEqual({ name: [] })
    expect(isEmptyGenUIDraft({ fields: { name: [] }, updatedAt: 1 })).toBe(
      false
    )
  })

  it("drops a draft that records no edit at all", () => {
    saveGenUIDraft("ui_nothing", {})

    flush()
    expect(genUIDraftFor("ui_nothing")).toBeUndefined()
    expect(isEmptyGenUIDraft({ updatedAt: 1 })).toBe(true)
  })

  it("merges patches rather than replacing the record", () => {
    saveGenUIDraft("ui_merge", { fields: { a: ["1"] } })
    saveGenUIDraft("ui_merge", { picked: ["item-2"] })

    flush()
    expect(genUIDraftFor("ui_merge")).toMatchObject({
      fields: { a: ["1"] },
      picked: ["item-2"],
    })
  })

  it("forgets a card once its answer has been sent", () => {
    saveGenUIDraft("ui_sent", { fields: { a: ["1"] } })
    clearGenUIDraft("ui_sent")

    flush()
    expect(genUIDraftFor("ui_sent")).toBeUndefined()
    expect(sessionStorage.getItem(KEY)).toBeNull()
  })

  it("ignores unreadable stored values instead of throwing", () => {
    sessionStorage.setItem(KEY, "{not json")
    expect(() => genUIDraftFor("ui_1")).not.toThrow()

    saveGenUIDraft("ui_after", { reply: "still works" })
    flush()
    expect(genUIDraftFor("ui_after")?.reply).toBe("still works")
  })
})

describe("gen UI drafts of several accounts", () => {
  const replyOf = (uid: string, uiId = "shared") => {
    setGenUIDraftAccount(uid)
    flush()
    return genUIDraftFor(uiId)?.reply
  }
  const write = (uid: string, reply: string, uiId = "shared") => {
    setGenUIDraftAccount(uid)
    saveGenUIDraft(uiId, { reply })
  }

  it("keeps each account's draft of the same card apart, and through a switch", () => {
    write("a", "from a")
    expect(replyOf("a2")).toBeUndefined()
    write("a2", "from a2")
    expect(replyOf("a")).toBe("from a")
    expect(replyOf("a2")).toBe("from a2")

    // A's answer was sent while A2 was already on screen.
    clearGenUIDraft("shared", "a")
    expect(replyOf("a")).toBeUndefined()
    expect(replyOf("a2")).toBe("from a2")
  })

  it.each([
    ["forget", undefined],
    ["forget-stored", undefined],
    ["keep", "from a"],
  ] as const)("when an account leaves with %s", (unsavedWork, left) => {
    write("a", "from a")
    write("a2", "from a2")
    forgetAccountStorage("a", unsavedWork)
    expect(replyOf("a")).toBe(left)
    expect(replyOf("a2")).toBe("from a2")
    expect(sessionStorage.getItem(KEY)?.includes('"from a"') ?? false).toBe(
      left !== undefined
    )
  })

  it("does not store what is typed with nobody signed in", () => {
    write("", "anyone's")
    expect(replyOf("")).toBe("anyone's")
    expect(sessionStorage.getItem(KEY)).toBeNull()
    expect(replyOf("a")).toBeUndefined()
  })

  const unowned = (...uiIds: string[]) =>
    sessionStorage.setItem(
      UNOWNED,
      JSON.stringify(
        Object.fromEntries(
          uiIds.map((id) => [id, { reply: "old", updatedAt: Date.now() }])
        )
      )
    )

  it("gives the only account its drafts from before, without replacing any", () => {
    unowned("shared", "other", "tool-approval:gone:1")
    write("a", "newer")
    settleUnownedGenUIDrafts("a", ["a"])
    expect(replyOf("a")).toBe("newer")
    expect(replyOf("a", "other")).toBe("old")
    // It says it is from an account that is no longer here.
    expect(replyOf("a", "tool-approval:gone:1")).toBeUndefined()
    expect(sessionStorage.getItem(UNOWNED)).toBeNull()
  })

  it("keeps the old copy when the new one can't be stored", () => {
    unowned("other")
    const set = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new Error("full")
      })
    settleUnownedGenUIDrafts("a", ["a"])
    set.mockRestore()
    expect(sessionStorage.getItem(UNOWNED)).toContain("old")
    clearAllGenUIDrafts()
  })

  it("with more accounts, gives back only those that name theirs", () => {
    unowned("shared", "tool-approval:a:1", "away-reply:a2:x")
    settleUnownedGenUIDrafts("a", ["a", "a2"])
    for (const uid of ["a", "a2"]) expect(replyOf(uid)).toBeUndefined()
    expect(replyOf("a", "tool-approval:a:1")).toBe("old")
    expect(replyOf("a2", "tool-approval:a:1")).toBeUndefined()
    expect(replyOf("a2", "away-reply:a2:x")).toBe("old")
    expect(sessionStorage.getItem(UNOWNED)).toBeNull()
  })
})
