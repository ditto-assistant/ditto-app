import { flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"

import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  importSkill: vi.fn(),
  translations: {} as Record<string, string>,
}))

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
    (mocks.translations[text] ?? text).replace(
      /\{\{(\w+)\}\}/g,
      (_, k: string) => String(vars?.[k] ?? "")
    ),
  T: (props: { children: JSX.Element }) => props.children,
  Var: (props: { children: JSX.Element }) => props.children,
}))

import { SkillImportSchema } from "@/api/recipes"
import { SkillImportPanel } from "./SkillImportPanel"
import { gainLines, skillImportSeed } from "./skillImport"
import type { JSX } from "@solidjs/web"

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
  beforeEach(() => {
    mocks.importSkill.mockReset()
    mocks.translations = {}
  })

  it.each([
    [0, false, "AI is not used in a run."],
    [1, false, "AI is used once per run."],
    [3, false, "AI is used {{n}} times per run."],
    [
      0,
      true,
      "AI is used once for each item it goes through, with no other AI calls.",
    ],
    [
      1,
      true,
      "AI is used once per run, plus once for each item it goes through.",
    ],
    [
      3,
      true,
      "AI is used {{n}} times per run, plus once for each item it goes through.",
    ],
  ] as const)(
    "localizes the full usage sentence for %s calls, per-item %s",
    async (modelCalls, perItem, key) => {
      const translated = key.includes("{{n}}")
        ? "項目ごとの説明：{{n}}回。"
        : "項目ごとの説明。"
      mocks.translations = {
        [key]: translated,
        "As a skill, AI re-reads the whole skill on every turn.":
          "スキルの説明。",
      }
      mocks.importSkill.mockResolvedValue({
        ok: {
          ...asWorkflow,
          gains: { ...asWorkflow.gains, modelCalls, perItem },
        },
      })
      render(() => <SkillImportPanel onOpen={vi.fn()} />)
      fireEvent.click(screen.getByRole("button", { name: "Import a skill" }))
      flush()
      fireEvent.input(screen.getByLabelText("The skill"), {
        target: { value: "# Review" },
      })
      flush()
      fireEvent.click(screen.getByRole("button", { name: "Import" }))
      flush()
      expect(
        await screen.findByText(
          `${translated.replace("{{n}}", String(modelCalls))} スキルの説明。`
        )
      ).toBeTruthy()
    }
  )

  it("seeds the editor with the workflow, question step included", () => {
    const seed = skillImportSeed(asWorkflow, "workflow")
    expect(seed.name).toBe("Weekly review")
    expect(seed.steps?.map((s) => s.type)).toEqual(["ask", "script", "agentic"])
    expect(seed.steps?.[0].control?.questions).toHaveLength(1)
    expect(seed.plan).toBeTruthy()
    expect(seed.runsInChat).toBeUndefined()
  })

  // A list of steps cannot hold a branch or a loop: flattening one would
  // drop its edges and control steps.
  it("seeds the graph editor with a workflow that branches", () => {
    const branchy = SkillImportSchema.parse({
      ...asWorkflow,
      draft: {
        ...asWorkflow.draft,
        steps: [
          { name: "Look", key: "look", kind: "script", script: "return 1" },
          {
            name: "Is it urgent?",
            key: "check",
            kind: "router",
            goal: "Decide whether it is urgent.",
          },
          { name: "Write it", key: "write", kind: "agentic", goal: "Write." },
        ],
        edges: [
          { from: "look", to: "check", kind: "seq" },
          { from: "check", to: "write", kind: "branch" },
        ],
      },
    })
    const seed = skillImportSeed(branchy, "workflow")
    expect(seed.steps).toBeUndefined()
    expect(seed.advancedSpec?.steps?.map((s) => s.kind)).toEqual([
      "script",
      "router",
      "agentic",
    ])
    expect(seed.advancedSpec?.edges).toHaveLength(2)
    // Kept as a guide instead, it is still one step in a chat.
    expect(skillImportSeed(branchy, "guide").runsInChat).toBe(true)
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
    flush()
    const run = screen.getByRole("button", { name: "Import" })
    expect(run).toHaveProperty("disabled", true)
    fireEvent.input(screen.getByLabelText("The skill"), {
      target: { value: "# Weekly review\n\nAsk, then write." },
    })
    flush()
    fireEvent.click(run)
    flush()
    await waitFor(() =>
      expect(screen.getByText(/is ready as a workflow/)).toBeTruthy()
    )
    expect(mocks.importSkill.mock.calls[0].slice(0, 2)).toEqual([
      "u1",
      "# Weekly review\n\nAsk, then write.",
    ])
    expect(screen.getByText(/2 of its 4 steps run as fixed steps/)).toBeTruthy()
    expect(
      screen.getByText(/AI is used once per run\. As a skill/)
    ).toBeTruthy()
    expect(screen.getByText(/asks you 3 things in one form/)).toBeTruthy()
    expect(screen.getByText(/scripts\/a\.py/)).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: "Review it" }))
    flush()
    expect(onOpen.mock.calls[0][0].steps).toHaveLength(3)
    fireEvent.click(
      screen.getByRole("button", { name: "Keep it as a guide instead" })
    )
    flush()
    expect(onOpen.mock.calls[1][0].runsInChat).toBe(true)
  })

  // A press from the keyboard: the button has focus and the click has no
  // pointer count (`detail` 0).
  const pressKey = (name: string) => {
    const button = screen.getByRole("button", { name })
    button.focus()
    expect(document.activeElement === button).toBe(true)
    fireEvent.click(button, { detail: 0 })
    flush()
  }
  const hasFocus = (element: HTMLElement) => document.activeElement === element

  it("moves keyboard focus into the field on opening, and back on Cancel", () => {
    render(() => <SkillImportPanel onOpen={() => {}} />)
    pressKey("Import a skill")
    expect(hasFocus(screen.getByLabelText("The skill"))).toBe(true)
    pressKey("Cancel")
    expect(
      hasFocus(screen.getByRole("button", { name: "Import a skill" }))
    ).toBe(true)
  })

  it("does not focus the field after a tap, which would open the keyboard", () => {
    render(() => <SkillImportPanel onOpen={() => {}} />)
    fireEvent.click(screen.getByRole("button", { name: "Import a skill" }), {
      detail: 1,
    })
    flush()
    expect(hasFocus(screen.getByLabelText("The skill"))).toBe(false)
  })

  it("moves focus to Review it after an import, also a second one", async () => {
    mocks.importSkill.mockResolvedValue({ ok: asWorkflow })
    render(() => <SkillImportPanel onOpen={() => {}} />)
    pressKey("Import a skill")
    fireEvent.input(screen.getByLabelText("The skill"), {
      target: { value: "# Weekly review" },
    })
    flush()
    for (let i = 0; i < 2; i++) {
      pressKey("Import")
      await waitFor(() =>
        expect(
          hasFocus(screen.getByRole("button", { name: "Review it" }))
        ).toBe(true)
      )
    }
    expect(mocks.importSkill).toHaveBeenCalledTimes(2)
  })

  it("leaves focus alone when the person has moved on during an import", async () => {
    let finish: (value: unknown) => void = () => {}
    mocks.importSkill.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    render(() => <SkillImportPanel onOpen={() => {}} />)
    pressKey("Import a skill")
    fireEvent.input(screen.getByLabelText("The skill"), {
      target: { value: "# Weekly review" },
    })
    flush()
    pressKey("Import")
    const cancel = screen.getByRole("button", { name: "Cancel" })
    cancel.focus()
    finish({ ok: asWorkflow })
    await screen.findByRole("button", { name: "Review it" })
    expect(hasFocus(cancel)).toBe(true)
  })

  it("says why a skill became a guide, with no gains claimed", async () => {
    mocks.importSkill.mockResolvedValue({ ok: asGuide })
    render(() => <SkillImportPanel onOpen={() => {}} />)
    fireEvent.click(screen.getByRole("button", { name: "Import a skill" }))
    flush()
    fireEvent.input(screen.getByLabelText("The skill"), {
      target: { value: "# Socratic tutor\n\nNever give the answer." },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Import" }))
    flush()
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
    flush()
    fireEvent.input(screen.getByLabelText("The skill"), {
      target: { value: "x".repeat(64 * 1024 + 1) },
    })
    flush()
    expect(screen.getByRole("alert").textContent).toMatch(/too large/)
    expect(screen.getByRole("button", { name: "Import" })).toHaveProperty(
      "disabled",
      true
    )
  })

  const importIt = async (text = "# Weekly review") => {
    fireEvent.input(screen.getByLabelText("The skill"), {
      target: { value: text },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Import" }))
    flush()
  }
  const chooseFile = (file: File) => {
    const input =
      document.querySelector<HTMLInputElement>('input[type="file"]')!
    Object.defineProperty(input, "files", { value: [file], configurable: true })
    fireEvent.change(input)
    flush()
  }

  it("says a workflow with no AI step uses no AI", async () => {
    mocks.importSkill.mockResolvedValue({
      ok: { ...asWorkflow, gains: { ...asWorkflow.gains!, modelCalls: 0 } },
    })
    render(() => <SkillImportPanel onOpen={() => {}} />)
    fireEvent.click(screen.getByRole("button", { name: "Import a skill" }))
    flush()
    await importIt()
    expect(await screen.findByText(/AI is not used in a run\./)).toBeTruthy()
    expect(screen.queryByText(/AI is used 0 times/)).toBeNull()
  })

  it("drops the result of an import that was cancelled", async () => {
    let finish: (value: unknown) => void = () => {}
    mocks.importSkill.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    render(() => <SkillImportPanel onOpen={() => {}} />)
    fireEvent.click(screen.getByRole("button", { name: "Import a skill" }))
    flush()
    await importIt()
    const signal = mocks.importSkill.mock.calls[0][2].signal as AbortSignal
    expect(signal.aborted).toBe(false)
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    flush()
    // The request itself is given up, not only its answer.
    expect(signal.aborted).toBe(true)
    finish({ ok: asWorkflow })
    await Promise.resolve()
    fireEvent.click(screen.getByRole("button", { name: "Import a skill" }))
    flush()
    expect(screen.queryByText(/is ready as a workflow/)).toBeNull()
    expect(screen.getByRole("button", { name: "Import" })).toHaveProperty(
      "disabled",
      false
    )
  })

  it("clears the last import when the chosen file is too large", async () => {
    mocks.importSkill.mockResolvedValue({ ok: asWorkflow })
    render(() => <SkillImportPanel onOpen={() => {}} />)
    fireEvent.click(screen.getByRole("button", { name: "Import a skill" }))
    flush()
    await importIt()
    await screen.findByText(/is ready as a workflow/)
    const big = new File(["x"], "SKILL.md", { type: "text/markdown" })
    Object.defineProperty(big, "size", { value: 64 * 1024 + 1 })
    chooseFile(big)
    expect(screen.getByRole("alert").textContent).toMatch(/too large/)
    expect(screen.queryByText(/is ready as a workflow/)).toBeNull()
    expect(screen.getByLabelText("The skill")).toHaveProperty("value", "")
  })

  it("reports a file it could not read and leaves nothing stale to import", async () => {
    const { notifyError } = await import("@/lib/errors")
    render(() => <SkillImportPanel onOpen={() => {}} />)
    fireEvent.click(screen.getByRole("button", { name: "Import a skill" }))
    flush()
    fireEvent.input(screen.getByLabelText("The skill"), {
      target: { value: "# An older skill" },
    })
    flush()
    const broken = new File(["x"], "SKILL.md", { type: "text/markdown" })
    broken.text = () => Promise.reject(new Error("unreadable"))
    chooseFile(broken)
    await waitFor(() => expect(notifyError).toHaveBeenCalled())
    expect(screen.getByLabelText("The skill")).toHaveProperty("value", "")
  })

  it("keeps the file chosen last when an earlier one is read later", async () => {
    render(() => <SkillImportPanel onOpen={() => {}} />)
    fireEvent.click(screen.getByRole("button", { name: "Import a skill" }))
    flush()
    let finishSlow: (text: string) => void = () => {}
    const slow = new File(["a"], "A.md", { type: "text/markdown" })
    slow.text = () =>
      new Promise<string>((resolve) => {
        finishSlow = resolve
      })
    const quick = new File(["b"], "B.md", { type: "text/markdown" })
    quick.text = () => Promise.resolve("# Skill B")
    chooseFile(slow)
    chooseFile(quick)
    await waitFor(() =>
      expect(screen.getByLabelText("The skill")).toHaveProperty(
        "value",
        "# Skill B"
      )
    )
    finishSlow("# Skill A")
    await Promise.resolve()
    await Promise.resolve()
    expect(screen.getByLabelText("The skill")).toHaveProperty(
      "value",
      "# Skill B"
    )
  })
})
