/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ importSkill: vi.fn() }))

vi.mock("@/api/recipes", async (original) => ({
  ...(await original<typeof import("@/api/recipes")>()),
  importSkill: mocks.importSkill,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/lib/errors", () => ({ notifyError: vi.fn() }))
vi.mock("@/i18n", () => ({
  msg: (text: string) => text,
  useT: () => (text: string, vars?: Record<string, unknown>) =>
    text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars?.[k] ?? "")),
  T: (props: { children: JSX.Element }) => props.children,
  Var: (props: { children: JSX.Element }) => props.children,
}))

import { SkillImportSchema } from "@/api/recipes"
import { SkillImportPanel } from "./SkillImportPanel"
import { gainLines, skillImportSeed } from "./skillImport"

const asWorkflow = SkillImportSchema.parse({
  as: "workflow",
  skill: { name: "Weekly review", description: "Look back on the week." },
  guide: { name: "Weekly review", instructions: "Ask, then write." },
  notCarried: ["Files the skill refers to were not imported: scripts/a.py."],
  gains: {
    steps: 4,
    fixedSteps: 2,
    modelCalls: 1,
    questions: 3,
    skillWords: 85,
    canSchedule: false,
  },
  draft: {
    name: "Weekly review",
    description: "Look back on the week.",
    steps: [
      {
        name: "Check in with you",
        key: "ask",
        kind: "ask",
        outputKey: "answers",
        control: { questions: [{ name: "went_well", kind: "textarea" }] },
      },
      { name: "Look back", key: "gather", kind: "script", script: "return 1" },
      { name: "Write it", key: "reason", kind: "agentic", goal: "Write." },
    ],
    issues: [],
    brief: { outcome: "build", pattern: "gather_reason_deliver" },
  },
})

const asGuide = SkillImportSchema.parse({
  as: "guide",
  skill: { name: "Socratic tutor" },
  guide: { name: "Socratic tutor", instructions: "Never give the answer." },
  why: "It is a conversation, so it runs as a guide in chat.",
})

describe("importing a skill", () => {
  beforeEach(() => mocks.importSkill.mockReset())

  it("seeds the editor with the workflow, question step included", () => {
    const seed = skillImportSeed(asWorkflow, "workflow")
    expect(seed.name).toBe("Weekly review")
    expect(seed.steps?.map((s) => s.type)).toEqual(["ask", "script", "agentic"])
    expect(seed.steps?.[0].control?.questions).toHaveLength(1)
    expect(seed.plan).toBeTruthy()
    expect(seed.runsInChat).toBeUndefined()
  })

  it("seeds a guide as one AI step that runs in chat", () => {
    for (const seed of [
      skillImportSeed(asGuide, "guide"),
      // Asked for the workflow of a skill that did not become one.
      skillImportSeed(asGuide, "workflow"),
      skillImportSeed(asWorkflow, "guide"),
    ]) {
      expect(seed.runsInChat).toBe(true)
      expect(seed.steps).toHaveLength(1)
      expect(seed.steps?.[0].type).toBe("agentic")
      expect(seed.steps?.[0].goal).toBeTruthy()
    }
  })

  it("says only the gains that say something", () => {
    expect(gainLines(asWorkflow.gains!).map((l) => l.key)).toEqual([
      "fixed",
      "model",
      "asks",
    ])
    expect(
      gainLines({
        ...asWorkflow.gains!,
        fixedSteps: 0,
        questions: 0,
        canSchedule: true,
      }).map((l) => l.key)
    ).toEqual(["model", "schedule"])
  })

  it("imports pasted text, shows what changed and what was left, and opens the editor", async () => {
    mocks.importSkill.mockResolvedValue({ ok: asWorkflow })
    const onOpen = vi.fn()
    render(() => <SkillImportPanel onOpen={onOpen} />)
    fireEvent.click(screen.getByRole("button", { name: "Import a skill" }))
    const run = screen.getByRole("button", { name: "Import" })
    expect(run).toHaveProperty("disabled", true)
    fireEvent.input(screen.getByLabelText("The skill"), {
      target: { value: "# Weekly review\n\nAsk, then write." },
    })
    fireEvent.click(run)
    await waitFor(() =>
      expect(screen.getByText(/is ready as a workflow/)).toBeTruthy()
    )
    expect(mocks.importSkill).toHaveBeenCalledWith(
      "u1",
      "# Weekly review\n\nAsk, then write."
    )
    expect(screen.getByText(/2 of its 4 steps run as fixed steps/)).toBeTruthy()
    expect(
      screen.getByText(/AI is used once per run\. As a skill/)
    ).toBeTruthy()
    expect(screen.getByText(/asks you 3 things in one form/)).toBeTruthy()
    expect(screen.getByText(/scripts\/a\.py/)).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: "Review it" }))
    expect(onOpen.mock.calls[0][0].steps).toHaveLength(3)
    fireEvent.click(
      screen.getByRole("button", { name: "Keep it as a guide instead" })
    )
    expect(onOpen.mock.calls[1][0].runsInChat).toBe(true)
  })

  it("says why a skill became a guide, with no gains claimed", async () => {
    mocks.importSkill.mockResolvedValue({ ok: asGuide })
    render(() => <SkillImportPanel onOpen={() => {}} />)
    fireEvent.click(screen.getByRole("button", { name: "Import a skill" }))
    fireEvent.input(screen.getByLabelText("The skill"), {
      target: { value: "# Socratic tutor\n\nNever give the answer." },
    })
    fireEvent.click(screen.getByRole("button", { name: "Import" }))
    await waitFor(() =>
      expect(screen.getByText(/will run as a guide in chat/)).toBeTruthy()
    )
    expect(screen.getByText(/It is a conversation/)).toBeTruthy()
    expect(screen.queryByText("What changes")).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Keep it as a guide instead" })
    ).toBeNull()
  })

  it("refuses a skill that is too large before sending it", () => {
    render(() => <SkillImportPanel onOpen={() => {}} />)
    fireEvent.click(screen.getByRole("button", { name: "Import a skill" }))
    fireEvent.input(screen.getByLabelText("The skill"), {
      target: { value: "x".repeat(64 * 1024 + 1) },
    })
    expect(screen.getByRole("alert").textContent).toMatch(/too large/)
    expect(screen.getByRole("button", { name: "Import" })).toHaveProperty(
      "disabled",
      true
    )
  })
})
