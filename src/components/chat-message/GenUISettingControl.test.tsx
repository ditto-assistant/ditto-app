import { flush } from "solid-js"
import { fireEvent, render, waitFor } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import { GenUISettingControl, settingPatchFor } from "./GenUISettingControl"

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  setAppearance: vi.fn(),
  user: undefined as unknown,
  picker: vi.fn(),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({
    isPending: false,
    isLoading: false,
    isSuccess: true,
    isRefetchError: false,
    get data() {
      return mocks.user
    },
  }),
  useUserPreferences: () => ({ mutate: mocks.mutate }),
}))

vi.mock("@/components/appearance-provider", () => ({
  useAppearance: () => ({
    // `liveCurrent` in GenUISettingControl reads this for appearance-backed
    // keys — kept in step with each test's `control.current` so the initial
    // selection (and the Apply button's disabled state) matches the fixture.
    appearance: () => ({
      theme: "system",
      fontFamily: "system",
      fontSize: "medium",
      textSpacing: "normal",
      density: "comfortable",
      radius: "default",
    }),
    setAppearance: mocks.setAppearance,
  }),
}))

vi.mock("@/hooks/useVoices", () => ({
  useVoices: () => ({ isPending: false, isError: false, data: { voices: [] } }),
}))

vi.mock("@/components/model-preferences/ModelPicker", () => ({
  ModelPicker: (props: { value: string; savedValue?: string }) => {
    mocks.picker(props.value, props.savedValue)
    return null
  },
}))

describe("GenUISettingControl", () => {
  it("tells the picker which model is in use when the card doesn't", () => {
    mocks.user = {
      preferences: { preferredModels: { mainModel: "vendor/current" } },
    }
    render(() => (
      <GenUISettingControl
        control={{
          key: "main_model",
          label: "Model",
          current: "",
          options: [],
        }}
      />
    ))
    expect(mocks.picker).toHaveBeenLastCalledWith(
      "vendor/current",
      "vendor/current"
    )
    mocks.user = undefined
  })

  it("maps only registered values to typed preference patches", () => {
    expect(settingPatchFor("reasoning_effort", "auto")).toEqual({
      reasoningEffort: "",
    })
    expect(settingPatchFor("reasoning_effort", "high")).toEqual({
      reasoningEffort: "high",
    })
    expect(settingPatchFor("theme", "midnight")).toEqual({
      appearance: { theme: "midnight" },
    })
    expect(settingPatchFor("layout_density", "roomy")).toBeNull()
  })

  it("updates a non-appearance setting inline and morphs into a receipt", async () => {
    mocks.mutate.mockResolvedValue(undefined)
    const view = render(() => (
      <GenUISettingControl
        control={{
          key: "reasoning_effort",
          label: "Reasoning effort",
          current: "medium",
          options: [
            { value: "medium", label: "Medium", description: "" },
            { value: "high", label: "High", description: "" },
          ],
        }}
      />
    ))

    await fireEvent.click(view.getByRole("radio", { name: "High" }))
    flush()
    await fireEvent.click(view.getByRole("button", { name: "Apply" }))
    flush()

    expect(mocks.mutate).toHaveBeenCalledWith({ reasoningEffort: "high" })
    await waitFor(() =>
      expect(view.getByRole("status")).toHaveTextContent(
        "Reasoning effort updated"
      )
    )
  })

  it("uses the appearance owner without issuing a duplicate preference PATCH", async () => {
    mocks.mutate.mockClear()
    mocks.setAppearance.mockClear()
    const view = render(() => (
      <GenUISettingControl
        control={{
          key: "theme",
          label: "Theme",
          current: "system",
          options: [
            { value: "system", label: "System", description: "" },
            { value: "dark", label: "Dark", description: "" },
          ],
        }}
      />
    ))

    await fireEvent.click(view.getByRole("radio", { name: "Dark" }))
    flush()
    await fireEvent.click(view.getByRole("button", { name: "Apply" }))
    flush()

    expect(mocks.setAppearance).toHaveBeenCalledWith({ theme: "dark" })
    expect(mocks.mutate).not.toHaveBeenCalled()
    expect(view.getByRole("status")).toHaveTextContent("Theme updated")
  })
})
