/// <reference lib="dom" />
import { cleanup, fireEvent, render } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  setErrorActionHandlers,
  toUserFacingError,
  type UserFacingError,
} from "@/lib/errors"
import { DittoHTTPError } from "@/types/errors"
import { OlderHistoryErrorRow } from "./OlderHistoryErrorRow"

afterEach(() => {
  cleanup()
  setErrorActionHandlers({})
})

describe("OlderHistoryErrorRow", () => {
  it("renders what failed, explains why, and invokes onRetry when clicked", () => {
    const onRetry = vi.fn()
    const error = toUserFacingError(
      new DittoHTTPError(503, "HTTP 503", {
        payload: { code: "conversation_feed_unavailable", status: 503 },
      }),
      undefined,
      { operation: "Couldn't load older messages" }
    )

    const { getByRole, getByTestId, getByText } = render(() => (
      <OlderHistoryErrorRow error={error} onRetry={onRetry} />
    ))

    const alert = getByRole("alert")
    expect(alert.classList.contains("message-pair")).toBe(false)
    expect(alert.hasAttribute("data-timeline-entry")).toBe(false)
    expect(getByText("Couldn't load older messages")).toBeTruthy()
    expect(
      getByText(
        "Chat history couldn't be reached right now. Try again, or send feedback if it keeps happening."
      )
    ).toBeTruthy()

    const retryButton = getByTestId("older-history-retry") as HTMLButtonElement
    expect(retryButton.disabled).toBe(false)
    expect(retryButton.textContent).toContain("Try again")
    fireEvent.click(retryButton)
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it("disables the retry button while retrying", () => {
    const onRetry = vi.fn()
    const error: UserFacingError = {
      title: "Couldn't load older messages",
      message:
        "This page of chat history is out of date. Try again to refresh from the latest messages.",
      action: "retry",
      retryable: true,
      reportable: true,
      technical: "DittoHTTPError · 400",
    }

    const { getByTestId } = render(() => (
      <OlderHistoryErrorRow error={error} retrying onRetry={onRetry} />
    ))

    const retryButton = getByTestId("older-history-retry") as HTMLButtonElement
    expect(retryButton.disabled).toBe(true)
    expect(retryButton.getAttribute("aria-busy")).toBe("true")
    expect(retryButton.textContent).toContain("Trying again")
    fireEvent.click(retryButton)
    expect(onRetry).not.toHaveBeenCalled()
  })

  it("uses the registered action handler for non-retry actions like sign_in", () => {
    const onRetry = vi.fn()
    const signInHandler = vi.fn()
    setErrorActionHandlers({ sign_in: signInHandler })

    const error = toUserFacingError(
      new DittoHTTPError(401, "HTTP 401", {
        payload: { code: "unauthenticated", status: 401 },
      }),
      undefined,
      { operation: "Couldn't load older messages" }
    )

    const { getByTestId } = render(() => (
      <OlderHistoryErrorRow error={error} onRetry={onRetry} />
    ))

    const actionButton = getByTestId("older-history-retry") as HTMLButtonElement
    expect(actionButton.textContent).toContain("Sign in again")
    fireEvent.click(actionButton)
    expect(signInHandler).toHaveBeenCalledWith(error)
    expect(onRetry).not.toHaveBeenCalled()
  })

  it("keeps non-retry actions enabled and visible even when retrying is true", () => {
    const onRetry = vi.fn()
    const signInHandler = vi.fn()
    setErrorActionHandlers({ sign_in: signInHandler })

    const error = toUserFacingError(
      new DittoHTTPError(401, "HTTP 401", {
        payload: { code: "unauthenticated", status: 401 },
      }),
      undefined,
      { operation: "Couldn't load older messages" }
    )

    const { getByTestId } = render(() => (
      <OlderHistoryErrorRow error={error} retrying onRetry={onRetry} />
    ))

    const actionButton = getByTestId("older-history-retry") as HTMLButtonElement
    expect(actionButton.disabled).toBe(false)
    expect(actionButton.getAttribute("aria-busy")).toBe("false")
    expect(actionButton.textContent).toContain("Sign in again")
    expect(actionButton.textContent).not.toContain("Trying again")
    fireEvent.click(actionButton)
    expect(signInHandler).toHaveBeenCalledWith(error)
    expect(onRetry).not.toHaveBeenCalled()
  })
})
