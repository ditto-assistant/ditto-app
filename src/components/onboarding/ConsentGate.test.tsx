import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TestRouter } from "@/test/renderWithRouter"
import ConsentGate, { LinkedAPIConsentGate } from "./ConsentGate"

type TestUser = { uid: string; emailVerified: boolean; providerData: [] }

const state = vi.hoisted(() => ({
  user: null as unknown as () => TestUser | null,
  setUser: (_user: TestUser | null) => {},
  authLoading: null as unknown as () => boolean,
  setAuthLoading: (_loading: boolean) => {},
  termsAccepted: null as unknown as () => boolean | null,
  setTermsAccepted: (_accepted: boolean | null) => {},
  aiAccepted: null as unknown as () => boolean | null,
  setAIAccepted: (_accepted: boolean | null) => {},
}))

function resetState() {
  const [user, setUser] = createSignal<TestUser | null>(null)
  const [authLoading, setAuthLoading] = createSignal(false)
  const [termsAccepted, setTermsAccepted] = createSignal<boolean | null>(null)
  const [aiAccepted, setAIAccepted] = createSignal<boolean | null>(null)
  Object.assign(state, {
    user,
    setUser,
    authLoading,
    setAuthLoading,
    termsAccepted,
    setTermsAccepted,
    aiAccepted,
    setAIAccepted,
  })
}

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => state.user(),
    isLoading: () => state.authLoading(),
  }),
}))
vi.mock("@/hooks/useTermsOfService", () => ({
  // null = not answered yet.
  useTermsOfService: () => ({
    get status() {
      const accepted = state.termsAccepted()
      return accepted === null
        ? null
        : { has_accepted: accepted, tos_version: "2.0" }
    },
    get tos() {
      return state.termsAccepted() === null ? null : { id: 1, version: "2.0" }
    },
    error: null,
  }),
  hasAcceptedCurrentTOS: (
    status: { has_accepted: boolean } | null,
    tos: unknown
  ) => !!status?.has_accepted && !!tos,
}))
vi.mock("@/hooks/useAIDataConsent", () => ({
  useAIDataConsent: () => ({
    isLoading: () => state.aiAccepted() === null,
    hasAccepted: () => state.aiAccepted() === true,
  }),
}))
// The real step is covered by WelcomeModal.test.tsx; here it only has to
// say that it was shown and report acceptance the way the real one does.
vi.mock("./WelcomeModal", () => ({
  default: (props: {
    needsTerms: boolean
    chat?: boolean
    onDone: () => void
  }) => (
    <div data-testid="consent-step">
      <span>
        {props.needsTerms && props.chat
          ? "terms+ai, one Continue"
          : "wrong mode"}
      </span>
      <button
        type="button"
        onClick={() => {
          state.setTermsAccepted(true)
          state.setAIAccepted(true)
          props.onDone()
        }}
      >
        Agree
      </button>
    </div>
  ),
}))

const signedIn = (uid = "u1"): TestUser => ({
  uid,
  emailVerified: true,
  providerData: [],
})

const renderGate = () =>
  render(() => (
    <ConsentGate>
      <p>Create MCP key</p>
    </ConsentGate>
  ))

