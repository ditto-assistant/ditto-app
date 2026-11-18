import { afterEach, describe, expect, it, vi } from "vitest"
import {
  resetFailedImagesForTest,
  retryBrokenImages,
  trackFailedImages,
} from "./retryBrokenImages"

/** An <img> whose `src` writes are recorded; `complete` is set by the test. */
const image = (src: string, complete: boolean) => {
  const element = document.createElement("img")
  element.setAttribute("src", src)
  Object.defineProperty(element, "complete", { value: complete })
  const writes: string[] = []
  const setAttribute = element.setAttribute.bind(element)
  element.setAttribute = (name: string, value: string) => {
    writes.push(`${name}=${value}`)
    setAttribute(name, value)
  }
  document.body.append(element)
  return { element, writes }
}

const fail = (element: HTMLImageElement) =>
  element.dispatchEvent(new Event("error"))

describe("retryBrokenImages", () => {
  afterEach(() => {
    document.body.replaceChildren()
    resetFailedImagesForTest()
    vi.useRealTimers()
  })

  it("retries only images whose load actually failed, once", () => {
    trackFailedImages()
    const broken = image("/a.png", true)
    const svg = image("/icon.svg", true) // loaded; naturalWidth may be 0
    const recovered = image("/c.png", true)
    fail(broken.element)
    fail(recovered.element)
    recovered.element.dispatchEvent(new Event("load"))

    expect(retryBrokenImages()).toBe(1)
    expect(broken.writes).toEqual(["src=/a.png"])
    expect(svg.writes).toEqual([])
    expect(recovered.writes).toEqual([])
    // A second takeover does not re-request what already got its retry.
    expect(retryBrokenImages()).toBe(0)
    expect(broken.writes).toEqual(["src=/a.png"])
  })

  it("retries an image whose abort reaches the page after the takeover", () => {
    vi.useFakeTimers()
    trackFailedImages()
    const late = image("/late.png", false)
    const tooLate = image("/too-late.png", false)

    expect(retryBrokenImages()).toBe(0)
    fail(late.element)
    expect(late.writes).toEqual(["src=/late.png"])

    vi.advanceTimersByTime(5001)
    fail(tooLate.element)
    expect(tooLate.writes).toEqual([])
  })

  it("skips images that left the page", () => {
    trackFailedImages()
    const gone = image("/gone.png", true)
    fail(gone.element)
    gone.element.remove()
    expect(retryBrokenImages()).toBe(0)
  })
})
