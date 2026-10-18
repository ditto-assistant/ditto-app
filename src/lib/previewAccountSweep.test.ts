import { describe, expect, it } from "vitest"
import {
  deleteFirebaseUsers,
  listFirebaseUsers,
} from "../../scripts/firebase-auth-users"
import {
  classifyLogin,
  LOCAL_LOGIN_PATTERN,
  planSweep,
  PREVIEW_LOGIN_PATTERN,
  type PRState,
  pullRequestState,
  scopeLogins,
  scopePR,
  scopesToResolve,
  type SweepUser,
} from "../../scripts/preview-account-sweep-core"

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.UTC(2026, 9, 18)
const domain = "@preview-test.heyditto.ai"

/** A login exactly as the mint creates it: uid `preview-<local part>`. */
function login(local: string, createdAt = NOW - 90 * DAY): SweepUser {
  return { uid: "preview-" + local, email: local + domain, createdAt }
}

const states = new Map<string, PRState>([
  ["pr12", "CLOSED"],
  ["pr13", "MERGED"],
  ["pr14", "OPEN"],
  ["be12", "MERGED"],
  ["br7", "CLOSED"],
  ["pr15", "UNKNOWN"],
])

function verdict(user: SweepUser, onlyScope?: string) {
  return classifyLogin(user, states, { now: NOW, onlyScope })
}

describe("preview login pattern", () => {
  it("is the reserved-domain scope regex from DITTO-1051", () => {
    expect(PREVIEW_LOGIN_PATTERN.source).toBe(
      "^((?:pr|be|br)[1-9][0-9]*)-[a-z0-9-]+@preview-test\\.heyditto\\.ai$"
    )
  })
})

describe("classifyLogin never selects", () => {
  it.each([
    ["a real user", { uid: "abc123", email: "person@gmail.com" }],
    ["no email", { uid: "preview-pr12-hero" }],
    ["an empty email", { uid: "preview-pr12-hero", email: "" }],
    [
      "a scope-shaped address on another domain",
      { uid: "preview-pr12-hero", email: "pr12-hero@gmail.com" },
    ],
    [
      "a lookalike domain suffix",
      {
        uid: "preview-pr12-hero",
        email: "pr12-hero@preview-test.heyditto.ai.evil.com",
      },
    ],
    [
      "a subdomain of the reserved domain",
      {
        uid: "preview-pr12-hero",
        email: "pr12-hero@x.preview-test.heyditto.ai",
      },
    ],
    [
      "a domain that merely ends the same way",
      {
        uid: "preview-pr12-hero",
        email: "pr12-hero@notpreview-test.heyditto.ai",
      },
    ],
    [
      "an upper-cased address Firebase would never have stored",
      { uid: "preview-pr12-hero", email: "PR12-HERO@PREVIEW-TEST.HEYDITTO.AI" },
    ],
    [
      "an omniaura staff address",
      { uid: "staff", email: "peyton@omniaura.ai" },
    ],
  ])("%s", (_, user) => {
    expect(verdict(user as SweepUser).kind).toBe("non-preview")
  })

  it("an OPEN PR's logins", () => {
    expect(verdict(login("pr14-hero"))).toEqual({
      kind: "spare",
      scope: "pr14",
      reason: "open",
    })
  })

  it("a scope whose PR state is UNKNOWN or was never read", () => {
    expect(verdict(login("pr15-hero"))).toMatchObject({
      kind: "spare",
      reason: "unknown-state",
    })
    expect(verdict(login("pr999-hero"))).toMatchObject({
      kind: "spare",
      scope: "pr999",
      reason: "unknown-state",
    })
  })

  it("a closed scope's login whose uid is not the minted one", () => {
    expect(
      verdict({ uid: "someone-else", email: "pr12-hero" + domain })
    ).toMatchObject({ kind: "spare", reason: "uid-mismatch" })
    expect(
      verdict({ uid: "preview-pr12-other", email: "pr12-hero" + domain })
    ).toMatchObject({ kind: "spare", reason: "uid-mismatch" })
  })

  it.each([
    "qa-hero",
    "staging-hero",
    "pr0-hero",
    "pr012-hero",
    "pr12",
    "pr12-",
    "pr12_hero",
    "prx-hero",
    "fe12-hero",
    "pr12-Hero",
  ])("unscoped reserved-domain login %s", (local) => {
    expect(verdict(login(local))).toEqual({ kind: "spare", reason: "unscoped" })
  })

  it("logins outside the requested scope, including pr123 for pr12", () => {
    expect(verdict(login("pr123-hero"), "pr12")).toMatchObject({
      kind: "spare",
      reason: "other-scope",
    })
    expect(verdict(login("be12-hero"), "pr12")).toMatchObject({
      kind: "spare",
      reason: "other-scope",
    })
    expect(verdict(login("local-peyton-hero"), "pr12")).toMatchObject({
      kind: "spare",
      reason: "other-scope",
    })
  })

  it("recent or undated local logins", () => {
    expect(verdict(login("local-peyton-hero", NOW - 29 * DAY))).toEqual({
      kind: "spare",
      reason: "local-recent",
    })
    expect(verdict(login("local-peyton-hero", NOW - 30 * DAY))).toEqual({
      kind: "spare",
      reason: "local-recent",
    })
    for (const createdAt of [undefined, 0, Number.NaN])
      expect(
        verdict({ ...login("local-peyton-hero"), createdAt })
      ).toMatchObject({ kind: "spare", reason: "local-no-created-at" })
  })
})

