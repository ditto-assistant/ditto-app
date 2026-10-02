import { createRoot } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_PREFERENCES } from "@/constants"
import { useAutoModel } from "./useAutoModel"

const mocks = vi.hoisted(() => ({
  mainModel: "openai/gpt-6-luna" as string,
  update: vi.fn(),
}))

vi.mock("@/hooks/useModelPreferences", () => ({
  useModelPreferences: () => ({
    get preferences() {
      return { mainModel: mocks.mainModel, reasoningEffort: "minimal" }
    },
    updatePreferences: mocks.update,
  }),
}))

const withHook = <T>(read: (auto: ReturnType<typeof useAutoModel>) => T): T =>
  createRoot((dispose) => {
    const value = read(useAutoModel())
    dispose()
    return value
  })

beforeEach(() => {
  mocks.mainModel = "openai/gpt-6-luna"
  mocks.update.mockReset()
})

describe("useAutoModel", () => {
  it("reads the level from the stored model, and none for a picked model", () => {
    expect(withHook((auto) => auto.level())).toBeUndefined()

    mocks.mainModel = "ditto/auto-thorough"
    expect(withHook((auto) => auto.level())).toBe("thorough")
  })

  it("stores the level as the model and drops the old model's reasoning effort", () => {
    withHook((auto) => auto.setLevel("balanced"))

    // The effort was set for the model being left. Auto chooses its own.
    expect(mocks.update).toHaveBeenCalledExactlyOnceWith({
      mainModel: "ditto/auto-balanced",
      reasoningEffort: "",
    })
  })

  it("returns to the default model, at its default effort, when turned off", () => {
    mocks.mainModel = "ditto/auto"

    withHook((auto) => auto.setLevel(undefined))

    expect(mocks.update).toHaveBeenCalledExactlyOnceWith({
      mainModel: DEFAULT_PREFERENCES.mainModel,
      reasoningEffort: DEFAULT_PREFERENCES.reasoningEffort,
    })
  })
})
