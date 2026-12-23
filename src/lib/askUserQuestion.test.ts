import { describe, expect, it } from "vitest"
import {
  parseAskUserQuestionExchange,
  parseAskUserQuestions,
  summarizeAskUserQuestion,
} from "./askUserQuestion"

// Arguments and results below are verbatim shapes taken from recorded
// Claude Code sessions, including the ones whose answers contain quotes,
// commas, newlines and free text.
const args = (
  ...questions: {
    question: string
    header?: string
    multiSelect?: boolean
    options?: { label: string; description?: string }[]
  }[]
) => JSON.stringify({ questions })

describe("parseAskUserQuestions", () => {
  it("reads questions, headers and options off the tool call", () => {
    expect(
      parseAskUserQuestions(
        args({
          question: "Which population should the rescreen cover?",
          header: "Rescreen scope",
          multiSelect: false,
          options: [
            { label: "All 22 (Recommended)", description: "Every agent." },
            { label: "Only the 5 recipients" },
          ],
        })
      )
    ).toEqual([
      {
        question: "Which population should the rescreen cover?",
        header: "Rescreen scope",
        multiSelect: false,
        options: [
          { label: "All 22 (Recommended)", description: "Every agent." },
          { label: "Only the 5 recipients", description: undefined },
        ],
      },
    ])
  })

  it("returns null for arguments that are still streaming", () => {
    expect(parseAskUserQuestions('{"questions":[{"quest')).toBeNull()
    expect(parseAskUserQuestions("")).toBeNull()
    expect(parseAskUserQuestions('{"other":1}')).toBeNull()
  })

  it("tolerates a question the model left incomplete", () => {
    expect(
      parseAskUserQuestions(
        args({ question: "", header: "Scope", options: [{ label: "A" }] })
      )
    ).toEqual([
      {
        question: "",
        header: "Scope",
        multiSelect: false,
        options: [{ label: "A", description: undefined }],
      },
    ])
  })
})

