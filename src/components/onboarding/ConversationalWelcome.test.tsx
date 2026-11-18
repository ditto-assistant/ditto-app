import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { createSignal, onCleanup } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatAppDiscoveryApp } from "@/components/chat-message/ChatAppConnectionsCard"
import { closeSetupAside, openSetupAside } from "@/lib/setupAside"
import { setTestFlags } from "@/test/featureFlags"
import ConversationalWelcome from "./ConversationalWelcome"
import {
  claimSetupSteps,
  type ConversationalOnboardingPhase,
  publishSetupSteps,
} from "./conversationalOnboardingState"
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
const account = vi.hoisted(() => ({ uid: "u1" }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: account.uid }) }),
}))
vi.mock("@/components/AIDataConsentDetails", () => ({
  AIDataConsentDetails: () => <p>What AI providers receive</p>,
}))
vi.mock("@/components/MarkdownRenderer", () => ({
  default: (props: { children: string }) => <div>{props.children}</div>,
}))
// The card has its own tests; here it reports what it was given and draws
// the footer with the apps the test calls connected.
const card = vi.hoisted(() => ({
  connected: [] as unknown[],
  rendered: [] as string[],
  flag: undefined as string | undefined,
}))
vi.mock("@/components/chat-message/ChatAppConnectionsCard", () => ({
  ChatAppConnectionsCard: (props: {
    apps: { slug: string }[]
    flag?: string
    footer?: (connected: () => unknown[]) => unknown
  }) => {
    card.rendered = props.apps.map((app) => app.slug)
    card.flag = props.flag
    onCleanup(() => {
      card.rendered = []
    })
    return (
      <section data-testid="chat-app-connections">
        {props.footer?.(() => card.connected) as never}
      </section>
    )
  },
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
    setTestFlags({ inbox_first_setup: true })
    const [phase, setPhase] =
      createSignal<ConversationalOnboardingPhase>("consent")
    render(() => <ConversationalWelcome phase={phase()} />)
    setPhase("agreed")
    await waitFor(() => expect(screen.queryByTestId("consent-card")).toBeNull())
    expect(screen.getByTestId("consent-agreed")).toHaveTextContent("I agree")
    // No apps to offer: straight to Ditto's invitation.
    expect(screen.getByTestId("setup-ready")).toHaveTextContent(
      "Thanks! Ask me anything to get started."
    )
    expect(screen.queryByTestId("setup-connect")).toBeNull()
    await fireEvent.click(screen.getByTestId("onboarding-skip"))
    expect(patch.mutate).toHaveBeenCalledWith({ dismissed: true })
    setTestFlags({})
  })
})

// With inbox_first_setup off (and while flags load), the welcome after
// consent is exactly what shipped before the setup chat: Ditto's invitation
// and Skip setup, whatever apps the account could connect.
describe("ConversationalWelcome with the setup chat off", () => {
  const apps: ChatAppDiscoveryApp[] = [
    {
      slug: "gmail",
      name: "Gmail",
      source: "composio",
      connectionStatus: "available",
      connectUrl: "/connections/apps?connect=gmail",
    },
  ]
  beforeEach(() => {
    vi.clearAllMocks()
    patch.mutate.mockImplementation(async () => ({}))
    setTestFlags({})
  })

  it("shows Ditto's invitation and Skip setup, not the connect step", () => {
    render(() => <ConversationalWelcome phase="agreed" apps={apps} />)
    expect(screen.getByTestId("consent-agreed")).toHaveTextContent("I agree")
    expect(
      screen.getByText("Thanks! Ask me anything to get started.")
    ).toBeInTheDocument()
    expect(screen.queryByTestId("setup-connect")).toBeNull()
    expect(screen.queryByTestId("chat-app-connections")).toBeNull()
    expect(screen.queryByTestId("setup-ready")).toBeNull()
    expect(screen.getByTestId("onboarding-skip")).toHaveTextContent(
      "Skip setup"
    )
  })

  it("skips setup with the same silent write as before", async () => {
    patch.mutate.mockRejectedValueOnce(new Error("offline"))
    render(() => <ConversationalWelcome phase="agreed" apps={apps} />)
    await fireEvent.click(screen.getByTestId("onboarding-skip"))
    expect(patch.mutate).toHaveBeenCalledExactlyOnceWith({ dismissed: true })
    await Promise.resolve()
    await Promise.resolve()
    // No setup-chat notice or retry: the failure stays in this browser's
    // mirror, as it did.
    expect(errors.notifyError).not.toHaveBeenCalled()
  })
})

