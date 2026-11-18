import { describe, expect, it } from "vitest"
import { retryBrokenImages } from "./retryBrokenImages"

const image = (
  src: string | null,
  state: { complete: boolean; naturalWidth: number }
): HTMLImageElement => {
  const element = document.createElement("img")
  if (src !== null) element.setAttribute("src", src)
  Object.defineProperty(element, "complete", { value: state.complete })
  Object.defineProperty(element, "naturalWidth", { value: state.naturalWidth })
  return element
}

describe("retryBrokenImages", () => {
  it("re-requests only images whose load failed", () => {
    const root = document.createElement("div")
    const broken = image("/a.png", { complete: true, naturalWidth: 0 })
    const loaded = image("/b.png", { complete: true, naturalWidth: 32 })
    const lazy = image("/c.png", { complete: false, naturalWidth: 0 })
    const empty = image(null, { complete: true, naturalWidth: 0 })
    root.append(broken, loaded, lazy, empty)
    const writes: string[] = []
    for (const element of [broken, loaded, lazy, empty]) {
      const setAttribute = element.setAttribute.bind(element)
      element.setAttribute = (name: string, value: string) => {
        writes.push(`${element.getAttribute("src")}:${name}=${value}`)
        setAttribute(name, value)
      }
    }

    expect(retryBrokenImages(root)).toBe(1)
    expect(writes).toEqual(["/a.png:src=/a.png"])
  })
})
