import { describe, expect, it } from "vitest"
import { checkSettingsTabWiring } from "./check-settings-tabs"

describe("Settings tab wiring", () => {
  it("keeps every Settings tab wired through navigation, normalization, rendering, and capability prose", () => {
    expect(checkSettingsTabWiring()).toEqual([])
  })
})
