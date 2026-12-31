import { flush } from "solid-js"
/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { ChatSocketEvent } from "@/api/chatSocket"
import {
  getNotification,
  getNotificationIds,
  resetNotificationsForTest,
} from "@/components/notifications/notificationList"
import { resetErrorInboxForTest } from "@/lib/errors/errorInbox"
import { onErrorFeedbackRequest } from "@/lib/errors/errorFeedback"
import { withoutUrlCanParse } from "@/test/withoutUrlCanParse"
import FailedChatPrompt from "./FailedChatPrompt"

const retried = vi.hoisted(() => ({ again: false }))
vi.mock("@/lib/retryFailedTurn", () => ({
  failedAgainAfterRetry: () => retried.again,
}))

const toast = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
}))

vi.mock("@/lib/toast", () => ({ toast }))

const clipboard = vi.hoisted(() => ({
  copy: vi.fn(async (_text: string) => true),
}))
vi.mock("@/lib/clipboard", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/clipboard")>()),
  copyTextToClipboard: clipboard.copy,
}))

const settingsNav = vi.hoisted(() => ({
  requestSettings: vi.fn(),
  openProviderKeys: vi.fn(),
}))
vi.mock("@/hooks/useHomeScreen", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useHomeScreen")>()),
  requestSettings: settingsNav.requestSettings,
}))
vi.mock("@/lib/providerKeys", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/providerKeys")>()),
  openProviderKeys: settingsNav.openProviderKeys,
}))

const workflowNav = vi.hoisted(() => ({ open: vi.fn() }))
vi.mock(
  "@/components/workflows/workflowNavigation",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/components/workflows/workflowNavigation")
    >()),
    openWorkflowTarget: workflowNav.open,
  })
)

const spendLink = vi.hoisted(() => ({ allowed: true }))
vi.mock("@/hooks/useOrgSpendLimitsLink", () => ({
  useOrgSpendLimitsLink: () => () => spendLink.allowed,
}))

// The Ditto Fallback offer reads the profile and writes the setting.
const fallbackHooks = vi.hoisted(() => ({
  setting: undefined as
    | { enabled: boolean; monthlyLimitCents?: number }
    | undefined,
  enable: vi.fn(async () => undefined),
}))
vi.mock("@/hooks/useUser", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useUser")>()),
  useUser: () => ({
    isSuccess: true,
    isRefetchError: false,
    data: { preferences: { byokFallback: fallbackHooks.setting } },
  }),
  useEnableDittoFallback: () => ({ mutate: fallbackHooks.enable }),
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  retried.again = false
  resetNotificationsForTest()
  resetErrorInboxForTest()
})

// notifyError files errors into the V2 notification drawer, not a toast.
function filedErrors() {
  return getNotificationIds()
    .map((id) => getNotification(id))
    .filter((entry) => entry?.kind === "error")
}

function failedMessage(): ChatSocketEvent {
  return {
    type: "message",
    id: "failed-1",
    messageID: "failed-1",
    clientMessageID: "client-1",
    status: "failed",
    role: "user",
    content: "keep this exact prompt",
    code: "generation_failed",
    error: "AI provider credits are unavailable. Your message is saved.",
    retryable: true,
    metadata: { attachments: [{ name: "brief.pdf" }] },
    topic: "",
    eventID: "",
    streamID: "",
    graphID: "",
    threadID: "",
    seq: 0,
    sequence: 1,
    agentID: "main",
    authorUID: "user-1",
    agentTitle: "",
    data: undefined,
    createdAt: "2026-08-25T15:17:43Z",
    updatedAt: "2026-08-25T15:17:45Z",
  }
}

