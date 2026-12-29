import { cleanup, render } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"
import type { PixelWish } from "@/components/pixel3d/studio"

const picturePixel = vi.fn(
  (wish: PixelWish, dark: boolean): string | undefined =>
    `${wish.color} ${wish.seed} ${dark}`
)
const [ready, setReady] = createSignal(false)
vi.mock("@/components/pixel3d/pixelState", () => ({
  wantPixel3D: () => {},
  pixelIsFlat: () => false,
  pixelStudio: () => (ready() ? { picturePixel } : undefined),
}))

import { useLauncherFaces } from "./launcherFaces"

const agent = (id: string, color: string) =>
  ({
    id,
    kind: "chat",
    name: id,
    metadata: { avatar: { color, shape: "deer" } },
  }) as unknown as ChatAgent

let appearance: () => void = () => {}
const system = {
  matches: true,
  addEventListener: (_: string, listener: () => void) =>
    (appearance = listener),
  removeEventListener: () => {},
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal("matchMedia", () => system)
  system.matches = true
  picturePixel.mockClear()
  setReady(false)
  flush()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function mount(first: ChatAgent[]) {
  const [agents, setAgents] = createSignal(first)
  const { container } = render(() => {
    const faceOf = useLauncherFaces(agents)
    return <p>{JSON.stringify(agents().map(faceOf))}</p>
  })
  const settle = () => {
    flush()
    vi.runAllTimers()
    flush()
    return JSON.parse(container.textContent!) as string[]
  }
  return { setAgents, settle }
}

it("draws each agent's own Pixel once 3D is ready, and only once", () => {
  const list = [agent("a", "rose"), agent("b", "sky")]
  const { setAgents, settle } = mount(list)
  expect(settle()).toEqual(["", ""])

  setReady(true)
  const faces = settle()
  expect(faces[0]).toMatch(/^#EC78AE .* true$/)
  expect(faces[1]).toMatch(/^#5AA8F5 .* true$/)

  // A new message gives new agent objects with the same look.
  setAgents([agent("b", "sky"), agent("a", "rose")])
  expect(settle()).toEqual([faces[1], faces[0]])
  expect(picturePixel).toHaveBeenCalledTimes(2)
})

it("shows what was drawn when the list changes halfway", () => {
  setReady(true)
  const { setAgents, settle } = mount([agent("a", "rose"), agent("b", "sky")])
  flush()
  vi.advanceTimersToNextTimer()
  setAgents([agent("a", "rose")])
  expect(settle()[0]).toMatch(/^#EC78AE/)
})

it("draws again when the system changes between light and dark", () => {
  setReady(true)
  const { settle } = mount([agent("a", "rose")])
  expect(settle()[0]).toMatch(/true$/)
  system.matches = false
  appearance()
  expect(settle()[0]).toMatch(/false$/)
})
