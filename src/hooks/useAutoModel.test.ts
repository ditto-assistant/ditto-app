import { createRoot } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_MANUAL_MODEL, DEFAULT_MANUAL_REASONING } from "@/constants"
import {
  DEFAULT_CHUTES_TEE_MANUAL_MODEL,
  DEFAULT_TEE_MANUAL_MODEL,
} from "@/lib/tee"
import { useAutoModel } from "./useAutoModel"

const mocks = vi.hoisted(() => ({
  mainModel: "openai/gpt-6-luna" as string,
  teeOnly: false,
  enabledCatalogs: new Set<string>(["gm", "chutes"]),
  update: vi.fn(),
  scope: vi.fn(),
}))

vi.mock("@/hooks/useKeyStorage", () => ({
  useSavedKeys: () => () => [],
}))

vi.mock("@/lib/provider-catalogs", () => ({
  providerCatalogEnabled: (_keys: unknown, id: string) =>
    mocks.enabledCatalogs.has(id),
}))

vi.mock("@/hooks/useModelPreferences", () => ({
  useModelPreferences: (scope?: () => string | undefined) => {
    mocks.scope(scope)
    return {
      get preferences() {
        return {
          mainModel: mocks.mainModel,
          reasoningEffort: "minimal",
          teeOnly: mocks.teeOnly,
        }
      },
      updatePreferences: mocks.update,
    }
  },
}))

const withHook = <T>(read: (auto: ReturnType<typeof useAutoModel>) => T): T =>
  createRoot((dispose) => {
    const value = read(useAutoModel())
    dispose()
    return value
  })

beforeEach(() => {
  mocks.mainModel = "openai/gpt-6-luna"
  mocks.teeOnly = false
  mocks.enabledCatalogs = new Set(["gm", "chutes"])
  mocks.update.mockReset()
  mocks.scope.mockReset()
})

describe("useAutoModel", () => {
  it("forwards a dynamic graph scope for both reading and updating Auto preferences", () => {
    let graph = "company-graph-a"
    createRoot((dispose) => {
      const scope = () => graph
      const auto = useAutoModel(scope)
      expect(mocks.scope).toHaveBeenCalledWith(scope)
      graph = "company-graph-b"
      expect(mocks.scope.mock.calls[0][0]()).toBe("company-graph-b")
      auto.setLevel("balanced")
      expect(mocks.update).toHaveBeenCalledWith({
        mainModel: "ditto/auto-balanced",
        reasoningEffort: "",
      })
      dispose()
    })
  })
  it("projects known Auto-only access without rewriting a saved manual preference", () => {
    createRoot((dispose) => {
      const auto = useAutoModel(undefined, () => true)
      expect(auto.level()).toBe("balanced")
      expect(mocks.update).not.toHaveBeenCalled()
      auto.setLevel(undefined)
      expect(mocks.update).not.toHaveBeenCalled()
      auto.setLevel("quick")
      expect(mocks.update).toHaveBeenCalledExactlyOnceWith({
        mainModel: "ditto/auto",
        reasoningEffort: "",
      })
      dispose()
    })
  })
  it("reads the level from the stored model, preserving explicit quick and thorough choices", () => {
    expect(withHook((auto) => auto.level())).toBeUndefined()

    mocks.mainModel = "ditto/auto"
    expect(withHook((auto) => auto.level())).toBe("quick")

    mocks.mainModel = "ditto/auto-balanced"
    expect(withHook((auto) => auto.level())).toBe("balanced")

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

  it("returns to a manual model with its usual reasoning when turned off", () => {
    mocks.mainModel = "ditto/auto"

    withHook((auto) => auto.setLevel(undefined))

    expect(mocks.update).toHaveBeenCalledExactlyOnceWith({
      mainModel: DEFAULT_MANUAL_MODEL,
      reasoningEffort: DEFAULT_MANUAL_REASONING,
    })
  })

  it("returns to a default TEE manual model from an enabled TEE catalog when turned off in TEE-only mode", () => {
    mocks.mainModel = "ditto/auto"
    mocks.teeOnly = true

    withHook((auto) => auto.setLevel(undefined))

    expect(mocks.update).toHaveBeenCalledWith({
      mainModel: DEFAULT_TEE_MANUAL_MODEL,
      reasoningEffort: "",
    })

    mocks.update.mockReset()
    mocks.enabledCatalogs = new Set(["chutes"])

    withHook((auto) => auto.setLevel(undefined))

    expect(mocks.update).toHaveBeenCalledExactlyOnceWith({
      mainModel: DEFAULT_CHUTES_TEE_MANUAL_MODEL,
      reasoningEffort: "",
    })

    mocks.update.mockReset()
    mocks.enabledCatalogs = new Set()

    withHook((auto) => auto.setLevel(undefined))

    expect(mocks.update).not.toHaveBeenCalled()
  })
})
