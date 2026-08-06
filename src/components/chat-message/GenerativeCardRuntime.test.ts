import { render } from "@solidjs/testing-library"
import { describe, expect, it } from "vitest"
import {
  GENERATIVE_CARD_KINDS,
  matchGenerativeCard,
  renderGenerativeCard,
} from "./GenerativeCardRuntime"

describe("GenerativeCardRuntime", () => {
  it("owns the complete supported card-kind registry", () => {
    expect(GENERATIVE_CARD_KINDS).toEqual([
      "onboarding_setup",
      "ui_action",
      "settings_proposal",
      "workflow_approval_proposal",
      "job_approval_proposal",
      "automation_proposal",
      "recipe_proposal",
      "feedback_proposal",
      "recipe_run_proposal",
      "recipe_update_proposal",
      "artifact_delete_proposal",
      "capability_walkthrough",
    ])
  })

  it.each(GENERATIVE_CARD_KINDS)(
    "matches wrapped %s results through the shared transport decoder",
    (kind) => {
      expect(matchGenerativeCard({ result: { output: { kind } } })).toEqual({
        kind,
        record: { kind },
      })
    }
  )

  it("leaves unknown tool results to the generic renderer", () => {
    expect(matchGenerativeCard({ kind: "future_card" })).toBeNull()
  })

  it("recognizes onboarding setup as a normal generative tool result", () => {
    expect(
      matchGenerativeCard({
        kind: "onboarding_setup",
        version: "v1",
        cards: [],
      })
    ).toEqual({
      kind: "onboarding_setup",
      record: { kind: "onboarding_setup", version: "v1", cards: [] },
    })
  })

  it("marks every rendered card with the shared chat-card boundary", () => {
    render(() =>
      renderGenerativeCard({
        kind: "ui_action",
        title: "Review this setting",
        action: { type: "open_setting", target: "general" },
      })
    )

    const card = document.querySelector(
      '.generative-card-runtime[data-generative-card-kind="ui_action"]'
    )
    expect(card).toBeInTheDocument()
    expect(card).toHaveAttribute("data-chat-card", "generated")
  })
})
