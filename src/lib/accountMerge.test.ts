import { describe, expect, it, vi } from "vitest"
import type {
  AccountMergePreview,
  AccountMergeRequest,
  MergeSourceSpace,
} from "@/api/accountMerge"
import { AccountMergeRequestsSchema } from "@/api/accountMerge"
import { EMPTY_SPACE_MERGE_SUMMARY } from "@/api/spaceMerge"
import {
  buildMergePlan,
  canContinue,
  confirmTargetForMergeAccount,
  defaultSpaceChoices,
  emailsMatch,
  incomingPendingMergeRequests,
  mergeHistory,
  mergeLocks,
  mergeRunMode,
  personalSpaceDefaultName,
  planIssues,
  reviewBlockReason,
  runAccountMerge,
  spaceNameMatches,
  visibleMergeRequests,
  type WizardGate,
} from "./accountMerge"

const space = (
  source: string,
  name: string,
  main = false
): MergeSourceSpace => ({
  source,
  appId: main ? "" : source,
  name,
  main,
  summary: EMPTY_SPACE_MERGE_SUMMARY,
})

const PERSONAL = space("main", "Personal Space", true)
const WORK = space("app-work", "Work")

const preview = (
  spaces: MergeSourceSpace[],
  defaultPlan: AccountMergePreview["defaultPlan"] = { spaces: [] }
): AccountMergePreview => ({
  account: { uid: "src", email: "me@gmail.com", displayName: "Christian" },
  spaces,
  credits: 0,
  blockers: [],
  notMoved: [],
  defaultPlan,
})

const request = (
  overrides: Partial<AccountMergeRequest> = {}
): AccountMergeRequest => ({
  id: "req-1",
  source: { uid: "src", email: "me@gmail.com", displayName: "" },
  target: { uid: "dst", email: "hello@simplish.ai", displayName: "" },
  plan: { spaces: [] },
  status: "pending",
  stage: "requested",
  role: "source",
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
  summary: { spaces: [], credits: 0, notMoved: [] },
  ...overrides,
})

describe("account merge plan defaults", () => {
  it("combines the personal Space and moves every other Space whole", () => {
    const choices = defaultSpaceChoices(preview([PERSONAL, WORK]))
    expect(choices.main).toEqual({
      action: "merge",
      into: "main",
      name: "Christian's personal Space",
    })
    expect(choices["app-work"]).toMatchObject({ action: "move" })
  })

  it("takes the backend's default plan and name where it gives one", () => {
    const choices = defaultSpaceChoices(
      preview([PERSONAL, WORK], {
        spaces: [
          { source: "main", action: "move", name: "Gmail memories" },
          { source: "app-work", action: "merge", into: "main" },
        ],
      })
    )
    expect(choices.main).toMatchObject({
      action: "move",
      name: "Gmail memories",
    })
    expect(choices["app-work"]).toMatchObject({
      action: "merge",
      into: "main",
    })
  })

  it("names the moved personal Space after the email when there is no name", () => {
    expect(
      personalSpaceDefaultName({ displayName: " ", email: "a@b.co" })
    ).toBe("a@b.co's personal Space")
  })
})

describe("buildMergePlan", () => {
  it("decides every source Space exactly once", () => {
    const plan = buildMergePlan(
      [PERSONAL, WORK],
      defaultSpaceChoices(preview([PERSONAL, WORK])),
      []
    )
    expect(plan.spaces).toEqual([
      { source: "main", action: "merge", into: "main" },
      { source: "app-work", action: "move" },
    ])
  })

  it("sends the trimmed name only for a moved personal Space", () => {
    const plan = buildMergePlan(
      [PERSONAL, WORK],
      {
        main: { action: "move", into: "main", name: "  Gmail  " },
        "app-work": { action: "move", into: "main", name: "ignored" },
      },
      []
    )
    expect(plan.spaces).toEqual([
      { source: "main", action: "move", name: "Gmail" },
      { source: "app-work", action: "move" },
    ])
  })

  it("merges into a target Space only when the target owns it", () => {
    const choices = {
      main: { action: "merge" as const, into: "main", name: "" },
      "app-work": { action: "merge" as const, into: "target-space", name: "" },
    }
    expect(
      buildMergePlan([PERSONAL, WORK], choices, ["target-space"]).spaces[1]
    ).toEqual({ source: "app-work", action: "merge", into: "target-space" })
    // Unknown here (the target isn't signed in): its personal Space instead.
    expect(buildMergePlan([PERSONAL, WORK], choices, []).spaces[1]).toEqual({
      source: "app-work",
      action: "merge",
      into: "main",
    })
  })

  it("flags a moved personal Space without a usable name", () => {
    expect(
      planIssues([PERSONAL], {
        main: { action: "move", into: "main", name: "  " },
      })
    ).toEqual({ main: "name_required" })
    expect(
      planIssues([PERSONAL], {
        main: { action: "move", into: "main", name: "x".repeat(121) },
      })
    ).toEqual({ main: "name_too_long" })
    expect(
      planIssues([PERSONAL], {
        main: { action: "merge", into: "main", name: "" },
      })
    ).toEqual({})
  })
})

