import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { closeSetupAside, openSetupAside } from "@/lib/setupAside"
import { setTestFlags } from "@/test/featureFlags"
import ConversationalWelcome from "./ConversationalWelcome"
import type { ConversationalOnboardingPhase } from "./conversationalOnboardingState"
import { SIGNUP_EMAIL_CARD_NOTICE_VERSION } from "./SignupEmailChoices"

const terms = vi.hoisted(() => ({
  accept: vi.fn(async (_choices?: unknown) => true),
  decline: vi.fn(),
  status: null as { has_accepted: boolean; ever_accepted?: boolean } | null,
  saveError: null as string | null,
}))
vi.mock("@/components/onboarding/useAcceptTerms", () => ({
  useAcceptTerms: () => ({
    tos: {
      tos: { id: 1, content: "The full Terms text" },
      status: terms.status,
      error: null,
    },
    loading: () => false,
    saving: () => false,
    saveError: () => terms.saveError,
    setSaveError: vi.fn(),
    accept: terms.accept,
    decline: terms.decline,
  }),
}))
const patch = vi.hoisted(() => ({
  mutate: vi.fn(async (_patch: unknown) => ({})),
}))
vi.mock("@/hooks/useOnboardingProfile", () => ({
  usePatchOnboardingProfile: () => patch,
}))
// The signed-in account, switchable for a retry after an account switch.
const account = vi.hoisted(() => ({
  uid: "u1",
  email: "u1@example.com" as string | null,
}))
const openMainAgent = vi.hoisted(() => vi.fn())
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openMainAgent }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: account.uid, email: account.email }) }),
}))
vi.mock("@/components/AIDataConsentDetails", () => ({
  AIDataConsentDetails: () => <p>What AI providers receive</p>,
}))
vi.mock("@/components/MarkdownRenderer", () => ({
  default: (props: { children: string }) => <div>{props.children}</div>,
}))
// Inbox-first setup, the setup chat's first step, has its own tests
// (InboxFirstSetup.test.tsx).
vi.mock("@/components/onboarding/InboxFirstSetup", () => ({
  default: (props: { exposureRef?: (el: HTMLDivElement) => void }) => (
    <div data-testid="setup-inbox" ref={(el) => props.exposureRef?.(el)} />
  ),
}))
// A refused setup write is reported with a retry that patches directly.
const errors = vi.hoisted(() => ({
  notifyError: vi.fn(),
  patchOnboardingProfile: vi.fn(async (_body: unknown) => ({})),
  completion: vi.fn(),
}))
vi.mock("@/lib/errors", () => ({ notifyError: errors.notifyError }))
vi.mock("@/api/onboardingProfile", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/onboardingProfile")>()),
  patchOnboardingProfile: errors.patchOnboardingProfile,
}))
vi.mock("@/hooks/useComposioConnectionCompletion", () => ({
  useComposioConnectionCompletion: errors.completion,
}))
// The setup chat ships behind inbox_first_setup; every flag starts off.
vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)
vi.mock("@/components/modals/Settings/APIKeysTabContent", () => ({
  default: () => <p>Provider keys form</p>,
}))
// Exposure reports and the holdout gate have their own tests
// (setupVariant.test.tsx); here they go nowhere.
vi.mock("@/api/featureRollouts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/featureRollouts")>()),
  requestRolloutAssignment: vi.fn(async () => null),
  reportRolloutExposure: vi.fn(async () => "done"),
}))

