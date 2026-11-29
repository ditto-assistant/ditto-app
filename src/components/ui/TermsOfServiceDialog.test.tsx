import { flush } from "solid-js"
/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, expect, it, vi } from "vitest"
import TermsOfServiceDialog from "./TermsOfServiceDialog"

const { acceptTOS } = vi.hoisted(() => ({ acceptTOS: vi.fn() }))
vi.mock("@solidjs/router", () => ({ useNavigate: () => vi.fn() }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "signup-qa", email: "signup-qa@example.com" }),
    signOut: vi.fn(),
  }),
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: vi.fn() }),
}))
vi.mock("@/hooks/useTermsOfService", () => ({
  useTermsOfService: () => ({
    tos: { id: 1, content: "Terms", version: "2.0" },
    tosLoading: false,
    statusLoading: false,
    error: null,
    acceptTOS,
  }),
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("../MarkdownRenderer", () => ({ default: () => <p>Terms</p> }))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

it.each(["failed", "rejected"])(
  "locks consent during acceptance and restores it after a %s request",
  async (outcome) => {
    let finish!: (value: boolean) => void
    let reject!: (reason: Error) => void
    acceptTOS.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve, fail) => {
          finish = resolve
          reject = fail
        })
    )
    const close = vi.fn()
    render(() => (
      <TermsOfServiceDialog open isNewAccount onOpenChange={close} />
    ))
    const age = screen.getByLabelText(/I confirm that I am at least 18/)
    const newsletter = screen.getByLabelText(
      /Email me product updates and tips/
    ) as HTMLInputElement
    fireEvent.click(age)
    flush()
    fireEvent.click(newsletter)
    flush()
    const accept = screen.getByRole("button", {
      name: "Accept",
    }) as HTMLButtonElement
    fireEvent.click(accept)
    flush()
    expect(acceptTOS).toHaveBeenCalledWith(1, true, {
      noticeVersion: "signup-email-2026-11-04-v3",
      onboarding: true,
      newsletter: true,
      productUpdates: true,
    })
    expect(accept.disabled).toBe(true)
    expect(newsletter.matches(":disabled")).toBe(true)
    expect((age as HTMLInputElement).disabled).toBe(true)
    fireEvent.click(accept)
    flush()
    expect(acceptTOS).toHaveBeenCalledTimes(1)
    if (outcome === "failed") finish(false)
    else reject(new Error("Network unavailable"))
    await waitFor(() => expect(accept.disabled).toBe(false))
    expect(newsletter.matches(":disabled")).toBe(false)
    expect(newsletter.checked).toBe(true)
    expect(close).not.toHaveBeenCalled()
  }
)
