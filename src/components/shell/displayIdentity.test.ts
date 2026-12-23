import { describe, expect, it } from "vitest"
import { identityDisplayName, identityInitials } from "./displayIdentity"

describe("v2 display identity", () => {
  it.each([
    [{ displayName: "  Alan Gothard " }, "Alan Gothard", "AG"],
    [{ firstName: "Alan", lastName: "Gothard" }, "Alan Gothard", "AG"],
    [{ username: "@omniaura" }, "omniaura", "O"],
    [{ email: "alan@example.com" }, "alan", "A"],
    [{}, "Ditto", "D"],
  ])("normalizes one identity policy", (identity, name, initials) => {
    expect(identityDisplayName(identity)).toBe(name)
    expect(identityInitials(identity)).toBe(initials)
  })

  it("caps initials at two characters and accepts a display string", () => {
    expect(identityInitials("Ada Byron Lovelace")).toBe("AB")
    expect(identityInitials("  ", "User")).toBe("US")
  })
})
