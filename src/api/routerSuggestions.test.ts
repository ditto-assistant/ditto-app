import type { User } from "firebase/auth"
import { beforeEach, expect, it, vi } from "vitest"
import { SessionMetadataSchema } from "@/api/sessions"
import {
  getRouterSuggestion,
  RouterSuggestionSnapshotSchema,
  type RouterSuggestionTarget,
} from "./routerSuggestions"

const fetcher = vi.hoisted(() => vi.fn())
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: fetcher,
}))
const target: RouterSuggestionTarget = {
  threadId: "external:inference-visible",
  graphKgId: "app_team",
  controlId: "launcher-alias",
  nativeSessionId: "b115064c-9110-46fa-a545-dcb4c07a1bcc",
  endpointId: "62a0b3c9-50a6-44bd-a755-ff1a772106e1",
}
function snapshot() {
  return {
    revision: 9,
    turnKey: "real-user-turn",
    suggestion: {
      id: "captured-candidate",
      source: "claude-router" as const,
      text: "Retest the remaining case",
      ...target,
      kgId: target.graphKgId,
      revision: 9,
      turnKey: "real-user-turn",
      inferenceSessionId: "internal-inference-id",
      createdAt: "2026-10-29T04:00:00Z",
      expiresAt: "2026-10-29T04:02:00Z",
    },
  }
}
beforeEach(() => fetcher.mockReset().mockResolvedValue(snapshot()))

it("reads the exact visible thread and graph with the captured account and abort signal", async () => {
  const user = { uid: "owner" } as User
  const signal = new AbortController().signal
  await getRouterSuggestion(target, user, signal)
  expect(fetcher).toHaveBeenCalledWith(
    "/api/v5/sessions/launcher-alias/router-suggestion?threadId=external%3Ainference-visible&graph=app_team",
    RouterSuggestionSnapshotSchema,
    { user, signal }
  )
})

it.each([
  ["threadId", "foreign-thread"],
  ["kgId", "foreign-graph"],
  ["controlId", "foreign-alias"],
  ["endpointId", "940ad246-e4f0-4f02-97f0-c221cf73c1be"],
  ["nativeSessionId", "5b178bfd-1112-4cb3-a070-f99f07dd2acb"],
  ["revision", 8],
  ["turnKey", "older-turn"],
])(
  "rejects a mismatched %s instead of returning captured text",
  async (key, value) => {
    const result = snapshot()
    Object.assign(result.suggestion, { [key]: value })
    fetcher.mockResolvedValue(result)
    await expect(
      getRouterSuggestion(
        target,
        { uid: "owner" } as User,
        new AbortController().signal
      )
    ).rejects.toThrow("unavailable")
    expect(fetcher).toHaveBeenCalledTimes(1)
  }
)

it("keeps a revision and turn even when the current slot is empty", () => {
  expect(
    RouterSuggestionSnapshotSchema.parse({
      suggestion: null,
      revision: 10,
      turnKey: "new-main-turn",
    })
  ).toEqual({ suggestion: null, revision: 10, turnKey: "new-main-turn" })
  expect(
    RouterSuggestionSnapshotSchema.safeParse({ suggestion: null }).success
  ).toBe(false)
})

it("preserves an explicit native UUID without confusing the launcher alias with it", () => {
  const remoteControl = {
    sessionId: target.controlId,
    nativeSessionId: target.nativeSessionId,
    inference: "router",
    transport: "cli",
  }
  expect(SessionMetadataSchema.parse({ remoteControl })?.remoteControl).toEqual(
    remoteControl
  )
  expect(
    SessionMetadataSchema.parse({
      remoteControl: { ...remoteControl, nativeSessionId: "launcher-alias" },
    })?.remoteControl?.nativeSessionId
  ).toBeUndefined()
})
