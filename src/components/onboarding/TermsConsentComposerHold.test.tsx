import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import TermsConsentComposerHold from "./TermsConsentComposerHold"

const state = vi.hoisted(() => ({
  phase: null as unknown as () => "consent" | "agreed" | "reconsent" | null,
  setPhase: (_phase: "consent" | "agreed" | "reconsent" | null) => {},
  welcome: null as unknown as () => boolean,
  setWelcome: (_on: boolean) => {},
  mutate: vi.fn(() => Promise.resolve()),
}))

vi.mock("./conversationalOnboardingState", () => ({
  useConversationalOnboarding: () => () => state.phase(),
  welcomeOnScreen: () => state.welcome(),
}))
vi.mock("@/hooks/useOnboardingProfile", () => ({
  usePatchOnboardingProfile: () => ({ mutate: state.mutate }),
}))
// The real step (recording the Terms and AI processing) is covered by
// WelcomeModal.test.tsx; here it only reports acceptance or dismissal.
vi.mock("./WelcomeModal", () => ({
  default: (props: {
    needsTerms: boolean
    onDone: () => void
    onDismiss?: () => void
  }) => (
    <div data-testid="consent-step">
      <span>{props.needsTerms ? "needs terms" : "wrong mode"}</span>
      <button type="button" onClick={() => props.onDone()}>
        agree
      </button>
      <button type="button" onClick={() => props.onDismiss?.()}>
        close
      </button>
    </div>
  ),
}))

beforeEach(() => {
  const [phase, setPhase] = createSignal<
    "consent" | "agreed" | "reconsent" | null
  >("consent")
  const [welcome, setWelcome] = createSignal(false)
  Object.assign(state, { phase, setPhase, welcome, setWelcome })
  state.mutate.mockClear()
})
afterEach(cleanup)

describe("TermsConsentComposerHold", () => {
  it("offers the consent step in a chat that does not show the card", async () => {
    render(() => <TermsConsentComposerHold />)
    expect(
      screen.getByText("Agree to the Terms to start chatting.")
    ).toBeTruthy()
    fireEvent.click(screen.getByTestId("composer-review-terms"))
    await waitFor(() => expect(screen.getByTestId("consent-step")).toBeTruthy())
    expect(screen.getByText("needs terms")).toBeTruthy()

    fireEvent.click(screen.getByText("agree"))
    await waitFor(() => expect(screen.queryByTestId("consent-step")).toBeNull())
    // A first-run account's terms step is marked, as the in-chat card does.
    expect(state.mutate).toHaveBeenCalledTimes(1)
    expect(state.mutate.mock.calls[0]).toMatchObject([
      { steps: { terms: "completed" } },
    ])
  })

  it("does not touch setup for a re-acceptance", async () => {
    state.setPhase("reconsent")
    render(() => <TermsConsentComposerHold />)
    fireEvent.click(screen.getByTestId("composer-review-terms"))
    await waitFor(() => screen.getByTestId("consent-step"))
    fireEvent.click(screen.getByText("agree"))
    await waitFor(() => expect(screen.queryByTestId("consent-step")).toBeNull())
    expect(state.mutate).not.toHaveBeenCalled()
  })

  it("closes without recording when dismissed", async () => {
    render(() => <TermsConsentComposerHold />)
    fireEvent.click(screen.getByTestId("composer-review-terms"))
    await waitFor(() => screen.getByTestId("consent-step"))
    fireEvent.click(screen.getByText("close"))
    await waitFor(() => expect(screen.queryByTestId("consent-step")).toBeNull())
    expect(state.mutate).not.toHaveBeenCalled()
  })

  it("leaves the button out while the consent card is on screen", () => {
    state.setWelcome(true)
    render(() => <TermsConsentComposerHold />)
    expect(screen.queryByTestId("composer-review-terms")).toBeNull()
  })
})
