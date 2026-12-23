import { flush } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import {
  clearAllGenUIDrafts,
  clearGenUIDraft,
  genUIDraftFor,
  isEmptyGenUIDraft,
  saveGenUIDraft,
} from "./genUIDrafts"

afterEach(() => {
  clearAllGenUIDrafts()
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
    const raw = sessionStorage.getItem("ditto:gen-ui-drafts:v1")
    expect(raw).toBeTruthy()
    expect(JSON.parse(raw ?? "{}")).toMatchObject({
      ui_reload: { fields: { city: ["fort-collins"] } },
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
    expect(sessionStorage.getItem("ditto:gen-ui-drafts:v1")).toBeNull()
  })

  it("ignores unreadable stored values instead of throwing", () => {
    sessionStorage.setItem("ditto:gen-ui-drafts:v1", "{not json")
    expect(() => genUIDraftFor("ui_1")).not.toThrow()

    saveGenUIDraft("ui_after", { reply: "still works" })
    flush()
    expect(genUIDraftFor("ui_after")?.reply).toBe("still works")
  })
})