describe("ConversationalWelcome", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    account.uid = "u1"
    account.email = "u1@example.com"
    patch.mutate.mockImplementation(async () => ({}))
    terms.accept.mockReset().mockImplementation(async () => true)
    terms.status = { has_accepted: false, ever_accepted: false }
    terms.saveError = null
  })

  it("asks for consent as a short chat card: four points, both documents", () => {
    render(() => <ConversationalWelcome phase="consent" />)
    expect(screen.getByText(/Hey, I'm Ditto/)).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "First, a quick yes:" })
    ).toBeInTheDocument()
    const card = screen.getByTestId("consent-card")
    expect(card).toHaveTextContent("You agree to the Terms and Privacy Policy")
    expect(card).toHaveTextContent(
      "I use AI providers to process what you share"
    )
    expect(card).toHaveTextContent("You're 18 or older")
    // The setup-email notice is one of the points, not fine print under the
    // opt-in: unticking the box does not stop these emails.
    expect(card).toHaveTextContent(
      "I'll send a few setup emails. Unsubscribe anytime."
    )
    expect(
      screen.getByRole("checkbox", { name: "Also send product news and tips" })
    ).toBeInTheDocument()
    expect(card).not.toHaveTextContent(/welcome and setup sequence/)
    expect(
      screen.getByRole("link", { name: "Privacy Policy" })
    ).toHaveAttribute("href", "https://heyditto.ai/privacy")
    expect(screen.getByRole("button", { name: "I agree" })).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Sign out and finish later" })
    ).toBeInTheDocument()
    // Nothing to skip until consent is given.
    expect(screen.queryByTestId("onboarding-skip")).toBeNull()
  })

  it("opens the exact Terms being agreed to, and what AI providers get", async () => {
    render(() => <ConversationalWelcome phase="consent" />)
    expect(screen.queryByText("The full Terms text")).toBeNull()
    await fireEvent.click(screen.getByRole("button", { name: "Terms" }))
    expect(screen.getByText("The full Terms text")).toBeInTheDocument()
    await fireEvent.click(screen.getByRole("button", { name: "AI providers" }))
    expect(screen.getByText("What AI providers receive")).toBeInTheDocument()
  })

  it("keeps the product-email box optional and unticked", async () => {
    render(() => <ConversationalWelcome phase="consent" />)
    const box = screen.getByRole("checkbox")
    expect(box).not.toBeChecked()
    await fireEvent.click(screen.getByRole("button", { name: "I agree" }))
    await waitFor(() => expect(terms.accept).toHaveBeenCalledTimes(1))
    expect(terms.accept).toHaveBeenCalledWith({
      noticeVersion: SIGNUP_EMAIL_CARD_NOTICE_VERSION,
      onboarding: true,
      newsletter: false,
      productUpdates: false,
    })
  })

  it("sets both marketing topics from the one box (DITTO-1761)", async () => {
    render(() => <ConversationalWelcome phase="consent" />)
    await fireEvent.click(screen.getByRole("checkbox"))
    await fireEvent.click(screen.getByRole("button", { name: "I agree" }))
    await waitFor(() =>
      expect(terms.accept).toHaveBeenCalledWith(
        expect.objectContaining({ newsletter: true, productUpdates: true })
      )
    )
  })

  it("records the Terms step and the flow's marker on agree, without finishing setup", async () => {
    render(() => <ConversationalWelcome phase="consent" />)
    await fireEvent.click(screen.getByRole("button", { name: "I agree" }))
    await waitFor(() =>
      expect(patch.mutate).toHaveBeenCalledWith({
        steps: { terms: "completed", "chat-consent": "completed" },
      })
    )
    expect(patch.mutate).not.toHaveBeenCalledWith(
      expect.objectContaining({ completed: true })
    )
  })

  it("records nothing when consent could not be saved, and offers a retry", async () => {
    terms.accept.mockResolvedValue(false)
    terms.saveError = "failed"
    render(() => <ConversationalWelcome phase="consent" />)
    await fireEvent.click(screen.getByRole("button", { name: "I agree" }))
    await waitFor(() => expect(terms.accept).toHaveBeenCalled())
    expect(patch.mutate).not.toHaveBeenCalled()
    await fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() => expect(terms.accept).toHaveBeenCalledTimes(2))
  })

  it("keeps confirm-then-sign-out on Sign out and finish later", async () => {
    render(() => <ConversationalWelcome phase="consent" />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Sign out and finish later" })
    )
    expect(terms.decline).toHaveBeenCalledTimes(1)
  })

  it("asks an account owing a newer version with the card alone", async () => {
    terms.status = { has_accepted: false, ever_accepted: true }
    render(() => <ConversationalWelcome phase="reconsent" />)
    expect(
      screen.getByRole("heading", {
        name: "We've updated our Terms. A quick yes to keep going:",
      })
    ).toBeInTheDocument()
    // No first-run greeting, no email choices or setup-email notice.
    expect(screen.queryByText(/Hey, I'm Ditto/)).toBeNull()
    expect(screen.queryByRole("checkbox")).toBeNull()
    expect(screen.queryByText(/setup emails/)).toBeNull()
    await fireEvent.click(screen.getByRole("button", { name: "I agree" }))
    await waitFor(() => expect(terms.accept).toHaveBeenCalledTimes(1))
    // Only the Terms: nothing of setup is recorded for this account.
    expect(patch.mutate).not.toHaveBeenCalled()
  })

  it("never sends signup choices for a re-acceptance", () => {
    terms.status = { has_accepted: false, ever_accepted: true }
    render(() => <ConversationalWelcome phase="consent" />)
    expect(screen.queryByRole("checkbox")).toBeNull()
  })

  it("folds into the person's own reply, with a quiet way out of setup", async () => {
    setTestFlags({ inbox_first_setup: true })
    const [phase, setPhase] =
      createSignal<ConversationalOnboardingPhase>("consent")
    render(() => <ConversationalWelcome phase={phase()} />)
    setPhase("agreed")
    await waitFor(() => expect(screen.queryByTestId("consent-card")).toBeNull())
    expect(screen.getByTestId("consent-agreed")).toHaveTextContent("I agree")
    // The setup chat carries on with the inbox question, not the invitation.
    expect(screen.getByTestId("setup-inbox")).toBeInTheDocument()
    expect(document.body.textContent).not.toContain("Ask me anything")
    openMainAgent.mockClear()
    await fireEvent.click(screen.getByTestId("onboarding-skip"))
    expect(patch.mutate).toHaveBeenCalledWith({ dismissed: true })
    // Without this a phone lands on the agents list (DITTO-5269).
    expect(openMainAgent).toHaveBeenCalledOnce()
    setTestFlags({})
  })
})

