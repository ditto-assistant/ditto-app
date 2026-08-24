import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { describe, expect, it } from "vitest"
import { onGenUIResponse } from "@/lib/genUIEvents"
import {
  canOwnAttentionDeckSlot,
  GENERATIVE_CARD_KINDS,
  generativeCardMetadata,
  latestGenerativeCardResult,
  matchGenerativeCard,
  renderGenerativeCard,
  shouldQueueGenerativeCard,
} from "./GenerativeCardRuntime"

const genUICard = (placement?: "inline" | "attention") => ({
  kind: "gen_ui",
  version: "1",
  uiId: "ui_board",
  ...(placement ? { placement } : {}),
  presentation: "review",
  state: "approval",
  eyebrow: "BOARD CALL",
  title: "Review the brief",
  summary: "Two changes need approval.",
  sections: [
    {
      type: "checklist",
      title: "Changes",
      body: "",
      items: [
        {
          id: "deck",
          label: "Final deck",
          value: "12 slides",
          description: "Updated with the latest metrics",
          status: "ready",
        },
      ],
    },
  ],
  actions: [
    {
      id: "approve",
      label: "Approve",
      kind: "respond",
      response: "Approve the brief.",
      style: "primary",
    },
  ],
})

describe("GenerativeCardRuntime", () => {
  it("owns the complete supported card-kind registry", () => {
    expect(GENERATIVE_CARD_KINDS).toEqual([
      "onboarding_setup",
      "ui_action",
      "gen_ui",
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

  it("derives deck labels without trusting a model to generate layout", () => {
    const match = matchGenerativeCard({
      kind: "job_approval_proposal",
      prompt: "Prepare the board brief",
      status: "awaiting_approval",
    })
    expect(match).not.toBeNull()
    expect(generativeCardMetadata(match!)).toEqual({
      eyebrow: "DITTO TASK",
      title: "Prepare the board brief",
      status: "Needs you",
      complete: false,
    })
  })

  it("renders a validated gen_ui object through the fixed adapter", () => {
    render(() => renderGenerativeCard(genUICard(), { placement: "deck" }))

    const card = document.querySelector(".v2-gen-ui-card")
    expect(card).toHaveAttribute("data-gen-ui-presentation", "review")
    expect(card).toHaveAttribute("aria-label", "Review the brief")
    expect(document.body).toHaveTextContent("Final deck")
  })

  it("keeps direct and legacy gen_ui results out of the attention deck", () => {
    const legacy = matchGenerativeCard(genUICard())
    const inline = matchGenerativeCard(genUICard("inline"))

    expect(legacy).not.toBeNull()
    expect(inline).not.toBeNull()
    expect(shouldQueueGenerativeCard(legacy!)).toBe(false)
    expect(shouldQueueGenerativeCard(inline!)).toBe(false)
  })

  // Only gen_ui forwards onResponseSubmitted, so only gen_ui can tell the deck
  // it is finished. Legacy approval cards must remain inline; replacing one
  // with a receipt would hide its actions without creating a deck slot.
  it("keeps legacy and unparseable cards out of the attention deck", () => {
    const legacyApproval = matchGenerativeCard({
      kind: "automation_proposal",
      title: "Nightly digest",
    })
    expect(legacyApproval).not.toBeNull()
    expect(shouldQueueGenerativeCard(legacyApproval!)).toBe(false)
    expect(canOwnAttentionDeckSlot(legacyApproval!)).toBe(false)

    const malformed = matchGenerativeCard({
      kind: "gen_ui",
      placement: "attention",
      state: "approval",
      title: "Truncated",
    })
    expect(malformed).not.toBeNull()
    expect(canOwnAttentionDeckSlot(malformed!)).toBe(false)

    const valid = matchGenerativeCard(genUICard("attention"))
    expect(canOwnAttentionDeckSlot(valid!)).toBe(true)
  })

  it("queues only explicitly attention-owned, actionable gen_ui results", () => {
    const attention = matchGenerativeCard(genUICard("attention"))

    expect(attention).not.toBeNull()
    expect(shouldQueueGenerativeCard(attention!)).toBe(true)

    const informational = matchGenerativeCard({
      ...genUICard("attention"),
      state: "working",
      actions: [],
    })
    expect(informational).not.toBeNull()
    expect(shouldQueueGenerativeCard(informational!)).toBe(false)
  })

  it("renders direct gen_ui in chat instead of a dead Cards receipt", () => {
    render(() =>
      renderGenerativeCard(genUICard("inline"), {
        placement: "chat",
        attentionDeckEnabled: true,
      })
    )

    expect(document.querySelector(".v2-gen-ui-card")).toBeInTheDocument()
    expect(document.querySelector(".v2-card-chat-receipt")).toBeNull()
  })

  it("uses a Cards receipt only for explicitly queued gen_ui", () => {
    render(() =>
      renderGenerativeCard(genUICard("attention"), {
        placement: "chat",
        attentionDeckEnabled: true,
      })
    )

    expect(document.querySelector(".v2-card-chat-receipt")).toBeInTheDocument()
    expect(document.querySelector(".v2-gen-ui-card")).toBeNull()
  })

  it("lets an owning Search card render queued Gen UI inline", () => {
    render(() =>
      renderGenerativeCard(genUICard("attention"), {
        placement: "chat",
        attentionDeckEnabled: false,
      })
    )

    expect(document.querySelector(".v2-gen-ui-card")).toBeInTheDocument()
    expect(document.querySelector(".v2-card-chat-receipt")).toBeNull()
  })

  it("keeps the full latest Gen UI output available for a Search card", () => {
    const result = latestGenerativeCardResult([
      [
        {
          type: "tool_result",
          content: "",
          toolCallResponse: {
            id: "call-old",
            output: JSON.stringify(genUICard("inline")),
          },
        },
      ],
      [
        { type: "text", content: "I adapted the card." },
        {
          type: "tool_result",
          content: "",
          toolCallResponse: {
            id: "call-latest",
            output: JSON.stringify(genUICard("attention")),
          },
        },
      ],
    ])

    expect(result?.toolCallId).toBe("call-latest")
    expect(result?.match.kind).toBe("gen_ui")
    expect(result?.output).toBe(JSON.stringify(genUICard("attention")))
  })

  it("pins a Search-card action to the session that rendered it", async () => {
    let receivedSessionID = ""
    const stop = onGenUIResponse(async (request) => {
      receivedSessionID = request.sessionId ?? ""
      return { status: "queued", turnID: "turn-search" }
    })
    render(() =>
      renderGenerativeCard(genUICard("attention"), {
        placement: "deck",
        conversationThreadID: "search-session-42",
      })
    )

    await fireEvent.click(screen.getByRole("button", { name: "Approve" }))
    await waitFor(() => expect(receivedSessionID).toBe("search-session-42"))
    stop()
  })

  it("fails closed before creating a Cards receipt for malformed gen_ui", () => {
    expect(
      renderGenerativeCard(
        {
          kind: "gen_ui",
          title: "Unvalidated interface",
          html: "<script>alert('no')</script>",
        },
        { placement: "chat", attentionDeckEnabled: true }
      )
    ).toBeNull()
  })
})
