import { describe, expect, it } from "vitest"
import {
  parseUIAction,
  parseUIActionOutput,
  settingsAppForUIActionTarget,
  settingsTabForUIActionTarget,
} from "./uiAction"

describe("uiAction", () => {
  it("parses a validated settings action", () => {
    const action = parseUIAction({
      kind: "ui_action",
      title: "Review theme",
      description: "Open the interface preferences.",
      action: { type: "open_setting", target: "preferences.theme" },
    })

    expect(action).not.toBeNull()
  })

  it("rejects action payloads outside the frontend contract", () => {
    expect(
      parseUIAction({
        kind: "ui_action",
        action: { type: "connect_provider", target: "gmail" },
      })
    ).toBeNull()
  })

  it("parses wrapped and double-encoded actions from tool transports", () => {
    const encoded = JSON.stringify(
      JSON.stringify({
        kind: "ui_action",
        title: "Continue",
        description: "",
        action: { type: "open_setting", target: "preferences.theme" },
      })
    )

    expect(parseUIActionOutput({ result: { output: encoded } })).toMatchObject({
      kind: "ui_action",
      action: { type: "open_setting", target: "preferences.theme" },
    })
  })

  it("maps settings targets without performing the setting change", () => {
    expect(settingsTabForUIActionTarget("preferences.theme")).toBe(
      "preferences"
    )
    expect(settingsTabForUIActionTarget("memory.controls")).toBe("groups")
    expect(settingsTabForUIActionTarget("secrets.add")).toBe("secrets")
    expect(settingsTabForUIActionTarget("secrets.discord")).toBe("secrets")
    expect(settingsTabForUIActionTarget("secrets.manage")).toBe("secrets")
    expect(settingsTabForUIActionTarget("unknown.target")).toBeNull()
  })
  it("opens the Discord own-bot setup, not just the Apps tab", () => {
    expect(settingsTabForUIActionTarget("apps.discord-bot")).toBe("apps")
    expect(settingsAppForUIActionTarget("apps.discord-bot")).toEqual({
      appId: "discord",
      section: "own-bot",
    })
    expect(settingsTabForUIActionTarget("apps.bittensor-discord")).toBe("apps")
    expect(settingsAppForUIActionTarget("apps.bittensor-discord")).toEqual({
      appId: "__bittensor_discord",
    })
    expect(settingsAppForUIActionTarget("apps.github")).toBeNull()
  })
})
