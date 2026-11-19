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
  Object.defineProperty(element, "complete", {
    value: complete,
    writable: true,
    configurable: true,
  })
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

  it("gives a recorded failure one retry even if that retry fails too", () => {
    vi.useFakeTimers()
    trackFailedImages()
    const broken = image("/a.png", true)
    fail(broken.element)
    // The retry restarts the load; jsdom keeps `complete` as defined, so make
    // it look in flight the way a browser would.
    Object.defineProperty(broken.element, "complete", { value: false })
    expect(broken.element.complete).toBe(false)
    expect(retryBrokenImages()).toBe(1)
    fail(broken.element)
    expect(broken.writes).toEqual(["src=/a.png"])
  })

  it("forgets the late retry once the image loads", () => {
    trackFailedImages()
    const pending = image("/p.png", false)
    retryBrokenImages()
    pending.element.dispatchEvent(new Event("load"))
    fail(pending.element)
    expect(pending.writes).toEqual([])
  })

  it("arms one late retry per image across repeated takeovers", () => {
    trackFailedImages()
    const loading = image("/l.png", false)
    retryBrokenImages()
    retryBrokenImages()
    fail(loading.element)
    expect(loading.writes).toEqual(["src=/l.png"])
  })

  it("keeps a failure recorded while its image has no src", () => {
    trackFailedImages()
    const swapping = image("/s.png", true)
    fail(swapping.element)
    swapping.element.removeAttribute("src")
    expect(retryBrokenImages()).toBe(0)
    swapping.element.setAttribute("src", "/s2.png")
    swapping.writes.length = 0
    expect(retryBrokenImages()).toBe(1)
    expect(swapping.writes).toEqual(["src=/s2.png"])
  })

  it("skips images that left the page", () => {
    trackFailedImages()
    const gone = image("/gone.png", true)
    fail(gone.element)
    gone.element.remove()
    expect(retryBrokenImages()).toBe(0)
  })
})
