import { describe, expect, it } from "vitest"
import type { Automation } from "@/api/automations"
import { attentionFor, waitsForCreator } from "./workflowAttention"

const auto = (p: Partial<Automation>): Automation =>
  ({
    id: "a1",
    name: "Auto",
    status: "active",
    enabled: true,
    attention: "",
    attentionDetail: "",
    consecutiveFailures: 0,
    ...p,
  }) as Automation

describe("attentionFor", () => {
  it("is silent for a healthy workflow", () => {
    expect(attentionFor(auto({}))).toBeNull()
  })

  it("is silent for a workflow its owner paused on purpose", () => {
    expect(attentionFor(auto({ enabled: false }))).toBeNull()
  })

  it("tells a system pause apart from a manual one, with the error", () => {
    const got = attentionFor(
      auto({
        enabled: false,
        attention: "paused_failures",
        attentionDetail: 'tool "read_links" needs approval',
        consecutiveFailures: 5,
      })
    )
    expect(got?.tone).toBe("critical")
    expect(got?.resumable).toBe(true)
    expect(got?.detail).toContain("read_links")
  })

  it("does not offer resume for an empty balance: topping up is the fix", () => {
    const got = attentionFor(auto({ attention: "insufficient_balance" }))
    expect(got?.tone).toBe("warning")
    expect(got?.resumable).toBe(false)
  })

  it.each([
    ["paused_funds", "credits"],
    ["paused_spend_limit", "spend_limit"],
  ])("points %s at restoring the money, not at Resume", (reason, restore) => {
    const got = attentionFor(auto({ enabled: false, attention: reason }))
    expect(got?.tone).toBe("critical")
    expect(got?.restore).toBe(restore)
    expect(got?.resumable).toBe(false)
  })

  it("explains a colleague's paused workflow without a way to resume it", () => {
    const got = attentionFor(
      auto({ enabled: false, attention: "paused_creator_inactive" })
    )
    expect(got?.chip).toBe("paused")
    expect(got?.summary).toMatch(/create it again under your own name/)
    expect(got?.summary).not.toMatch(/block/i)
    expect(got?.resumable).toBe(false)
    expect(got?.restore).toBeUndefined()
    expect(waitsForCreator({ attention: "paused_creator_inactive" })).toBe(true)
    expect(waitsForCreator({ attention: "paused_failures" })).toBe(false)
  })

  it("warns while a workflow is failing but still scheduled", () => {
    const got = attentionFor(
      auto({ consecutiveFailures: 3, attentionDetail: "step 0 failed" })
    )
    expect(got?.chip).toBe("failing")
    expect(got?.detail).toBe("step 0 failed")
  })

  it("ignores an attention reason it does not know rather than crash", () => {
    expect(attentionFor(auto({ attention: "something_new" }))).toBeNull()
  })
})
