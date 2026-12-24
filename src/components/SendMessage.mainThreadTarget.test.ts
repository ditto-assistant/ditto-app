import { afterEach, describe, expect, it } from "vitest"
import {
  beginSharedAgentsLoading,
  finishSharedAgentsLoading,
  setSharedAgentsRegistry,
} from "@/api/agentShares"
import {
  awaitSharedRegistryForPersonalThread,
  isMainThreadTarget,
} from "./SendMessage"

describe("isMainThreadTarget", () => {
  it("treats the bare main alias and the Space-scoped main id as Main", () => {
    expect(isMainThreadTarget("main", "app_1_owner")).toBe(true)
    expect(isMainThreadTarget("main:app_1_owner", "app_1_owner")).toBe(true)
  })

  it("does not treat private threads, other Spaces' Main, or nothing as Main", () => {
    expect(isMainThreadTarget("thread-123", "app_1_owner")).toBe(false)
    expect(isMainThreadTarget("main:app_2_other", "app_1_owner")).toBe(false)
    expect(isMainThreadTarget(null, "app_1_owner")).toBe(false)
    expect(isMainThreadTarget("main:", "")).toBe(false)
  })
})

describe("awaitSharedRegistryForPersonalThread", () => {
  afterEach(() => {
    setSharedAgentsRegistry([])
    finishSharedAgentsLoading()
  })

  it("aborts (returns false) when account or workspace scope changes while awaiting the shared-agent registry (r4749332247, r4749332875)", async () => {
    const release = beginSharedAgentsLoading()
    let scopeStillMatches = true
    const pending = awaitSharedRegistryForPersonalThread(
      "",
      "shared-thread-1",
      () => scopeStillMatches
    )
    // Simulate workspace or account switch while registry load is in flight.
    scopeStillMatches = false
    release()
    await expect(pending).resolves.toBe(false)
  })

  it("proceeds (returns true) when scope stays unchanged after the shared-agent registry settles", async () => {
    const release = beginSharedAgentsLoading()
    const pending = awaitSharedRegistryForPersonalThread(
      "",
      "shared-thread-1",
      () => true
    )
    release()
    await expect(pending).resolves.toBe(true)
  })
})
