import { describe, expect, it } from "vitest"
import backroomRoster from "../../scripts/preview-test-accounts.backroom.json"
import defaultRoster from "../../scripts/preview-test-accounts.json"
import {
  accountScope,
  backendPreviewScope,
  backroomPreviewScope,
  confirmedPreviewFixture,
  decodeCommentState,
  defaultOrgSlug,
  deriveAccounts,
  derivePassword,
  isBackendPreviewScope,
  isBackroomPreviewScope,
  missingGrantedFeatures,
  missingRequiredFeatures,
  parseRoster,
  PREVIEW_AI_CONSENT_VERSION,
  prScope,
  renderComment,
  requiredPreviewFeatures,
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

describe("preview account feature access", () => {
  it("retains bounded, deduplicated preview flags and fixture selection", () => {
    expect(
      parseRoster({
        accounts: [
          {
            handle: "qa",
            fixtureState: "fresh",
            features: [" memory_encryption ", "memory_encryption"],
          },
        ],
      }).accounts[0]
    ).toMatchObject({ fixtureState: "fresh", features: ["memory_encryption"] })
    for (const features of [
      "memory_encryption",
      [""],
      ["Memory Encryption"],
      Array(21).fill("v2"),
    ]) {
      expect(() =>
        parseRoster({ accounts: [{ handle: "qa", features }] })
      ).toThrow(/features/)
    }
    expect(() =>
      parseRoster({ accounts: [{ handle: "qa", fixtureState: "unknown" }] })
    ).toThrow(/fixtureState/)
  })

  it("requires the backend to confirm consent and every requested flag", () => {
    expect(missingGrantedFeatures(["memory_encryption"], undefined)).toEqual([
      "memory_encryption",
    ])
    expect(
      missingGrantedFeatures(["memory_encryption"], ["memory_encryption"])
    ).toEqual([])
    const fixture = {
      fixtureState: "ready",
      aiConsentVersion: PREVIEW_AI_CONSENT_VERSION,
      termsVersion: "2026-10",
    }
    expect(confirmedPreviewFixture(fixture, "ready")).toBe(true)
    expect(confirmedPreviewFixture({}, "ready")).toBe(false)
    expect(confirmedPreviewFixture(fixture, "fresh")).toBe(false)
    expect(
      confirmedPreviewFixture(
        { ...fixture, aiConsentVersion: "outdated" },
        "ready"
      )
    ).toBe(false)
  })
  it("accepts only explicitly enabled required features", () => {
    expect(missingRequiredFeatures({ features: { v2: true } })).toEqual([])
    expect(
      missingRequiredFeatures({ features: { v2: true, telegram: false } }, [
        "v2",
        "telegram",
      ])
    ).toEqual(["telegram"])
  })

  it("fails closed for disabled or malformed feature responses", () => {
    expect(missingRequiredFeatures({ features: { v2: false } })).toEqual(["v2"])
    expect(missingRequiredFeatures({ features: {} })).toEqual(["v2"])
    expect(missingRequiredFeatures({ features: [] })).toEqual(["v2"])
    expect(missingRequiredFeatures(null)).toEqual(["v2"])
  })

  it("requires V2 for app surfaces but not Backroom-only previews", () => {
    expect(requiredPreviewFeatures("pr2699")).toEqual(["v2"])
    expect(requiredPreviewFeatures("be2699")).toEqual(["v2"])
    expect(requiredPreviewFeatures("local-peyton")).toEqual(["v2"])
    expect(requiredPreviewFeatures("br2699")).toEqual([])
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
      apiURL: "https://staging-api.heyditto.ai",
      previewURL: "https://ditto-app-dev--pr-8-abc.web.app",
      backendBranch: "qa (staging-1 @ 11e52eb)",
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
    expect(body).toContain("staging-1 @ 11e52eb")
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

describe("backroom-only previews", () => {
  it("ships a default roster with staff and non-staff accounts", () => {
    const roster = parseRoster(backroomRoster)
    const roles = roster.accounts.map((a) => a.backroomRole)
    expect(roles).toContain("admin")
    expect(roles).toContain("viewer")
    expect(roles).toContain(undefined)
    expect(roster.accounts.map((a) => a.handle)).toEqual([
      "staff-admin",
      "staff-viewer",
      "member",
    ])
  })
  it("validates backroomRole and accepts any case", () => {
    expect(
      parseRoster({ accounts: [{ handle: "s", backroomRole: "Admin" }] })
        .accounts[0].backroomRole
    ).toBe("admin")
    expect(() =>
      parseRoster({ accounts: [{ handle: "s", backroomRole: "owner" }] })
    ).toThrow(/backroomRole/)
    expect(() =>
      parseRoster({ accounts: [{ handle: "s", backroomRole: true }] })
    ).toThrow(/backroomRole/)
  })
  it("scopes br<N> accounts apart from pr and be previews of the same number", () => {
    expect(backroomPreviewScope(146)).toBe("br146")
    expect(isBackroomPreviewScope("br146")).toBe(true)
    expect(isBackroomPreviewScope("be146")).toBe(false)
    expect(isBackendPreviewScope("br146")).toBe(false)
    expect(() => backroomPreviewScope(0)).toThrow(/PR number/)
    const [staff] = deriveAccounts(parseRoster(backroomRoster), "br146", secret)
    expect(staff.uid).toBe("preview-br146-staff-admin")
    expect(staff.email).toBe("br146-staff-admin@preview-test.heyditto.ai")
    expect(staff.lastName).toBe("Backroom 146")
    expect(staff.backroomRole).toBe("admin")
    expect(staff.password).not.toBe(derivePassword(secret, prScope(146)))
    expect(staff.password).not.toBe(
      derivePassword(secret, backendPreviewScope(146))
    )
  })
  it("adds a Backroom column to the comment only when a role was minted", () => {
    const base = {
      pr: 146,
      scope: "br146",
      apiURL: "https://br-146-api.heyditto.ai",
      previewURL: "https://br-146-backroom.heyditto.ai",
      backendBranch: "main",
      password: "Pv-secret",
      loginURL: "https://br-146-backroom.heyditto.ai/login",
    }
    const withRoles = renderComment({
      ...base,
      outcomes: [
        {
          handle: "staff-admin",
          email: "br146-staff-admin@preview-test.heyditto.ai",
          uid: "preview-br146-staff-admin",
          planTier: "hero",
          status: "ready",
          backroomRole: "admin",
        },
        {
          handle: "member",
          email: "br146-member@preview-test.heyditto.ai",
          uid: "preview-br146-member",
          planTier: "free",
          status: "ready",
        },
      ],
    })
    expect(withRoles).toContain(
      "| Handle | Email | Plan | Balance | Memories | Consent / onboarding | Flags | Backroom | Status |"
    )
    expect(withRoles).toContain("| none | unverified | — | admin | ready |")
    expect(withRoles).toContain("| none | unverified | — | — | ready |")
    expect(withRoles).toContain(
      "Sign in at https://br-146-backroom.heyditto.ai/login"
    )
    const without = renderComment({
      ...base,
      outcomes: [
        {
          handle: "member",
          email: "br146-member@preview-test.heyditto.ai",
          uid: "preview-br146-member",
          planTier: "free",
          status: "ready",
        },
      ],
    })
    expect(without).toContain(
      "| Handle | Email | Plan | Balance | Memories | Consent / onboarding | Flags | Status |"
    )
    expect(without).not.toContain("Backroom |")
  })
})

describe("organization fixture (orgRole)", () => {
  it("ships hero as owner and friend as member of the default org", () => {
    const roster = parseRoster(defaultRoster)
    const byHandle = Object.fromEntries(
      roster.accounts.map((a) => [a.handle, a])
    )
    expect(byHandle.hero.orgRole).toBe("owner")
    expect(byHandle.friend.orgRole).toBe("member")
    expect(byHandle.hero.orgSlug).toBeUndefined()
    expect(roster.accounts.filter((a) => a.orgRole).length).toBe(2)
    expect(parseRoster(backroomRoster).accounts.some((a) => a.orgRole)).toBe(
      false
    )
  })
  it("derives one default org per scope", () => {
    expect(defaultOrgSlug("pr2660")).toBe("pr2660-org")
    expect(defaultOrgSlug("br147")).toBe("br147-org")
    expect(defaultOrgSlug(prScope(12))).not.toBe(
      defaultOrgSlug(backendPreviewScope(12))
    )
  })
  it("validates orgRole and orgSlug", () => {
    const parsed = parseRoster({
      accounts: [{ handle: "o", orgRole: "Owner", orgSlug: " QA-Org " }],
    }).accounts[0]
    expect(parsed.orgRole).toBe("owner")
    expect(parsed.orgSlug).toBe("qa-org")
    expect(() =>
      parseRoster({ accounts: [{ handle: "o", orgRole: "viewer" }] })
    ).toThrow(/orgRole/)
    expect(() =>
      parseRoster({ accounts: [{ handle: "o", orgRole: true }] })
    ).toThrow(/orgRole/)
    expect(() =>
      parseRoster({ accounts: [{ handle: "o", orgSlug: "Bad Slug" }] })
    ).toThrow(/orgSlug/)
    expect(() =>
      parseRoster({ accounts: [{ handle: "o", orgSlug: "x" }] })
    ).toThrow(/orgSlug/)
  })
  it("adds an Org column to the comment only when an org was seeded", () => {
    const base = {
      pr: 2660,
      scope: "pr2660",
      apiURL: "https://pr-2660-api.heyditto.ai",
      previewURL: "https://ditto-app-dev--pr2660-x.web.app",
      backendBranch: "claude/org-role-fixture",
      password: "Pv-secret",
    }
    const withOrg = renderComment({
      ...base,
      outcomes: [
        {
          handle: "hero",
          email: "pr2660-hero@preview-test.heyditto.ai",
          uid: "preview-pr2660-hero",
          planTier: "hero",
          status: "ready",
          orgRole: "owner",
          orgSlug: "pr2660-org",
        },
        {
          handle: "free",
          email: "pr2660-free@preview-test.heyditto.ai",
          uid: "preview-pr2660-free",
          planTier: "free",
          status: "ready",
        },
      ],
    })
    expect(withOrg).toContain(
      "| Handle | Email | Plan | Balance | Memories | Consent / onboarding | Flags | Org | Status |"
    )
    expect(withOrg).toContain("| --- | --- | --- | --- | --- | --- | --- |")
    expect(withOrg).toContain(
      "| none | unverified | — | @pr2660-org · owner | ready |"
    )
    expect(withOrg).toContain("| none | unverified | — | — | ready |")
    const both = renderComment({
      ...base,
      outcomes: [
        {
          handle: "staff",
          email: "pr2660-staff@preview-test.heyditto.ai",
          uid: "preview-pr2660-staff",
          planTier: "hero",
          status: "ready",
          backroomRole: "admin",
          orgRole: "admin",
          orgSlug: "pr2660-org",
        },
      ],
    })
    expect(both).toContain(
      "| Handle | Email | Plan | Balance | Memories | Consent / onboarding | Flags | Backroom | Org | Status |"
    )
    expect(both).toContain(
      "| none | unverified | — | admin | @pr2660-org · admin | ready |"
    )
    const without = renderComment({
      ...base,
      outcomes: [
        {
          handle: "free",
          email: "pr2660-free@preview-test.heyditto.ai",
          uid: "preview-pr2660-free",
          planTier: "free",
          status: "ready",
        },
      ],
    })
    expect(without).toContain(
      "| Handle | Email | Plan | Balance | Memories | Consent / onboarding | Flags | Status |"
    )
    expect(without).not.toContain(" Org |")
  })
})
