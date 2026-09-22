import { describe, expect, it } from "vitest"
import {
  allowedHostsLabel,
  hasUnsetHostAllowlist,
  hostAllowlistMode,
  resolveHostAllowlist,
} from "./hostAllowlist"

/**
 * These mirror pkg/services/secrets/validate.go. They are here so the form can
 * explain a refusal, because the backend's 400 body says only "invalid secrets
 * request" and the user needs something to act on.
 */
describe("resolveHostAllowlist", () => {
  it("refuses a named list with nothing in it", () => {
    // The whole point of the backend change: a blank field is no longer an
    // answer, so the form has to stop here rather than send one.
    expect(resolveHostAllowlist("named", "  ")).toEqual({
      ok: false,
      issue: { code: "empty" },
    })
  })

  it("sends the wildcard when any destination is chosen", () => {
    expect(resolveHostAllowlist("any", "")).toEqual({
      ok: true,
      hosts: ["*"],
    })
  })

  it("ignores typed hosts once any destination is chosen", () => {
    // Otherwise a half-typed host could ride along into a secret that is about
    // to be allowed everywhere, and the stored row would contradict itself.
    expect(resolveHostAllowlist("any", "api.stripe.com")).toEqual({
      ok: true,
      hosts: ["*"],
    })
  })

  it("normalizes a pasted URL down to its hostname", () => {
    expect(
      resolveHostAllowlist("named", "https://API.Stripe.com:443/v1/charges")
    ).toEqual({ ok: true, hosts: ["api.stripe.com"] })
  })

  it("splits on commas, newlines and spaces, and de-duplicates", () => {
    expect(
      resolveHostAllowlist(
        "named",
        "b.example.com, a.example.com\nb.example.com"
      )
    ).toEqual({ ok: true, hosts: ["a.example.com", "b.example.com"] })
  })

  it("treats a leading dot and a trailing dot as the same host", () => {
    expect(
      resolveHostAllowlist("named", ".example.com, *.example.com.")
    ).toEqual({ ok: true, hosts: ["*.example.com"] })
  })

  it("refuses a wildcard anchored at a public suffix", () => {
    // *.com matches every site on the internet, which defeats the control
    // rather than widening it.
    expect(resolveHostAllowlist("named", "*.com")).toEqual({
      ok: false,
      issue: { code: "public_suffix", host: "*.com", suffix: "com" },
    })
  })

  it("refuses a wildcard over a multi-label public suffix", () => {
    expect(resolveHostAllowlist("named", "*.vercel.app")).toMatchObject({
      ok: false,
      issue: { code: "public_suffix" },
    })
  })

  it("allows a wildcard one label below a public suffix", () => {
    expect(resolveHostAllowlist("named", "*.acme.vercel.app")).toEqual({
      ok: true,
      hosts: ["*.acme.vercel.app"],
    })
  })

  it("sends the user to the picker when they type the wildcard themselves", () => {
    // Alone it would hide an unrestricted secret behind a control that reads as
    // a restriction; beside named hosts the server refuses it outright.
    expect(resolveHostAllowlist("named", "*")).toEqual({
      ok: false,
      issue: { code: "wildcard_entry" },
    })
    expect(resolveHostAllowlist("named", "*, api.stripe.com")).toEqual({
      ok: false,
      issue: { code: "wildcard_entry" },
    })
  })

  it("refuses an entry that is not a hostname", () => {
    expect(resolveHostAllowlist("named", "api.*.com")).toMatchObject({
      ok: false,
      issue: { code: "invalid", host: "api.*.com" },
    })
  })
})

describe("hostAllowlistMode", () => {
  it("opens a wildcard secret on the any-destination choice", () => {
    expect(hostAllowlistMode(["*"])).toBe("any")
  })

  it("opens a host-locked secret on the named list", () => {
    expect(hostAllowlistMode(["api.stripe.com"])).toBe("named")
  })
})

describe("hasUnsetHostAllowlist", () => {
  it("flags a secret written before the allowlist was required", () => {
    expect(hasUnsetHostAllowlist([])).toBe(true)
    // An explicit ["*"] is the same reach but a decision someone made, so it is
    // not the case the list prompts about.
    expect(hasUnsetHostAllowlist(["*"])).toBe(false)
  })
})

describe("allowedHostsLabel", () => {
  it("says any destination for both the unset and the explicit case", () => {
    expect(allowedHostsLabel([])).toBe("any destination")
    expect(allowedHostsLabel(["*"])).toBe("any destination")
  })

  it("lists named hosts", () => {
    expect(allowedHostsLabel(["api.stripe.com", "*.example.com"])).toBe(
      "api.stripe.com, *.example.com"
    )
  })
})
