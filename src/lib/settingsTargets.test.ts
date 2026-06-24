import { describe, expect, it } from "vitest"
import {
  getSettingsFocusTargetForPreferencesPatch,
  getSettingsFocusTargetLabel,
  getSettingsTabForFocusTarget,
  type SettingsFocusTab,
  type SettingsFocusTarget,
} from "./settingsTargets"

describe("settings focus targets", () => {
  it("maps focus targets to their settings tab", () => {
    const cases: Array<[SettingsFocusTarget, SettingsFocusTab]> = [
      ["general.profile", "general"],
      ["preferences.accent", "preferences"],
      ["friends.requests", "friends"],
      ["graphs.sharing", "graphs"],
      ["usage.api-keys", "usage"],
      ["apps.github", "apps"],
      ["agents.accounts", "agents"],
      ["archived.agents", "archived"],
      ["models.main", "models"],
      ["voice.read-aloud", "voice"],
      ["ditto-code.instructions", "ditto-code"],
      ["memory.controls", "memory"],
      ["mcp.servers", "mcp"],
      ["developer.graph-transfers", "graphs"],
      ["developer.publish", "developer"],
      ["import.memory", "import"],
      ["passport.export", "passport"],
      ["dev.api-base", "dev"],
      ["about.release-notes", "about"],
      ["danger.delete-account", "danger"],
    ]

    for (const [target, tab] of cases) {
      expect(getSettingsTabForFocusTarget(target)).toBe(tab)
    }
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
    expect(getSettingsFocusTargetLabel("developer.api-keys")).toBe(
      "Developer API keys"
    )
    expect(getSettingsFocusTargetLabel("danger.delete-account")).toBe(
      "Delete account"
    )
  })
})
