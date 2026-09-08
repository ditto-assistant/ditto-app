import { describe, expect, it } from "vitest"
import defaultRoster from "../../scripts/preview-test-accounts.json"
import {
  accountScope,
  backendPreviewScope,
  decodeCommentState,
  deriveAccounts,
  derivePassword,
  isBackendPreviewScope,
  parseRoster,
  prScope,
  renderComment,
  resolveRoster,
  rosterFromPRBody,
} from "../../scripts/preview-test-accounts"

const secret = "unit-test-secret-that-is-long-enough"

describe("preview test account roster", () => {
  it("accepts the checked-in default roster", () => {
    const roster = parseRoster(defaultRoster)
    expect(roster.accounts.length).toBeGreaterThanOrEqual(5)
    const tiers = new Set(roster.accounts.map((a) => a.planTier))
    expect(tiers).toEqual(new Set(["free", "spark", "strong", "hero"]))
    expect(roster.accounts.some((a) => a.memories)).toBe(true)
    expect(roster.accounts.some((a) => !a.memories)).toBe(true)
  })
  it("rejects malformed rosters", () => {
    expect(() =>
      parseRoster({ accounts: [{ handle: "Bad Handle" }] })
    ).toThrow()
    expect(() =>
      parseRoster({ accounts: [{ handle: "a" }, { handle: "a" }] })
    ).toThrow(/duplicate/)
    expect(() =>
      parseRoster({ accounts: [{ handle: "a", planTier: "platinum" }] })
    ).toThrow(/planTier/)
    expect(() =>
      parseRoster({ accounts: [{ handle: "a", balanceTokens: -1 }] })
    ).toThrow(/balanceTokens/)
    expect(() =>
      parseRoster({ accounts: [{ handle: "a", memories: { count: 999 } }] })
    ).toThrow(/count/)
    expect(() =>
      parseRoster({
        accounts: Array.from({ length: 13 }, (_, i) => ({ handle: "h" + i })),
      })
    ).toThrow(/at most/)
  })
  it("reads an override or opt-out from the PR body", () => {
    expect(rosterFromPRBody("no block here")).toBeNull()
    expect(
      rosterFromPRBody("intro\n<!-- preview-accounts none -->\nmore")
    ).toEqual({ accounts: [] })
    const roster = rosterFromPRBody(
      'text\n<!-- preview-accounts\n{"accounts":[{"handle":"qa","planTier":"Hero","memories":true}]}\n-->'
    )
    expect(roster?.accounts[0]).toMatchObject({
      handle: "qa",
      planTier: "hero",
    })
    expect(roster?.accounts[0].memories?.count).toBe(24)
    expect(() =>
      rosterFromPRBody("<!-- preview-accounts {not json} -->")
    ).toThrow(/valid JSON/)
    // Documentation of the syntax inside code must not be treated as a block.
    expect(
      rosterFromPRBody(
        'Override with `<!-- preview-accounts {...} -->` or `none`.\n```\n<!-- preview-accounts {"accounts":[]} -->\n```\n'
      )
    ).toBeNull()
    expect(
      rosterFromPRBody("see <!-- preview-accounts none --> inline")
    ).toBeNull()
    expect(resolveRoster(defaultRoster, undefined).accounts.length).toBe(
      defaultRoster.accounts.length
    )
  })
})

describe("derived credentials", () => {
  it("are deterministic per PR and differ across PRs", () => {
    const a = deriveAccounts(parseRoster(defaultRoster), "pr42", secret)
    const b = deriveAccounts(parseRoster(defaultRoster), "pr42", secret)
    const c = deriveAccounts(parseRoster(defaultRoster), "pr43", secret)
    expect(a).toEqual(b)
    expect(a[0].password).not.toBe(c[0].password)
    expect(a[0].email).toBe("pr42-free@preview-test.heyditto.ai")
    expect(a[0].uid).toBe("preview-pr42-free")
    expect(a[0].password).toMatch(/^Pv-[A-Za-z0-9_-]{20}$/)
    expect(new Set(a.map((x) => x.password)).size).toBe(1)
    // PR scopes keep the derivation used by previews minted before scopes existed.
    expect(a[0].password).toBe(derivePassword(secret, prScope(42)))
  })
  it("supports developer-local scopes", () => {
    const local = deriveAccounts(
      parseRoster(defaultRoster),
      "local-peyton",
      secret
    )
    expect(local[0].uid).toBe("preview-local-peyton-free")
    expect(local[0].email).toBe("local-peyton-free@preview-test.heyditto.ai")
    expect(local[0].lastName).toBe("Local Peyton")
    expect(local[0].password).not.toBe(derivePassword(secret, "pr42"))
    expect(() => accountScope("Bad Scope!")).toThrow(/scope/)
    expect(() => prScope(0)).toThrow(/PR number/)
  })
  it("requires a real secret", () => {
    expect(() => derivePassword("short", "pr1")).toThrow(/at least 16/)
  })
})

