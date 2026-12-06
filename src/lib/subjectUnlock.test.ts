import { afterEach, describe, expect, it, vi } from "vitest"
import { QueryClient } from "@tanstack/solid-query"
import {
  bindSubjectUnlockQueryClient,
  clearSubjectUnlock,
  isSubjectPrivacyQuery,
  setSubjectUnlock,
  subjectUnlockHeaderFor,
  subjectsUnlockedNow,
} from "@/lib/subjectUnlock"
import { shouldPersistQuery } from "./queryClient"
import type { Query } from "@tanstack/solid-query"

const token = "dsu_" + "b".repeat(64)
const later = (ms: number) => new Date(Date.now() + ms).toISOString()

describe("subject unlock session", () => {
  afterEach(() => {
    clearSubjectUnlock()
    vi.useRealTimers()
  })

  it("is scoped to the unlocking account and expires", () => {
    vi.useFakeTimers()
    setSubjectUnlock(token, later(5_000), "u1")
    expect(subjectsUnlockedNow()).toBe(true)
    expect(subjectUnlockHeaderFor("u1")).toBe(token)
    expect(subjectUnlockHeaderFor("u2")).toBeUndefined()
    vi.advanceTimersByTime(5_001)
    expect(subjectsUnlockedNow()).toBe(false)
    expect(subjectUnlockHeaderFor("u1")).toBeUndefined()
  })

  it("ignores an already-expired grant", () => {
    setSubjectUnlock(token, later(-1_000), "u1")
    expect(subjectsUnlockedNow()).toBe(false)
  })

  it("drops cached subject answers when it locks", () => {
    const client = new QueryClient()
    bindSubjectUnlockQueryClient(client)
    client.setQueryData(["top-subjects", "u1", "", false, true], { pages: [] })
    client.setQueryData(["threads", "u1"], [])
    setSubjectUnlock(token, later(60_000), "u1")
    clearSubjectUnlock()
    expect(
      client.getQueryData(["top-subjects", "u1", "", false, true])
    ).toBeUndefined()
    expect(client.getQueryData(["threads", "u1"])).toEqual([])
  })

  it("keeps subject answers out of the persisted cache while unlocked", () => {
    const query = {
      queryKey: ["top-subjects", "u1"],
      state: { status: "success" },
    } as unknown as Query
    expect(isSubjectPrivacyQuery(query)).toBe(true)
    setSubjectUnlock(token, later(60_000), "u1")
    expect(shouldPersistQuery(query)).toBe(false)
    clearSubjectUnlock()
    expect(shouldPersistQuery(query)).toBe(true)
  })
})
