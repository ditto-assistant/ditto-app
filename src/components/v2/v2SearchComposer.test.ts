import { describe, expect, it } from "vitest"
import {
  requestV2SearchAsk,
  requestV2SearchClear,
  requestV2SearchNavigation,
  setV2SearchActiveDescendant,
  v2SearchActiveDescendant,
  v2SearchAskRequest,
  v2SearchClearRequest,
  v2SearchNavigationRequest,
} from "./v2SearchComposer"

describe("v2SearchComposer bridge", () => {
  // The Search surface renders inside ChatFeed's Switch while the composer
  // lives in its chrome, so submit and reset both cross the tree as signals.
  it("carries the submitted text with the ask, not just a bump", () => {
    const before = v2SearchAskRequest().seq
    requestV2SearchAsk("world news")
    expect(v2SearchAskRequest().seq).toBe(before + 1)
    // The text has to ride along: the composer clears itself on submit, so a
    // surface that re-read the shared query signal afterwards raced that clear
    // and asked Ditto an empty question.
    expect(v2SearchAskRequest().text).toBe("world news")
  })

  it("bumps a distinct signal for a reset", () => {
    const askBefore = v2SearchAskRequest().seq
    const clearBefore = v2SearchClearRequest()
    requestV2SearchClear()
    expect(v2SearchClearRequest()).toBe(clearBefore + 1)
    // A reset must not read as a submit, or "New search" would fire a turn.
    expect(v2SearchAskRequest().seq).toBe(askBefore)
  })

  // The regression. "New search" only ever cleared the Search surface's copy of
  // the query; the composer kept its own text, so the next thing typed was
  // appended to it and searching "world news" then "food near me" asked Ditto
  // "world newsfood near me". Ditto answered the mash-up with another
  // clarifying card, which is what the looping felt like.
  it("gives the composer a reset signal to consume on New search", () => {
    const seen: number[] = []
    let last = v2SearchClearRequest()
    const drain = () => {
      const next = v2SearchClearRequest()
      if (next !== last) {
        seen.push(next)
        last = next
      }
    }
    requestV2SearchAsk("world news")
    drain()
    expect(seen).toHaveLength(0) // a submit alone must not clear

    requestV2SearchClear()
    drain()
    expect(seen).toHaveLength(1)
  })

  it("carries quick-navigation keyboard intent without firing an ask", () => {
    const askBefore = v2SearchAskRequest().seq
    const navigationBefore = v2SearchNavigationRequest().seq

    requestV2SearchNavigation("next")

    expect(v2SearchNavigationRequest()).toEqual({
      seq: navigationBefore + 1,
      action: "next",
    })
    expect(v2SearchAskRequest().seq).toBe(askBefore)
  })

  it("shares the selected result id for aria-activedescendant", () => {
    setV2SearchActiveDescendant("v2-search-result-thread-1")
    expect(v2SearchActiveDescendant()).toBe("v2-search-result-thread-1")

    setV2SearchActiveDescendant()
    expect(v2SearchActiveDescendant()).toBeUndefined()
  })
})
