import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, test, vi } from "vitest"
import { DittoHTTPError } from "@/types/errors"
import {
  BrowserActionApprovalCard,
  parseBrowserActionProposal,
} from "./BrowserActionApprovalCard"

const mocks = vi.hoisted(() => ({ confirmBrowserAction: vi.fn() }))

vi.mock("@/api/browserSessions", () => ({
  confirmBrowserAction: mocks.confirmBrowserAction,
}))

const proposal = {
  kind: "browser_action_proposal" as const,
  status: "awaiting_confirmation" as const,
  confirmationToken: "single-use-token",
  action: "fill",
  classification: "externally_consequential" as const,
  dry_run: {
    action: "fill",
    target: { element_id: "p1-e2", role: "textbox", name: "Your copy" },
    description: "Fills only after confirmation",
  },
}

describe("parseBrowserActionProposal", () => {
  beforeEach(() => mocks.confirmBrowserAction.mockReset())

  test("accepts a backend-bound consequential action", () => {
    expect(parseBrowserActionProposal(proposal)).not.toBeNull()
  })

  test("rejects proposals without a confirmation token", () => {
    expect(
      parseBrowserActionProposal({
        kind: "browser_action_proposal",
        status: "awaiting_confirmation",
        action: "click",
        classification: "externally_consequential",
        dry_run: { action: "click", target: {}, description: "" },
      })
    ).toBeNull()
  })

  test("surfaces a consumed approval failure and prevents an unsafe retry", async () => {
    mocks.confirmBrowserAction.mockRejectedValueOnce(
      new DittoHTTPError(502, "HTTP 502: connect browser CDP: connection reset")
    )
    render(() => BrowserActionApprovalCard({ proposal }))

    await fireEvent.click(screen.getByRole("button", { name: "Confirm" }))

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Your approval was received, but the browser action failed."
      )
    )
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Check the remote browser before asking Ditto to inspect and create a fresh proposal."
    )
    expect(screen.getByText("Action was not retried")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Confirm" })
    ).not.toBeInTheDocument()
    expect(mocks.confirmBrowserAction).toHaveBeenCalledTimes(1)
  })

  test("explains when an already-spent proposal cannot be retried", async () => {
    mocks.confirmBrowserAction.mockRejectedValueOnce(
      new DittoHTTPError(410, "browser action proposal is invalid or expired")
    )
    render(() => BrowserActionApprovalCard({ proposal }))

    await fireEvent.click(screen.getByRole("button", { name: "Confirm" }))

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "This browser-action proposal has expired or was already used, so it cannot be retried."
      )
    )
    expect(
      screen.queryByRole("button", { name: "Confirm" })
    ).not.toBeInTheDocument()
  })
})