describe("FailedChatPrompt", () => {
  it("keeps MCP provenance before the failed prompt and preserves recovery controls", () => {
    render(() => (
      <FailedChatPrompt
        message={{ ...failedMessage(), messageOrigin: "mcp" }}
        retryAvailable
        onRetry={vi.fn()}
        onDismiss={vi.fn()}
      />
    ))
    const label = screen.getByTestId("agent-message-label")
    expect(label).toHaveTextContent("Agent message")
    expect(label).toHaveTextContent("via MCP")
    expect(
      label.compareDocumentPosition(
        screen.getByText("keep this exact prompt")
      ) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(
      screen.getByRole("button", { name: "Retry failed message" })
    ).toBeEnabled()
    expect(
      screen.getByRole("button", { name: "Dismiss failed message" })
    ).toBeEnabled()
  })

  it("says nothing was queued when the retry was held back", async () => {
    const onRetry = vi.fn(async () => false as const)
    render(() => (
      <FailedChatPrompt
        message={failedMessage()}
        retryAvailable
        onRetry={onRetry}
        onDismiss={vi.fn()}
      />
    ))
    const button = screen.getByRole("button", { name: "Retry failed message" })
    fireEvent.click(button)
    await waitFor(() => expect(onRetry).toHaveBeenCalledOnce())
    await waitFor(() => expect(button).toBeEnabled())
    expect(toast.success).not.toHaveBeenCalled()
  })

  it("does not label a failed human turn from forged metadata or text", () => {
    render(() => (
      <FailedChatPrompt
        message={{
          ...failedMessage(),
          content: "Agent message via MCP",
          metadata: { messageOrigin: "mcp", source: "mcp" },
        }}
        retryAvailable
        onRetry={vi.fn()}
        onDismiss={vi.fn()}
      />
    ))
    expect(screen.queryByTestId("agent-message-label")).not.toBeInTheDocument()
  })

  it("distinguishes a saved generation failure from an unsent message", () => {
    render(() => (
      <FailedChatPrompt
        message={failedMessage()}
        retryAvailable
        onRetry={vi.fn()}
        onDismiss={vi.fn()}
      />
    ))
    expect(screen.getByText("Response failed")).toBeInTheDocument()
    expect(screen.queryByText("Not sent")).not.toBeInTheDocument()
  })

  it("says a repeated failure may not be temporary and still offers Retry", () => {
    retried.again = true
    render(() => (
      <FailedChatPrompt
        message={failedMessage()}
        retryAvailable
        onRetry={vi.fn()}
        onDismiss={vi.fn()}
      />
    ))
    expect(screen.getByText(/It failed again/)).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Retry failed message" })
    ).toBeEnabled()
  })

  it("offers a provider-key recovery for 401 without rendering the raw provider payload", () => {
    render(() => (
      <FailedChatPrompt
        message={{
          ...failedMessage(),
          error:
            "OpenRouter HTTP 401 unauthorized Authorization: Bearer secret-example-token",
        }}
        retryAvailable
        onRetry={vi.fn()}
        onDismiss={vi.fn()}
      />
    ))
    expect(
      screen.getByText(/OpenRouter rejected the API key/)
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Manage API keys" })
    ).toBeEnabled()
    expect(screen.queryByText(/secret-example-token/)).not.toBeInTheDocument()
    expect(screen.getByText("Error details")).toBeInTheDocument()
  })

  it("explains provider credit failures and offers key management", () => {
    render(() => (
      <FailedChatPrompt
        message={{ ...failedMessage(), code: "provider_insufficient_credits" }}
        retryAvailable
        onRetry={vi.fn()}
        onDismiss={vi.fn()}
      />
    ))

    expect(
      screen.getByText(/selected AI provider is out of credits/i)
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Manage API keys" })
    ).toBeEnabled()
  })

  it("explains a capped provider key and offers key management", () => {
    render(() => (
      <FailedChatPrompt
        message={{ ...failedMessage(), code: "provider_key_limit_reached" }}
        retryAvailable
        onRetry={vi.fn()}
        onDismiss={vi.fn()}
      />
    ))

    expect(
      screen.getByText("Your API key reached its spending limit")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Manage API keys" })
    ).toBeEnabled()
    expect(
      screen.queryByRole("button", { name: /Send feedback/ })
    ).not.toBeInTheDocument()
  })

  it.each([
    ["resource_access_denied", "Organization license required"],
    [
      "resource_subscription_required",
      "Organization funding requires a Pro plan",
    ],
  ] as const)(
    "lets a %s turn be retried even on retryable=false rows",
    async (code, title) => {
      const onRetry = vi.fn(async () => undefined)
      render(() => (
        <FailedChatPrompt
          message={{ ...failedMessage(), code, retryable: false }}
          retryAvailable
          onRetry={onRetry}
          onDismiss={vi.fn()}
        />
      ))

      expect(screen.getByText(title)).toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: /Send feedback/ })
      ).not.toBeInTheDocument()
      await fireEvent.click(
        screen.getByRole("button", { name: "Retry failed message" })
      )
      await waitFor(() => expect(onRetry).toHaveBeenCalledTimes(1))
    }
  )

  it("links a reached spending limit to that organization in the Admin console", async () => {
    render(() => (
      <FailedChatPrompt
        message={{
          ...failedMessage(),
          code: "resource_spend_limit_reached",
          spendLimitCompanyId: "org-1",
        }}
        retryAvailable
        onRetry={vi.fn()}
        onDismiss={vi.fn()}
      />
    ))

    expect(
      screen.getByText("Monthly spending limit reached")
    ).toBeInTheDocument()
    expect(screen.queryByText(/out of credits/i)).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /Send feedback/ })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Retry failed message" })
    ).toBeEnabled()
    const link = screen.getByRole("link", { name: /Review spending limits/ })
    expect(link).toHaveAttribute(
      "href",
      "https://admin.heyditto.ai/spend?company=org-1#spending-limits"
    )
    expect(link).toHaveAttribute("target", "_blank")
  })

  it("explains a spending limit without a link where the store forbids one", () => {
    spendLink.allowed = false
    try {
      render(() => (
        <FailedChatPrompt
          message={{ ...failedMessage(), code: "resource_spend_limit_reached" }}
          retryAvailable
          onRetry={vi.fn()}
          onDismiss={vi.fn()}
        />
      ))
      expect(
        screen.getByText(/Only the owner who funds the organization/)
      ).toBeInTheDocument()
      expect(screen.queryByText("Review spending limits")).toBeNull()
    } finally {
      spendLink.allowed = true
    }
  })

  it("keeps a spend-limit failure retryable when the row omits retryable", () => {
    const { retryable: _omitted, ...rest } = failedMessage()
    render(() => (
      <FailedChatPrompt
        message={{ ...rest, code: "resource_spend_limit_reached" }}
        retryAvailable
        onRetry={vi.fn()}
        onDismiss={vi.fn()}
      />
    ))

    expect(
      screen.getByRole("button", { name: "Retry failed message" })
    ).toBeEnabled()
    expect(screen.queryByText("Retry unavailable")).not.toBeInTheDocument()
  })

  it("respects retryable=false on provider_insufficient_credits failures", () => {
    render(() => (
      <FailedChatPrompt
        message={{
          ...failedMessage(),
          code: "provider_insufficient_credits",
          retryable: false,
        }}
        retryAvailable
        onRetry={vi.fn()}
        onDismiss={vi.fn()}
      />
    ))

    expect(
      screen.queryByRole("button", { name: "Retry failed message" })
    ).not.toBeInTheDocument()
    expect(screen.getByText("Retry unavailable")).toBeInTheDocument()
  })

  it.each([
    "wallet_funds_exhausted",
    "payment_required",
    "resource_funds_exhausted",
  ] as const)(
    "makes %s failures directly actionable and retryable even on legacy retryable=false rows",
    async (code) => {
      const onRetry = vi.fn(async () => undefined)
      render(() => (
        <FailedChatPrompt
          message={{ ...failedMessage(), code, retryable: false }}
          retryAvailable
          onRetry={onRetry}
          onDismiss={vi.fn()}
        />
      ))

      expect(screen.getByText("You're out of credits")).toBeInTheDocument()
      expect(
        screen.queryByText("Message needs attention")
      ).not.toBeInTheDocument()
      expect(screen.queryByText("Retry unavailable")).not.toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: "Send feedback" })
      ).not.toBeInTheDocument()

      await fireEvent.click(screen.getByRole("button", { name: "Add credits" }))
      expect(settingsNav.requestSettings).toHaveBeenCalledWith("usage")

      await fireEvent.click(
        screen.getByRole("button", { name: "Connect API key" })
      )
      expect(settingsNav.openProviderKeys).toHaveBeenCalledTimes(1)

      const retryButton = screen.getByRole("button", {
        name: "Retry failed message",
      })
      expect(retryButton).toBeEnabled()
      await fireEvent.click(retryButton)
      flush()
      await waitFor(() => expect(onRetry).toHaveBeenCalledTimes(1))
    }
  )

  it("keeps out-of-credits classification authoritative even when raw error text mentions 401/unauthorized", () => {
    render(() => (
      <FailedChatPrompt
        message={{
          ...failedMessage(),
          code: "wallet_funds_exhausted",
          error: "HTTP 401 unauthorized upstream text",
          retryable: false,
        }}
        retryAvailable
        onRetry={vi.fn()}
        onDismiss={vi.fn()}
      />
    ))

    expect(screen.getByText("You're out of credits")).toBeInTheDocument()
    expect(
      screen.getByText(
        "Add credits, upgrade your plan, or connect your own API key to keep going. Your message is saved and ready to retry."
      )
    ).toBeInTheDocument()
    expect(
      screen.queryByText("Provider connection needs attention")
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Manage API keys" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Add credits" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Connect API key" })
    ).toBeInTheDocument()
  })

  describe("Ditto's own turn about a workflow run", () => {
    const wake = (over: Partial<ChatSocketEvent> = {}): ChatSocketEvent => ({
      ...failedMessage(),
      clientMessageID: "workflow-run:0a1b:failed",
      content: "Hello note failed",
      code: "wallet_funds_exhausted",
      metadata: { href: "/settings/recipes?r=r1&run=run-1" },
      ...over,
    })
    const show = (message: ChatSocketEvent) =>
      render(() => (
        <FailedChatPrompt
          message={message}
          retryAvailable
          onRetry={vi.fn()}
          onDismiss={vi.fn()}
        />
      ))

    it("claims no message of the person's, and opens the run", () => {
      const { container } = show(wake())
      expect(
        screen.getByText("Ditto couldn't respond to a workflow")
      ).toBeInTheDocument()
      expect(screen.getByText("Hello note failed")).toBeInTheDocument()
      expect(container.textContent).toContain("You're out of credits.")
      expect(container.textContent).not.toMatch(/your message|retry/i)
      expect(screen.queryByRole("button", { name: /retry/i })).toBeNull()
      expect(screen.getByRole("button", { name: "Dismiss" })).toBeVisible()
      expect(screen.getByRole("button", { name: "Add credits" })).toBeVisible()

      fireEvent.click(screen.getByRole("button", { name: "Open run" }))
      flush()
      expect(workflowNav.open).toHaveBeenCalledWith({
        recipeId: "r1",
        runId: "run-1",
      })
    })

    it.each([
      "generation_failed",
      "provider_insufficient_credits",
      "provider_authentication_failed",
    ])("says nothing about a saved message for %s", (code) => {
      const { container } = show(wake({ code }))
      expect(container.textContent).not.toMatch(/your message|try again/i)
    })

    it("reads the run's link on a browser without URL.canParse", async () => {
      await withoutUrlCanParse(() => {
        workflowNav.open.mockClear()
        const { unmount } = show(wake())
        fireEvent.click(screen.getByRole("button", { name: "Open run" }))
        flush()
        expect(workflowNav.open).toHaveBeenCalledWith({
          recipeId: "r1",
          runId: "run-1",
        })
        unmount()

        show(wake({ metadata: { href: "https://" } }))
        expect(screen.getByText("Hello note failed")).toBeInTheDocument()
        expect(screen.queryByRole("button", { name: "Open run" })).toBeNull()
      })
    })

    it("offers no run without a link to one", () => {
      show(wake({ metadata: {} }))
      expect(screen.queryByRole("button", { name: "Open run" })).toBeNull()
    })
  })

  it("shows the saved prompt, detailed failure, attachment, and retry action", async () => {
    const onRetry = vi.fn(async () => undefined)
    const onDismiss = vi.fn(async () => undefined)
    render(() => (
      <FailedChatPrompt
        message={failedMessage()}
        retryAvailable
        onRetry={onRetry}
        onDismiss={onDismiss}
      />
    ))

    expect(screen.getByText("keep this exact prompt")).toBeInTheDocument()
    // Copy comes from the failure code; the stored error text (raw provider
    // output on rows written before the backend sanitized it) never renders.
    expect(
      screen.getByText(
        "This may be temporary. Your message is saved, so you can try again."
      )
    ).toBeInTheDocument()
    expect(
      screen.queryByText(
        "AI provider credits are unavailable. Your message is saved."
      )
    ).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Send feedback" })).toBeEnabled()
    expect(screen.getByText("brief.pdf")).toBeInTheDocument()

    await fireEvent.click(
      screen.getByRole("button", { name: "Retry failed message" })
    )
    flush()
    await waitFor(() => expect(onRetry).toHaveBeenCalledTimes(1))
    expect(toast.success).toHaveBeenCalledWith("Message queued")
  })

  it("keeps retry visible but disabled until the protocol is available", () => {
    render(() => (
      <FailedChatPrompt
        message={failedMessage()}
        retryAvailable={false}
        onRetry={vi.fn()}
        onDismiss={vi.fn()}
      />
    ))

    expect(
      screen.getByRole("button", { name: "Retry failed message" })
    ).toBeDisabled()
  })

  // A failed card outlives its failure until it is retried or dismissed, so a
  // report sent weeks later must carry the failure time (DITTO-3130).
  it.each([
    {
      name: "failure time",
      times: { failedAt: "2026-08-26T09:00:00Z" },
      expected: "When: 2026-08-26T09:00:00.000Z",
    },
    {
      name: "send time on a row without one",
      times: {},
      expected: "When: 2026-08-25T15:17:43.000Z",
    },
  ])("dates a report and copied details by $name", async (testCase) => {
    const prompts: string[] = []
    const stop = onErrorFeedbackRequest(async (request) => {
      prompts.push(request.prompt)
      return { status: "started" }
    })
    render(() => (
      <FailedChatPrompt
        message={{ ...failedMessage(), ...testCase.times }}
        retryAvailable
        onRetry={vi.fn()}
        onDismiss={vi.fn()}
      />
    ))

    await fireEvent.click(screen.getByRole("button", { name: "Send feedback" }))
    await waitFor(() => expect(prompts).toHaveLength(1))
    stop()
    expect(prompts[0]).toContain(testCase.expected)

    await fireEvent.click(screen.getByText("Copy details"))
    await waitFor(() => expect(clipboard.copy).toHaveBeenCalledTimes(1))
    expect(clipboard.copy.mock.calls[0]?.[0]).toContain(testCase.expected)
  })

  it("dismisses a failed message", async () => {
    const onDismiss = vi.fn(async () => undefined)
    render(() => (
      <FailedChatPrompt
        message={failedMessage()}
        retryAvailable
        onRetry={vi.fn()}
        onDismiss={onDismiss}
      />
    ))

    await fireEvent.click(
      screen.getByRole("button", { name: "Dismiss failed message" })
    )
    flush()
    await waitFor(() => expect(onDismiss).toHaveBeenCalledTimes(1))
  })

  // A turn that cannot be retried is exactly the one a user most needs to
  // clear, so Dismiss must not be gated behind retryability.
  it("offers dismiss even when the message is not retryable", () => {
    render(() => (
      <FailedChatPrompt
        message={{ ...failedMessage(), retryable: false }}
        retryAvailable={false}
        onRetry={vi.fn()}
        onDismiss={vi.fn()}
      />
    ))

    expect(
      screen.getByRole("button", { name: "Dismiss failed message" })
    ).toBeEnabled()
    expect(screen.getByText("Retry unavailable")).toBeInTheDocument()
  })

  it("surfaces a dismiss failure instead of silently leaving the card", async () => {
    const onDismiss = vi.fn(async () => {
      throw new Error("nope")
    })
    render(() => (
      <FailedChatPrompt
        message={failedMessage()}
        retryAvailable
        onRetry={vi.fn()}
        onDismiss={onDismiss}
      />
    ))

    await fireEvent.click(
      screen.getByRole("button", { name: "Dismiss failed message" })
    )
    flush()
    await waitFor(() =>
      expect(filedErrors()).toContainEqual(
        expect.objectContaining({
          title: "Couldn't dismiss this message.",
          body: expect.not.stringContaining("nope"),
        })
      )
    )
    expect(
      screen.getByRole("button", { name: "Dismiss failed message" })
    ).toBeEnabled()
  })

  it("uses the classified failure title for turn_interrupted and moderation_unavailable instead of generic copy", () => {
    render(() => (
      <FailedChatPrompt
        message={{
          ...failedMessage(),
          code: "turn_interrupted",
          ref: "ref-interrupted",
        }}
        retryAvailable
        onRetry={vi.fn()}
        onDismiss={vi.fn()}
      />
    ))
    expect(screen.getByText("Ditto was interrupted")).toBeInTheDocument()
    expect(
      screen.queryByText("Message needs attention")
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Retry failed message" })
    ).toBeEnabled()
    expect(screen.getByRole("button", { name: "Send feedback" })).toBeEnabled()
  })

  it("hides Send feedback for non-reportable organization license denials and offers Usage settings for billing holds", async () => {
    render(() => (
      <FailedChatPrompt
        message={{
          ...failedMessage(),
          code: "resource_access_denied",
          retryable: false,
        }}
        retryAvailable
        onRetry={vi.fn()}
        onDismiss={vi.fn()}
      />
    ))
    expect(
      screen.getByText("Organization license required")
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Send feedback" })
    ).not.toBeInTheDocument()

    cleanup()
    render(() => (
      <FailedChatPrompt
        message={{
          ...failedMessage(),
          code: "resource_subscription_required",
          retryable: false,
        }}
        retryAvailable
        onRetry={vi.fn()}
        onDismiss={vi.fn()}
      />
    ))
    expect(
      screen.getByText("Organization funding requires a Pro plan")
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Send feedback" })
    ).not.toBeInTheDocument()
    await fireEvent.click(screen.getByTestId("failed-prompt-billing-settings"))
    expect(settingsNav.requestSettings).toHaveBeenCalledWith("usage")
  })

  describe("Ditto Fallback offer", () => {
    function byokFailure(): ChatSocketEvent {
      return {
        ...failedMessage(),
        code: "provider_authentication_failed",
        retryable: false,
        byokFallback: true,
      }
    }

    it("offers to turn on Ditto Fallback for an own-key failure and retries after", async () => {
      fallbackHooks.setting = { enabled: false, monthlyLimitCents: 500 }
      const onRetry = vi.fn(async () => undefined)
      render(() => (
        <FailedChatPrompt
          message={byokFailure()}
          retryAvailable
          onRetry={onRetry}
          onDismiss={vi.fn()}
        />
      ))
      const info = screen.getByTestId("failed-prompt-ditto-fallback-info")
      expect(info).toHaveAccessibleName("What Ditto Fallback does")
      expect(info.getAttribute("title")).toContain(
        "Ditto answers using Ditto credits, up to $5 a month"
      )
      // A non-retryable own-key failure becomes retryable: a fixed key or the
      // fallback answers it.
      expect(
        screen.getByRole("button", { name: "Retry failed message" })
      ).toBeEnabled()
      fireEvent.click(screen.getByTestId("failed-prompt-enable-ditto-fallback"))
      await waitFor(() => expect(fallbackHooks.enable).toHaveBeenCalledTimes(1))
      await waitFor(() => expect(onRetry).toHaveBeenCalledTimes(1))
    })

    it("explains the fallback in plain words from the info icon", async () => {
      fallbackHooks.setting = undefined
      render(() => (
        <FailedChatPrompt
          message={byokFailure()}
          retryAvailable
          onRetry={vi.fn()}
          onDismiss={vi.fn()}
        />
      ))
      fireEvent.click(screen.getByTestId("failed-prompt-ditto-fallback-info"))
      const explanation = await screen.findByTestId(
        "failed-prompt-ditto-fallback-explanation"
      )
      expect(explanation).toHaveTextContent(
        "When your own API key fails (out of credit, rate limited, revoked, or the provider is down), Ditto answers using Ditto credits, up to $5 a month."
      )
    })

    it("hides the offer once the fallback is on", () => {
      fallbackHooks.setting = { enabled: true, monthlyLimitCents: 500 }
      render(() => (
        <FailedChatPrompt
          message={byokFailure()}
          retryAvailable
          onRetry={vi.fn()}
          onDismiss={vi.fn()}
        />
      ))
      expect(
        screen.queryByTestId("failed-prompt-enable-ditto-fallback")
      ).not.toBeInTheDocument()
    })

    it("never offers it for a failure on Ditto's own keys", () => {
      fallbackHooks.setting = { enabled: false }
      render(() => (
        <FailedChatPrompt
          message={failedMessage()}
          retryAvailable
          onRetry={vi.fn()}
          onDismiss={vi.fn()}
        />
      ))
      expect(
        screen.queryByTestId("failed-prompt-enable-ditto-fallback")
      ).not.toBeInTheDocument()
    })
  })
})
