import { describe, expect, it } from "vitest"
import { GenUICardSchema } from "@/components/chat-message/genUIProtocol"
import { attentionCard, tasksCard, type TaskView, usageCard } from "./tasks"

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

describe("stopping a run", () => {
  it("offers stop only when exactly one run is live", () => {
    const one = tasksCard([
      task({ id: "a", status: "running" }),
      task({ id: "b", status: "completed" }),
    ])!
    const stop = one.actions.find((a) => a.id === "stop")!
    expect(stop).toMatchObject({ action: "cancelTask", args: { jobId: "a" } })
    // Destructive, so the card confirms before throwing work away.
    expect(stop.style).toBe("destructive")

    // With two running, "Stop" would not say what it stops.
    const many = tasksCard([
      task({ id: "a", status: "running" }),
      task({ id: "b", status: "running" }),
    ])!
    expect(many.actions.find((a) => a.id === "stop")).toBeUndefined()
  })

  it("puts the destructive action last", () => {
    const card = tasksCard([task({ id: "a", status: "running" })])!
    expect(card.actions.at(-1)?.id).toBe("stop")
  })
})

describe("usageCard", () => {
  const withUsage = (over = {}) =>
    task({
      status: "completed",
      usage: {
        modelCalls: 12,
        totalTokens: 4200,
        runtimeSeconds: 64,
        costMillicents: 250,
      },
      ...over,
    })

  it("says nothing when nothing reported usage", () => {
    // A table of zeroes is not an answer.
    expect(usageCard([])).toBeNull()
    expect(usageCard([task()])).toBeNull()
    expect(
      usageCard([
        task({
          usage: {
            modelCalls: 0,
            totalTokens: 0,
            runtimeSeconds: 0,
            costMillicents: 0,
          },
        }),
      ])
    ).toBeNull()
  })

  it("totals real usage across tasks as a facts table", () => {
    const card = usageCard([withUsage(), withUsage({ id: "b" })])!
    expect(card.sections[0].type).toBe("facts")
    const values = Object.fromEntries(
      card.sections[0].items.map((i) => [i.label, i.value])
    )
    expect(values["Model calls"]).toBe("24")
    expect(values["Total tokens"]).toBe("8,400")
    expect(values["Runtime"]).toBe("2m 08s")
    expect(values["Est. cost"]).toBe("$0.005")
  })

  it("is a receipt, so it recedes rather than asking", () => {
    const card = usageCard([withUsage()])!
    expect(card.presentation).toBe("receipt")
    expect(card.placement).toBe("inline")
    expect(GenUICardSchema.safeParse(card).success).toBe(true)
  })
})

describe("progress", () => {
  it("shows a ratio only when there is one worth showing", () => {
    // A progress bar over a single task is a decorated status chip.
    const one = tasksCard([task()])!
    expect(one.sections.some((s) => s.type === "progress")).toBe(false)

    const many = tasksCard([task({ id: "a" }), task({ id: "b" })])!
    expect(many.sections.some((s) => s.type === "progress")).toBe(true)
  })
})

describe("no section says the same thing twice", () => {
  it("shows each task exactly once", () => {
    // A `progress` section renders its own rows, so pairing it with a
    // checklist listed every task twice in the same card.
    for (const count of [1, 2, 5]) {
      const card = tasksCard(
        Array.from({ length: count }, (_v, i) =>
          task({ id: `j${i}`, title: `Task ${i}` })
        )
      )!
      expect(card.sections, `${count} tasks`).toHaveLength(1)
      const ids = card.sections.flatMap((s) => s.items.map((i) => i.id))
      expect(new Set(ids).size, `${count} tasks: duplicated rows`).toBe(
        ids.length
      )
    }
  })
})
