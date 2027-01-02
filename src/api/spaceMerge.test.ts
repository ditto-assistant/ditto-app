import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  DittoHTTPError,
  getErrorCode,
  ResponseValidationError,
} from "@/types/errors"

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPI: mocks.fetch }))

import { mergeSpace } from "./spaceMerge"

const input = { sourceAppID: "big", into: "main", confirmName: "Big" }
const result = {
  target: { appId: "", kgId: "kg", name: "Personal Space", main: true },
  moved: {
    memories: 5000,
    subjects: 0,
    subjectsCombined: 0,
    duplicatesSkipped: 0,
    threads: 0,
    agents: 0,
    files: 0,
  },
}
const running = { ok: { id: "7", status: "running" } }

/** Parses each answer with the schema the client asked for, as the real one does. */
function answers(...list: ({ ok: unknown } | { err: Error })[]) {
  for (const answer of list) {
    mocks.fetch.mockImplementationOnce(async (_url, schema) =>
      "ok" in answer ? { ok: schema.parse(answer.ok) } : answer
    )
  }
}

function merge(onQueued = vi.fn()) {
  const waits: number[] = []
  const wait = async (ms: number) => {
    waits.push(ms)
  }
  return {
    waits,
    onQueued,
    done: mergeSpace(input, { userID: "me", onQueued, wait }),
  }
}

describe("mergeSpace", () => {
  beforeEach(() => mocks.fetch.mockReset())

  it("returns the result of a merge the request finished", async () => {
    answers({ ok: result })
    const { done, onQueued } = merge()
    expect((await done).ok).toEqual(result)
    expect(onQueued).not.toHaveBeenCalled()
    expect(mocks.fetch).toHaveBeenCalledTimes(1)
    expect(mocks.fetch.mock.calls[0]?.[2]).toMatchObject({
      method: "POST",
      body: { into: "main", confirmName: "Big", async: true },
      expectedUserID: "me",
    })
  })

  it("follows a queued merge to its result, through a lost connection", async () => {
    answers(
      running,
      running,
      { err: new TypeError("Failed to fetch") },
      { err: new DittoHTTPError(503, "restarting") },
      { err: new DittoHTTPError(408, "timeout") },
      { err: new DittoHTTPError(401, "renewing the sign-in") },
      { ok: { id: "7", status: "completed", result } }
    )
    const { done, onQueued, waits } = merge()
    expect((await done).ok).toEqual(result)
    expect(onQueued).toHaveBeenCalledTimes(1)
    expect(mocks.fetch.mock.calls[1]?.[0]).toBe("/api/v5/space-merges/7")
    expect(waits).toEqual([2000, 3000, 4500, 6750, 10000, 10000])
  })

  it("reports why a queued merge did not run", async () => {
    answers(running, {
      ok: { id: "7", status: "failed", errorCode: "space_merge_saving" },
    })
    expect(getErrorCode((await merge().done).err)).toBe("space_merge_saving")
  })

  it.each([
    new DittoHTTPError(404, "gone"),
    new ResponseValidationError("a status this version doesn't know"),
  ])("stops when the merge can't be read any more: %s", async (err) => {
    answers(running, { err })
    expect(getErrorCode((await merge().done).err)).toBe(
      "space_merge_status_unavailable"
    )
  })

  it("stops asking when the status stays unavailable, not when a merge is long", async () => {
    answers(running, ...Array(40).fill(running))
    mocks.fetch.mockResolvedValue({ err: new DittoHTTPError(503, "down") })
    expect(getErrorCode((await merge().done).err)).toBe(
      "space_merge_status_unavailable"
    )
    expect(mocks.fetch).toHaveBeenCalledTimes(1 + 40 + 30)
  })

  it("reports an empty answer instead of throwing", async () => {
    mocks.fetch.mockResolvedValueOnce({ ok: undefined })
    expect(getErrorCode((await merge().done).err)).toBe(
      "space_merge_status_unavailable"
    )
  })

  it("stops when the account is switched", async () => {
    const switched = new Error("Account scope changed")
    switched.name = "AbortError"
    answers(running, { err: switched })
    expect((await merge().done).err).toBe(switched)
  })
})
