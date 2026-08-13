import { fireEvent, render, waitFor } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import { GenUISettingControl, settingPatchFor } from "./GenUISettingControl"

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  setAppearance: vi.fn(),
}))

vi.mock("@/hooks/useUser", () => ({
  useUserPreferences: () => ({ mutate: mocks.mutate }),
}))

vi.mock("@/components/appearance-provider", () => ({
  useAppearance: () => ({ setAppearance: mocks.setAppearance }),
}))

vi.mock("@/hooks/useVoices", () => ({
  useVoices: () => ({ isPending: false, isError: false, data: { voices: [] } }),
}))

vi.mock("@/components/model-preferences/ModelPicker", () => ({
  ModelPicker: () => null,
}))

describe("GenUISettingControl", () => {
  it("maps only registered values to typed preference patches", () => {
    expect(settingPatchFor("reasoning_effort", "high")).toEqual({
      reasoningEffort: "high",
    })
    expect(settingPatchFor("theme", "midnight")).toEqual({
      appearance: { theme: "midnight" },
    })
    expect(settingPatchFor("layout_density", "roomy")).toBeNull()
  })

  it("updates a non-appearance setting inline and morphs into a receipt", async () => {
    mocks.mutate.mockImplementation((_patch, options) => options.onSuccess())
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
    await fireEvent.click(view.getByRole("button", { name: "Apply" }))

    expect(mocks.mutate).toHaveBeenCalledWith(
      { reasoningEffort: "high" },
      expect.objectContaining({
        onSuccess: expect.any(Function),
        onError: expect.any(Function),
      })
    )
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
    await fireEvent.click(view.getByRole("button", { name: "Apply" }))

    expect(mocks.setAppearance).toHaveBeenCalledWith({ theme: "dark" })
    expect(mocks.mutate).not.toHaveBeenCalled()
    expect(view.getByRole("status")).toHaveTextContent("Theme updated")
  })
})
