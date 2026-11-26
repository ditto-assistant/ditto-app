import type { User } from "firebase/auth"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { getErrorCode, getErrorStatus } from "@/types/errors"
import { fetchDittoAPI } from "../mockFetchDittoAPI"
import { SIM_GMAIL_ACCOUNT, SIM_PRIMARY_ACCOUNT } from "../simulatorAccounts"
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
