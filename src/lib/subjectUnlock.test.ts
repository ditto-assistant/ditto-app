import { afterEach, describe, expect, it, vi } from "vitest"
import { QueryClient } from "@tanstack/solid-query"
import {
  bindSubjectUnlockQueryClient,
  clearSubjectUnlock,
  isSubjectPrivacyQuery,
  setSubjectUnlock,
  subjectsUnlockedNow,
  subjectUnlockHeaderFor,
  syncSubjectUnlockAccount,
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

  it("ignores an already-expired grant and says so", () => {
    expect(setSubjectUnlock(token, later(-1_000), "u1")).toBe(false)
    expect(setSubjectUnlock("", later(60_000), "u1")).toBe(false)
    expect(subjectsUnlockedNow()).toBe(false)
    expect(setSubjectUnlock(token, later(60_000), "u1")).toBe(true)
  })

  it("locks when the active account changes, even switching back", () => {
    setSubjectUnlock(token, later(60_000), "u1")
    syncSubjectUnlockAccount("u1")
    expect(subjectUnlockHeaderFor("u1")).toBe(token)
    syncSubjectUnlockAccount("u2")
    expect(subjectsUnlockedNow()).toBe(false)
    syncSubjectUnlockAccount("u1")
    expect(subjectUnlockHeaderFor("u1")).toBeUndefined()
  })

  it("never persists unlocked answers in the gap after expiry", () => {
    vi.useFakeTimers()
    const privacyQuery = {
      queryKey: ["subject-memories", "u1", "s1", true],
      state: { status: "success" },
    } as unknown as Query
    const other = {
      queryKey: ["threads", "u1"],
      state: { status: "success" },
    } as unknown as Query
    setSubjectUnlock(token, later(5_000), "u1")
    // Past expiresAt, but the expiry timer has not run yet.
    vi.setSystemTime(Date.now() + 6_000)
    expect(subjectsUnlockedNow()).toBe(false)
    expect(shouldPersistQuery(privacyQuery)).toBe(false)
    expect(shouldPersistQuery(other)).toBe(true)
    // Replacing the session keeps it excluded too.
    setSubjectUnlock(token, later(5_000), "u1")
    expect(shouldPersistQuery(privacyQuery)).toBe(false)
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

  it("drops cached subject answers when unlocking directly for a different account", () => {
    const client = new QueryClient()
    bindSubjectUnlockQueryClient(client)
    setSubjectUnlock(token, later(60_000), "u1")
    client.setQueryData(["top-subjects", "u1", "", false, true], { pages: [] })
    client.setQueryData(["threads", "u1"], [])

    setSubjectUnlock("dsu_" + "c".repeat(64), later(60_000), "u2")
    expect(
      client.getQueryData(["top-subjects", "u1", "", false, true])
    ).toBeUndefined()
    expect(client.getQueryData(["threads", "u1"])).toEqual([])
  })

  it("does not immediately relock a fresh unlock minted after a long hidden period", () => {
    vi.useFakeTimers()
    let visibility: DocumentVisibilityState = "visible"
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => visibility,
    })

    // Tab goes hidden while locked and stays hidden past HIDDEN_RELOCK_MS (60s).
    visibility = "hidden"
    document.dispatchEvent(new Event("visibilitychange"))
    vi.advanceTimersByTime(70_000)

    // User completes unlock right before the tab returns to visible.
    expect(setSubjectUnlock(token, later(300_000), "u1")).toBe(true)
    expect(subjectsUnlockedNow()).toBe(true)

    visibility = "visible"
    document.dispatchEvent(new Event("visibilitychange"))
    expect(subjectsUnlockedNow()).toBe(true)
    expect(subjectUnlockHeaderFor("u1")).toBe(token)
  })
})