describe("parseAskUserQuestionExchange", () => {
  it("pairs each answer with the question it answered", () => {
    const exchange = parseAskUserQuestionExchange(
      args(
        {
          question: "Which backend should the preview point at?",
          header: "Backend target",
          options: [
            { label: "Shared QA staging lane (Recommended)" },
            { label: "Production, with guardrails" },
          ],
        },
        {
          question: "Which frontend PRs should get test accounts?",
          header: "Scope",
          options: [
            { label: "Every preview build (Recommended)" },
            { label: "Labelled PRs only" },
          ],
        }
      ),
      'Your questions have been answered: "Which backend should the preview point at?"="Shared QA staging lane (Recommended)", "Which frontend PRs should get test accounts?"="Every preview build (Recommended)". You can now continue with these answers in mind.'
    )
    expect(exchange?.status).toBe("answered")
    expect(exchange?.answers[0]).toEqual({
      selected: ["Shared QA staging lane (Recommended)"],
      custom: undefined,
      notes: undefined,
      preview: undefined,
    })
    expect(exchange?.answers[1]?.selected).toEqual([
      "Every preview build (Recommended)",
    ])
    expect(summarizeAskUserQuestion(exchange!)).toBe(
      "Backend target: Shared QA staging lane (Recommended) · Scope: Every preview build (Recommended)"
    )
  })

  it("splits a multi-select answer into the options that were picked", () => {
    const exchange = parseAskUserQuestionExchange(
      args({
        question: "Which platforms should get first-class support?",
        header: "Platforms",
        multiSelect: true,
        options: [
          { label: "Core 8 (Recommended)" },
          { label: "Core 8 + edge/platform 4" },
          { label: "Core 8 + Cloudflare & Vercel only" },
        ],
      }),
      'Your questions have been answered: "Which platforms should get first-class support?"="Core 8 (Recommended), Core 8 + edge/platform 4". You can now continue with these answers in mind.'
    )
    expect(exchange?.answers[0]?.selected).toEqual([
      "Core 8 (Recommended)",
      "Core 8 + edge/platform 4",
    ])
  })

  it("keeps a comma-carrying free-text answer whole", () => {
    const exchange = parseAskUserQuestionExchange(
      args({
        question: "Who can trigger a preview backend?",
        header: "Triggers",
        options: [{ label: "Team only" }, { label: "Anyone" }],
      }),
      'The user answered: "Who can trigger a preview backend?"="team only, but bot created PRs, dependabot, those should spin up previews". Read the answers carefully — they may request clarification, changes, or that you not proceed — and follow what they actually say.'
    )
    expect(exchange?.answers[0]).toMatchObject({
      selected: [],
      custom:
        "team only, but bot created PRs, dependabot, those should spin up previews",
    })
  })

  it("keeps the option preview the person was shown", () => {
    const exchange = parseAskUserQuestionExchange(
      args({
        question: "Which durable fix shape do you want?",
        header: "Fix shape",
        options: [{ label: "Guard + intrinsic grant (Rec)" }],
      }),
      'Your questions have been answered: "Which durable fix shape do you want?"="Guard + intrinsic grant (Rec)" selected preview:\ndeploy_worker:\n  ensure_worker_unit(green). You can now continue with these answers in mind.'
    )
    expect(exchange?.answers[0]?.selected).toEqual([
      "Guard + intrinsic grant (Rec)",
    ])
    expect(exchange?.answers[0]?.preview).toBe(
      "deploy_worker:\n  ensure_worker_unit(green)"
    )
  })

  it("keeps notes left when no option was selected", () => {
    const exchange = parseAskUserQuestionExchange(
      args({
        question: "Where should the preference live?",
        header: "Preference",
        options: [{ label: "Synced" }, { label: "Local" }],
      }),
      'The user answered: "Where should the preference live?"=(no option selected) notes: Syncs, but with the option to have a local preference. Read the answers carefully — they may request clarification, changes, or that you not proceed — and follow what they actually say.'
    )
    expect(exchange?.answers[0]).toMatchObject({
      selected: [],
      notes: "Syncs, but with the option to have a local preference",
    })
  })

  it("splits answers around a question that contains its own quotes", () => {
    const exchange = parseAskUserQuestionExchange(
      args(
        {
          question:
            'How should the console’s "Where do you want this key?" picker handle ~10 targets?',
          header: "Picker",
          options: [
            { label: "Two-level: category then platform (Recommended)" },
          ],
        },
        {
          question: "How should the flags be shaped?",
          header: "Flags",
          options: [{ label: "Both: --store + shorthands (Recommended)" }],
        }
      ),
      'Your questions have been answered: "How should the console’s "Where do you want this key?" picker handle ~10 targets?"="Two-level: category then platform (Recommended)", "How should the flags be shaped?"="Both: --store + shorthands (Recommended)". You can now continue with these answers in mind.'
    )
    expect(exchange?.answers[0]?.selected).toEqual([
      "Two-level: category then platform (Recommended)",
    ])
    expect(exchange?.answers[1]?.selected).toEqual([
      "Both: --store + shorthands (Recommended)",
    ])
  })

  it("marks a dismissed prompt", () => {
    const exchange = parseAskUserQuestionExchange(
      args({
        question: "Should the tiebreak change the champion?",
        header: "Tiebreak",
        options: [{ label: "Yes" }, { label: "No" }],
      }),
      'The user answered: "Should the tiebreak change the champion?"="[User dismissed — do not proceed, wait for next instruction]". Read the answers carefully — they may request clarification, changes, or that you not proceed — and follow what they actually say.'
    )
    expect(exchange?.status).toBe("dismissed")
    expect(exchange?.answers[0]?.dismissed).toBe(true)
  })

  it("reports a question the harness never got to ask", () => {
    const exchange = parseAskUserQuestionExchange(
      args({
        question: "Force-push the rebase?",
        header: "Push",
        options: [{ label: "Yes" }],
      }),
      "Tool permission request failed: AbortError: Tool permission stream closed before response received"
    )
    expect(exchange?.status).toBe("interrupted")
    expect(exchange?.interruption).toContain("Tool permission stream closed")
    expect(exchange?.answers[0]).toBeNull()
  })

  it("is pending while the person has not answered yet", () => {
    const exchange = parseAskUserQuestionExchange(
      args({
        question: "Ship it?",
        header: "Ship",
        options: [{ label: "Yes" }],
      })
    )
    expect(exchange?.status).toBe("pending")
    expect(exchange?.answers).toEqual([null])
  })

  it("keeps answer prose it cannot attribute to a question", () => {
    const exchange = parseAskUserQuestionExchange(
      args({
        question: "Ship it?",
        header: "Ship",
        options: [{ label: "Yes" }],
      }),
      "Your questions have been answered: the user picked the first one. You can now continue with these answers in mind."
    )
    expect(exchange?.status).toBe("answered")
    expect(exchange?.unmatched).toBe(
      "Your questions have been answered: the user picked the first one"
    )
  })

  it("ignores tool calls that are not AskUserQuestion shaped", () => {
    expect(parseAskUserQuestionExchange('{"file_path":"a.ts"}')).toBeNull()
  })
})
