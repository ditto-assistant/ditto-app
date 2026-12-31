import { describe, expect, it } from "vitest"
import backroomRoster from "../../scripts/preview-test-accounts.backroom.json"
import defaultRoster from "../../scripts/preview-test-accounts.json"
import {
  appLaneLinksBackroom,
  deriveAccounts,
  fetchServerRoster,
  loadRoster,
  normalizeServerRoster,
  parseRoster,
  provisionRequestBody,
  renderComment,
  ROSTER_PATH,
  rosterCleanupUIDs,
  withBackroomStaffAccounts,
} from "../../scripts/preview-test-accounts"

const served = {
  accounts: [
    {
      handle: "hero",
      planTier: 3,
      balanceTokens: 5_000_000,
      memories: [],
      enabled: true,
    },
    {
      handle: "seeded",
      planTier: 0,
      balanceTokens: null,
      memories: ["Prefers dark mode", "Lives in Denver", ""],
      enabled: true,
    },
    {
      handle: "legend",
      planTier: 4,
      balanceTokens: null,
      memories: { seed: 7, count: 12 },
      enabled: true,
    },
    {
      handle: "retired",
      planTier: 1,
      balanceTokens: null,
      memories: [],
      enabled: false,
    },
  ],
}

describe("normalizeServerRoster", () => {
  it("maps the backend's integer tiers, null balances and disabled rows", () => {
    const roster = normalizeServerRoster(served)
    expect(roster.accounts.map((a) => a.handle)).toEqual([
      "hero",
      "seeded",
      "legend",
    ])
    const hero = roster.accounts.find((a) => a.handle === "hero")
    expect(hero?.planTier).toBe("hero")
    expect(hero?.balanceTokens).toBe(5_000_000)
    expect(hero?.memories).toBeUndefined()
    const seeded = roster.accounts.find((a) => a.handle === "seeded")
    expect(seeded?.planTier).toBe("free")
    expect(seeded?.balanceTokens).toBeUndefined()
    expect(seeded?.memories).toMatchObject({ count: 2 })
  })

  it("honors an explicit {seed, count} persona and the legend tier", () => {
    const legend = normalizeServerRoster(served).accounts.find(
      (a) => a.handle === "legend"
    )
    expect(legend?.planTier).toBe("legend")
    expect(legend?.memories).toEqual({ seed: 7, count: 12 })
  })

  it("rejects tiers outside 0..4 and malformed documents", () => {
    expect(() =>
      normalizeServerRoster({ accounts: [{ handle: "x", planTier: 9 }] })
    ).toThrow(/planTier/)
    expect(() => normalizeServerRoster({ accounts: 1 })).toThrow(/array/)
    expect(() => normalizeServerRoster(null)).toThrow()
  })
})

