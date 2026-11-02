import { afterEach, describe, expect, it } from "vitest"
import { ariaHideOutside } from "./ariaHideOutside"

describe("ariaHideOutside", () => {
  afterEach(() => document.body.replaceChildren())

  function fixture() {
    const root = document.createElement("div")
    const a = document.createElement("section")
    const b = document.createElement("section")
    const target = document.createElement("button")
    b.append(target)
    root.append(a, b)
    document.body.append(root)
    return { root, a, b, target }
  }

  it("hides siblings that do not contain a target and restores them", () => {
    const { root, a, b, target } = fixture()
    const release = ariaHideOutside([target], root)
    expect(a.getAttribute("aria-hidden")).toBe("true")
    expect(b.hasAttribute("aria-hidden")).toBe(false)
    release()
    expect(a.hasAttribute("aria-hidden")).toBe(false)
  })

  it("hides the root itself when there are no targets", () => {
    const { root } = fixture()
    const release = ariaHideOutside([], root)
    expect(root.getAttribute("aria-hidden")).toBe("true")
    release()
    expect(root.hasAttribute("aria-hidden")).toBe(false)
  })

  it("keeps an element hidden until every overlapping isolation releases", () => {
    const { root, a, target } = fixture()
    const first = ariaHideOutside([target], root)
    const second = ariaHideOutside([target], root)
    first()
    expect(a.getAttribute("aria-hidden")).toBe("true")
    second()
    expect(a.hasAttribute("aria-hidden")).toBe(false)
  })

  it("leaves an aria-hidden it did not write in place", () => {
    const { root, a, target } = fixture()
    a.setAttribute("aria-hidden", "true")
    ariaHideOutside([target], root)()
    expect(a.getAttribute("aria-hidden")).toBe("true")
  })

  it("hides children added while isolated", async () => {
    const { root, target } = fixture()
    const release = ariaHideOutside([target], root)
    const late = document.createElement("div")
    root.append(late)
    await Promise.resolve()
    expect(late.getAttribute("aria-hidden")).toBe("true")
    release()
    expect(late.hasAttribute("aria-hidden")).toBe(false)
  })
})
