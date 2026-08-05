import { describe, expect, it } from "vitest"
import { v2DisplayName, v2Initials } from "./v2DisplayIdentity"

describe("v2 display identity", () => {
  it.each([
    [{ displayName: "  Alan Gothard " }, "Alan Gothard", "AG"],
    [{ firstName: "Alan", lastName: "Gothard" }, "Alan Gothard", "AG"],
    [{ username: "@omniaura" }, "omniaura", "O"],
    [{ email: "alan@example.com" }, "alan", "A"],
    [{}, "Ditto", "D"],
  ])("normalizes one identity policy", (identity, name, initials) => {
    expect(v2DisplayName(identity)).toBe(name)
    expect(v2Initials(identity)).toBe(initials)
  })

  it("caps initials at two characters and accepts a display string", () => {
    expect(v2Initials("Ada Byron Lovelace")).toBe("AB")
    expect(v2Initials("  ", "User")).toBe("US")
  })
})