describe("ConsentGate", () => {
  beforeEach(() => resetState())
  afterEach(() => cleanup())

  it("shows the consent step instead of the page until both consents are recorded", async () => {
    state.setUser(signedIn())
    state.setTermsAccepted(false)
    state.setAIAccepted(false)
    renderGate()

    expect(await screen.findByTestId("consent-step")).toHaveTextContent(
      "terms+ai, one Continue"
    )
    expect(screen.queryByText("Create MCP key")).toBeNull()

    await fireEvent.click(screen.getByRole("button", { name: "Agree" }))
    await waitFor(() =>
      expect(screen.getByText("Create MCP key")).toBeInTheDocument()
    )
    expect(screen.queryByTestId("consent-step")).toBeNull()
  })

  it("asks an account that accepted the Terms but never the AI processing", async () => {
    state.setUser(signedIn())
    state.setTermsAccepted(true)
    state.setAIAccepted(false)
    renderGate()
    expect(await screen.findByTestId("consent-step")).toBeInTheDocument()
    expect(screen.queryByText("Create MCP key")).toBeNull()
  })

  it("renders nothing under it while consent is unknown", () => {
    state.setUser(signedIn())
    renderGate()
    expect(screen.queryByText("Create MCP key")).toBeNull()
    expect(screen.queryByTestId("consent-step")).toBeNull()
  })

  it("opens straight away for a consented account", async () => {
    state.setUser(signedIn())
    state.setTermsAccepted(true)
    state.setAIAccepted(true)
    renderGate()
    expect(await screen.findByText("Create MCP key")).toBeInTheDocument()
  })

  it("lets a signed-out visitor through to the page's own sign-in, then gates them", async () => {
    state.setTermsAccepted(false)
    state.setAIAccepted(false)
    renderGate()
    expect(await screen.findByText("Create MCP key")).toBeInTheDocument()

    state.setUser(signedIn())
    expect(await screen.findByTestId("consent-step")).toBeInTheDocument()
    expect(screen.queryByText("Create MCP key")).toBeNull()
  })

  it("keeps the page mounted through a status refetch, but decides again for another account", async () => {
    state.setUser(signedIn("u1"))
    state.setTermsAccepted(true)
    state.setAIAccepted(true)
    renderGate()
    expect(await screen.findByText("Create MCP key")).toBeInTheDocument()

    // A refetch makes the status briefly unknown.
    state.setTermsAccepted(null)
    expect(screen.getByText("Create MCP key")).toBeInTheDocument()

    // A different account that owes consent is gated.
    state.setTermsAccepted(false)
    state.setAIAccepted(false)
    state.setUser(signedIn("u2"))
    expect(await screen.findByTestId("consent-step")).toBeInTheDocument()
    expect(screen.queryByText("Create MCP key")).toBeNull()
  })

  it("leaves a page that talks to another backend alone", async () => {
    state.setUser(signedIn())
    state.setTermsAccepted(false)
    state.setAIAccepted(false)
    render(() => (
      <ConsentGate skip>
        <p>OAuth consent</p>
      </ConsentGate>
    ))
    expect(await screen.findByText("OAuth consent")).toBeInTheDocument()
  })
  it("reads a linked API base from the router location, not window.location", async () => {
    state.setUser(signedIn())
    state.setTermsAccepted(false)
    state.setAIAccepted(false)
    // The browser URL still names the route being left.
    window.history.replaceState({}, "", "/settings")
    const Page = () => (
      <LinkedAPIConsentGate>
        <p>OAuth consent</p>
      </LinkedAPIConsentGate>
    )
    render(() => (
      <TestRouter
        routes={[{ path: "/oauth/consent", component: Page }]}
        url="/oauth/consent?client_id=x&_api_base=https%3A%2F%2Fstaging-api.heyditto.ai"
      />
    ))
    expect(await screen.findByText("OAuth consent")).toBeInTheDocument()
    cleanup()

    render(() => (
      <TestRouter
        routes={[{ path: "/oauth/consent", component: Page }]}
        url="/oauth/consent?client_id=x"
      />
    ))
    expect(await screen.findByTestId("consent-step")).toBeInTheDocument()
    expect(screen.queryByText("OAuth consent")).toBeNull()
  })
  it("does not remember a skipped open once the page talks to this app's backend", async () => {
    state.setUser(signedIn())
    state.setTermsAccepted(false)
    state.setAIAccepted(false)
    const [skip, setSkip] = createSignal(true)
    render(() => (
      <ConsentGate skip={skip()}>
        <p>OAuth consent</p>
      </ConsentGate>
    ))
    expect(await screen.findByText("OAuth consent")).toBeInTheDocument()
    setSkip(false)
    expect(await screen.findByTestId("consent-step")).toBeInTheDocument()
    expect(screen.queryByText("OAuth consent")).toBeNull()
  })
  it("keeps the consent step up while the status refetches", async () => {
    // The step's own Terms hook refetches on mount; an unaccepted status reads
    // as unknown meanwhile. Falling back to the loader unmounted the step and
    // its next mount refetched again: a loop on the PR preview.
    state.setUser(signedIn())
    state.setTermsAccepted(false)
    state.setAIAccepted(false)
    renderGate()
    const step = await screen.findByTestId("consent-step")
    state.setTermsAccepted(null)
    state.setAIAccepted(null)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.getByTestId("consent-step")).toBe(step)
    state.setTermsAccepted(false)
    state.setAIAccepted(false)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.getByTestId("consent-step")).toBe(step)
  })
  it("gives way to the consent step when a fresh status says consent is missing", async () => {
    // A persisted cache can still say "accepted" for an account whose consent
    // the server no longer holds; the page opens on it, then must not stay open
    // once the refetch answers.
    state.setUser(signedIn())
    state.setTermsAccepted(true)
    state.setAIAccepted(true)
    renderGate()
    expect(await screen.findByText("Create MCP key")).toBeInTheDocument()
    state.setTermsAccepted(false)
    state.setAIAccepted(false)
    expect(await screen.findByTestId("consent-step")).toBeInTheDocument()
    expect(screen.queryByText("Create MCP key")).toBeNull()
  })
})