describe("sticky comment", () => {
  it("round-trips the minted uid state and lists credentials", () => {
    const body = renderComment({
      pr: 7,
      scope: "pr7",
      apiURL: "https://pr-7-api.heyditto.ai",
      previewURL: "https://ditto-app-dev--pr-7-abc.web.app",
      backendBranch: "feat/thing",
      password: "Pv-secret",
      outcomes: [
        {
          handle: "hero",
          email: "pr7-hero@preview-test.heyditto.ai",
          uid: "preview-pr7-hero",
          planTier: "hero",
          status: "ready",
          balance: 50_000_000_000,
          memoriesInserted: 48,
          memoriesSkipped: 0,
        },
        {
          handle: "free",
          email: "pr7-free@preview-test.heyditto.ai",
          uid: "preview-pr7-free",
          planTier: "free",
          status: "unsupported",
        },
      ],
    })
    expect(body.startsWith("<!-- preview-test-accounts -->")).toBe(true)
    expect(decodeCommentState(body)).toEqual({
      pr: 7,
      scope: "pr7",
      uids: ["preview-pr7-hero", "preview-pr7-free"],
    })
    expect(body).toContain("Pv-secret")
    expect(body).toContain("50B")
    expect(body).toContain("48 new / 0 existing")
    expect(body).toContain("backend lacks endpoint")
    expect(decodeCommentState("unrelated")).toBeNull()
    // A per-PR backend is nobody else's; only shared lanes get the caveat.
    expect(body).not.toContain("shared compatibility lane")
  })
  it("warns that a shared QA lane redeploy drops provisioning", () => {
    const body = renderComment({
      pr: 8,
      scope: "pr8",
      apiURL: "https://staging-api-16.heyditto.ai",
      previewURL: "https://ditto-app-dev--pr-8-abc.web.app",
      backendBranch: "qa (staging-16 @ 11e52eb)",
      password: "Pv-secret",
      outcomes: [
        {
          handle: "hero",
          email: "pr8-hero@preview-test.heyditto.ai",
          uid: "preview-pr8-hero",
          planTier: "hero",
          status: "ready",
          balance: 50_000_000_000,
        },
      ],
    })
    expect(body).toContain("shared compatibility lane")
    expect(body).toContain("retrigger the preview")
    expect(body).toContain("staging-16 @ 11e52eb")
  })
})

describe("backend-only preview scope", () => {
  it("namespaces be<N> accounts apart from frontend pr<N>", () => {
    expect(backendPreviewScope(2443)).toBe("be2443")
    expect(isBackendPreviewScope("be2443")).toBe(true)
    expect(isBackendPreviewScope("pr2443")).toBe(false)
    expect(() => backendPreviewScope(0)).toThrow()
    const roster = parseRoster({
      accounts: [{ handle: "free", planTier: "free" }],
    })
    const [be] = deriveAccounts(roster, backendPreviewScope(2443), secret)
    const [pr] = deriveAccounts(roster, prScope(2443), secret)
    expect(be.email).toBe("be2443-free@preview-test.heyditto.ai")
    expect(be.uid).toBe("preview-be2443-free")
    expect(be.lastName).toBe("Backend 2443")
    expect(be.password).toBe(derivePassword(secret, "be2443"))
    expect(be.password).not.toBe(pr.password)
  })

  it("points the comment at staging-app with the ?apiBase= first-load note", () => {
    const body = renderComment({
      pr: 2443,
      scope: "be2443",
      apiURL: "https://be-2443-api.heyditto.ai",
      previewURL: "",
      backendBranch: "feat/backend-only-previews",
      password: "pw",
      outcomes: [
        {
          handle: "free",
          email: "be2443-free@preview-test.heyditto.ai",
          uid: "preview-be2443-free",
          planTier: "free",
          status: "ready",
          balance: 0,
          memoriesInserted: 0,
          memoriesSkipped: 0,
        },
      ],
      loginURL:
        "https://staging-app.heyditto.ai/login?apiBase=https://be-2443-api.heyditto.ai",
    })
    expect(body).toContain(
      "Sign in at https://staging-app.heyditto.ai/login?apiBase=https://be-2443-api.heyditto.ai"
    )
    expect(body).toContain("must be present on the first load")
    expect(body).not.toContain("shared compatibility lane")
    expect(decodeCommentState(body)).toEqual({
      pr: 2443,
      scope: "be2443",
      uids: ["preview-be2443-free"],
    })
  })
})
