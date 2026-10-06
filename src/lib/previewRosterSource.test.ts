import { describe, expect, it } from "vitest"
import backroomRoster from "../../scripts/preview-test-accounts.backroom.json"
import defaultRoster from "../../scripts/preview-test-accounts.json"
import {
  fetchServerRoster,
  loadRoster,
  normalizeServerRoster,
  renderComment,
  ROSTER_PATH,
  rosterCleanupUIDs,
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
    const text = renderComment({
      ...base,
      rosterSource: "backroom",
      databaseMode: "trimmed",
    })
    expect(text).toMatch(/edited in Backroom/)
    expect(text).toMatch(/trimmed to allowlisted testers/)
    expect(text).toMatch(/\[db:full\]/)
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
