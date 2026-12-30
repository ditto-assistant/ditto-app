import type { User } from "firebase/auth"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { getErrorCode, getErrorStatus } from "@/types/errors"
import { fetchDittoAPI } from "../mockFetchDittoAPI"
import {
  SIM_GMAIL_ACCOUNT,
  SIM_PRIMARY_ACCOUNT,
  SIM_REMOTE_ACCOUNT,
} from "../simulatorAccounts"
import { resetAccountMergeSimulatorState } from "./accountMerge"
import {
  personalGraphs,
  resetWorkspaceSimulatorState,
  workspace,
} from "./workspaceState"

const networkGuard = vi.fn().mockRejectedValue(new Error("Network escaped"))

beforeEach(() => {
  resetWorkspaceSimulatorState()
  resetAccountMergeSimulatorState()
  networkGuard.mockClear()
  vi.stubGlobal("fetch", networkGuard)
})
afterEach(() => {
  expect(networkGuard).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
})

it("does not preview or merge a Space that was deleted", async () => {
  const space = personalGraphs()[0]
  expect(space).toBeDefined()
  workspace.deletedKnowledgeGraphs.add(space!.appID)
  const result = await fetchDittoAPI(
    `/api/v5/graphs/${space!.appID}/merge?into=main`,
    z.unknown()
  )
  expect(getErrorStatus(result.err)).toBe(404)
})

it("refuses an account merge into a Space the target does not own", async () => {
  const space = personalGraphs()[0]
  expect(space).toBeDefined()
  const create = (into: string) =>
    fetchDittoAPI("/api/v5/account-merge", z.unknown(), {
      method: "POST",
      body: {
        targetEmail: SIM_GMAIL_ACCOUNT.email,
        confirmEmail: SIM_PRIMARY_ACCOUNT.email,
        plan: { spaces: [{ source: space!.appID, action: "merge", into }] },
      },
    })
  const refused = await create("sim-not-the-targets-space")
  expect(getErrorCode(refused.err)).toBe("account_merge_invalid")
  // Nor into one of the target's Spaces that was deleted.
  workspace.deletedKnowledgeGraphs.add("sim-gmail-work")
  const deleted = await create("sim-gmail-work")
  expect(getErrorCode(deleted.err)).toBe("account_merge_invalid")
  workspace.deletedKnowledgeGraphs.delete("sim-gmail-work")
  const accepted = await create("main")
  expect(accepted.err).toBeUndefined()
})

it("refuses approval once the target deleted the destination Space", async () => {
  const space = personalGraphs()[0]
  expect(space).toBeDefined()
  const created = await fetchDittoAPI(
    "/api/v5/account-merge",
    z.object({ id: z.string() }).passthrough(),
    {
      method: "POST",
      body: {
        targetEmail: SIM_GMAIL_ACCOUNT.email,
        confirmEmail: SIM_PRIMARY_ACCOUNT.email,
        plan: {
          spaces: [
            { source: space!.appID, action: "merge", into: "sim-gmail-work" },
          ],
        },
      },
    }
  )
  expect(created.err).toBeUndefined()
  workspace.deletedKnowledgeGraphs.add("sim-gmail-work")
  const approved = await fetchDittoAPI(
    `/api/v5/account-merge/${created.ok!.id}/approve`,
    z.unknown(),
    {
      method: "POST",
      body: { confirmEmail: SIM_PRIMARY_ACCOUNT.email },
      user: { uid: SIM_GMAIL_ACCOUNT.uid } as User,
    }
  )
  expect(getErrorCode(approved.err)).toBe("account_merge_invalid")
})

it("retries a failed pre-move account_merge_failed request in the simulator", async () => {
  resetAccountMergeSimulatorState(["pre-move-failed"])
  const retried = await fetchDittoAPI(
    "/api/v5/account-merge/sim-merge-pre-move-failed/retry",
    z
      .object({ id: z.string(), status: z.string(), stage: z.string() })
      .passthrough(),
    { method: "POST" }
  )
  expect(retried.err).toBeUndefined()
  expect(retried.ok).toMatchObject({
    id: "sim-merge-pre-move-failed",
    status: "running",
    stage: "data_moved",
  })
})

