import { afterEach, expect, it, vi } from "vitest"
import { prepareTool } from "./prepareTool"

const mocks = vi.hoisted(() => ({
  desktop: false,
  code: vi.fn(async () => {}),
  temporary: vi.fn(async () => {}),
  memories: vi.fn(async () => {}),
}))
vi.mock("@/lib/platform", () => ({ isDesktopApp: () => mocks.desktop }))
vi.mock("./lazyTools", () => ({
  CodeSurface: { preload: mocks.code },
  TemporaryChatSurface: { preload: mocks.temporary },
  MemoriesSurface: { preload: mocks.memories },
}))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  mocks.desktop = false
})
it("does not speculate on constrained web connections", () => {
  for (const connection of [{ saveData: true }, { effectiveType: "slow-2g" }]) {
    vi.stubGlobal("navigator", { connection })
    prepareTool("temporary")
    expect(mocks.temporary).not.toHaveBeenCalled()
  }
  mocks.desktop = true
  prepareTool("temporary")
  expect(mocks.temporary).toHaveBeenCalledOnce()
})
it("only warms the requested module and tolerates a rejected import", async () => {
  mocks.memories.mockRejectedValueOnce(new Error("offline"))
  prepareTool("memories")
  await Promise.resolve()
  prepareTool("memories")
  expect(mocks.memories).toHaveBeenCalledTimes(2)
  expect(mocks.code).not.toHaveBeenCalled()
  expect(mocks.temporary).not.toHaveBeenCalled()
})
