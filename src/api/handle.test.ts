import { describe, expect, it } from "vitest"
import {
  HANDLE_MAX_LENGTH,
  HANDLE_MIN_LENGTH,
  handleFromInput,
  handlePattern,
  validateDittoHandle,
} from "./handle"

// The backend rule these mirror: usernameRegex `^[a-zA-Z0-9_]{3,20}$` in
// backend pkg/api/v4/username.go (DITTO-1766).
describe("Ditto handle rules", () => {
  it("caps a handle at the backend's 20 characters, not 21", () => {
    expect(HANDLE_MIN_LENGTH).toBe(3)
    expect(HANDLE_MAX_LENGTH).toBe(20)
    expect(validateDittoHandle("a".repeat(20))).toBe("")
    expect(handlePattern.test("a".repeat(20))).toBe(true)
    expect(validateDittoHandle("a".repeat(21))).toBe(
      "Use 20 characters or fewer."
    )
    expect(handlePattern.test("a".repeat(21))).toBe(false)
    expect(validateDittoHandle("a".repeat(40))).toBe(
      "Use 20 characters or fewer."
    )
  })

  it("says which part of the rule a handle breaks", () => {
    expect(validateDittoHandle("")).toBe("Choose a handle first")
    expect(validateDittoHandle("ab")).toBe("Use at least 3 characters.")
    expect(validateDittoHandle("a b")).toBe(
      "Use only letters, numbers, or underscores."
    )
    expect(validateDittoHandle("hi!@#")).toBe(
      "Use only letters, numbers, or underscores."
    )
    expect(validateDittoHandle("héllo")).toBe(
      "Use only letters, numbers, or underscores."
    )
    expect(validateDittoHandle("Some_User_42")).toBe("")
  })

  it("drops a typed leading @ so it does not count against the cap", () => {
    expect(handleFromInput("@someone")).toBe("someone")
    expect(handleFromInput("someone")).toBe("someone")
    expect(handleFromInput("some@one")).toBe("some@one")
  })
})
