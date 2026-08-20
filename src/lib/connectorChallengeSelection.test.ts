import { describe, expect, test } from "bun:test"
import { nextConnectorChallengeSelection } from "./connectorChallengeSelection"

describe("nextConnectorChallengeSelection", () => {
  test("replaces the prior choice for a single-select challenge", () => {
    expect(
      nextConnectorChallengeSelection(new Set(["guild-a"]), "guild-b", false)
    ).toEqual(new Set(["guild-b"]))
  })

  test("toggles choices independently for a multi-select challenge", () => {
    const selected = nextConnectorChallengeSelection(
      new Set(["guild-a"]),
      "guild-b",
      true
    )
    expect(selected).toEqual(new Set(["guild-a", "guild-b"]))
    expect(nextConnectorChallengeSelection(selected, "guild-a", true)).toEqual(
      new Set(["guild-b"])
    )
  })
})
