import { preloadFeedCards } from "./feedCards"
import { simulatorGenUIForPrompt } from "@/simulator/streams/promptFixtures"
import { flush } from "solid-js"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { beforeAll, describe, expect, it, vi } from "vitest"
import { onGenUIResponse } from "@/lib/genUIEvents"
import {
  canOwnAttentionDeckSlot,
  GENERATIVE_CARD_KINDS,
  generativeCardMetadata,
  genUICardSize,
  latestGenerativeCardResult,
  matchGenerativeCard,
  renderGenerativeCard,
  shouldQueueGenerativeCard,
} from "./GenerativeCardRuntime"

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => null }),
}))

vi.mock("./GenUIBillingControl", () => ({
  GenUIBillingControl: () => "Trusted local billing controls",
}))
vi.mock("./LoginSecretCard", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./LoginSecretCard")>()),
  LoginSecretCard: (props: { card: { service: string; host: string } }) =>
    `Login card for ${props.card.service} on ${props.card.host}`,
}))
vi.mock("./ProviderKeyCard", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./ProviderKeyCard")>()),
  ProviderKeyCard: (props: { card: { provider: { name: string } } }) =>
    `Key card for ${props.card.provider.name}`,
}))

const longSection = (index: number) => ({
  type: "facts" as const,
  title: `Section ${index}`,
  body: "",
  items: [
    {
      id: `fact-${index}-a`,
      label: `Fact ${index}A`,
      value: "value",
      description: "",
      status: "ready",
    },
    {
      id: `fact-${index}-b`,
      label: `Fact ${index}B`,
      value: "value",
      description: "",
      status: "ready",
    },
  ],
})

const longGenUICard = (sections = 3) => ({
  ...genUICard("attention"),
  uiId: "ui_long",
  sections: Array.from({ length: sections }, (_, index) =>
    longSection(index + 1)
  ),
})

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

// Loaded cards render synchronously, as every card after the first does.
beforeAll(async () => {
  await preloadFeedCards()
}, 60_000)

