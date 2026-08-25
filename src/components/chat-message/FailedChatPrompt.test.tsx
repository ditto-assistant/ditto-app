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
import FailedChatPrompt from "./FailedChatPrompt"

const toast = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
}))

vi.mock("sonner-solid", () => ({ toast }))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function failedMessage(): ChatSocketEvent {
  return {
    type: "message",
    id: "failed-1",
    messageID: "failed-1",
    clientMessageID: "client-1",
    status: "failed",
    role: "user",
    content: "keep this exact prompt",
    code: "provider_insufficient_credits",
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
  it("shows the saved prompt, detailed failure, attachment, and retry action", async () => {
    const onRetry = vi.fn(async () => undefined)
    render(() => (
      <FailedChatPrompt
        message={failedMessage()}
        retryAvailable
        onRetry={onRetry}
      />
    ))

    expect(screen.getByText("keep this exact prompt")).toBeInTheDocument()
    expect(
      screen.getByText(
        "AI provider credits are unavailable. Your message is saved."
      )
    ).toBeInTheDocument()
    expect(screen.getByText("brief.pdf")).toBeInTheDocument()

    await fireEvent.click(
      screen.getByRole("button", { name: "Retry failed message" })
    )
    await waitFor(() => expect(onRetry).toHaveBeenCalledTimes(1))
    expect(toast.success).toHaveBeenCalledWith("Message queued")
  })

  it("keeps retry visible but disabled until the protocol is available", () => {
    render(() => (
      <FailedChatPrompt
        message={failedMessage()}
        retryAvailable={false}
        onRetry={vi.fn()}
      />
    ))

    expect(
      screen.getByRole("button", { name: "Retry failed message" })
    ).toBeDisabled()
  })
})