it("allows starting a merge while an incoming pending request exists and supports decline-all and decline-for-good undo", async () => {
  resetAccountMergeSimulatorState(["incoming"])
  const listed = await fetchDittoAPI(
    "/api/v5/account-merge",
    z.object({
      requests: z.array(z.object({ id: z.string(), role: z.string() })),
      pendingIncomingCount: z.number(),
    })
  )
  expect(listed.err).toBeUndefined()
  expect(listed.ok!.pendingIncomingCount).toBe(1)
  const incomingId = listed.ok!.requests[0]!.id

  // Incoming pending request must not block starting an outgoing merge.
  const space = personalGraphs()[0]
  const started = await fetchDittoAPI(
    "/api/v5/account-merge",
    z.object({ id: z.string() }).passthrough(),
    {
      method: "POST",
      body: {
        targetEmail: SIM_GMAIL_ACCOUNT.email,
        confirmEmail: SIM_PRIMARY_ACCOUNT.email,
        plan: {
          spaces: [{ source: space!.appID, action: "merge", into: "main" }],
        },
      },
    }
  )
  expect(started.err).toBeUndefined()

  // Decline incoming for good, list declines, verify a repeat request stays
  // hidden from the target (blind start), then undo and verify delivery resumes.
  const declined = await fetchDittoAPI(
    `/api/v5/account-merge/${incomingId}/cancel`,
    z.object({ ok: z.boolean() }),
    { method: "POST", body: { forGood: true } }
  )
  expect(declined.err).toBeUndefined()

  const declines = await fetchDittoAPI(
    "/api/v5/account-merge/declines",
    z.object({ declines: z.array(z.object({ id: z.string() })) })
  )
  expect(declines.err).toBeUndefined()
  expect(declines.ok!.declines).toHaveLength(1)

  const repeatWhileDeclined = await fetchDittoAPI(
    "/api/v5/account-merge",
    z.object({ id: z.string() }).passthrough(),
    {
      method: "POST",
      body: {
        targetEmail: SIM_PRIMARY_ACCOUNT.email,
        confirmEmail: SIM_REMOTE_ACCOUNT.email,
        plan: { spaces: [] },
      },
      user: { uid: SIM_REMOTE_ACCOUNT.uid } as User,
    }
  )
  expect(repeatWhileDeclined.err).toBeUndefined()
  const listedWhileDeclined = await fetchDittoAPI(
    "/api/v5/account-merge",
    z.object({ pendingIncomingCount: z.number() })
  )
  expect(listedWhileDeclined.err).toBeUndefined()
  expect(listedWhileDeclined.ok!.pendingIncomingCount).toBe(0)

  const undone = await fetchDittoAPI(
    `/api/v5/account-merge/declines/${declines.ok!.declines[0]!.id}`,
    z.object({ ok: z.boolean() }),
    { method: "DELETE" }
  )
  expect(undone.err).toBeUndefined()

  // Cancel the blind outgoing request, then confirm a fresh request delivers now that decline was undone.
  await fetchDittoAPI(
    `/api/v5/account-merge/${repeatWhileDeclined.ok!.id}/cancel`,
    z.object({ ok: z.boolean() }),
    { method: "POST", body: {}, user: { uid: SIM_REMOTE_ACCOUNT.uid } as User }
  )
  const repeatAfterUndo = await fetchDittoAPI(
    "/api/v5/account-merge",
    z.object({ id: z.string() }).passthrough(),
    {
      method: "POST",
      body: {
        targetEmail: SIM_PRIMARY_ACCOUNT.email,
        confirmEmail: SIM_REMOTE_ACCOUNT.email,
        plan: { spaces: [] },
      },
      user: { uid: SIM_REMOTE_ACCOUNT.uid } as User,
    }
  )
  expect(repeatAfterUndo.err).toBeUndefined()
  const listedAfterUndo = await fetchDittoAPI(
    "/api/v5/account-merge",
    z.object({ pendingIncomingCount: z.number() })
  )
  expect(listedAfterUndo.err).toBeUndefined()
  expect(listedAfterUndo.ok!.pendingIncomingCount).toBe(1)

  // Decline-all clears open incoming requests and returns { ok: true, declined }.
  resetAccountMergeSimulatorState(["incoming"])
  const declinedAll = await fetchDittoAPI(
    "/api/v5/account-merge/decline-all",
    z.object({ ok: z.boolean(), declined: z.number() }),
    { method: "POST", body: {} }
  )
  expect(declinedAll.err).toBeUndefined()
  expect(declinedAll.ok).toEqual({ ok: true, declined: 1 })
})
