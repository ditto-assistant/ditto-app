import { createRoot } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_PREFERENCES } from "@/constants"
import { useAutoModel } from "./useAutoModel"

const mocks = vi.hoisted(() => ({
  flag: false,
  mainModel: "openai/gpt-6-luna" as string,
  update: vi.fn(),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => mocks.flag,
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
  mocks.flag = false
  mocks.mainModel = "openai/gpt-6-luna"
  mocks.update.mockReset()
})

describe("useAutoModel", () => {
  it("is offered by the flag, and always to someone already on Auto", () => {
    expect(withHook((auto) => auto.offered())).toBe(false)

    mocks.flag = true
    expect(withHook((auto) => auto.offered())).toBe(true)

    mocks.flag = false
    mocks.mainModel = "ditto/auto-thorough"
    expect(
      withHook((auto) => ({ offered: auto.offered(), level: auto.level() }))
    ).toEqual({ offered: true, level: "thorough" })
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
