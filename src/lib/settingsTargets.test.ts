import { describe, expect, it } from "vitest"
import {
  getSettingsFocusTargetForPreferencesPatch,
  getSettingsFocusTargetLabel,
  getSettingsTabForFocusTarget,
} from "./settingsTargets"

describe("settings focus targets", () => {
  it("maps focus targets to their settings tab", () => {
    expect(getSettingsTabForFocusTarget("preferences.accent")).toBe(
      "preferences"
    )
    expect(getSettingsTabForFocusTarget("apps.github")).toBe("apps")
    expect(getSettingsTabForFocusTarget("models.main")).toBe("models")
  })

  it("maps preference patches to specific settings sections", () => {
    expect(
      getSettingsFocusTargetForPreferencesPatch({
        appearance: { accent: { hue: 300 } },
      })
    ).toBe("preferences.accent")

    expect(
      getSettingsFocusTargetForPreferencesPatch({
        tools: { githubTools: true },
      })
    ).toBe("apps.github")

    expect(
      getSettingsFocusTargetForPreferencesPatch({
        preferredModels: { mainModel: "openai/gpt-5" },
      })
    ).toBe("models.main")
  })

  it("labels targets for chat actions", () => {
    expect(getSettingsFocusTargetLabel("apps.github")).toBe("GitHub")
    expect(getSettingsFocusTargetLabel("preferences.accent")).toBe(
      "Accent color"
    )
  })
})
