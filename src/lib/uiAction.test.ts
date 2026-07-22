import { describe, expect, it } from "vitest"
import {
  onboardingStepForUIAction,
  parseUIAction,
  settingsTabForUIActionTarget,
} from "./uiAction"

describe("uiAction", () => {
  it("parses a validated onboarding action and maps it to the V2 step", () => {
    const action = parseUIAction({
      kind: "ui_action",
      title: "Connect chats",
      description: "Review chat permissions.",
      action: { type: "show_onboarding_step", target: "connect-chats" },
    })

    expect(action).not.toBeNull()
    expect(onboardingStepForUIAction(action!)).toBe(4)
  })

  it("rejects action payloads outside the frontend contract", () => {
    expect(
      parseUIAction({
        kind: "ui_action",
        action: { type: "connect_provider", target: "gmail" },
      })
    ).toBeNull()
  })

  it("maps settings targets without performing the setting change", () => {
    expect(settingsTabForUIActionTarget("preferences.theme")).toBe(
      "preferences"
    )
    expect(settingsTabForUIActionTarget("unknown.target")).toBeNull()
  })
})