describe("fetchServerRoster", () => {
  it("returns the roster from a preview-mode backend", async () => {
    const calls: string[] = []
    const fetchImpl = async (input: string) => {
      calls.push(String(input))
      return new Response(JSON.stringify(served), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    }
    const roster = await fetchServerRoster(
      "https://pr-9-api.heyditto.ai/",
      fetchImpl
    )
    expect(roster?.accounts.map((a) => a.handle)).toEqual([
      "hero",
      "seeded",
      "legend",
    ])
    expect(calls).toEqual(["https://pr-9-api.heyditto.ai" + ROSTER_PATH])
  })

  it("falls back (null) on 404, malformed bodies and network errors", async () => {
    const notFound = async () => new Response("", { status: 404 })
    expect(await fetchServerRoster("https://x", notFound)).toBeNull()
    const garbage = async () => new Response('{"accounts": 1}', { status: 200 })
    expect(await fetchServerRoster("https://x", garbage)).toBeNull()
    const down = async () => {
      throw new Error("ECONNREFUSED")
    }
    expect(await fetchServerRoster("https://x", down)).toBeNull()
  })
})

describe("loadRoster and cleanup uids", () => {
  const secret = "unit-test-secret-that-is-long-enough"
  // A Backroom-managed roster the checked-in file does not describe: staff can
  // add or rename a handle at any time.
  const servedOnly = {
    accounts: [{ handle: "legend", planTier: 4, memories: [] }],
  }
  const serve = async (body: unknown) => new Response(JSON.stringify(body))
  const lookup = (over: Record<string, unknown> = {}) => ({
    scope: "be2548",
    apiURL: "https://be-2548-api.heyditto.ai",
    defaultRoster: () => defaultRoster,
    fetchImpl: () => serve(servedOnly),
    ...over,
  })

  it("prefers the served roster, then a PR-body override, then the file", async () => {
    const served = await loadRoster(lookup())
    expect(served.source).toBe("backroom")
    expect(served.roster.accounts.map((a) => a.handle)).toEqual([
      "legend",
      "onboarding-fresh",
    ])
    const override = await loadRoster(
      lookup({
        prBody: '<!-- preview-accounts {"accounts":[{"handle":"qa"}]} -->',
      })
    )
    expect(override.source).toBe("pr-body")
    expect(override.roster.accounts.map((a) => a.handle)).toEqual(["qa"])
    const down = await loadRoster(
      lookup({
        fetchImpl: async () => new Response("", { status: 404 }),
      })
    )
    expect(down.source).toBe("repo")
  })

  it("skips the served roster for Backroom lanes and an empty API URL", async () => {
    const backroom = await loadRoster(
      lookup({ scope: "br147", defaultRoster: () => backroomRoster })
    )
    expect(backroom.source).toBe("repo")
    expect(backroom.roster.accounts.some((a) => a.backroomRole)).toBe(true)
    expect((await loadRoster(lookup({ apiURL: "" }))).source).toBe("repo")
  })

  // Teardown has to look for the accounts minting actually created: on a
  // backend-only lane the sticky comment lives on the backend PR, which the
  // destroy step often has no token for, so these uids are all cleanup gets.
  it("derives the uids of the roster the mint would have used", async () => {
    const cleanup = await rosterCleanupUIDs(lookup(), secret)
    expect(cleanup.source).toBe("backroom")
    expect(cleanup.uids).toEqual([
      "preview-be2548-legend",
      "preview-be2548-onboarding-fresh",
    ])
  })

  it("reports an unresolvable roster instead of throwing", async () => {
    const cleanup = await rosterCleanupUIDs(
      lookup({ prBody: "<!-- preview-accounts {oops -->" }),
      secret
    )
    expect(cleanup.uids).toEqual([])
    expect(cleanup.error).toMatch(/not valid JSON/)
  })

  it("mints and sweeps nothing for <!-- preview-accounts none -->", async () => {
    const cleanup = await rosterCleanupUIDs(
      lookup({ prBody: "<!-- preview-accounts none -->" }),
      secret
    )
    expect(cleanup.uids).toEqual([])
    expect(cleanup.error).toBeUndefined()
  })
})

describe("renderComment provenance", () => {
  const base = {
    pr: 9,
    scope: "pr9",
    apiURL: "https://pr-9-api.heyditto.ai",
    previewURL: "https://ditto-app-dev--pr-9-abc.web.app",
    backendBranch: "feat/x",
    password: "pw",
    outcomes: [
      {
        handle: "hero",
        email: "pr9-hero@preview-test.heyditto.ai",
        uid: "preview-pr9-hero",
        planTier: "hero" as const,
        status: "ready" as const,
      },
    ],
  }

  it("names the roster source and the trimmed database", () => {
    const publicText = renderComment({
      ...base,
      rosterSource: "backroom",
      databaseMode: "trimmed",
    })
    expect(publicText).toMatch(/served by the preview backend/)
    expect(publicText).toMatch(/trimmed to allowlisted testers\./)
    expect(publicText).not.toMatch(/\bBackroom\b/)
    expect(publicText).not.toContain("Add `[db:full]`")

    const privateText = renderComment({
      ...base,
      scope: "be9",
      rosterSource: "backroom",
      databaseMode: "trimmed",
    })
    expect(privateText).toMatch(/edited in Backroom/)
    expect(privateText).toMatch(/trimmed to allowlisted testers/)
  })

  it("explains ignored stale markers in the sticky comment", () => {
    const text = renderComment({
      ...base,
      databaseMode: "trimmed",
      prTitle: "feat: preview [database:full]",
    })
    expect(text).toMatch(/Database title markers are ignored/)
  })

  it("identifies synthetic tester data in the sticky comment", () => {
    const text = renderComment({ ...base, databaseMode: "synthetic" })
    expect(text).toContain(
      "synthetic tester data with no imported production records"
    )
  })

  it("does not misreport a legacy full fallback as trimmed", () => {
    const text = renderComment({ ...base, databaseMode: "full-fallback" })
    expect(text).toMatch(
      /full production clone from a legacy coordinator fallback/
    )
    expect(text).not.toContain("Database: trimmed")
  })

  it("names the full clone and the repo fallback", () => {
    const text = renderComment({
      ...base,
      rosterSource: "repo",
      databaseMode: "full",
    })
    expect(text).toMatch(/full production clone/)
    expect(text).toMatch(/preview-test-accounts\.json/)
  })

  it("names the staff roster for Backroom-only lanes", () => {
    const text = renderComment({
      ...base,
      scope: "br147",
      rosterSource: "repo",
    })
    expect(text).toMatch(/preview-test-accounts\.backroom\.json/)
    expect(text).not.toMatch(/served no roster/)
  })

  it("omits provenance lines when unknown", () => {
    const text = renderComment(base)
    expect(text).not.toMatch(/^Roster:/m)
    expect(text).not.toMatch(/^Database:/m)
  })
})

// DITTO-702: an app lane that links Backroom has to mint someone who can pass
// Backroom's staff gate at pr-N-backroom.
describe("Backroom staff accounts on app lanes", () => {
  const secret = "unit-test-secret-that-is-long-enough"
  // Shape written by scripts/resolve-preview-services.ts.
  const artifact = (worker: string) => ({
    url: `https://0123abcd-${worker}.omni-aura.workers.dev`,
    sha: "a".repeat(40),
  })
  const withBackroom = {
    platform: artifact("console-platform"),
    admin: artifact("console-admin"),
    backroom: artifact("backroom"),
  }
  const withoutBackroom = {
    platform: artifact("console-platform"),
    admin: artifact("console-admin"),
  }
  const served = {
    accounts: [
      { handle: "hero", planTier: 3, memories: [] },
      { handle: "friend", planTier: 1, memories: [] },
    ],
  }
  const lookup = (over: Record<string, unknown> = {}) => ({
    scope: "pr3260",
    apiURL: "https://pr-3260-api.heyditto.ai",
    defaultRoster: () => defaultRoster,
    fetchImpl: async () => new Response(JSON.stringify(served)),
    ...over,
  })
  const handles = (roster: { accounts: { handle: string }[] }) =>
    roster.accounts.map((account) => account.handle)

  it("reads the link from the resolved services manifest", () => {
    expect(appLaneLinksBackroom("pr3260", { services: withBackroom })).toBe(
      true
    )
    expect(appLaneLinksBackroom("pr3260", { services: withoutBackroom })).toBe(
      false
    )
    // The resolve step only runs for branch lanes; a path with no file means
    // nothing was linked, whatever the title says.
    expect(
      appLaneLinksBackroom("pr3260", {
        services: null,
        prTitle: "feat: x [backend:b] [backroom:main]",
      })
    ).toBe(false)
  })

  it("falls back to the title marker only without a services file", () => {
    expect(
      appLaneLinksBackroom("pr3260", {
        prTitle: "feat: x [backend:b] [backroom:feat/gate]",
      })
    ).toBe(true)
    expect(
      appLaneLinksBackroom("pr3260", { prTitle: "feat: x [backend:b]" })
    ).toBe(false)
    expect(
      appLaneLinksBackroom("pr3260", { prTitle: "[backroom:a] [backroom:b]" })
    ).toBe(false)
  })

  it("never applies to br, be or local scopes", () => {
    for (const scope of ["br147", "be2548", "local-peyton"])
      expect(appLaneLinksBackroom(scope, { services: withBackroom })).toBe(
        false
      )
  })

  it("cleans up the onboarding fixture an unlinked app lane minted", async () => {
    const eleven = {
      accounts: Array.from({ length: 11 }, (_, i) => ({
        handle: `persona-${i}`,
        planTier: 1,
        memories: [],
      })),
    }
    const fetchImpl = async () => new Response(JSON.stringify(eleven))
    // Mint on a lane with no Backroom link: the fixture takes the free slot.
    const minted = await loadRoster(lookup({ fetchImpl }))
    expect(handles(minted.roster)).toContain("onboarding-fresh")
    // Teardown always passes the staff roster for app lanes.
    const cleanup = await rosterCleanupUIDs(
      lookup({ fetchImpl, backroomStaffRoster: () => backroomRoster }),
      secret
    )
    expect(cleanup.uids).toContain("preview-pr3260-onboarding-fresh")
    expect(cleanup.uids).toContain("preview-pr3260-staff-admin")
  })

  it("keeps a staff slot ahead of the onboarding fixture on a full roster", async () => {
    const eleven = {
      accounts: Array.from({ length: 11 }, (_, i) => ({
        handle: `persona-${i}`,
        planTier: 1,
        memories: [],
      })),
    }
    const full = (over: Record<string, unknown>) =>
      lookup({
        fetchImpl: async () => new Response(JSON.stringify(eleven)),
        ...over,
      })
    const withStaff = await loadRoster(
      full({ backroomStaffRoster: () => backroomRoster })
    )
    expect(handles(withStaff.roster)).toContain("staff-admin")
    expect(handles(withStaff.roster)).not.toContain("onboarding-fresh")
    expect(withStaff.roster.accounts.length).toBeLessThanOrEqual(12)
    // Without a linked Backroom the fixture still takes the free slot.
    const plain = await loadRoster(full({}))
    expect(handles(plain.roster)).toContain("onboarding-fresh")
  })

  it("adds staff-admin and staff-viewer to an app lane with Backroom", async () => {
    const minted = await loadRoster(
      lookup({ backroomStaffRoster: () => backroomRoster })
    )
    expect(minted.source).toBe("backroom")
    expect(handles(minted.roster)).toEqual([
      "hero",
      "friend",
      "onboarding-fresh",
      "encrypted",
      "staff-admin",
      "staff-viewer",
    ])
    const staff = minted.roster.accounts.filter((a) => a.backroomRole)
    expect(staff.map((a) => [a.handle, a.backroomRole])).toEqual([
      ["staff-admin", "admin"],
      ["staff-viewer", "viewer"],
    ])
    // The lane's normal handle scheme, not the br-N one.
    const emails = deriveAccounts(minted.roster, "pr3260", secret)
      .filter((a) => a.backroomRole)
      .map((a) => [a.email, a.uid])
    expect(emails).toEqual([
      [
        "pr3260-staff-admin@preview-test.heyditto.ai",
        "preview-pr3260-staff-admin",
      ],
      [
        "pr3260-staff-viewer@preview-test.heyditto.ai",
        "preview-pr3260-staff-viewer",
      ],
    ])
    // The member account stays on Backroom lanes only.
    expect(handles(minted.roster)).not.toContain("member")
  })

  it("adds them to a PR-body roster and the repo file too", async () => {
    const body = await loadRoster(
      lookup({
        prBody: '<!-- preview-accounts {"accounts":[{"handle":"qa"}]} -->',
        backroomStaffRoster: () => backroomRoster,
      })
    )
    expect(body.source).toBe("pr-body")
    expect(handles(body.roster)).toEqual(["qa", "staff-admin", "staff-viewer"])
    const repo = await loadRoster(
      lookup({ apiURL: "", backroomStaffRoster: () => backroomRoster })
    )
    expect(repo.source).toBe("repo")
    expect(handles(repo.roster)).toEqual([
      ...parseRoster(defaultRoster).accounts.map((a) => a.handle),
      "staff-admin",
      "staff-viewer",
    ])
  })

  it("adds encrypted and onboarding personas to an isolated app lane", async () => {
    const plain = await loadRoster(lookup())
    expect(handles(plain.roster)).toEqual([
      "hero",
      "friend",
      "onboarding-fresh",
      "encrypted",
    ])
    expect(plain.roster.accounts.some((a) => a.backroomRole)).toBe(false)
  })

  it.each([
    [
      "both staff handles already present",
      ["staff-admin", "staff-viewer"],
      backroomRoster,
    ],
    [
      "only the available staff handle already present",
      ["staff-admin"],
      { accounts: [{ handle: "staff-admin", backroomRole: "admin" }] },
    ],
  ])(
    "uses available capacity with %s",
    async (_, existingStaff, staffRoster) => {
      const accounts = [
        ...existingStaff.map((handle) => ({
          handle,
          planTier: 1,
          memories: [],
        })),
        ...Array.from({ length: 10 - existingStaff.length }, (_, i) => ({
          handle: `persona-${i}`,
          planTier: 1,
          memories: [],
        })),
      ]
      const minted = await loadRoster(
        lookup({
          fetchImpl: async () => new Response(JSON.stringify({ accounts })),
          backroomStaffRoster: () => staffRoster,
        })
      )
      expect(handles(minted.roster)).toContain("onboarding-fresh")
      expect(handles(minted.roster)).toContain("encrypted")
      expect(minted.roster.accounts).toHaveLength(12)
      expect(new Set(handles(minted.roster)).size).toBe(12)
    }
  )

  it("leaves a br lane on its own staff roster", async () => {
    const br = await loadRoster(
      lookup({
        scope: "br147",
        defaultRoster: () => backroomRoster,
        backroomStaffRoster: () => backroomRoster,
      })
    )
    expect(br.source).toBe("repo")
    expect(handles(br.roster)).toEqual([
      "staff-admin",
      "staff-viewer",
      "member",
    ])
  })

  it("does not duplicate a staff handle the roster already has", async () => {
    const own = await loadRoster(
      lookup({
        prBody:
          '<!-- preview-accounts {"accounts":[{"handle":"staff-admin","planTier":"free","backroomRole":"viewer"},{"handle":"qa"}]} -->',
        backroomStaffRoster: () => backroomRoster,
      })
    )
    expect(handles(own.roster)).toEqual(["staff-admin", "qa", "staff-viewer"])
    // The roster's own entry wins over the staff file's.
    expect(own.roster.accounts[0]).toMatchObject({
      planTier: "free",
      backroomRole: "viewer",
    })
    // The result is still a valid roster for the smokes that re-parse it.
    expect(() => parseRoster(own.roster)).not.toThrow()
  })

  it("keeps an opted-out roster empty and respects the account cap", async () => {
    const none = await loadRoster(
      lookup({
        prBody: "<!-- preview-accounts none -->",
        backroomStaffRoster: () => backroomRoster,
      })
    )
    expect(none.roster.accounts).toEqual([])
    const eleven = parseRoster({
      accounts: Array.from({ length: 11 }, (_, i) => ({ handle: "u" + i })),
    })
    const capped = withBackroomStaffAccounts(
      eleven,
      parseRoster(backroomRoster)
    )
    expect(handles(capped)).toEqual([...handles(eleven), "staff-admin"])
    expect(() => parseRoster(capped)).not.toThrow()
  })

  it("sweeps the staff uids when an app lane is torn down", async () => {
    const cleanup = await rosterCleanupUIDs(
      lookup({ backroomStaffRoster: () => backroomRoster }),
      secret
    )
    expect(cleanup.uids).toContain("preview-pr3260-staff-admin")
    expect(cleanup.uids).toContain("preview-pr3260-staff-viewer")
  })
})

describe("encrypted preview seed ordering", () => {
  it("defers memories until encryption is enrolled while preserving ordinary seeding", () => {
    const roster = parseRoster({
      accounts: [
        {
          handle: "encrypted",
          planTier: "hero",
          scenario: "encrypted-agents-v1",
          memories: { seed: 404, count: 6 },
        },
        {
          handle: "control",
          planTier: "hero",
          memories: { seed: 404, count: 6 },
        },
      ],
    })
    const [encrypted, control] = deriveAccounts(
      roster,
      "pr3624",
      "synthetic-secret-for-fixture-test"
    )
    expect(provisionRequestBody(encrypted, "pr3624")).not.toHaveProperty(
      "memories"
    )
    expect(provisionRequestBody(control, "pr3624")).toHaveProperty("memories", {
      seed: 404,
      count: 6,
    })
  })
})