describe("classifyLogin selects", () => {
  it("CLOSED and MERGED PRs across all three repositories", () => {
    expect(verdict(login("pr12-hero"))).toEqual({
      kind: "delete",
      scope: "pr12",
      reason: "closed",
    })
    expect(verdict(login("pr13-free"))).toMatchObject({ reason: "merged" })
    expect(verdict(login("be12-staff-admin"))).toMatchObject({
      kind: "delete",
      scope: "be12",
    })
    expect(verdict(login("br7-member"))).toMatchObject({
      kind: "delete",
      scope: "br7",
    })
  })

  it("only the requested scope when one is given", () => {
    expect(verdict(login("pr12-hero"), "pr12").kind).toBe("delete")
  })

  it("local logins older than the limit", () => {
    expect(verdict(login("local-peyton-hero", NOW - 31 * DAY))).toEqual({
      kind: "delete",
      scope: "local",
      reason: "local-expired",
    })
    expect(
      classifyLogin(login("local-peyton-hero", NOW - 8 * DAY), states, {
        now: NOW,
        localMaxAgeDays: 7,
      }).kind
    ).toBe("delete")
  })
})

describe("planSweep", () => {
  const users: SweepUser[] = [
    { uid: "real-1", email: "person@gmail.com" },
    { uid: "real-2" },
    login("pr12-hero"),
    login("pr12-free"),
    login("pr13-hero"),
    login("pr14-hero"),
    login("pr15-hero"),
    login("be12-hero"),
    login("qa-hero"),
    login("local-peyton-hero", NOW - 40 * DAY),
    login("local-peyton-free", NOW - 2 * DAY),
    { uid: "wrong", email: "br7-hero" + domain },
  ]
  const plan = planSweep(users, states, { now: NOW })

  it("counts every account and accounts for every preview login", () => {
    expect(plan.inspected).toBe(12)
    expect(plan.preview).toBe(10)
    const spared = [...plan.spared.values()].reduce((a, b) => a + b, 0)
    expect(plan.selected.length + spared).toBe(plan.preview)
  })

  it("selects exactly the closed, merged and expired-local logins", () => {
    expect(plan.selected.map((user) => user.uid).sort()).toEqual([
      "preview-be12-hero",
      "preview-local-peyton-hero",
      "preview-pr12-free",
      "preview-pr12-hero",
      "preview-pr13-hero",
    ])
    expect(Object.fromEntries(plan.selectedByScope)).toEqual({
      be12: 1,
      local: 1,
      pr12: 2,
      pr13: 1,
    })
  })

  it("reports why the rest were spared", () => {
    expect(Object.fromEntries(plan.spared)).toEqual({
      open: 1,
      "unknown-state": 1,
      unscoped: 1,
      "local-recent": 1,
      "uid-mismatch": 1,
    })
    expect(plan.unknownScopes).toEqual(["pr15"])
  })

  it("selects nothing when no state was read", () => {
    const blind = planSweep(users, new Map(), { now: NOW })
    expect(blind.selected.map((user) => user.uid)).toEqual([
      "preview-local-peyton-hero",
    ])
    // br7's only login fails the uid check before its state is consulted.
    expect(blind.unknownScopes).toEqual([
      "be12",
      "pr12",
      "pr13",
      "pr14",
      "pr15",
    ])
  })

  it("never selects outside the reserved domain over a random corpus", () => {
    const locals = ["pr", "be", "br", "local-", "qa-", "x"].flatMap((p) =>
      ["1-a", "12-b-c", "0-a", "7-", "13-z9"].map((s) => p + s)
    )
    const domains = [
      domain,
      "@gmail.com",
      "@preview-test.heyditto.ai.evil.com",
      "@heyditto.ai",
      "",
    ]
    const corpus: SweepUser[] = []
    for (const local of locals)
      for (const d of domains)
        corpus.push(
          { uid: "preview-" + local, email: local + d, createdAt: 1 },
          { uid: local, email: local + d, createdAt: 1 }
        )
    const all = new Map<string, PRState>(
      scopesToResolve(corpus).map((scope) => [scope, "CLOSED"])
    )
    const result = planSweep(corpus, all, { now: NOW })
    expect(result.selected.length).toBeGreaterThan(0)
    for (const user of result.selected) {
      expect(user.email!.endsWith(domain)).toBe(true)
      expect(
        PREVIEW_LOGIN_PATTERN.test(user.email!) ||
          LOCAL_LOGIN_PATTERN.test(user.email!)
      ).toBe(true)
      expect(user.uid).toBe("preview-" + user.email!.slice(0, -domain.length))
    }
  })
})

