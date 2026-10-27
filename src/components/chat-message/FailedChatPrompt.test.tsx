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
  getV2Notification,
  getV2NotificationIds,
  resetV2NotificationsForTest,
} from "@/components/v2/v2Notifications"
import { resetErrorInboxForTest } from "@/lib/errors/errorInbox"
import FailedChatPrompt from "./FailedChatPrompt"

const toast = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
}))

vi.mock("@/lib/toast", () => ({ toast }))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  resetV2NotificationsForTest()
  resetErrorInboxForTest()
})

// notifyError files errors into the V2 notification drawer, not a toast.
function filedErrors() {
  return getV2NotificationIds()
    .map((id) => getV2Notification(id))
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
        "Your message is saved. Try again, or send feedback if it keeps happening."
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
})
