/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DittoBackendError } from "@/types/errors"
import HandleStep from "./HandleStep"

const mocks = vi.hoisted(() => ({
  checkAvailability: vi.fn(),
  claimHandle: vi.fn(),
  notifyError: vi.fn(),
  onClaimed: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "fresh", email: "fresh@example.com" }),
  }),
}))
vi.mock("@/hooks/useUser", () => ({
  useHandleAvailability: () => ({
    mutate: mocks.checkAvailability,
    isPending: false,
  }),
  useSetDittoHandle: () => ({ mutate: mocks.claimHandle, isPending: false }),
}))
vi.mock("@/lib/errors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/errors")>()),
  notifyError: mocks.notifyError,
}))

function renderStep() {
  render(() => (
    <HandleStep
      eyebrow={<span />}
      currentHandle=""
      onClaimed={mocks.onClaimed}
      onSkip={vi.fn()}
    />
  ))
}

async function claim(handle: string) {
  await fireEvent.input(screen.getByLabelText("Ditto handle"), {
    target: { value: handle },
  })
  await fireEvent.click(screen.getByTestId("onboarding-handle-claim"))
}

describe("HandleStep claim failures (DITTO-1774)", () => {
  beforeEach(() => {
    mocks.checkAvailability.mockReset()
    mocks.checkAvailability.mockResolvedValue({ available: true, handle: "x" })
    mocks.claimHandle.mockReset()
    mocks.notifyError.mockReset()
    mocks.onClaimed.mockReset()
  })
  afterEach(cleanup)

  it("keeps a refused handle inline in the app's words", async () => {
    mocks.claimHandle.mockRejectedValueOnce(
      new DittoBackendError({
        status: 409,
        code: "username_taken",
        action: "fix_input",
        message: "username is already taken",
      })
    )
    renderStep()
    await claim("someone")

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "That handle is already taken. Try another one."
      )
    )
    expect(mocks.notifyError).not.toHaveBeenCalled()
    expect(mocks.onClaimed).not.toHaveBeenCalled()
  })

  it("sends a server fault through notifyError, not inline", async () => {
    const fault = new DittoBackendError({
      status: 500,
      code: "internal_error",
      message: "failed to set username",
    })
    mocks.claimHandle.mockRejectedValueOnce(fault)
    renderStep()
    await claim("someone")

    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledOnce())
    expect(mocks.notifyError.mock.calls[0][0]).toBe(fault)
    expect(mocks.notifyError.mock.calls[0][2]).toMatchObject({
      where: "Onboarding › Handle",
    })
    expect(screen.queryByRole("alert")).toBeNull()
    expect(document.body.textContent).not.toContain("failed to set username")
    expect(mocks.onClaimed).not.toHaveBeenCalled()
  })

  it("caps the field at the backend's 20 characters and validates as you type (DITTO-1766)", async () => {
    renderStep()
    const field = screen.getByLabelText("Ditto handle") as HTMLInputElement
    expect(field).toHaveAttribute("maxlength", "20")

    await fireEvent.input(field, { target: { value: "ab" } })
    expect(screen.getByRole("status")).toHaveTextContent(
      "Use at least 3 characters."
    )
    expect(field).toHaveAttribute("aria-invalid", "true")
    expect(screen.getByTestId("onboarding-handle-claim")).toBeDisabled()

    await fireEvent.input(field, { target: { value: "hi!@#" } })
    expect(screen.getByRole("status")).toHaveTextContent(
      "Use only letters, numbers, or underscores."
    )

    // A typed @ is dropped rather than counted, so 20 characters still fit.
    await fireEvent.input(field, { target: { value: `@${"a".repeat(20)}` } })
    expect(field.value).toBe("a".repeat(20))
    expect(field).toHaveAttribute("aria-invalid", "false")
    expect(screen.getByTestId("onboarding-handle-claim")).not.toBeDisabled()
    expect(mocks.checkAvailability).not.toHaveBeenCalled()
  })
})