// With inbox_first_setup off (and while flags load), the welcome after
// consent is exactly what shipped before the setup chat: Ditto's invitation
// and Skip setup.
describe("ConversationalWelcome with the setup chat off", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    account.uid = "u1"
    account.email = "u1@example.com"
    patch.mutate.mockImplementation(async () => ({}))
    setTestFlags({})
  })

  it("shows Ditto's invitation and Skip setup, not the setup chat", () => {
    render(() => <ConversationalWelcome phase="agreed" />)
    expect(screen.getByTestId("consent-agreed")).toHaveTextContent("I agree")
    expect(
      screen.getByText("Thanks! Ask me anything to get started.")
    ).toBeInTheDocument()
    expect(screen.queryByTestId("setup-inbox")).toBeNull()
    expect(screen.getByTestId("onboarding-skip")).toHaveTextContent(
      "Skip setup"
    )
  })

  it("skips setup with the same silent write as before", async () => {
    patch.mutate.mockRejectedValueOnce(new Error("offline"))
    render(() => <ConversationalWelcome phase="agreed" />)
    await fireEvent.click(screen.getByTestId("onboarding-skip"))
    expect(patch.mutate).toHaveBeenCalledExactlyOnceWith({ dismissed: true })
    await Promise.resolve()
    await Promise.resolve()
    // No setup-chat notice or retry: the failure stays in this browser's
    // mirror, as it did.
    expect(errors.notifyError).not.toHaveBeenCalled()
  })
})

