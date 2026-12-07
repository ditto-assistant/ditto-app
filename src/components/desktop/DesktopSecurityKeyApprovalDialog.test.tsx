import { describe, expect, it, vi } from "vitest"
import { flush } from "solid-js"
import { fireEvent, render, waitFor } from "@solidjs/testing-library"
import DesktopSecurityKeyApprovalDialog from "./DesktopSecurityKeyApprovalDialog"
import type { DesktopSecurityKeyPendingRequest } from "@/types/desktop"

function makeRequest(
  patch: Partial<DesktopSecurityKeyPendingRequest> = {}
): DesktopSecurityKeyPendingRequest {
  return {
    requestId: "req-123",
    operation: "get",
    origin: "https://github.com",
    rpId: "github.com",
    crossOrigin: false,
    userVerification: "preferred",
    requestedAt: Date.now(),
    phase: "awaiting_approval",
    ...patch,
  }
}

describe("DesktopSecurityKeyApprovalDialog", () => {
  it("renders origin and rpId and invokes approve/deny callbacks", async () => {
    const onApprove = vi.fn(async () => {})
    const onDeny = vi.fn(async () => {})

    const { getByTestId } = render(() => (
      <DesktopSecurityKeyApprovalDialog
        request={makeRequest()}
        onApprove={onApprove}
        onDeny={onDeny}
      />
    ))

    expect(getByTestId("security-key-approval-origin").textContent).toBe(
      "https://github.com"
    )
    expect(getByTestId("security-key-approval-rpid").textContent).toBe(
      "github.com"
    )

    fireEvent.click(getByTestId("security-key-approve-btn"))
    await waitFor(() => {
      expect(onApprove).toHaveBeenCalledWith("req-123", undefined)
    })
    await waitFor(() => {
      expect(
        (getByTestId("security-key-deny-btn") as HTMLButtonElement).disabled
      ).toBe(false)
    })

    fireEvent.click(getByTestId("security-key-deny-btn"))
    await waitFor(() => {
      expect(onDeny).toHaveBeenCalledWith("req-123")
    })
  })

  it("shows PIN input and forwards entered PIN when PIN is required", async () => {
    const onApprove = vi.fn(async () => {})
    const onDeny = vi.fn(async () => {})

    const { getByTestId } = render(() => (
      <DesktopSecurityKeyApprovalDialog
        request={makeRequest({
          phase: "pin_required",
          userVerification: "required",
        })}
        onApprove={onApprove}
        onDeny={onDeny}
      />
    ))

    const pinInput = getByTestId("security-key-pin-input") as HTMLInputElement
    pinInput.value = "123456"
    fireEvent.input(pinInput)
    flush()
    fireEvent.click(getByTestId("security-key-approve-btn"))

    await waitFor(() => {
      expect(onApprove).toHaveBeenCalledWith("req-123", { pin: "123456" })
    })
  })

  it("shows touch prompt and hides Approve while waiting for physical key touch", () => {
    const { getByTestId, queryByTestId } = render(() => (
      <DesktopSecurityKeyApprovalDialog
        request={makeRequest({ phase: "touch_required" })}
        onApprove={vi.fn(async () => {})}
        onDeny={vi.fn(async () => {})}
      />
    ))

    expect(getByTestId("security-key-touch-prompt")).toBeTruthy()
    expect(queryByTestId("security-key-approve-btn")).toBeNull()
  })
})
