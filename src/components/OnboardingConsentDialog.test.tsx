import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { type JSX } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import OnboardingConsentDialog from "@/components/OnboardingConsentDialog"

const mocks = vi.hoisted(() => ({
  acceptAIDataConsent: vi.fn(),
  acceptTOS: vi.fn(),
  navigate: vi.fn(),
  showConfirmationDialog: vi.fn(),
  signOut: vi.fn(),
  track: vi.fn(),
  aiAccepted: false,
}))

vi.mock("@solidjs/router", () => ({
  useNavigate: () => mocks.navigate,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "user-1" }),
    signOut: mocks.signOut,
  }),
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: mocks.showConfirmationDialog,
  }),
}))

vi.mock("@/hooks/useTermsOfService", () => ({
  useTermsOfService: () => ({
    tos: {
      id: 1,
      content: "Terms body",
      version: "2.0",
      published_at: "2026-01-01T00:00:00.000Z",
    },
    status: { has_accepted: false },
    tosLoading: false,
    statusLoading: false,
    error: null,
    acceptTOS: mocks.acceptTOS,
  }),
}))

vi.mock("@/hooks/useAIDataConsent", () => ({
  useAIDataConsent: () => ({
    status: () => ({ accepted: mocks.aiAccepted }),
    isLoading: () => false,
    isAccepting: () => false,
    isPromptOpen: () => false,
    hasAccepted: () => mocks.aiAccepted,
    acceptAIDataConsent: mocks.acceptAIDataConsent,
    ensureAIDataConsent: vi.fn(),
  }),
}))

vi.mock("@/lib/analytics", () => ({
  track: mocks.track,
}))

vi.mock("@/components/MarkdownRenderer", () => ({
  default: (props: { children: JSX.Element; class?: string }) => (
    <div class={props.class}>{props.children}</div>
  ),
}))

describe("OnboardingConsentDialog", () => {
  beforeEach(() => {
    window.scrollTo = vi.fn()
    document.body.innerHTML = ""
    const appRoot = document.createElement("div")
    appRoot.id = "root"
    document.body.appendChild(appRoot)
    const modalRoot = document.createElement("div")
    modalRoot.id = "modal-root"
    document.body.appendChild(modalRoot)

    mocks.acceptAIDataConsent.mockReset()
    mocks.acceptAIDataConsent.mockResolvedValue({
      accepted: true,
      version: "1.0",
      acceptedAt: "2026-01-01T00:00:00.000Z",
    })
    mocks.acceptTOS.mockReset()
    mocks.acceptTOS.mockResolvedValue(true)
    mocks.navigate.mockReset()
    mocks.showConfirmationDialog.mockReset()
    mocks.signOut.mockReset()
    mocks.track.mockReset()
    mocks.aiAccepted = false
  })

  afterEach(() => {
    cleanup()
    document.body.innerHTML = ""
  })

  it("collapses terms, opens AI processing, and requires both checkboxes", async () => {
    const openChanges: boolean[] = []

    render(() => (
      <OnboardingConsentDialog
        open
        onOpenChange={(open) => openChanges.push(open)}
      />
    ))

    const continueButton = screen.getByRole("button", {
      name: "Agree and continue",
    })

    expect(continueButton).toBeDisabled()
    expect(screen.getByText("Terms body")).toBeInTheDocument()
    expect(screen.queryByText("What may be sent")).not.toBeInTheDocument()

    const termsCheckbox = screen.getByRole("checkbox", {
      name: "Terms of Service",
    })
    fireEvent.click(
      screen.getByRole("button", { name: "Collapse Terms of Service" })
    )
    expect(termsCheckbox).not.toBeChecked()
    expect(continueButton).toBeDisabled()

    fireEvent.click(
      screen.getByRole("button", { name: "Expand Terms of Service" })
    )
    fireEvent.click(termsCheckbox)

    await waitFor(() => {
      expect(screen.queryByText("Terms body")).not.toBeInTheDocument()
    })
    expect(screen.getByText("What may be sent")).toBeInTheDocument()
    expect(continueButton).toBeDisabled()

    const aiCheckbox = screen.getByRole("checkbox", {
      name: "Allow AI processing",
    })
    fireEvent.click(
      screen.getByRole("button", { name: "Collapse AI processing" })
    )
    expect(aiCheckbox).not.toBeChecked()
    expect(continueButton).toBeDisabled()

    fireEvent.click(
      screen.getByRole("button", { name: "Expand AI processing" })
    )
    fireEvent.click(aiCheckbox)

    expect(continueButton).toBeEnabled()

    fireEvent.click(continueButton)

    await waitFor(() => {
      expect(mocks.acceptTOS).toHaveBeenCalledWith(1, true)
    })
    expect(mocks.acceptAIDataConsent).toHaveBeenCalledWith("post_tos", {
      passive: true,
    })
    await waitFor(() => {
      expect(openChanges).toEqual([false])
    })
  })
})
