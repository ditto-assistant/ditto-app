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

  it("opens the AI privacy notice, keeps terms collapsed, and gates continue with one checkbox", async () => {
    const openChanges: boolean[] = []

    render(() => (
      <OnboardingConsentDialog
        open
        onOpenChange={(open) => openChanges.push(open)}
      />
    ))

    const continueButton = screen.getByRole("button", {
      name: "Agree and Continue",
    })
    const dialog = screen.getByRole("alertdialog")

    await waitFor(() => {
      expect(dialog).toHaveFocus()
    })

    expect(
      screen.getByRole("heading", { name: "Review before continuing" })
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        /Confirm the required account terms and AI processing notice/
      )
    ).toHaveClass("sr-only")
    expect(continueButton).toBeDisabled()
    expect(continueButton).toHaveClass(
      "v2-onboarding-consent-action",
      "v2-onboarding-consent-primary"
    )
    expect(continueButton).not.toHaveClass("disabled:!bg-primary/60")
    expect(continueButton).not.toHaveClass(
      "disabled:!text-primary-foreground/80"
    )
    expect(screen.queryByText("Terms body")).not.toBeInTheDocument()
    expect(screen.getByText("What may be sent")).toBeInTheDocument()

    const acknowledgementCheckbox = screen.getByRole("checkbox", {
      name: /I agree to the Terms of Service/,
    })

    expect(screen.getAllByRole("checkbox")).toHaveLength(1)
    expect(acknowledgementCheckbox).not.toBeChecked()
    fireEvent.click(
      screen.getByRole("button", { name: "Expand Terms of Service" })
    )

    await waitFor(() => {
      expect(screen.getByText("Terms body")).toBeInTheDocument()
    })
    expect(screen.queryByText("What may be sent")).not.toBeInTheDocument()
    expect(continueButton).toBeDisabled()

    fireEvent.click(
      screen.getByRole("button", { name: "Expand AI privacy notice" })
    )

    await waitFor(() => {
      expect(screen.queryByText("Terms body")).not.toBeInTheDocument()
    })
    expect(screen.getByText("What may be sent")).toBeInTheDocument()

    fireEvent.click(acknowledgementCheckbox)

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

  it("keeps footer buttons visually stable while saving", async () => {
    const openChanges: boolean[] = []
    let resolveAcceptTOS: ((accepted: boolean) => void) | undefined

    mocks.acceptTOS.mockReturnValue(
      new Promise<boolean>((resolve) => {
        resolveAcceptTOS = resolve
      })
    )

    render(() => (
      <OnboardingConsentDialog
        open
        onOpenChange={(open) => openChanges.push(open)}
      />
    ))

    fireEvent.click(
      screen.getByRole("checkbox", {
        name: /I agree to the Terms of Service/,
      })
    )

    const continueButton = screen.getByRole("button", {
      name: "Agree and Continue",
    })
    fireEvent.click(continueButton)

    const declineButton = screen.getByRole("button", { name: "Decline" })
    const savingButton = await screen.findByRole("button", {
      name: "Saving...",
    })

    expect(declineButton).toBeDisabled()
    expect(declineButton).toHaveClass(
      "v2-onboarding-consent-action",
      "v2-onboarding-consent-decline"
    )
    expect(declineButton).toHaveClass("sm:w-[5.5rem]")
    expect(declineButton).toHaveClass("transition-none")
    expect(savingButton).toBeDisabled()
    expect(savingButton).toHaveClass(
      "v2-onboarding-consent-action",
      "v2-onboarding-consent-primary",
      "is-saving"
    )
    expect(savingButton).toHaveClass("sm:w-[10.75rem]")
    expect(savingButton).toHaveClass("transition-none")
    expect(savingButton).not.toHaveClass("disabled:!bg-primary/60")

    resolveAcceptTOS?.(true)

    await waitFor(() => {
      expect(openChanges).toEqual([false])
    })
  })
})
