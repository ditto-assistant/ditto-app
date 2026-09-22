import { describe, expect, it } from "vitest"
import {
  allowedHostsLabel,
  hasUnsetHostAllowlist,
  hostAllowlistMode,
  resolveHostAllowlist,
  secretsRefusal,
} from "./hostAllowlist"

/**
 * These mirror pkg/services/secrets/validate.go, so the form can answer a bad
 * host as it is typed instead of a round trip later. The server still decides;
 * `secretsRefusal` below is how its answer gets back to the right field.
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

  it("refuses a pasted URL that carries credentials", () => {
    // Userinfo has to go before the port split. "admin:pass@host" otherwise
    // reads as the host "admin" on the port "pass@host", and what gets stored
    // is a piece of the username — a destination nobody named.
    const result = resolveHostAllowlist(
      "named",
      "https://admin:hunter2@api.example.com/v1"
    )
    expect(result).toMatchObject({ ok: false, issue: { code: "invalid" } })
    expect(result).not.toMatchObject({ ok: true, hosts: ["admin"] })
  })

  it("does not echo a password back out of a refused entry", () => {
    // The refusal is rendered into the DOM, so the entry it quotes must not be
    // the one the user pasted a token into. The server sanitises for the same
    // reason before it puts an entry in a response body or a log.
    const result = resolveHostAllowlist(
      "named",
      "https://admin:hunter2@api.example.com/v1"
    )
    if (result.ok) throw new Error("expected a refusal")
    const issue = result.issue
    if (issue.code !== "invalid") throw new Error("expected an invalid host")
    expect(issue.host).not.toContain("hunter2")
    expect(issue.host).not.toContain("admin")
    expect(issue.host).toContain("api.example.com")
  })

  it("refuses a bare username on a host rather than storing it", () => {
    // No port to split here, so nothing catches this one later: "admin@host"
    // would sail through as a hostname with an "@" in it.
    expect(
      resolveHostAllowlist("named", "admin@api.example.com")
    ).toMatchObject({ ok: false, issue: { code: "invalid" } })
  })

  it("caps how much of an overlong entry a refusal repeats back", () => {
    const result = resolveHostAllowlist("named", `${"a".repeat(400)}.*.com`)
    if (result.ok) throw new Error("expected a refusal")
    const issue = result.issue
    if (issue.code !== "invalid") throw new Error("expected an invalid host")
    expect(issue.host.length).toBeLessThan(100)
  })
})

describe("secretsRefusal", () => {
  /**
   * The server's 400 names the rule it refused on. These codes are frozen
   * strings server-side, so this table is the contract between the two.
   */
  it("answers a control-level refusal with the form's own wording", () => {
    // Both of these point at the "Any destination" picker, which the server has
    // no name for, so the mirror's issue carries the copy.
    expect(secretsRefusal("allowed_hosts_required")).toEqual({
      field: "hosts",
      issue: { code: "empty" },
    })
    expect(secretsRefusal("wildcard_mixed_with_named_hosts")).toEqual({
      field: "hosts",
      issue: { code: "wildcard_entry" },
    })
  })

  it("leaves an entry-level refusal to the server's sentence", () => {
    // The code does not carry WHICH destination was the problem, so there is no
    // issue to render from and the caller falls through to the message.
    expect(secretsRefusal("invalid_host")).toEqual({ field: "hosts" })
    expect(secretsRefusal("wildcard_over_public_suffix")).toEqual({
      field: "hosts",
    })
  })

  it("routes an unknown surface to the surfaces field", () => {
    expect(secretsRefusal("unknown_allowed_surface")).toEqual({
      field: "surfaces",
    })
  })

  it("places nothing for a code it does not know", () => {
    // An older client against a backend that has learned a new rule. The form
    // shows its generic sentence rather than an empty field error.
    expect(secretsRefusal("a_rule_invented_after_this_shipped")).toBeUndefined()
    expect(secretsRefusal("")).toBeUndefined()
    expect(secretsRefusal(undefined)).toBeUndefined()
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
