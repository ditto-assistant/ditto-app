import { describe, expect, it } from "vitest"
import { GenUICardSchema } from "@/components/chat-message/genUIProtocol"
import { jobDetailCard, type JobDetailView } from "./jobDetail"

const job = (over: Partial<JobDetailView> = {}): JobDetailView => ({
  id: "j1",
  title: "Add retry states",
  status: "completed",
  pipelineLabel: "Ditto Code",
  paused: false,
  attempt: 1,
  maxAttempts: 3,
  files: [],
  events: [],
  ...over,
})

describe("jobDetailCard replaces the screen without losing anything", () => {
  it("is always a valid card", () => {
    for (const status of [
      "awaiting_approval",
      "pending",
      "running",
      "completed",
      "failed",
      "cancelled",
    ] as const) {
      const card = jobDetailCard(job({ status }))
      expect(GenUICardSchema.safeParse(card).success, status).toBe(true)
    }
  })

  it("reports files that were NOT saved, and why", () => {
    // The screen's manifest was its one irreplaceable feature: a list of saved
    // artifacts alone under-reports what a run produced.
    const card = jobDetailCard(
      job({
        files: [
          { fileId: "a1", path: "report.md", saved: true },
          { path: "dump.bin", saved: false, reason: "Unsupported binary" },
          { path: "huge.log", saved: false, reason: "Too large to save" },
        ],
      })
    )
    const files = card.sections.find((s) => s.title?.startsWith("Files"))!
    expect(files.title).toBe("Files produced (1/3)")
    const unsaved = files.items.filter((i) => i.status === "failed")
    expect(unsaved.map((i) => i.description)).toEqual([
      "Unsupported binary",
      "Too large to save",
    ])
  })

  it("makes saved files openable and unsaved ones not", () => {
    const card = jobDetailCard(
      job({
        files: [
          { fileId: "a1", path: "report.md", saved: true },
          { path: "dump.bin", saved: false, reason: "Too big" },
        ],
      })
    )
    const files = card.sections.find((s) => s.title?.startsWith("Files"))!
    expect(files.items[0].fileId).toBe("a1")
    // An unsaved file has no artifact to open, so it must not claim one.
    expect(files.items[1].fileId).toBeUndefined()
  })

  it("keeps the run accountable step by step", () => {
    const card = jobDetailCard(
      job({
        events: [
          { id: "e1", label: "Cloned repo", status: "complete" },
          { id: "e2", label: "Running tests", status: "working" },
          { id: "e3", label: "Lint", status: "failed" },
        ],
      })
    )
    const activity = card.sections.find((s) => s.title === "Activity")!
    expect(activity.items.map((i) => i.status)).toEqual([
      "complete",
      "working",
      "failed",
    ])
  })

  it("carries usage the screen showed", () => {
    const card = jobDetailCard(
      job({
        usage: {
          modelCalls: 12,
          totalTokens: 4200,
          runtimeSeconds: 64,
          costMillicents: 250,
        },
      })
    )
    const usage = card.sections.find((s) => s.title === "Usage")!
    const values = Object.fromEntries(
      usage.items.map((i) => [i.label, i.value])
    )
    expect(values["Runtime"]).toBe("1m 04s")
    expect(values["Est. cost"]).toBe("$0.003")
  })

  it("surfaces an error with its friendly code", () => {
    const card = jobDetailCard(
      job({
        status: "failed",
        errorMessage: "Sandbox exited 1",
        errorCode: "Couldn't start",
      })
    )
    expect(card.sections[0].title).toContain("Couldn't start")
    expect(card.sections[0].body).toBe("Sandbox exited 1")
    expect(card.state).toBe("failed")
  })

  it("never hides an automatic retry", () => {
    expect(jobDetailCard(job({ attempt: 2 })).summary).toBe("Attempt 2 of 3.")
  })

  it("offers approve + cancel only where the screen did", () => {
    const waiting = jobDetailCard(job({ status: "awaiting_approval" }))
    expect(waiting.actions.map((a) => a.id)).toEqual(["approve", "stop"])
    // Asking, so it earns emphasis.
    expect(waiting.placement).toBe("attention")

    const running = jobDetailCard(job({ status: "running" }))
    expect(running.actions.map((a) => a.id)).toEqual(["stop"])

    // A finished run cannot be approved or stopped.
    expect(jobDetailCard(job({ status: "completed" })).actions).toEqual([])
  })

  it("puts the destructive action last", () => {
    const card = jobDetailCard(job({ status: "awaiting_approval" }))
    expect(card.actions.at(-1)?.style).toBe("destructive")
  })

  it("says something rather than rendering four empty boxes", () => {
    const card = jobDetailCard(job({ status: "running" }))
    expect(card.sections).toHaveLength(1)
    expect(card.sections[0].body).toContain("not reported anything yet")
    expect(GenUICardSchema.safeParse(card).success).toBe(true)
  })

  it("stays within the wire format's five-section cap", () => {
    const card = jobDetailCard(
      job({
        status: "failed",
        errorMessage: "boom",
        files: [{ path: "a", saved: false, reason: "x" }],
        events: [{ id: "e", label: "step", status: "complete" }],
        usage: {
          modelCalls: 1,
          totalTokens: 1,
          runtimeSeconds: 1,
          costMillicents: 1,
        },
      })
    )
    expect(card.sections.length).toBeLessThanOrEqual(5)
    expect(GenUICardSchema.safeParse(card).success).toBe(true)
  })
})
