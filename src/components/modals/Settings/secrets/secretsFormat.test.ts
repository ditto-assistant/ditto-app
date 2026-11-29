import { describe, expect, it } from "vitest"
import {
  isNotableOutcome,
  outcomeLabel,
  outcomeVariant,
  parseList,
  relativeExpiry,
  scopeLabel,
  secretNameLabel,
  surfaceLabelOrVault,
} from "./secretsFormat"

const t = (key: string, params?: Record<string, string | number>) =>
  params
    ? key.replace(/\{\{(\w+)\}\}/g, (m, n: string) =>
        n in params ? String(params[n]) : m
      )
    : key

describe("parseList", () => {
  it("splits on commas and newlines and trims", () => {
    expect(parseList("api.stripe.com, *.example.com\n foo.dev ")).toEqual([
      "api.stripe.com",
      "*.example.com",
      "foo.dev",
    ])
  })

  it("drops empty entries so a trailing comma does not store a blank host", () => {
    // A blank entry would round-trip to the server as an empty allowlist item,
    // which NormalizeHost rejects and the user cannot see in the input.
    expect(parseList("a.com, ,\n")).toEqual(["a.com"])
  })

  it("returns nothing for an empty field, which means unrestricted", () => {
    expect(parseList("   ")).toEqual([])
  })
})

describe("relativeExpiry", () => {
  const now = Date.UTC(2026, 0, 1, 12, 0, 0)

  it("reports minutes under an hour", () => {
    expect(
      relativeExpiry(new Date(now + 30 * 60_000).toISOString(), t, now)
    ).toBe("in 30 min")
  })

  it("reports hours up to two days", () => {
    expect(
      relativeExpiry(new Date(now + 5 * 3600_000).toISOString(), t, now)
    ).toBe("in 5 h")
  })

  it("reports days beyond that, for the 30-day workflow grants", () => {
    expect(
      relativeExpiry(new Date(now + 10 * 86400_000).toISOString(), t, now)
    ).toBe("in 10 d")
  })

  it("says expired rather than a negative duration", () => {
    // A lapsed grant can still be on screen between refetches; showing
    // "in -4 h" would read as a rendering bug rather than an expired unlock.
    expect(
      relativeExpiry(new Date(now - 4 * 3600_000).toISOString(), t, now)
    ).toBe("expired")
  })

  it("returns empty for an unparseable timestamp instead of NaN", () => {
    expect(relativeExpiry("not-a-date", t, now)).toBe("")
  })
})

describe("access log emphasis", () => {
  const entry = (outcome: string) => ({
    at: "2026-01-01T00:00:00Z",
    secretName: "STRIPE_KEY",
    surface: "chat",
    outcome,
  })

  it("flags the outcomes that mean something went wrong", () => {
    // denied_host is the only visible trace of an attempted exfiltration, and
    // failed_unlock / failed_recovery the only trace of guessing. All must stand out.
    expect(isNotableOutcome(entry("denied_host"))).toBe(true)
    expect(isNotableOutcome(entry("failed_unlock"))).toBe(true)
    expect(isNotableOutcome(entry("failed_recovery"))).toBe(true)
    expect(isNotableOutcome(entry("denied_sealed"))).toBe(true)
  })

  it("does not flag ordinary use, a plain typo, or a recovery kit replacement", () => {
    expect(isNotableOutcome(entry("granted"))).toBe(false)
    expect(isNotableOutcome(entry("denied_not_found"))).toBe(false)
    expect(isNotableOutcome(entry("recovery_kit_reissued"))).toBe(false)
    expect(isNotableOutcome(entry("passphrase_recovered"))).toBe(false)
  })

  it("labels and colours vault recovery and reissue audit outcomes", () => {
    expect(outcomeLabel("recovery_kit_reissued")).toBe("Recovery kit replaced")
    expect(outcomeLabel("passphrase_recovered")).toBe("Passphrase recovered")
    expect(outcomeLabel("failed_recovery")).toBe("Failed recovery attempt")
    expect(outcomeVariant("failed_recovery")).toBe("destructive")
    expect(outcomeVariant("passphrase_recovered")).toBe("outline")
    expect(outcomeVariant("recovery_kit_reissued")).toBe("secondary")
  })

  it("colours a granted use as success and an exfiltration attempt as destructive", () => {
    expect(outcomeVariant("granted")).toBe("success")
    expect(outcomeVariant("denied_host")).toBe("destructive")
  })
})

describe("scopeLabel", () => {
  it("names the empty default scope so it is not a blank heading", () => {
    expect(scopeLabel("")).toBe("Default")
    expect(scopeLabel("acme")).toBe("acme")
  })
})

describe("vault-level audit rows", () => {
  it("names the sentinel instead of showing a secret called '*'", () => {
    // A failed unlock concerns no particular secret, so the backend logs "*"
    // for both name and surface. Rendered raw it reads as corruption.
    expect(secretNameLabel("*")).toBe("Your vault")
    expect(surfaceLabelOrVault("*")).toBe("Passphrase entry")
  })

  it("leaves real names and surfaces alone", () => {
    expect(secretNameLabel("STRIPE_KEY")).toBe("STRIPE_KEY")
    expect(surfaceLabelOrVault("code_mode")).toBe("Code Mode")
  })
})