describe("scope helpers", () => {
  it("maps scopes to their repositories", () => {
    expect(scopePR("pr3360")).toEqual({
      repo: "ditto-assistant/ditto-app",
      number: 3360,
    })
    expect(scopePR("be2633")?.repo).toBe("ditto-assistant/backend")
    expect(scopePR("br4")?.repo).toBe("ditto-assistant/backroom")
    for (const bad of ["pr0", "local-peyton", "qa", "pr12x", "PR12", ""])
      expect(scopePR(bad)).toBeNull()
  })

  it("lists each scope once, filtered to one scope on request", () => {
    const users = [
      login("pr12-a"),
      login("pr12-b"),
      login("pr123-a"),
      login("local-x-a"),
      { uid: "u", email: "pr9-a@gmail.com" },
    ]
    expect(scopesToResolve(users)).toEqual(["pr12", "pr123"])
    expect(scopesToResolve(users, "pr12")).toEqual(["pr12"])
  })

  it("scopeLogins takes exactly one scope's minted logins", () => {
    const users = [
      login("pr12-hero"),
      login("pr12-legacy-handle"),
      login("pr123-hero"),
      { uid: "preview-pr12-x", email: "pr12-x@gmail.com" },
      { uid: "other", email: "pr12-y" + domain },
    ]
    expect(scopeLogins(users, "pr12").map((user) => user.uid)).toEqual([
      "preview-pr12-hero",
      "preview-pr12-legacy-handle",
    ])
    expect(() => scopeLogins(users, "local-peyton")).toThrow()
  })
})

describe("pullRequestState", () => {
  const repo = "ditto-assistant/backend"
  const base = { base: { repo: { full_name: repo } }, number: 12 }

  it("reads open, closed and merged", () => {
    expect(pullRequestState({ ...base, state: "open" }, repo, 12)).toBe("OPEN")
    expect(
      pullRequestState({ ...base, state: "closed", merged_at: null }, repo, 12)
    ).toBe("CLOSED")
    expect(
      pullRequestState(
        { ...base, state: "closed", merged_at: "2026-10-01T00:00:00Z" },
        repo,
        12
      )
    ).toBe("MERGED")
  })

  it("is UNKNOWN for anything that is not this PR", () => {
    expect(pullRequestState(null, repo, 12)).toBe("UNKNOWN")
    expect(pullRequestState({ ...base, state: "closed" }, repo, 13)).toBe(
      "UNKNOWN"
    )
    expect(
      pullRequestState(
        { ...base, state: "closed" },
        "ditto-assistant/ditto-app",
        12
      )
    ).toBe("UNKNOWN")
    expect(pullRequestState({ ...base, state: "draft" }, repo, 12)).toBe(
      "UNKNOWN"
    )
    expect(pullRequestState({ number: 12, state: "closed" }, repo, 12)).toBe(
      "UNKNOWN"
    )
  })
})

describe("Firebase admin REST", () => {
  const admin = { projectId: "ditto-app-dev", token: "t" }

  function fakeFetch(
    responses: { status?: number; body: unknown }[],
    calls: { url: string; init?: RequestInit }[]
  ): typeof fetch {
    return (async (url: string, init?: RequestInit) => {
      calls.push({ url, init })
      const next = responses.shift()!
      return new Response(JSON.stringify(next.body), {
        status: next.status ?? 200,
      })
    }) as unknown as typeof fetch
  }

  it("pages through every user", async () => {
    const calls: { url: string }[] = []
    const users = await listFirebaseUsers(
      admin,
      fakeFetch(
        [
          {
            body: {
              users: [{ localId: "a", email: "a@x", createdAt: "1000" }],
              nextPageToken: "p2",
            },
          },
          { body: { users: [{ localId: "b" }] } },
        ],
        calls
      )
    )
    expect(users).toEqual([
      { uid: "a", email: "a@x", createdAt: 1000 },
      { uid: "b", email: undefined, createdAt: undefined },
    ])
    expect(calls[1].url).toContain("nextPageToken=p2")
  })

  it("throws rather than returning a partial listing", async () => {
    await expect(
      listFirebaseUsers(
        admin,
        fakeFetch(
          [
            { body: { users: [{ localId: "a" }], nextPageToken: "p2" } },
            { status: 503, body: {} },
          ],
          []
        )
      )
    ).rejects.toThrow(/503/)
  })

  it("batch-deletes and reports per-user failures", async () => {
    const calls: { url: string; init?: RequestInit }[] = []
    const result = await deleteFirebaseUsers(
      admin,
      ["a", "b", "c", "d"],
      fakeFetch(
        [
          {
            body: {
              errors: [
                { index: 1, message: "INSUFFICIENT_PERMISSION" },
                { index: 3, message: "USER_NOT_FOUND" },
              ],
            },
          },
        ],
        calls
      )
    )
    // An already-deleted user is not a failure, and is not counted as
    // deleted by this call either.
    expect(result).toEqual({
      deleted: 2,
      failed: [{ uid: "b", message: "INSUFFICIENT_PERMISSION" }],
    })
    expect(calls[0].url).toMatch(/accounts:batchDelete$/)
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      localIds: ["a", "b", "c", "d"],
      force: true,
    })
  })
})