// DITTO-2778: after consent, setup's connect step happens in the same chat,
// behind inbox_first_setup.
describe("ConversationalWelcome setup conversation", () => {
  let owner = 0
  const apps: ChatAppDiscoveryApp[] = [
    {
      slug: "gmail",
      name: "Gmail",
      source: "composio",
      connectionStatus: "available",
      connectUrl: "/connections/apps?connect=gmail",
    },
    {
      slug: "slack",
      name: "Slack",
      source: "ditto",
      connectionStatus: "available",
      connectUrl: "/connections/apps?connect=slack",
    },
  ]
  beforeEach(() => {
    vi.clearAllMocks()
    patch.mutate.mockImplementation(async () => ({}))
    card.connected = []
    // This file stands in for the controller that owns the record.
    owner = claimSetupSteps()
    publishSetupSteps(owner, { uid: "u1", steps: { terms: "completed" } })
    closeSetupAside()
    setTestFlags({ inbox_first_setup: true })
  })
  afterEach(() => setTestFlags({}))

  const agreed = (props: { apps?: ChatAppDiscoveryApp[]; loading?: boolean }) =>
    render(() => (
      <ConversationalWelcome
        phase="agreed"
        apps={props.apps}
        appsLoading={props.loading}
      />
    ))

  it("offers the apps as a card in the chat, with Not now while none is connected", async () => {
    agreed({ apps })
    const step = screen.getByTestId("setup-connect")
    expect(step).toHaveTextContent("Connect the apps you use")
    expect(card.rendered).toEqual(["gmail", "slack"])
    // Its own flag: the setup chat is conversational onboarding.
    expect(card.flag).toBe("conversational_onboarding")
    // One thing at a time: no invitation to ask anything yet.
    expect(screen.queryByTestId("setup-ready")).toBeNull()
    expect(screen.queryByTestId("setup-connect-done")).toBeNull()
    await fireEvent.click(screen.getByTestId("setup-connect-skip"))
    expect(patch.mutate).toHaveBeenCalledExactlyOnceWith({
      steps: { apps: "skipped", inbox: "skipped", messaging: "skipped" },
    })
    // The way out of setup is still there.
    expect(screen.getByTestId("onboarding-skip")).toBeInTheDocument()
  })

  it("records what was connected when the person is done", async () => {
    card.connected = [apps[1]!]
    agreed({ apps })
    expect(screen.queryByTestId("setup-connect-skip")).toBeNull()
    await fireEvent.click(screen.getByTestId("setup-connect-done"))
    expect(patch.mutate).toHaveBeenCalledExactlyOnceWith({
      steps: { apps: "completed", inbox: "skipped", messaging: "completed" },
    })
  })

  it("folds the answered step into the person's reply, and Ditto carries on", () => {
    publishSetupSteps(owner, {
      uid: "u1",
      steps: { terms: "completed", apps: "completed", inbox: "completed" },
    })
    agreed({ apps })
    expect(card.rendered).toEqual([])
    expect(screen.getByTestId("setup-connect-answer")).toHaveTextContent("Done")
    expect(screen.getByTestId("setup-ready")).toHaveTextContent(
      "Great. Ask me anything to get started."
    )
  })

  it("says Not now for a skipped step, and keeps it on another account's record", () => {
    publishSetupSteps(owner, {
      uid: "u1",
      steps: { terms: "completed", apps: "skipped" },
    })
    const first = agreed({ apps })
    expect(screen.getByTestId("setup-connect-answer")).toHaveTextContent(
      "Not now"
    )
    expect(screen.getByTestId("setup-ready")).toHaveTextContent(
      "No problem. Ask me anything to get started."
    )
    first.unmount()
    // Another account's record is not this one's answer.
    publishSetupSteps(owner, { uid: "u2", steps: { apps: "skipped" } })
    agreed({ apps })
    expect(screen.queryByTestId("setup-connect-answer")).toBeNull()
    expect(card.rendered).toEqual(["gmail", "slack"])
  })

  it("waits for the account's apps before drawing the card", () => {
    agreed({ apps, loading: true })
    expect(screen.getByTestId("setup-connect")).toHaveTextContent(
      "Connect the apps you use"
    )
    expect(card.rendered).toEqual([])
    expect(screen.queryByTestId("setup-ready")).toBeNull()
  })

  it("opens the provider keys in the chat when setup is asked for them, and Done puts them away", async () => {
    agreed({ apps })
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

  it("says when the answer could not be saved, and retries the same answer", async () => {
    patch.mutate.mockImplementation(async () => {
      throw new Error("offline")
    })
    agreed({ apps })
    await fireEvent.click(screen.getByTestId("setup-connect-skip"))
    const body = {
      steps: { apps: "skipped", inbox: "skipped", messaging: "skipped" },
    }
    expect(patch.mutate).toHaveBeenCalledExactlyOnceWith(body)
    await waitFor(() => expect(errors.notifyError).toHaveBeenCalledOnce())
    const options = errors.notifyError.mock.calls[0]![2] as {
      operation: string
      id: string
      onRetry: () => void
    }
    expect(options.operation).toBe("Couldn't save your answer")
    // One notice for this answer: a failed retry updates it in place.
    expect(options.id).toBe("setup-write:Setup chat › Connect apps")
    // The retry sends the same answer again, straight to the server.
    options.onRetry()
    expect(errors.patchOnboardingProfile).toHaveBeenCalledExactlyOnceWith(body)
  })

  it("sends nothing when the retry comes after an account switch", async () => {
    patch.mutate.mockImplementation(async () => {
      throw new Error("offline")
    })
    agreed({ apps })
    await fireEvent.click(screen.getByTestId("setup-connect-skip"))
    await waitFor(() => expect(errors.notifyError).toHaveBeenCalledOnce())
    const options = errors.notifyError.mock.calls[0]![2] as {
      onRetry: () => void
    }
    account.uid = "u2"
    try {
      options.onRetry()
      // The answer was the first account's: it is not written to the second.
      expect(errors.patchOnboardingProfile).not.toHaveBeenCalled()
    } finally {
      account.uid = "u1"
    }
  })

  it("says when skipping setup could not be saved, with a retry", async () => {
    patch.mutate.mockImplementation(async () => {
      throw new Error("offline")
    })
    agreed({ apps })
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
    const first = agreed({ apps })
    await waitFor(() => expect(keysFocused()).toBe(true))
    first.unmount()
    // Somewhere else has focus now; the chat comes back with the card open.
    const elsewhere = document.createElement("button")
    document.body.append(elsewhere)
    elsewhere.focus()
    agreed({ apps })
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

  it("keeps verifying a reply-less connection after the card folds away", () => {
    // Answered: the card is gone, the setup chat is still on screen.
    publishSetupSteps(owner, {
      uid: "u1",
      steps: { terms: "completed", apps: "skipped" },
    })
    agreed({ apps })
    expect(card.rendered).toEqual([])
    expect(errors.completion).toHaveBeenCalled()
  })
})
