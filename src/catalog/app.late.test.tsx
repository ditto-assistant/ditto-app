import { afterEach, expect, it, vi } from "vitest"
const mocks = vi.hoisted(() => ({ loaded: vi.fn(), render: vi.fn() }))
vi.mock("@/lib/firebase", () => ({}))
vi.mock("@/App", () => {
  mocks.loaded()
  return { default: () => null }
})
vi.mock("@solidjs/web", () => ({ render: mocks.render }))
afterEach(() => {
  vi.unstubAllEnvs()
  vi.clearAllMocks()
  document.body.replaceChildren()
  window.history.replaceState(null, "", "/")
})
it.each([undefined, "false", "true"])(
  "only loads the app for the explicit simulator value %s",
  async (value) => {
    vi.resetModules()
    vi.stubEnv("VITE_SIMULATOR", value)
    const root = document.createElement("div")
    root.id = "root"
    document.body.append(root)
    await import("./app")
    if (value === "true") {
      expect(mocks.loaded).toHaveBeenCalledOnce()
      expect(mocks.render).toHaveBeenCalledOnce()
    } else {
      expect(mocks.loaded).not.toHaveBeenCalled()
      expect(mocks.render).not.toHaveBeenCalled()
      expect(root.textContent).toBe("Catalog simulator required")
    }
  }
)
