/// <reference lib="dom" />
import { cleanup, fireEvent, render, waitFor } from "@solidjs/testing-library"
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

  it.each(["success", "retry", "pointer", "moved"])(
    "keeps keyboard focus in the feed when retry removes its button (%s)",
    async (mode) => {
      const error = toUserFacingError(new Error("offline"))
      const { getByTestId, getByRole } = render(() => (
        <main id="main-content" tabindex={-1}>
          <OlderHistoryErrorRow
            error={error}
            onRetry={async () => mode !== "success"}
          />
          <input />
        </main>
      ))
      const main = getByRole("main")
      const input = getByRole("textbox")
      const button = getByTestId("older-history-retry")
      button.focus()
      fireEvent.click(button, { detail: mode === "pointer" ? 1 : 0 })
      const replacement = button.cloneNode(true) as HTMLElement
      button.replaceWith(replacement)
      if (mode === "moved") input.focus()
      await Promise.resolve()
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve())
      )
      if (mode === "pointer") {
        expect(main).not.toHaveFocus()
        expect(replacement).not.toHaveFocus()
      } else if (mode === "moved") expect(input).toHaveFocus()
      else if (mode === "retry")
        await waitFor(() => expect(replacement).toHaveFocus())
      else expect(main).toHaveFocus()
    }
  )

  it.each([true, false])(
    "keeps focus on a deferred retry until the request runs (failed %s)",
    async (failed) => {
      const error = toUserFacingError(new Error("offline"))
      let resume!: (failed: boolean) => void
      const request = new Promise<boolean>((resolve) => {
        resume = resolve
      })
      const { getByTestId, getByRole } = render(() => (
        <main id="main-content" tabindex={-1}>
          <OlderHistoryErrorRow error={error} onRetry={() => request} />
        </main>
      ))
      const button = getByTestId("older-history-retry")
      button.focus()
      fireEvent.click(button, { detail: 0 })
      await Promise.resolve()
      expect(button).toHaveFocus()
      const replacement = button.cloneNode(true) as HTMLElement
      button.replaceWith(replacement)
      resume(failed)
      await waitFor(() =>
        expect(failed ? replacement : getByRole("main")).toHaveFocus()
      )
    }
  )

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
