import { describe, expect, it } from "vitest"
import {
  firstNameFromDisplayName,
  lastNameFromDisplayName,
} from "./displayName"

describe("provider display name splitting", () => {
  it("keeps every part of a name after the first", () => {
    expect(firstNameFromDisplayName("Ada Lovelace King")).toBe("Ada")
    // `split(" ")[1]` returned "Lovelace" here and dropped "King".
    expect(lastNameFromDisplayName("Ada Lovelace King")).toBe("Lovelace King")
  })

  it("handles a two-part name", () => {
    expect(firstNameFromDisplayName("Omar Barazanji")).toBe("Omar")
    expect(lastNameFromDisplayName("Omar Barazanji")).toBe("Barazanji")
  })

  it("leaves the last name empty for a single-word name", () => {
    expect(firstNameFromDisplayName("Prince")).toBe("Prince")
    expect(lastNameFromDisplayName("Prince")).toBe("")
  })

  it("tolerates padding and repeated separators", () => {
    expect(firstNameFromDisplayName("  Ada   Lovelace  ")).toBe("Ada")
    expect(lastNameFromDisplayName("  Ada   Lovelace  ")).toBe("Lovelace")
  })

  it("returns empty strings when the provider gave no name", () => {
    for (const value of [null, undefined, "", "   "]) {
      expect(firstNameFromDisplayName(value)).toBe("")
      expect(lastNameFromDisplayName(value)).toBe("")
    }
  })

  it("ignores synthetic short wallet display names", () => {
    for (const value of ["5Grw…utQY", "5GrwvaEF…oHGKutQY"]) {
      expect(firstNameFromDisplayName(value)).toBe("")
      expect(lastNameFromDisplayName(value)).toBe("")
    }
  })
})
