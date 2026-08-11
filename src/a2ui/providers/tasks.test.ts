import { describe, expect, it } from "vitest"
import { GenUICardSchema } from "@/components/chat-message/genUIProtocol"
import { attentionCard, tasksCard, type TaskView } from "./tasks"

const task = (over: Partial<TaskView> = {}): TaskView => ({
  id: "j1",
  title: "Add retry states",
  status: "running",
  age: "2m ago",
  ...over,
})

describe("tasksCard", () => {
  it("says nothing when there is nothing to say", () => {
    // A card reading "0 tasks" costs a turn and answers nothing.
    expect(tasksCard([])).toBeNull()
  })

  it("is a valid card the real pipeline accepts", () => {
    const card = tasksCard([task()])!
    expect(GenUICardSchema.safeParse(card).success).toBe(true)
  })

  it("counts only what is actually running", () => {
    const card = tasksCard([
      task({ id: "a", status: "running" }),
      task({ id: "b", status: "pending" }),
      task({ id: "c", status: "completed" }),
    ])!
    expect(card.title).toBe("2 tasks are running")
  })

  it("uses singular wording for one task", () => {
    expect(tasksCard([task()])!.title).toBe("1 task is running")
  })

  it("reports failures rather than burying them", () => {
    const card = tasksCard([
      task({ id: "a", status: "completed" }),
      task({ id: "b", status: "failed" }),
    ])!
    expect(card.state).toBe("failed")
    expect(card.summary).toContain("1 failed")
  })

  it("stays inside the wire format's per-section item cap", () => {
    const many = Array.from({ length: 20 }, (_v, i) =>
      task({ id: `j${i}`, title: `Task ${i}` })
    )
    const card = tasksCard(many)!
    expect(card.sections[0].items.length).toBeLessThanOrEqual(8)
    expect(GenUICardSchema.safeParse(card).success).toBe(true)
  })

  it("reports rather than asks, so it takes no emphasis", () => {
    const card = tasksCard([task()])!
    expect(card.presentation).toBe("status")
    expect(card.placement).toBe("inline")
  })
})

describe("attentionCard", () => {
  it("says nothing when nothing is blocked on the user", () => {
    // This is a suggestion surface, and inventing suggestions is how an
    // assistant becomes noise. Only genuinely blocked work qualifies.
    expect(attentionCard([])).toBeNull()
    expect(attentionCard([task({ status: "running" })])).toBeNull()
    expect(attentionCard([task({ status: "completed" })])).toBeNull()
  })

  it("surfaces work that cannot proceed without the user", () => {
    const card = attentionCard([task({ status: "awaiting_approval" })])!
    expect(card.title).toBe("1 task needs approval")
    // It is asking, so it earns the emphasis.
    expect(card.placement).toBe("attention")
    expect(GenUICardSchema.safeParse(card).success).toBe(true)
  })

  it("offers a one-click approve ONLY when the target is unambiguous", () => {
    const one = attentionCard([
      task({ id: "j9", status: "awaiting_approval" }),
    ])!
    const approve = one.actions.find((a) => a.id === "approve")!
    expect(approve.kind).toBe("invoke")
    expect(approve).toMatchObject({
      action: "approveTask",
      args: { jobId: "j9" },
    })

    // With several waiting, a single "Approve" button would be a lie about
    // what it does — so it is not offered at all.
    const many = attentionCard([
      task({ id: "a", status: "awaiting_approval" }),
      task({ id: "b", status: "awaiting_approval" }),
    ])!
    expect(many.actions.find((a) => a.id === "approve")).toBeUndefined()
    expect(many.actions[0]).toMatchObject({ action: "openTasks" })
  })

  it("falls back to failures when nothing awaits approval", () => {
    const card = attentionCard([task({ status: "failed" })])!
    expect(card.title).toBe("1 task failed")
    expect(card.state).toBe("failed")
  })

  it("never invokes an action the registry does not define", async () => {
    const { ACTION_KEYS } = await import("../actions/registry")
    const cards = [
      tasksCard([task()])!,
      attentionCard([task({ status: "awaiting_approval" })])!,
      attentionCard([
        task({ id: "a", status: "awaiting_approval" }),
        task({ id: "b", status: "awaiting_approval" }),
      ])!,
    ]
    for (const card of cards) {
      for (const action of card.actions) {
        if (action.kind !== "invoke") continue
        expect(
          ACTION_KEYS,
          `${action.action} is not a registered action`
        ).toContain(action.action)
      }
    }
  })
})
