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
  featuresNotGrantedMessage,
  isBackendPreviewScope,
  isBackroomPreviewScope,
  missingGrantedFeatures,
  missingRequiredFeatures,
  observePreviewFixture,
  parseRoster,
  prScope,
  publicProvisionFailure,
  renderComment,
  requiredPreviewFeatures,
  resolveRoster,
  reusablePreviewFixture,
  reusablePreviewOutcomes,
  rosterFromPRBody,
  unknownFeaturesFromRejection,
  unknownFeaturesMessage,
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
  it("reports unavailable memory QA without making a ready billing persona fail", () => {
    const body = renderComment({
      pr: 7,
      scope: "pr7",
      backendBranch: "codex/flexible-credits",
      apiURL: "https://pr-7-api.heyditto.ai",
      previewURL: "https://pr-7-app.heyditto.ai",
      password: "Pv-secret",
      outcomes: [
        {
          handle: "hero",
          email: "hero@example.test",
          uid: "hero",
          planTier: "hero",
          status: "ready",
          memoriesInserted: 0,
          memoriesSkipped: 0,
          memoriesUnavailable: true,
          memoriesUnavailableReason:
            "--> [re-authenticate here](https://attacker.example) | retry\n later",
        },
      ],
    })
    expect(body).toContain(
      "unavailable: reviewed memory cost profile unavailable"
    )
    expect(body).not.toContain("https://attacker.example")
    expect(body).toContain("ready")
    // Keep visible diagnostics but retry memory seeding on the next mint run.
    expect(decodeCommentState(body)?.outcomes).toEqual([])
  })
  it("round-trips the minted uid state and lists credentials", () => {
    const body = renderComment({
      pr: 7,
      scope: "pr7",
      apiURL: "https://pr-7-api.heyditto.ai",
      previewURL: "https://ditto-app-dev--pr-7-abc.web.app",
      backendBranch: "feat/thing",
      backendSHA: "abcdef1234567890",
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
    expect(decodeCommentState(body)).toMatchObject({
      pr: 7,
      scope: "pr7",
      backendBranch: "feat/thing",
      backendSHA: "abcdef1234567890",
      apiURL: "https://pr-7-api.heyditto.ai",
      uids: ["preview-pr7-hero", "preview-pr7-free"],
      outcomes: [{ handle: "hero", status: "ready" }],
    })
    expect(body).toContain("Pv-secret")
    expect(body).toContain("50B")
    expect(body).toContain("48 new / 0 existing")
    expect(body).toContain("backend lacks endpoint")
    expect(decodeCommentState("unrelated")).toBeNull()
    expect(
      decodeCommentState(
        body.replace('"balance":50000000000', '"balance":"corrupt"')
      )?.outcomes
    ).toEqual([])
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

  it("reuses matching personas across code revisions for live revalidation", () => {
    const accounts = deriveAccounts(parseRoster(defaultRoster), "pr42", secret)
    const hero = accounts.find((account) => account.handle === "hero")!
    const free = accounts.find((account) => account.handle === "free")!
    const state = {
      pr: 42,
      scope: "pr42",
      backendBranch: "qa",
      backendSHA: "abcdef1234567890",
      apiURL: "https://staging-api.heyditto.ai",
      uids: [hero.uid, free.uid],
      outcomes: [
        {
          handle: hero.handle,
          email: hero.email,
          uid: hero.uid,
          planTier: hero.planTier,
          balance: hero.balanceTokens,
          status: "ready" as const,
          fixtureState: "ready" as const,
          termsVersion: "1.0",
          aiConsentVersion: "2026-05-apple-ai-data-sharing",
        },
        {
          handle: free.handle,
          email: free.email,
          uid: free.uid,
          planTier: free.planTier,
          status: "unsupported" as const,
        },
      ],
    }
    const expected = {
      pr: 42,
      scope: "pr42",
      backendSHA: "abcdef1234567890",
      apiURL: "https://staging-api.heyditto.ai",
      accounts,
    }
    expect([...reusablePreviewOutcomes(state, expected).keys()]).toEqual([
      "hero",
    ])
    expect(
      reusablePreviewOutcomes(state, { ...expected, backendSHA: "another-sha" })
        .size
    ).toBe(1)
    expect(
      reusablePreviewOutcomes(state, { ...expected, backendSHA: "" }).size
    ).toBe(0)
    expect(
      reusablePreviewOutcomes(
        {
          ...state,
          outcomes: [{ ...state.outcomes[0], uid: "forged-uid" }],
        },
        expected
      ).size
    ).toBe(0)
  })

  it("only reuses the authored balance when it matches an explicitly requested roster balance", () => {
    const accounts = deriveAccounts(
      parseRoster({
        accounts: [{ handle: "qa", balanceTokens: 1_000_000_000 }],
      }),
      "pr42",
      secret
    )
    const account = accounts[0]!
    const outcome = {
      handle: account.handle,
      email: account.email,
      uid: account.uid,
      planTier: account.planTier,
      status: "ready" as const,
      fixtureState: "ready" as const,
      termsVersion: "1.0",
      aiConsentVersion: "2026-05-apple-ai-data-sharing",
      balance: 0,
    }
    const state = {
      pr: 42,
      scope: "pr42",
      backendSHA: "old",
      apiURL: "https://pr-42-api.heyditto.ai",
      uids: [account.uid],
      outcomes: [outcome],
    }
    const expected = {
      pr: 42,
      scope: "pr42",
      backendSHA: "new",
      apiURL: state.apiURL,
      accounts,
    }
    expect(reusablePreviewOutcomes(state, expected).size).toBe(0)
    expect(
      reusablePreviewOutcomes(
        { ...state, outcomes: [{ ...outcome, balance: 1_000_000_000 }] },
        expected
      ).size
    ).toBe(1)
    expect(
      reusablePreviewOutcomes(
        { ...state, outcomes: [{ ...outcome, balance: undefined }] },
        expected
      ).size
    ).toBe(1)
    // A roster without a requested balance may retain its authored outcome.
    expect(
      reusablePreviewOutcomes(state, {
        ...expected,
        accounts: [{ ...account, balanceTokens: undefined }],
      }).size
    ).toBe(1)
  })
  it("keeps actionable consent fixture guidance without exposing backend details", () => {
    expect(
      publicProvisionFailure(
        "backend did not confirm the consent fixture: private-token"
      )
    ).toBe(
      "Backend provisioning: consent fixture was not confirmed — rebase the backend branch onto main"
    )
    expect(
      publicProvisionFailure("preview consent state unavailable: private-token")
    ).toBe(
      "Backend provisioning: preview consent state changed or is unavailable — retry provisioning"
    )
  })

  it("redacts response bodies while naming the failed operation and category", () => {
    const raw = "provision failed: 503 secret-token and private backend body"
    const summary = publicProvisionFailure(raw)
    expect(summary).toBe("Backend provisioning: server error (HTTP 503)")
    expect(publicProvisionFailure("Firebase user setup timed out")).toBe(
      "Firebase user setup: timeout"
    )
    expect(
      publicProvisionFailure(
        "sign-in failed for private@example.com: 429 access-token"
      )
    ).toBe("Firebase sign-in: rate limited (HTTP 429)")
    const body = renderComment({
      pr: 42,
      scope: "pr42",
      apiURL: "https://staging-api.heyditto.ai",
      previewURL: "https://ditto-v2--pr42.web.app",
      backendBranch: "qa",
      backendSHA: "abcdef1234567890",
      password: "Pv-test",
      outcomes: [
        {
          handle: "hero",
          email: "pr42-hero@preview-test.heyditto.ai",
          uid: "preview-pr42-hero",
          planTier: "hero",
          status: "failed",
          error: raw,
        },
      ],
    })
    expect(body).toContain(
      "failed: Backend provisioning: server error (HTTP 503)"
    )
    expect(body).not.toContain("secret-token")
    expect(body).not.toContain("private backend body")
    expect(decodeCommentState(body)?.outcomes).toEqual([])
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
    expect(decodeCommentState(body)).toMatchObject({
      pr: 2443,
      scope: "be2443",
      backendBranch: "feat/backend-only-previews",
      apiURL: "https://be-2443-api.heyditto.ai",
      uids: ["preview-be2443-free"],
      outcomes: [{ handle: "free", status: "ready" }],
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
      "| Handle | Email | Initial plan | Initially seeded credits | Memories | Consent / onboarding | Backroom | Status |"
    )
    expect(withRoles).toContain("| none | unverified | admin | ready |")
    expect(withRoles).toContain("| none | unverified | — | ready |")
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
      "| Handle | Email | Initial plan | Initially seeded credits | Memories | Consent / onboarding | Status |"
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
      "| Handle | Email | Initial plan | Initially seeded credits | Memories | Consent / onboarding | Org | Status |"
    )
    expect(withOrg).toContain(
      "| --- | --- | --- | --- | --- | --- | --- | --- |"
    )
    expect(withOrg).toContain(
      "| none | unverified | @pr2660-org · owner | ready |"
    )
    expect(withOrg).toContain("| none | unverified | — | ready |")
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
      "| Handle | Email | Initial plan | Initially seeded credits | Memories | Consent / onboarding | Backroom | Org | Status |"
    )
    expect(both).toContain(
      "| none | unverified | admin | @pr2660-org · admin | ready |"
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
      "| Handle | Email | Initial plan | Initially seeded credits | Memories | Consent / onboarding | Status |"
    )
    expect(without).not.toContain(" Org |")
  })
})

describe("feature flag grants (features)", () => {
  const base = {
    pr: 2700,
    scope: "pr2700",
    apiURL: "https://pr-2700-api.heyditto.ai",
    previewURL: "https://ditto-app-dev--pr2700-x.web.app",
    backendBranch: "c2w/preview-flags",
    backendSHA: "abcdef1234567890",
    password: "Pv-secret",
  }
  const ready = (handle: string, features?: string[]) => ({
    handle,
    email: "pr2700-" + handle + "@preview-test.heyditto.ai",
    uid: "preview-pr2700-" + handle,
    planTier: "hero" as const,
    status: "ready" as const,
    fixtureState: "ready" as const,
    termsVersion: "1.0",
    aiConsentVersion: "2026-05-apple-ai-data-sharing",
    ...(features ? { features } : {}),
  })

  it("counts only reusable ready personas when memories are unavailable", () => {
    const body = renderComment({
      ...base,
      outcomes: [
        ready("complete"),
        { ...ready("retry"), memoriesUnavailable: true },
      ],
    })
    expect(body).toContain("1 of 2 accounts ready")
    expect(
      decodeCommentState(body)?.outcomes?.map((outcome) => outcome.handle)
    ).toEqual(["complete"])
  })

  it("validates, trims and de-duplicates the keys", () => {
    const parsed = parseRoster({
      accounts: [
        {
          handle: "qa",
          features: [
            "workflow_from_chat",
            " workflow_inline_suggestions ",
            "workflow_from_chat",
          ],
        },
        { handle: "plain" },
        { handle: "empty", features: [] },
      ],
    }).accounts
    expect(parsed[0].features).toEqual([
      "workflow_from_chat",
      "workflow_inline_suggestions",
    ])
    expect(parsed[1].features).toBeUndefined()
    expect(parsed[2].features).toBeUndefined()
    for (const features of [
      "workflow_from_chat",
      [42],
      [""],
      ["Workflow From Chat"],
      ["x".repeat(65)],
      Array.from({ length: 21 }, (_, i) => "flag_" + i),
    ]) {
      expect(() =>
        parseRoster({ accounts: [{ handle: "qa", features }] })
      ).toThrow(/features/)
    }
    expect(
      parseRoster({
        accounts: [
          {
            handle: "qa",
            features: Array.from({ length: 20 }, (_, i) => "flag_" + i),
          },
        ],
      }).accounts[0].features
    ).toHaveLength(20)
  })

  it("reads features from the PR-body override block", () => {
    const roster = rosterFromPRBody(
      'Testing workflows.\n\n<!-- preview-accounts {"accounts":[{"handle":"qa","planTier":"hero","features":["workflow_from_chat"]}]} -->'
    )
    expect(roster?.accounts).toEqual([
      { handle: "qa", planTier: "hero", features: ["workflow_from_chat"] },
    ])
    expect(deriveAccounts(roster!, "pr2700", secret)[0].features).toEqual([
      "workflow_from_chat",
    ])
    expect(() =>
      rosterFromPRBody(
        '<!-- preview-accounts {"accounts":[{"handle":"qa","features":"workflow_from_chat"}]} -->'
      )
    ).toThrow(/features/)
  })

  it("reports the requested flags the backend did not echo", () => {
    const requested = ["workflow_from_chat", "gen_ui"]
    expect(missingGrantedFeatures(requested, requested)).toEqual([])
    expect(
      missingGrantedFeatures(requested, ["gen_ui", "workflow_from_chat", "x"])
    ).toEqual([])
    expect(missingGrantedFeatures(requested, ["gen_ui"])).toEqual([
      "workflow_from_chat",
    ])
    // An older backend ignores the field and echoes nothing at all.
    expect(missingGrantedFeatures(requested, undefined)).toEqual(requested)
    expect(missingGrantedFeatures(requested, { gen_ui: true })).toEqual(
      requested
    )
    expect(missingGrantedFeatures(undefined, undefined)).toEqual([])
  })

  it("names only the roster's own keys from an unknown-key rejection", () => {
    const requested = ["workflow_from_chat", "not_a_flag"]
    const body = JSON.stringify({
      code: "preview_unknown_feature",
      message: "features names a feature flag that does not exist",
      params: { unknown: ["not_a_flag", "<script>injected</script>"] },
    })
    expect(unknownFeaturesFromRejection(400, body, requested)).toEqual([
      "not_a_flag",
    ])
    expect(
      unknownFeaturesFromRejection(
        400,
        JSON.stringify({ code: "preview_unknown_feature" }),
        requested
      )
    ).toEqual(requested)
    expect(
      unknownFeaturesFromRejection(
        400,
        JSON.stringify({ code: "bad_request" }),
        requested
      )
    ).toBeNull()
    expect(unknownFeaturesFromRejection(500, body, requested)).toBeNull()
    expect(unknownFeaturesFromRejection(400, "<html>", requested)).toBeNull()
    expect(unknownFeaturesFromRejection(400, body, undefined)).toBeNull()
  })

  it("explains a feature failure in the comment without leaking the response", () => {
    expect(publicProvisionFailure(unknownFeaturesMessage(["not_a_flag"]))).toBe(
      "Feature flags: unknown key(s) `not_a_flag` — check the key in Backroom → Feature access"
    )
    expect(
      publicProvisionFailure(
        featuresNotGrantedMessage(["workflow_from_chat", "gen_ui"])
      )
    ).toBe(
      "Feature flags: backend did not grant `workflow_from_chat`, `gen_ui` — rebase the backend branch onto main"
    )
    // Anything that is not a flag key is dropped rather than printed.
    expect(
      publicProvisionFailure(
        "unknown feature flag key(s): ok_key, <b>secret body</b>"
      )
    ).toBe(
      "Feature flags: unknown key(s) `ok_key` — check the key in Backroom → Feature access"
    )
    const body = renderComment({
      ...base,
      outcomes: [
        {
          ...ready("qa"),
          status: "failed",
          error: unknownFeaturesMessage(["not_a_flag"]),
        },
      ],
    })
    expect(body).toContain(
      "| failed: Feature flags: unknown key(s) `not_a_flag`"
    )
  })

  it("adds a Flags column to the comment only when a flag was granted", () => {
    const withFlags = renderComment({
      ...base,
      outcomes: [
        ready("qa", ["workflow_from_chat", "workflow_inline_suggestions"]),
        ready("plain"),
      ],
    })
    expect(withFlags).toContain(
      "| Handle | Email | Initial plan | Initially seeded credits | Memories | Consent / onboarding | Flags | Status |"
    )
    expect(withFlags).toContain(
      "| --- | --- | --- | --- | --- | --- | --- | --- |"
    )
    expect(withFlags).toContain(
      "| none | synthetic consent; onboarding complete (Terms 1.0; AI 2026-05-apple-ai-data-sharing) | `workflow_from_chat`, `workflow_inline_suggestions` | ready |"
    )
    expect(withFlags).toContain(
      "| none | synthetic consent; onboarding complete (Terms 1.0; AI 2026-05-apple-ai-data-sharing) | — | ready |"
    )
    expect(decodeCommentState(withFlags)?.outcomes?.[0].features).toEqual([
      "workflow_from_chat",
      "workflow_inline_suggestions",
    ])
    const after = renderComment({
      ...base,
      outcomes: [
        {
          ...ready("staff", ["gen_ui"]),
          backroomRole: "admin",
          orgRole: "owner",
          orgSlug: "pr2700-org",
        },
      ],
    })
    expect(after).toContain(
      "| Handle | Email | Initial plan | Initially seeded credits | Memories | Consent / onboarding | Backroom | Org | Flags | Status |"
    )
    expect(after).toContain(
      "| admin | @pr2700-org · owner | `gen_ui` | ready |"
    )
    const without = renderComment({ ...base, outcomes: [ready("plain")] })
    expect(without).toContain(
      "| Handle | Email | Initial plan | Initially seeded credits | Memories | Consent / onboarding | Status |"
    )
    expect(without).not.toContain("Flags")
  })

  it("re-provisions an account whose requested flags changed", () => {
    const accountsFor = (features?: string[]) =>
      deriveAccounts(
        parseRoster({
          accounts: [{ handle: "qa", planTier: "hero", features }],
        }),
        "pr2700",
        secret
      )
    const stateWith = (features?: string[]) => ({
      pr: 2700,
      scope: "pr2700",
      backendSHA: base.backendSHA,
      apiURL: base.apiURL,
      uids: ["preview-pr2700-qa"],
      outcomes: [ready("qa", features)],
    })
    const reused = (stored?: string[], wanted?: string[]) =>
      reusablePreviewOutcomes(stateWith(stored), {
        pr: 2700,
        scope: "pr2700",
        backendSHA: base.backendSHA,
        apiURL: base.apiURL,
        accounts: accountsFor(wanted),
      }).size
    expect(reused(undefined, undefined)).toBe(1)
    expect(reused(["a_flag", "b_flag"], ["b_flag", "a_flag"])).toBe(1)
    // Added, removed or swapped: the stored result no longer describes the roster.
    expect(reused(undefined, ["a_flag"])).toBe(0)
    expect(reused(["a_flag"], undefined)).toBe(0)
    expect(reused(["a_flag"], ["b_flag"])).toBe(0)
  })
})

describe("preview consent fixtures", () => {
  it("preserves explicit fresh onboarding and defaults routine personas to ready", () => {
    const roster = parseRoster({
      accounts: [
        { handle: "routine" },
        { handle: "new", fixtureState: "fresh" },
      ],
    })
    expect(roster.accounts[0].fixtureState ?? "ready").toBe("ready")
    expect(roster.accounts[1].fixtureState).toBe("fresh")
    expect(() =>
      parseRoster({ accounts: [{ handle: "bad", fixtureState: "accepted" }] })
    ).toThrow(/fixtureState/)
  })
  it("rejects ignored fixture fields, outdated AI policy, and unsafe version text", () => {
    const current = {
      fixtureState: "ready",
      termsVersion: "1.2",
      aiConsentVersion: "2026-05-apple-ai-data-sharing",
    }
    expect(confirmedPreviewFixture(current, "ready")).toBe(true)
    expect(confirmedPreviewFixture(current, "fresh")).toBe(false)
    expect(confirmedPreviewFixture({}, "ready")).toBe(false)
    expect(
      confirmedPreviewFixture({ ...current, aiConsentVersion: "old" }, "ready")
    ).toBe(false)
    expect(
      confirmedPreviewFixture(
        { ...current, termsVersion: "x|\nsecret" },
        "ready"
      )
    ).toBe(false)
  })
  it("preserves fresh-account QA progress while revalidating fixture metadata", () => {
    const current = {
      fixtureState: "fresh",
      termsVersion: "2.0",
      aiConsentVersion: "2026-05-apple-ai-data-sharing",
    }
    for (const fixtureState of ["fresh", "mixed", "ready"])
      expect(
        reusablePreviewFixture({ ...current, fixtureState }, "fresh")
      ).toBe(true)
    expect(
      confirmedPreviewFixture({ ...current, fixtureState: "mixed" }, "fresh")
    ).toBe(false)
    expect(
      confirmedPreviewFixture({ ...current, fixtureState: "ready" }, "fresh")
    ).toBe(false)
    expect(
      reusablePreviewFixture({ ...current, fixtureState: "mixed" }, "ready")
    ).toBe(true)
    expect(confirmedPreviewFixture(current, "ready")).toBe(false)
    expect(
      reusablePreviewFixture({ ...current, fixtureState: "unknown" }, "fresh")
    ).toBe(false)
    expect(
      reusablePreviewFixture({ ...current, aiConsentVersion: "old" }, "fresh")
    ).toBe(false)
    for (const fixtureState of [["fresh"], ["ready"], {}, null, 0])
      expect(
        reusablePreviewFixture({ ...current, fixtureState }, "fresh")
      ).toBe(false)
    expect(reusablePreviewFixture({}, "fresh")).toBe(false)
  })
  it("records mixed progress without rewriting an authored ready fixture or seeded balance", () => {
    const initial = {
      handle: "ready",
      email: "ready@test.example",
      uid: "ready-user",
      planTier: "free" as const,
      status: "ready" as const,
      fixtureState: "ready" as const,
      balance: 12345,
      termsVersion: "2.0",
      aiConsentVersion: "2026-05-apple-ai-data-sharing",
    }
    const observed = observePreviewFixture(initial, {
      fixtureState: "mixed",
      termsVersion: "2.1",
      aiConsentVersion: initial.aiConsentVersion,
    })
    expect(observed).toMatchObject({
      fixtureState: "ready",
      observedFixtureState: "mixed",
      balance: 12345,
    })
    expect(initial).toMatchObject({ fixtureState: "ready", balance: 12345 })
  })
  it.each(["mixed", "ready"] as const)(
    "reports observed %s onboarding without losing the authored fresh fixture",
    (fixtureState) => {
      const account = deriveAccounts(
        parseRoster({ accounts: [{ handle: "fresh", fixtureState: "fresh" }] }),
        "pr3220",
        secret
      )[0]
      const initial = {
        handle: account.handle,
        email: account.email,
        uid: account.uid,
        planTier: account.planTier,
        status: "ready" as const,
        fixtureState: "fresh" as const,
        balance: 1_000_000_000,
        termsVersion: "2.0",
        aiConsentVersion: "2026-05-apple-ai-data-sharing",
      }
      const observed = observePreviewFixture(initial, {
        fixtureState,
        termsVersion: "2.1",
        aiConsentVersion: initial.aiConsentVersion,
      })
      expect(initial.fixtureState).toBe("fresh")
      expect(observed.fixtureState).toBe("fresh")
      const comment = renderComment({
        pr: 3220,
        scope: "pr3220",
        apiURL: "https://pr-3220-api.heyditto.ai",
        previewURL: "https://pr-3220-app.heyditto.ai",
        backendBranch: "codex/campaign-reward-links",
        backendSHA: "old-head",
        password: "test-only",
        outcomes: [observed],
      })
      expect(comment).toContain(
        fixtureState === "mixed"
          ? "in progress; finish consent and onboarding in the app"
          : "consent accepted; onboarding complete"
      )
      expect(comment).not.toContain("fresh; consent and onboarding required")
      expect(comment).toContain("Initially seeded credits")
      expect(comment).toContain("not current billing state")
      const persisted = decodeCommentState(comment)
      expect(persisted?.outcomes?.[0]).toMatchObject({
        fixtureState: "fresh",
        observedFixtureState: fixtureState,
        termsVersion: "2.1",
        balance: initial.balance,
      })
      const next = reusablePreviewOutcomes(persisted, {
        pr: 3220,
        scope: "pr3220",
        backendSHA: "new-head",
        apiURL: "https://pr-3220-api.heyditto.ai",
        accounts: [account],
      })
      expect(next.get("fresh")).toEqual(observed)
    }
  )
})
