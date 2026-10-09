import { describe, expect, it } from "vitest"
import {
  provisionConcurrently,
  revalidateReadyAccounts,
} from "../../scripts/preview-account-provisioner"
import {
  deriveAccounts,
  parseRoster,
  observePreviewFixture,
  reusablePreviewOutcomes,
} from "../../scripts/preview-test-accounts"

describe("provisionConcurrently", () => {
  it("lets healthy personas finish while one times out", async () => {
    const completed: string[] = []
    const results = await provisionConcurrently(
      ["hero", "hung", "friend"],
      async (name) => {
        if (name === "hung") {
          await new Promise<void>(() => {})
        }
        completed.push(name)
        return name + "-ready"
      },
      { concurrency: 3, attempts: 1, timeoutMs: 10 }
    )
    expect(completed.sort()).toEqual(["friend", "hero"])
    expect(results[0].value).toBe("hero-ready")
    expect(results[1].error?.message).toContain("timed out")
    expect(results[2].value).toBe("friend-ready")
  })

  it("retries only the failed persona", async () => {
    const calls = new Map<string, number>()
    const results = await provisionConcurrently(
      ["hero", "free"],
      async (name) => {
        calls.set(name, (calls.get(name) ?? 0) + 1)
        if (name === "free" && calls.get(name) === 1) throw new Error("503")
        return "ready"
      },
      { attempts: 2, timeoutMs: 100 }
    )
    expect(calls.get("hero")).toBe(1)
    expect(calls.get("free")).toBe(2)
    expect(results.every((result) => result.value === "ready")).toBe(true)
  })
})

describe("revalidateReadyAccounts", () => {
  it("keeps an authenticated progressed fresh fixture out of the provisioning queue", async () => {
    const account = deriveAccounts(
      parseRoster({
        accounts: [
          {
            handle: "fresh",
            fixtureState: "fresh",
            balanceTokens: 1_000_000_000,
          },
        ],
      }),
      "pr3220",
      "unit-test-secret-that-is-long-enough"
    )[0]!
    const outcome = {
      handle: account.handle,
      email: account.email,
      uid: account.uid,
      planTier: account.planTier,
      status: "ready" as const,
      fixtureState: "fresh" as const,
      termsVersion: "1.0",
      aiConsentVersion: "2026-05-apple-ai-data-sharing",
    }
    const previous = reusablePreviewOutcomes(
      {
        pr: 3220,
        scope: "pr3220",
        backendSHA: "old",
        apiURL: "https://pr-3220-api.heyditto.ai",
        uids: [account.uid],
        outcomes: [outcome],
      },
      {
        pr: 3220,
        scope: "pr3220",
        backendSHA: "new",
        apiURL: "https://pr-3220-api.heyditto.ai",
        accounts: [account],
      }
    )
    const probes: string[] = []
    const result = await revalidateReadyAccounts(
      [account],
      previous,
      async (current) => {
        probes.push(current.uid)
        Object.assign(
          previous.get(current.handle)!,
          observePreviewFixture(outcome, {
            fixtureState: "mixed",
            termsVersion: "1.1",
            aiConsentVersion: outcome.aiConsentVersion,
          })
        )
      }
    )
    const provisioned: string[] = []
    await provisionConcurrently(result.pending, async (current) => {
      provisioned.push(current.uid)
    })
    expect(probes).toEqual([account.uid])
    expect(provisioned).toEqual([])
    expect(result.reusable.get("fresh")).toMatchObject({
      fixtureState: "fresh",
      observedFixtureState: "mixed",
      termsVersion: "1.1",
    })
  })

  it("resumes a rerun with only failed personas pending", async () => {
    const accounts = deriveAccounts(
      parseRoster({
        accounts: [
          { handle: "hero", planTier: "hero" },
          { handle: "free", planTier: "free" },
        ],
      }),
      "pr42",
      "unit-test-secret-that-is-long-enough"
    )
    const [hero, free] = accounts
    const prior = reusablePreviewOutcomes(
      {
        pr: 42,
        scope: "pr42",
        backendSHA: "abc123",
        apiURL: "https://staging-api.heyditto.ai",
        uids: accounts.map((account) => account.uid),
        outcomes: [
          {
            handle: hero.handle,
            email: hero.email,
            uid: hero.uid,
            planTier: hero.planTier,
            status: "ready",
            fixtureState: "ready",
            termsVersion: "1.0",
            aiConsentVersion: "2026-05-apple-ai-data-sharing",
          },
          {
            handle: free.handle,
            email: free.email,
            uid: free.uid,
            planTier: free.planTier,
            status: "failed",
          },
        ],
      },
      {
        pr: 42,
        scope: "pr42",
        backendSHA: "abc123",
        apiURL: "https://staging-api.heyditto.ai",
        accounts,
      }
    )
    const result = await revalidateReadyAccounts(
      accounts,
      prior,
      async () => {}
    )
    expect(result.reusable.get("hero")).toBe(prior.get("hero"))
    expect(result.pending.map((account) => account.handle)).toEqual(["free"])
    expect(hero.password).toBe(accounts[1].password)
  })

  it("keeps live ready personas and retries only missing or stale ones", async () => {
    const accounts = [
      { handle: "hero" },
      { handle: "free" },
      { handle: "friend" },
    ]
    const previous = new Map([
      ["hero", { credential: "stable-hero" }],
      ["free", { credential: "stale-free" }],
    ])
    const checked: string[] = []
    const result = await revalidateReadyAccounts(
      accounts,
      previous,
      async (account) => {
        checked.push(account.handle)
        if (account.handle === "free") throw new Error("V2 grant missing")
      }
    )
    expect(checked.sort()).toEqual(["free", "hero"])
    expect(result.reusable.get("hero")).toBe(previous.get("hero"))
    expect(result.reusable.has("free")).toBe(false)
    expect(result.pending.map((account) => account.handle)).toEqual([
      "free",
      "friend",
    ])
    expect(result.stale).toEqual(["free"])
    expect(previous.has("free")).toBe(true)
  })

  it("does not let one stalled ready-state probe block the roster", async () => {
    const accounts = [{ handle: "hero" }, { handle: "hung" }]
    const result = await revalidateReadyAccounts(
      accounts,
      new Map(accounts.map((account) => [account.handle, account.handle])),
      async (account) => {
        if (account.handle === "hung") await new Promise<void>(() => {})
      },
      10
    )
    expect([...result.reusable.keys()]).toEqual(["hero"])
    expect(result.pending.map((account) => account.handle)).toEqual(["hung"])
  })
})