describe("typed confirmation", () => {
  it("matches the source email in any letter case, trimmed", () => {
    expect(emailsMatch("  Me@Gmail.COM ", "me@gmail.com")).toBe(true)
    expect(emailsMatch("me@gmail.co", "me@gmail.com")).toBe(false)
    expect(emailsMatch("", "")).toBe(false)
  })

  it("matches a Space name in any letter case, trimmed", () => {
    expect(spaceNameMatches(" Research ", "Research")).toBe(true)
    expect(spaceNameMatches("research", "Research")).toBe(true)
    expect(spaceNameMatches("Researc", "Research")).toBe(false)
    expect(spaceNameMatches("", " ")).toBe(false)
  })
})

describe("wizard step gating", () => {
  const ready: WizardGate = {
    hasOtherAccount: true,
    previewReady: true,
    blocked: false,
    planValid: true,
    confirmed: true,
    running: false,
  }

  it("needs the other account before leaving the first step", () => {
    expect(canContinue("accounts", { ...ready, hasOtherAccount: false })).toBe(
      false
    )
    expect(canContinue("accounts", ready)).toBe(true)
  })

  it("never continues past Spaces or review while blocked", () => {
    expect(canContinue("spaces", { ...ready, blocked: true })).toBe(false)
    expect(canContinue("review", { ...ready, blocked: true })).toBe(false)
    expect(canContinue("spaces", ready)).toBe(true)
  })

  it("needs a valid plan, a loaded preview and the typed email to merge", () => {
    expect(canContinue("spaces", { ...ready, planValid: false })).toBe(false)
    expect(canContinue("spaces", { ...ready, previewReady: false })).toBe(false)
    expect(canContinue("review", { ...ready, confirmed: false })).toBe(false)
    expect(canContinue("review", { ...ready, running: true })).toBe(false)
    expect(canContinue("review", ready)).toBe(true)
    // A restored draft whose other account is gone can't continue.
    expect(canContinue("spaces", { ...ready, hasOtherAccount: false })).toBe(
      false
    )
    expect(canContinue("review", { ...ready, hasOtherAccount: false })).toBe(
      false
    )
  })
})

describe("review block reason", () => {
  const ready: WizardGate = {
    hasOtherAccount: true,
    previewReady: true,
    blocked: false,
    planValid: true,
    confirmed: true,
    running: false,
  }

  it("names why the last step can't run, and agrees with canContinue", () => {
    expect(reviewBlockReason(ready)).toBeUndefined()
    const cases: [Partial<WizardGate>, string][] = [
      [{ running: true }, "running"],
      [{ hasOtherAccount: false }, "other_account"],
      [{ previewReady: false }, "preview"],
      [{ blocked: true }, "blocked"],
      [{ planValid: false }, "plan"],
      [{ confirmed: false }, "confirm"],
    ]
    for (const [change, reason] of cases) {
      const gate = { ...ready, ...change }
      expect(reviewBlockReason(gate)).toBe(reason)
      expect(canContinue("review", gate)).toBe(false)
    }
  })
})

