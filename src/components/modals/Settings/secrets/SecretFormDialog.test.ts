import { describe, expect, it } from "vitest"
import { widensSecretAccess } from "./SecretFormDialog"

const unrestricted = {
  accessMode: "ask",
  allowedHosts: [],
  allowedSurfaces: [],
}

describe("widensSecretAccess", () => {
  it("treats adding restrictions to an unrestricted policy as narrowing", () => {
    expect(
      widensSecretAccess(unrestricted, {
        accessMode: "ask",
        allowedHosts: ["api.stripe.com"],
        allowedSurfaces: ["chat"],
      })
    ).toBe(false)
  })

  it("treats removing an existing restriction as widening", () => {
    expect(
      widensSecretAccess(
        {
          accessMode: "ask",
          allowedHosts: ["api.stripe.com"],
          allowedSurfaces: ["chat"],
        },
        unrestricted
      )
    ).toBe(true)
  })

  it("treats adding a destination outside an existing allowlist as widening", () => {
    expect(
      widensSecretAccess(
        {
          accessMode: "ask",
          allowedHosts: ["api.stripe.com"],
          allowedSurfaces: ["chat"],
        },
        {
          accessMode: "ask",
          allowedHosts: ["api.stripe.com", "api.example.com"],
          allowedSurfaces: ["chat"],
        }
      )
    ).toBe(true)
  })
})
