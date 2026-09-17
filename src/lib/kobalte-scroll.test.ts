import { scrollIntoViewport } from "@kobalte/utils"
import { afterEach, describe, expect, it, vi } from "vitest"

describe("patched menu scroll traversal", () => {
  const originalOverflow = document.documentElement.style.overflow

  afterEach(() => {
    vi.restoreAllMocks()
    document.body.replaceChildren()
    document.documentElement.style.overflow = originalOverflow
  })

  function fixture(scrollableTarget = false) {
    document.documentElement.style.overflow = "hidden"
    const outer = document.createElement("div")
    const inner = document.createElement("div")
    const trigger = document.createElement("button")
    outer.id = "outer"
    inner.id = "inner"
    outer.style.overflow = inner.style.overflow = "auto"
    if (scrollableTarget) trigger.style.overflow = "auto"
    outer.append(inner)
    inner.append(trigger)
    document.body.append(outer)
    return { outer, inner, trigger }
  }

  function boundTraversal() {
    const original = window.getComputedStyle.bind(window)
    const visited: Element[] = []
    vi.spyOn(window, "getComputedStyle").mockImplementation((element) => {
      visited.push(element)
      // The unpatched library loops synchronously forever. Fail with evidence
      // instead of hanging the runner when a dependency update drops the patch.
      if (visited.length > 30)
        throw new Error("Scroll ancestry did not advance")
      return original(element)
    })
    return visited
  }

  it("advances through each scroll container under a locked document", () => {
    const { outer, inner, trigger } = fixture()
    const visited = boundTraversal()
    expect(() => scrollIntoViewport(trigger)).not.toThrow()
    expect(visited).toContain(inner)
    expect(visited).toContain(outer)
    expect(visited.filter((element) => element === inner)).toHaveLength(1)
    expect(visited.filter((element) => element === outer)).toHaveLength(1)
  })

  it("also advances when the target itself is scrollable", () => {
    const { outer, trigger } = fixture(true)
    const visited = boundTraversal()
    expect(() => scrollIntoViewport(trigger)).not.toThrow()
    expect(visited).toContain(outer)
    expect(visited.filter((element) => element === trigger)).toHaveLength(1)
  })

  it("stops at the locked root when there are no scrollable ancestors", () => {
    document.documentElement.style.overflow = "hidden"
    const trigger = document.createElement("button")
    document.body.append(trigger)
    const visited = boundTraversal()
    expect(() => scrollIntoViewport(trigger)).not.toThrow()
    expect(visited.length).toBeLessThan(10)
  })

  it("preserves native nearest scrolling for an unlocked document", () => {
    document.documentElement.style.overflow = "auto"
    const trigger = document.createElement("button")
    trigger.scrollIntoView = vi.fn()
    document.body.append(trigger)
    scrollIntoViewport(trigger)
    expect(trigger.scrollIntoView).toHaveBeenCalledExactlyOnceWith({
      block: "nearest",
    })
  })
})
