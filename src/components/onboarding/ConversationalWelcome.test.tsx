import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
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
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/components/AIDataConsentDetails", () => ({
  AIDataConsentDetails: () => <p>What AI providers receive</p>,
}))
vi.mock("@/components/MarkdownRenderer", () => ({
  default: (props: { children: string }) => <div>{props.children}</div>,
}))

describe("ConversationalWelcome", () => {
  beforeEach(() => {
    vi.clearAllMocks()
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
    expect(screen.getByRole("button", { name: "Not now" })).toBeInTheDocument()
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

  it("keeps confirm-then-sign-out on Not now", async () => {
    render(() => <ConversationalWelcome phase="consent" />)
    await fireEvent.click(screen.getByRole("button", { name: "Not now" }))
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
    const [phase, setPhase] =
      createSignal<ConversationalOnboardingPhase>("consent")
    render(() => <ConversationalWelcome phase={phase()} />)
    setPhase("agreed")
    await waitFor(() => expect(screen.queryByTestId("consent-card")).toBeNull())
    expect(screen.getByTestId("consent-agreed")).toHaveTextContent("I agree")
    await fireEvent.click(screen.getByTestId("onboarding-skip"))
    expect(patch.mutate).toHaveBeenCalledWith({ dismissed: true })
  })
})