// DITTO-2778: after consent, with inbox_first_setup on, setup carries on in
// the same chat: the inbox question (InboxFirstSetup.test.tsx), the provider
// keys when something asks for them, and Skip setup.
describe("ConversationalWelcome setup conversation", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    account.uid = "u1"
    account.email = "u1@example.com"
    patch.mutate.mockImplementation(async () => ({}))
    closeSetupAside()
    setTestFlags({ inbox_first_setup: true })
  })
  afterEach(() => setTestFlags({}))

  const agreed = () => render(() => <ConversationalWelcome phase="agreed" />)

  it("scrolls a new question into view, down to Skip setup (DITTO-5271)", async () => {
    const original = Element.prototype.scrollIntoView
    const scrolled = vi.fn()
    Element.prototype.scrollIntoView = function (this: Element, options) {
      scrolled(this.getAttribute("data-testid"), options)
    }
    try {
      agreed()
      await screen.findByTestId("setup-inbox")
      await waitFor(() =>
        expect(scrolled).toHaveBeenCalledWith("onboarding-skip", {
          block: "nearest",
        })
      )
    } finally {
      Element.prototype.scrollIntoView = original
    }
  })

  it("opens the provider keys in the chat when setup is asked for them, and Done puts them away", async () => {
    agreed()
    expect(screen.queryByTestId("setup-provider-keys")).toBeNull()
    openSetupAside("provider-keys")
    const keys = await screen.findByTestId("setup-provider-keys")
    expect(keys).toHaveTextContent("Add your own model provider key here")
    expect(await screen.findByText("Provider keys form")).toBeInTheDocument()
    // The way out of setup stays last.
    const skip = screen.getByTestId("onboarding-skip")
    expect(
      keys.compareDocumentPosition(skip) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    await fireEvent.click(screen.getByTestId("setup-provider-keys-done"))
    await waitFor(() =>
      expect(screen.queryByTestId("setup-provider-keys")).toBeNull()
    )
  })

  it("says when skipping setup could not be saved, with a retry", async () => {
    patch.mutate.mockImplementation(async () => {
      throw new Error("offline")
    })
    agreed()
    await fireEvent.click(screen.getByTestId("onboarding-skip"))
    await waitFor(() => expect(errors.notifyError).toHaveBeenCalledOnce())
    const options = errors.notifyError.mock.calls[0]![2] as {
      operation: string
      onRetry: () => void
    }
    expect(options.operation).toBe("Couldn't skip setup")
    options.onRetry()
    expect(errors.patchOnboardingProfile).toHaveBeenCalledExactlyOnceWith({
      dismissed: true,
    })
  })

  it("moves focus to the provider keys once per ask, not when the chat remounts", async () => {
    const keysFocused = () =>
      document.activeElement?.getAttribute("aria-label") ===
      "Your model provider keys"
    openSetupAside("provider-keys")
    const first = agreed()
    await waitFor(() => expect(keysFocused()).toBe(true))
    first.unmount()
    // Somewhere else has focus now; the chat comes back with the card open.
    const elsewhere = document.createElement("button")
    document.body.append(elsewhere)
    elsewhere.focus()
    agreed()
    await screen.findByTestId("setup-provider-keys")
    // The card would focus itself in the next animation frame: let two pass.
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    )
    expect(document.activeElement).toBe(elsewhere)
    // A new ask does take focus again.
    openSetupAside("provider-keys")
    await waitFor(() => expect(keysFocused()).toBe(true))
    elsewhere.remove()
  })

  it("keeps checking a connection started in the chat", () => {
    agreed()
    expect(screen.getByTestId("setup-inbox")).toBeInTheDocument()
    expect(errors.completion).toHaveBeenCalled()
  })

  it("hides setup email notices and marketing checkbox for wallet-only accounts without an email", () => {
    account.email = null
    render(() => <ConversationalWelcome phase="consent" />)
    const card = screen.getByTestId("consent-card")
    expect(card).toHaveTextContent("You agree to the Terms and Privacy Policy")
    expect(card).toHaveTextContent("You're 18 or older")
    expect(card).not.toHaveTextContent("I'll send a few setup emails")
    expect(
      screen.queryByRole("checkbox", {
        name: "Also send product news and tips",
      })
    ).toBeNull()
  })
})
