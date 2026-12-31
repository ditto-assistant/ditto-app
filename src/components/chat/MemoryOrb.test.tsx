import { cleanup, render } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { MemoryOrb } from "./MemoryOrb"

const sheets: { close: ReturnType<typeof vi.fn> }[] = []
const open = () =>
  sheets.filter((sheet) => sheet.close.mock.calls.length === 0).length
/** The recall runs for about 3.4 s and then settles for a moment. */
const PLAY_MS = 4000
const LINGER_MS = 5000

const device = vi.hoisted(() => ({ calm: false }))
vi.mock("@/components/pixel3d/calm", () => ({ isCalm: () => device.calm }))

const orb = (root: Element) => root.querySelector(".ditto-memory-orb")!
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms)

beforeEach(() => {
  vi.useFakeTimers()
  sheets.length = 0
  vi.stubGlobal(
    "Image",
    class {
      onload = () => {}
      set src(_: string) {
        setTimeout(() => this.onload(), 1)
      }
    }
  )
  vi.stubGlobal("createImageBitmap", async () => {
    const sheet = { width: 1728, height: 1296, close: vi.fn() }
    sheets.push(sheet)
    return sheet
  })
})

afterEach(async () => {
  device.calm = false
  // Orbs left playing hold the sheet, which every test shares.
  cleanup()
  await wait(LINGER_MS)
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("MemoryOrb", () => {
  it("lets go of the sheet once a settled orb is drawn", async () => {
    const { container } = render(() => <MemoryOrb hold />)
    await wait(10)
    expect(sheets).toHaveLength(1)
    expect(orb(container)).toHaveClass("is-held")
    await wait(LINGER_MS)
    expect(open()).toBe(0)
    expect(orb(container)).toHaveClass("is-held")
  })

  it("goes to the end when the device runs short of time", async () => {
    const { container } = render(() => <MemoryOrb hold pulse />)
    await wait(500)
    expect(orb(container)).toHaveClass("is-lit")
    device.calm = true
    await wait(400)
    expect(orb(container)).toHaveClass("is-held")
    expect(orb(container)).not.toHaveClass("is-lit")
  })

  it("shares one sheet and keeps it while any orb still plays", async () => {
    const { container } = render(() => (
      <>
        <MemoryOrb hold />
        <MemoryOrb pulse />
      </>
    ))
    await wait(100)
    expect(sheets).toHaveLength(1)
    expect(container.querySelectorAll(".is-lit")).toHaveLength(1)
    await wait(PLAY_MS)
    expect(container.querySelectorAll(".is-lit")).toHaveLength(0)
    expect(open()).toBe(1)
    await wait(LINGER_MS)
    expect(open()).toBe(0)
  })

  it("fetches the sheet again for a later pulse", async () => {
    const [pulse, setPulse] = createSignal(1)
    const { container } = render(() => <MemoryOrb pulse={pulse()} />)
    await wait(100 + PLAY_MS + LINGER_MS)
    expect(open()).toBe(0)
    setPulse(2)
    flush()
    await wait(100)
    expect(sheets).toHaveLength(2)
    expect(orb(container)).toHaveClass("is-lit")
  })

  it("lets go of the sheet when an orb goes away mid-play", async () => {
    const { unmount } = render(() => <MemoryOrb pulse />)
    await wait(500)
    unmount()
    expect(open()).toBe(1)
    await wait(LINGER_MS)
    expect(open()).toBe(0)
  })
})