describe("runAccountMerge", () => {
  it("creates as the source then approves as the target when both are here", async () => {
    const create = vi.fn(async () => ({ ok: request() }))
    const approve = vi.fn(async (id: string) => ({
      ok: request({ id, status: "running", stage: "data_moved" }),
    }))
    expect(mergeRunMode(true)).toBe("both_on_device")
    const outcome = await runAccountMerge({ create, approve })
    expect(create).toHaveBeenCalledTimes(1)
    expect(approve).toHaveBeenCalledWith("req-1")
    expect(outcome).toMatchObject({ ok: true, outcome: "merged" })
  })

  it("only creates when the target isn't signed in here", async () => {
    const create = vi.fn(async () => ({ ok: request() }))
    expect(mergeRunMode(false)).toBe("source_only")
    const outcome = await runAccountMerge({ create, approve: null })
    expect(create).toHaveBeenCalledTimes(1)
    expect(outcome).toMatchObject({ ok: true, outcome: "awaiting_target" })
  })

  it("waits for the target when an earlier attempt created the request and the target left", async () => {
    const create = vi.fn(async () => ({ ok: request() }))
    const outcome = await runAccountMerge({
      existingRequestId: "req-1",
      create,
      approve: null,
    })
    expect(create).not.toHaveBeenCalled()
    expect(outcome).toEqual({
      ok: true,
      outcome: "awaiting_target",
      requestId: "req-1",
      request: undefined,
    })
  })

  it("reports a failed create and never approves", async () => {
    const approve = vi.fn()
    const error = new Error("refused")
    const outcome = await runAccountMerge({
      create: async () => ({ err: error }),
      approve,
    })
    expect(outcome).toEqual({ ok: false, phase: "create", error })
    expect(approve).not.toHaveBeenCalled()
  })

  it("keeps the request id when only the approval failed, and retries approval alone", async () => {
    const create = vi.fn(async () => ({ ok: request() }))
    const error = new Error("busy")
    const first = await runAccountMerge({
      create,
      approve: async () => ({ err: error }),
    })
    expect(first).toEqual({
      ok: false,
      phase: "approve",
      error,
      requestId: "req-1",
    })
    const approve = vi.fn(async () => ({
      ok: request({ status: "running" }),
    }))
    const second = await runAccountMerge({
      existingRequestId: "req-1",
      create,
      approve,
    })
    expect(create).toHaveBeenCalledTimes(1)
    expect(approve).toHaveBeenCalledWith("req-1")
    expect(second).toMatchObject({ ok: true, outcome: "merged" })
  })
})

describe("visibleMergeRequests", () => {
  const now = Date.parse("2026-11-10T12:00:00Z")
  it("shows live requests and recent failures; finished merges are history", () => {
    const shown = visibleMergeRequests(
      [
        request({ id: "live", expiresAt: "2026-11-11T00:00:00Z" }),
        request({ id: "lapsed", expiresAt: "2026-11-10T00:00:00Z" }),
        request({ id: "running", status: "running" }),
        request({
          id: "done",
          status: "completed",
          completedAt: "2026-11-08T00:00:00Z",
        }),
        request({
          id: "old",
          status: "completed",
          completedAt: "2026-10-01T00:00:00Z",
        }),
        request({ id: "cancelled", status: "cancelled" }),
      ],
      now
    )
    expect(shown.map((r) => r.id)).toEqual(["live", "running"])
  })
  it("keeps every finished merge in the history, newest first", () => {
    const history = mergeHistory([
      request({
        id: "old",
        status: "completed",
        completedAt: "2026-10-01T00:00:00Z",
      }),
      request({ id: "live", expiresAt: "2026-11-11T00:00:00Z" }),
      request({
        id: "done",
        status: "completed",
        completedAt: "2026-11-08T00:00:00Z",
      }),
    ])
    expect(history.map((r) => r.id)).toEqual(["done", "old"])
  })
})

