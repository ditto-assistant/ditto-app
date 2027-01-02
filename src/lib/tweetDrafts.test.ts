/// <reference lib="dom" />
import { beforeEach, describe, expect, it } from "vitest"
import { forgetAccountStorage } from "./accountStorage"
import {
  readTweetDraft,
  settleUnownedTweetDrafts,
  writeTweetDraft,
} from "./tweetDrafts"

const UNOWNED = "ditto:tweet-draft:d-1"
const UNCERTAIN = UNOWNED + ":attempt-uncertain"

describe("tweet drafts", () => {
  beforeEach(() => {
    sessionStorage.clear()
    sessionStorage.setItem(UNOWNED, "written before")
    sessionStorage.setItem(UNCERTAIN, "true")
  })

  it("gives the only account its draft from before the upgrade", () => {
    settleUnownedTweetDrafts("a", ["a"])
    expect(readTweetDraft("a", "d-1")).toBe("written before")
    expect(sessionStorage.getItem(UNOWNED)).toBeNull()
    expect(sessionStorage.getItem(UNCERTAIN)).toBe("true")
  })

  it("never replaces a draft the account already has", () => {
    writeTweetDraft("a", "d-1", "newer")
    settleUnownedTweetDrafts("a", ["a"])
    expect(readTweetDraft("a", "d-1")).toBe("newer")
  })

  it("shows it to nobody when it could be another account's", () => {
    settleUnownedTweetDrafts("b", ["a", "b"])
    // Also not once the other one is gone, or after a reload.
    settleUnownedTweetDrafts("b", ["b"])
    expect(readTweetDraft("a", "d-1")).toBeUndefined()
    expect(readTweetDraft("b", "d-1")).toBeUndefined()
    forgetAccountStorage("c", "forget-stored")
    expect(sessionStorage.getItem(UNOWNED)).not.toBeNull()
    // As in another tab, which only hears about it.
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "ditto:account-forgotten",
        newValue: JSON.stringify(["a", "forget"]),
      })
    )
    expect(sessionStorage.getItem(UNOWNED)).toBeNull()
    expect(sessionStorage.getItem(UNCERTAIN)).toBe("true")
  })

  it("does not hand it to whoever signs in after a signed-out start", () => {
    settleUnownedTweetDrafts("", [])
    settleUnownedTweetDrafts("b", ["b"])
    expect(readTweetDraft("b", "d-1")).toBeUndefined()
  })

  it("stores nothing without an account", () => {
    const before = sessionStorage.length
    writeTweetDraft("", "d-2", "text")
    expect(sessionStorage.length).toBe(before)
    expect(readTweetDraft("", "d-2")).toBeUndefined()
  })
})