describe("GenerativeCardRuntime", () => {
  it("requires actual manage_billing provenance and keeps billing inline without a generic deck slot", async () => {
    const value = {
      ...genUICard(),
      kind: "billing_control",
      actions: [],
      billingControl: { kind: "billing", view: "overview" },
    }
    const match = matchGenerativeCard(value)!
    expect(canOwnAttentionDeckSlot(match)).toBe(false)
    expect(shouldQueueGenerativeCard(match)).toBe(false)
    expect(renderGenerativeCard(value)).toBeNull()
    expect(
      renderGenerativeCard(value, { originToolName: "ask_user" })
    ).toBeNull()
    render(() =>
      renderGenerativeCard(value, {
        originToolName: "manage_billing",
        attentionDeckEnabled: false,
      })
    )
    expect(
      await screen.findByText("Trusted local billing controls")
    ).toBeTruthy()
  })
  it.each([
    ["create", "Workflow requested"],
    ["update", "Workflow update requested"],
  ] as const)("renders an immutable %s receipt", (operation, title) => {
    render(() =>
      renderGenerativeCard({
        kind: "workflow_authoring_started",
        status: "queued",
        operation,
        operation_id: "7fa8acdd-cd46-4352-bb87-a06587a6267f",
      })
    )
    expect(screen.getByText(title)).toBeTruthy()
    expect(
      screen.getByText(
        "Ditto will follow up here and send a notification when it finishes."
      )
    ).toBeTruthy()
  })

  it.each([
    [
      "running",
      "Workflow in progress",
      "Ditto is preparing this workflow and will follow up here when it finishes.",
    ],
    [
      "completed",
      "Workflow request finished",
      "Ditto has finished this request. Check the follow-up in this chat for the result.",
    ],
    [
      "failed",
      "Workflow request failed",
      "Ditto could not prepare this workflow. Nothing was saved or changed. Check the follow-up in this chat or try again.",
    ],
    [
      "outcome_unknown",
      "Workflow outcome unconfirmed",
      "The request was interrupted and its outcome is unconfirmed. Check this chat for an update before trying again.",
    ],
  ] as const)(
    "renders a reconciled %s receipt accurately",
    (status, title, detail) => {
      render(() =>
        renderGenerativeCard({
          kind: "workflow_authoring_started",
          status,
          operation: "create",
          operation_id: "7fa8acdd-cd46-4352-bb87-a06587a6267f",
        })
      )
      expect(screen.getByText(title)).toBeInTheDocument()
      expect(screen.getByText(detail)).toBeInTheDocument()
      expect(screen.queryByText("Workflow requested")).not.toBeInTheDocument()
      expect(
        screen.queryByText(
          "Ditto will follow up here and send a notification when it finishes."
        )
      ).not.toBeInTheDocument()
    }
  )

  it("rejects an authoring receipt without a valid operation handle", () => {
    expect(
      renderGenerativeCard({
        kind: "workflow_authoring_started",
        status: "queued",
        operation: "create",
        operation_id: "invalid",
      })
    ).toBeNull()
  })

  it("recognizes the isolated authoring wrapper and derives its workflow metadata", () => {
    const record = {
      kind: "workflow_authoring_proposal",
      proposal: {
        kind: "recipe_proposal",
        status: "awaiting_confirmation",
        authoringOperationId: "7fa8acdd-cd46-4352-bb87-a06587a6267f",
        kgId: "",
        spec: { name: "Email summary", steps: [] },
      },
    }
    expect(matchGenerativeCard(record)?.kind).toBe(
      "workflow_authoring_proposal"
    )
    expect(generativeCardMetadata({ kind: record.kind, record })).toEqual({
      eyebrow: "WORKFLOW",
      title: "Email summary",
      status: "Needs you",
      complete: false,
    })
    expect(
      renderGenerativeCard({
        ...record,
        proposal: { ...record.proposal, authoringOperationId: undefined },
      })
    ).toBeNull()
  })

  it("owns the complete supported card-kind registry", () => {
    expect(GENERATIVE_CARD_KINDS).toEqual([
      "billing_control",
      // backend#2125's general-purpose card, rendered through the A2UI catalog.
      "gen_ui",
      "ui_action",
      "present_telegram_bot_setup",
      "discord_bot_setup",
      "subnet_discord_setup",
      "provider_key_card",
      "login_secret_card",
      "settings_proposal",
      "workflow_approval_proposal",
      "job_approval_proposal",
      "github_access_prompt",
      "automation_proposal",
      "workflow_authoring_started",
      "workflow_authoring_proposal",
      "recipe_proposal",
      "feedback_proposal",
      "skill_imported",
      "workflow_template_list",
      "recipe_run_proposal",
      "workflow_guide",
      "workflow_action_proposal",
      "workflow_card",
      "recipe_update_proposal",
      "artifact_delete_proposal",
      "composio_action_proposal",
      // show_<kind> answers, drawn through the A2UI catalog by viewBridge.
      "view",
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

  it("requires server provenance for the Telegram settings presenter", () => {
    const value = {
      kind: "ui_action",
      action: { type: "open_setting", target: "apps.telegram-bot" },
      agent: "a",
      kg: "",
    }
    expect(renderGenerativeCard(value, {})).toBeNull()
    expect(
      renderGenerativeCard(value, { originToolName: "search_web" })
    ).toBeNull()
  })
  it.each([{ agent: "a" }, { kg: "" }, { agent: "", kg: "" }])(
    "rejects incomplete Telegram settings cards before rendering a wrapper",
    (fields) => {
      expect(
        renderGenerativeCard(
          {
            kind: "ui_action",
            action: { type: "open_setting", target: "apps.telegram-bot" },
            ...fields,
          },
          { originToolName: "ui_action" }
        )
      ).toBeNull()
    }
  )
  it("rejects Telegram setup from untrusted origins", () => {
    const value = {
      kind: "present_telegram_bot_setup",
      version: "1",
      agent: "a",
      kg: "",
    }
    expect(renderGenerativeCard(value, {})).toBeNull()
    expect(
      renderGenerativeCard(value, { originToolName: "discord_bot_setup" })
    ).toBeNull()
  })
  it("draws the Discord setup card only for its own tool's result", () => {
    const value = { kind: "discord_bot_setup", version: "1" }
    expect(
      renderGenerativeCard(value, { originToolName: "ui_action" })
    ).toBeNull()
    expect(renderGenerativeCard(value, {})).toBeNull()
  })

  it("draws the Subnet Discord setup card only for its own tool's result", () => {
    const value = {
      kind: "subnet_discord_setup",
      version: "1",
      netuid: 118,
      author: { agentId: "main", name: "Main Ditto" },
    }
    expect(
      renderGenerativeCard(value, { originToolName: "ui_action" })
    ).toBeNull()
    expect(
      renderGenerativeCard(value, { originToolName: "discord_bot_setup" })
    ).toBeNull()
    expect(renderGenerativeCard(value, {})).toBeNull()
    const { container } = render(() =>
      renderGenerativeCard(value, { originToolName: "subnet_discord_setup" })
    )
    expect(container.querySelector(".generative-card-runtime")).not.toBeNull()
  })

  it("draws the login card only for its own tool's valid result", () => {
    const value = {
      kind: "login_secret_card",
      service: "Paramount+",
      host: "paramountplus.com",
      totp: true,
      binding: "b1",
    }
    expect(
      renderGenerativeCard(value, { originToolName: "ui_action" })
    ).toBeNull()
    expect(renderGenerativeCard(value, {})).toBeNull()
    render(() =>
      renderGenerativeCard(value, { originToolName: "present_login_card" })
    )
    expect(
      screen.getByText("Login card for Paramount+ on paramountplus.com")
    ).toBeTruthy()
    // Untrusted metadata is re-checked: an unbound card, markup in the name
    // or a host that is not a plain website is not drawn.
    for (const bad of [
      { ...value, binding: "" },
      { ...value, service: "<img src=x onerror=alert(1)>" },
      { ...value, service: "x".repeat(61) },
      { ...value, host: "https://paramountplus.com" },
      { ...value, host: "user:pw@paramountplus.com" },
      { ...value, host: "paramount" },
      { ...value, host: "PARAMOUNTPLUS.COM" },
      { ...value, site: "google.com" },
    ]) {
      expect(
        renderGenerativeCard(bad, { originToolName: "present_login_card" })
      ).toBeNull()
    }
  })

  it("draws the provider key card only for its own tool's result", () => {
    const value = {
      kind: "provider_key_card",
      provider: {
        id: "chutes",
        name: "Chutes",
        keyUrl: "https://chutes.ai/app/api",
      },
      binding: "b1",
    }
    expect(
      renderGenerativeCard(value, { originToolName: "ui_action" })
    ).toBeNull()
    expect(renderGenerativeCard(value, {})).toBeNull()
    render(() =>
      renderGenerativeCard(value, {
        originToolName: "present_provider_key_card",
      })
    )
    expect(screen.getByText("Key card for Chutes")).toBeTruthy()
    // A card the backend did not bind is not drawn.
    expect(
      renderGenerativeCard(
        { ...value, binding: "" },
        { originToolName: "present_provider_key_card" }
      )
    ).toBeNull()
    // A key page has to be an https link, never script.
    expect(
      renderGenerativeCard(
        {
          ...value,
          provider: { ...value.provider, keyUrl: "javascript:alert(1)" },
        },
        { originToolName: "present_provider_key_card" }
      )
    ).toBeNull()
  })

  it("leaves unknown tool results to the generic renderer", () => {
    expect(matchGenerativeCard({ kind: "future_card" })).toBeNull()
  })

  it.each(["capability_walkthrough", "capability_discovery"])(
    "keeps %s reference data out of answer cards and the attention deck",
    (kind) => {
      const value = {
        kind,
        capabilities: [
          {
            title: "Plans & pricing",
            summary: "Public plan facts",
            category: "about",
            how_to: ["Use these facts to explain a suitable plan."],
          },
        ],
      }
      expect(matchGenerativeCard(value)).toBeNull()
      expect(matchGenerativeCard({ result: { output: value } })).toBeNull()
      expect(renderGenerativeCard(value)).toBeNull()
    }
  )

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

    const card = document.querySelector(".gen-ui-card")
    expect(card).toHaveAttribute("data-gen-ui-presentation", "review")
    expect(card).toHaveAttribute("aria-label", "Review the brief")
    expect(document.body).toHaveTextContent("Final deck")
  })

  // Placement is the model's suggestion, not a routing decision. A card with a
  // live decision goes to Cards regardless of what it calls itself, so the
  // buttons live in one predictable place instead of wherever the model put
  // them. This used to require placement === "attention".
  it("queues gen_ui with a live decision whatever placement it declares", () => {
    const unplaced = matchGenerativeCard(genUICard())
    const inline = matchGenerativeCard(genUICard("inline"))

    expect(unplaced).not.toBeNull()
    expect(inline).not.toBeNull()
    expect(shouldQueueGenerativeCard(unplaced!)).toBe(true)
    expect(shouldQueueGenerativeCard(inline!)).toBe(true)
  })

  // The invariant that makes both dead receipts and double-rendering
  // impossible. These two predicates are computed from one shared rule; if they
  // are ever allowed to diverge again, this fails.
  it("keeps chat presentation and deck ownership in lockstep for gen_ui", () => {
    const cases = [
      genUICard("attention"),
      genUICard("inline"),
      genUICard(),
      { ...genUICard("attention"), state: "working" },
      { ...genUICard("attention"), state: "complete" },
      { ...genUICard("attention"), state: "failed" },
      { ...genUICard("attention"), actions: [] },
      { ...genUICard("inline"), actions: [] },
    ]

    for (const raw of cases) {
      const match = matchGenerativeCard(raw)
      expect(match).not.toBeNull()
      expect({
        state: (raw as { state?: string }).state,
        queued: shouldQueueGenerativeCard(match!),
      }).toEqual({
        state: (raw as { state?: string }).state,
        queued: canOwnAttentionDeckSlot(match!),
      })
    }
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

  it("queues every parseable gen_ui result, actionable or not", () => {
    const attention = matchGenerativeCard(genUICard("attention"))

    expect(attention).not.toBeNull()
    expect(shouldQueueGenerativeCard(attention!)).toBe(true)

    // Actionless and resolved cards belong in the drawer too: it is where the
    // user looks for cards, and they now stay until dismissed by hand. The old
    // exclusion existed because such a card could never call controls.resolve()
    // and so held a badge nothing could clear — no longer true now that the
    // drawer has an explicit dismiss and the count tracks the visible stack.
    const informational = matchGenerativeCard({
      ...genUICard("attention"),
      state: "working",
      actions: [],
    })
    expect(informational).not.toBeNull()
    expect(shouldQueueGenerativeCard(informational!)).toBe(true)

    const resolved = matchGenerativeCard({
      ...genUICard("attention"),
      state: "complete",
    })
    expect(shouldQueueGenerativeCard(resolved!)).toBe(true)

    // Still excluded: payloads the runtime cannot parse into a card.
    const malformed = matchGenerativeCard({ kind: "gen_ui", title: "Partial" })
    expect(shouldQueueGenerativeCard(malformed!)).toBe(false)
  })

  // A compact card lives fully interactive inside the bubble — the user sees
  // the card (and later, their answer) in the transcript itself.
  it("keeps a multi-question form inline without opening the drawer", () => {
    const form = simulatorGenUIForPrompt("gen ui form")
    expect(genUICardSize(form)).toBe("inline")
    expect(genUICardSize(form, "deck")).toBe("huge")
    const inputs = form?.inputs as unknown[]
    expect(
      genUICardSize({ ...longGenUICard(), inputs: inputs.slice(0, 1) })
    ).toBe("long")
    render(() =>
      renderGenerativeCard(form, {
        placement: "chat",
        attentionDeckEnabled: true,
      })
    )
    expect(
      document.querySelectorAll(".gen-ui-inline .gen-ui-field")
    ).toHaveLength(1)
    expect(screen.getByText("Step 1 of 8")).toBeInTheDocument()
  })

  it("renders a compact card fully inside the chat bubble", () => {
    const match = matchGenerativeCard(genUICard("inline"))
    expect(canOwnAttentionDeckSlot(match!)).toBe(true)
    expect(genUICardSize(genUICard("inline"))).toBe("inline")

    render(() =>
      renderGenerativeCard(genUICard("inline"), {
        placement: "chat",
        attentionDeckEnabled: true,
      })
    )

    expect(document.querySelector(".gen-ui-inline")).toBeInTheDocument()
    expect(document.querySelector(".gen-ui-card")).toBeInTheDocument()
    expect(document.querySelector(".gen-ui-minimized")).toBeNull()
  })

  it("renders a compact actionless card inline too", () => {
    const informational = { ...genUICard("attention"), actions: [] }
    render(() =>
      renderGenerativeCard(informational, {
        placement: "chat",
        attentionDeckEnabled: true,
      })
    )
    expect(document.querySelector(".gen-ui-card")).toBeInTheDocument()
    expect(document.querySelector(".gen-ui-minimized")).toBeNull()
  })

  // A long card minimizes in chat: summary + Open, full card in the modal.
  it("minimizes a long card to a summary that opens the modal", () => {
    const long = longGenUICard()
    expect(genUICardSize(long)).toBe("long")
    render(() =>
      renderGenerativeCard(long, {
        placement: "chat",
        attentionDeckEnabled: true,
      })
    )
    const minimized = document.querySelector(".gen-ui-minimized")
    expect(minimized).toBeInTheDocument()
    expect(document.querySelector(".gen-ui-card")).toBeNull()
    expect(minimized).toHaveTextContent("Open")
  })

  it("classifies an oversized card as huge (full-page modal)", () => {
    const huge = longGenUICard(4)
    expect(genUICardSize(huge)).toBe("huge")
  })

  it("lets an owning Search card render queued Gen UI inline", () => {
    render(() =>
      renderGenerativeCard(genUICard("attention"), {
        placement: "chat",
        attentionDeckEnabled: false,
      })
    )

    expect(document.querySelector(".gen-ui-card")).toBeInTheDocument()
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
    flush()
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

describe("minimized state signalling", () => {
  // A settled look on a card that still needs a decision tells the opposite
  // of what the card wants — the minimized block carries the state.
  it("marks an unresolved long card as needing you", () => {
    render(() =>
      renderGenerativeCard(longGenUICard(), {
        placement: "chat",
        attentionDeckEnabled: true,
      })
    )

    const minimized = document.querySelector(".gen-ui-minimized")
    expect(minimized).toHaveAttribute("data-state", "attention")
    expect(document.body).toHaveTextContent("Needs you")
  })

  it("keeps the settled state for a finished long card", () => {
    render(() =>
      renderGenerativeCard(
        { ...longGenUICard(), state: "complete" },
        { placement: "chat", attentionDeckEnabled: true }
      )
    )

    const minimized = document.querySelector(".gen-ui-minimized")
    expect(minimized).toHaveAttribute("data-state", "complete")
    expect(document.body).not.toHaveTextContent("Needs you")
  })
})

describe("minimized copy matches what the card wants", () => {
  // An informational card — progress, no actions — must not claim it wants a
  // decision it has no way to accept.
  it("does not claim an actionless long card needs you", () => {
    render(() =>
      renderGenerativeCard(
        {
          ...longGenUICard(),
          state: "working",
          title: "Indexing your workspace",
          actions: [],
        },
        { placement: "chat", attentionDeckEnabled: true }
      )
    )

    expect(document.body).not.toHaveTextContent("Needs you")
    expect(document.querySelector(".gen-ui-minimized")).toHaveAttribute(
      "data-state",
      "working"
    )
  })

  it("still asks for a decision when a long card offers one", () => {
    render(() =>
      renderGenerativeCard(longGenUICard(), {
        placement: "chat",
        attentionDeckEnabled: true,
      })
    )
    expect(document.body).toHaveTextContent("Needs you")
  })
})

it("does not treat a status-less billing control as an unresolved user task", () => {
  expect(
    generativeCardMetadata({
      kind: "billing_control",
      record: { title: "Ditto billing" },
    })
  ).toEqual({
    eyebrow: "BILLING",
    title: "Ditto billing",
    status: "Ready",
    complete: true,
  })
})