describe("merge request summary", () => {
  const base = {
    id: "r",
    source: { uid: "s", email: "s@x.co", displayName: "S" },
    target: { uid: "t", email: "t@x.co", displayName: "T" },
    plan: { spaces: [] },
    status: "pending",
    stage: "requested",
    role: "target",
    expiresAt: "2026-11-11T00:00:00Z",
    result: {},
  }

  it("reads the source's preview the request carries", () => {
    const parsed = AccountMergeRequestsSchema.parse({
      requests: [
        {
          ...base,
          summary: {
            spaces: [
              {
                source: "main",
                name: "Personal Space",
                main: true,
                summary: { memories: 3, threads: 1, files: 0 },
              },
            ],
            credits: 5_000_000_000,
            notMoved: [{ code: "api_keys", count: 2 }],
          },
        },
      ],
    })
    expect(parsed.requests[0].summary.credits).toBe(5_000_000_000)
    expect(parsed.requests[0].summary.spaces[0].summary.memories).toBe(3)
    expect(parsed.requests[0].summary.notMoved[0].code).toBe("api_keys")
  })

  it("reads an older backend's request, without a summary, as empty", () => {
    for (const summary of [undefined, null, "bad"]) {
      const parsed = AccountMergeRequestsSchema.parse({
        requests: [{ ...base, summary }],
      })
      expect(parsed.requests[0].summary).toEqual({
        spaces: [],
        credits: 0,
        notMoved: [],
      })
    }
  })
})

describe("mergeLocks", () => {
  it("blocks a new account merge while an outgoing request is open or a merge is running/finishing", () => {
    expect(
      mergeLocks([request({ role: "source", status: "pending" })])
    ).toEqual({
      accountMergeOpen: true,
      accountMergeRunning: false,
    })
    expect(mergeLocks([request({ status: "running" })])).toEqual({
      accountMergeOpen: true,
      accountMergeRunning: true,
    })
    expect(
      mergeLocks([request({ status: "failed", errorCode: "finish_failed" })])
        .accountMergeOpen
    ).toBe(true)
  })

  it("does not block starting a merge when only incoming pending requests exist", () => {
    expect(
      mergeLocks([request({ role: "target", status: "pending" })])
    ).toEqual({
      accountMergeOpen: false,
      accountMergeRunning: false,
    })
  })

  it("sorts incoming pending merge requests newest first", () => {
    const now = Date.parse("2026-11-10T12:00:00Z")
    const sorted = incomingPendingMergeRequests(
      [
        request({
          id: "older",
          role: "target",
          status: "pending",
          sourceApprovedAt: "2026-11-10T08:00:00Z",
          expiresAt: "2026-11-11T08:00:00Z",
        }),
        request({
          id: "outgoing",
          role: "source",
          status: "pending",
          sourceApprovedAt: "2026-11-10T11:00:00Z",
          expiresAt: "2026-11-11T11:00:00Z",
        }),
        request({
          id: "newest",
          role: "target",
          status: "pending",
          sourceApprovedAt: "2026-11-10T10:00:00Z",
          expiresAt: "2026-11-11T10:00:00Z",
        }),
      ],
      now
    )
    expect(sorted.map((r) => r.id)).toEqual(["newest", "older"])
  })

  it("leaves both open when requests are finished, cancelled or absent", () => {
    for (const requests of [
      [],
      [request({ status: "completed" })],
      [request({ status: "cancelled" })],
      [request({ status: "failed", errorCode: "other" })],
      // Expired (hidden, so nothing to cancel) while still pending.
      [
        request({
          status: "pending",
          expiresAt: new Date(Date.now() - 60_000).toISOString(),
        }),
      ],
    ])
      expect(mergeLocks(requests)).toEqual({
        accountMergeOpen: false,
        accountMergeRunning: false,
      })
  })
})

describe("confirmTargetForMergeAccount", () => {
  it("uses email when present, displayName for wallet-only accounts, and DELETE when both are blank", () => {
    expect(
      confirmTargetForMergeAccount({
        email: "user@example.com",
        displayName: "Peyton",
      })
    ).toBe("user@example.com")
    expect(
      confirmTargetForMergeAccount({
        email: "",
        displayName: "Peyton",
      })
    ).toBe("Peyton")
    expect(
      confirmTargetForMergeAccount({
        email: null,
        displayName: "  ",
      })
    ).toBe("DELETE")
    expect(emailsMatch("delete", confirmTargetForMergeAccount({}))).toBe(true)
  })
})
