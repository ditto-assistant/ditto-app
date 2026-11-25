/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  EMPTY_ONBOARDING_PROFILE,
  type OnboardingProfile,
} from "@/api/onboardingProfile"

type StepProps = Record<string, (...args: unknown[]) => void>

const { stepMock } = vi.hoisted(() => ({
  // Rendered markup is created lazily inside each mocked component, so the
  // factory can be hoisted above the JSX runtime import.
  stepMock: (name: string, action: string) => ({
    default: (props: StepProps) => {
      const root = document.createElement("div")
      root.dataset.testid = `step-${name}`
      for (const [label, handler] of [
        [`${name}-next`, action],
        [`${name}-skip`, "onSkip"],
      ] as const) {
        const button = document.createElement("button")
        button.type = "button"
        button.textContent = label
        button.addEventListener("click", () => props[handler]?.())
        root.append(button)
      }
      return root
    },
  }),
}))

const mocks = vi.hoisted(() => ({
  params: {} as Record<string, string | undefined>,
  navigate: vi.fn(),
  patch: vi.fn(),
  signOut: vi.fn(() => Promise.resolve()),
  tosAccepted: null as unknown as () => boolean,
  tosStatus: { has_accepted: false } as {
    has_accepted: boolean
    ever_accepted?: boolean
  },
  setTosAccepted: null as unknown as (value: boolean) => void,
  profile: null as unknown as OnboardingProfile,
  handle: "",
  openAgent: vi.fn(),
  uid: (() => "fresh") as () => string,
  settled: (() => true) as () => boolean,
}))

vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)
vi.mock("@solidjs/router", () => ({
  useSearchParams: () => [mocks.params, vi.fn()],
  useNavigate: () => mocks.navigate,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: mocks.uid(), email: `${mocks.uid()}@example.com` }),
    signOut: mocks.signOut,
  }),
}))
vi.mock("@/hooks/useTermsOfService", () => ({
  useTermsOfService: () => ({
    get status() {
      return mocks.tosStatus
    },
    tos: { id: 1, version: "2.0", content: "", published_at: "" },
    tosLoading: false,
    statusLoading: false,
    error: null,
  }),
  hasAcceptedCurrentTOS: () => mocks.tosAccepted(),
}))
vi.mock("@/hooks/useOnboardingProfile", () => ({
  useOnboardingProfile: () => ({
    profile: () => mocks.profile,
    settled: () => mocks.settled(),
    unavailable: () => false,
  }),
  usePatchOnboardingProfile: () => ({
    mutate: (patch: unknown) => {
      mocks.patch(patch)
      return Promise.resolve(patch)
    },
  }),
}))
vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({
    isPending: false,
    dataUpdatedAt: 1,
    status: "success",
    fetchStatus: "idle",
    data: { handle: mocks.handle },
  }),
}))
vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({
    isSuccess: true,
    dataUpdatedAt: 1,
    status: "success",
    fetchStatus: "idle",
    data: {
      name: "Google Docs to Notion",
      description: "Docs into Notion.",
      agentName: "Docs to Notion",
      firstPrompt: "Pick a doc.",
    },
  }),
}))
vi.mock("@/hooks/useCrossTool", () => ({
  useCrossTool: () => ({
    state: () => undefined,
    query: { isSuccess: false, isError: false },
  }),
  reportCrossToolEvent: vi.fn(),
}))
vi.mock("@/hooks/useOnboarding", () => ({
  useOnboardingJourney: () => ({
    isSuccess: false,
    dataUpdatedAt: 0,
    status: "pending",
    fetchStatus: "idle",
    data: undefined,
  }),
}))
const platform = vi.hoisted(() => ({ isPWA: false }))
vi.mock("@/lib/platform", () => ({
  isNativePlatform: () => false,
  getPlatformInfo: () => ({ isPWA: platform.isPWA }),
}))
vi.mock("@/components/brand/DittoLogo", () => ({ default: () => <span /> }))
vi.mock("@/components/brand/DittoStepDots", () => ({
  default: () => <span />,
}))
vi.mock("@/screens/TemplateOnboarding", () => ({
  default: (props: { onActivated?: () => void }) => (
    <button type="button" onClick={() => props.onActivated?.()}>
      template-setup
    </button>
  ),
  useTemplateAgentOpener: () => ({
    open: mocks.openAgent,
    opening: () => false,
  }),
}))

vi.mock("./steps/TermsStep", () => ({
  // Records whether the step was asked for re-acceptance only, which is what
  // hides the signup email choices.
  default: (props: StepProps & { updateOnly?: unknown }) => {
    const root = stepMock("terms", "onAccepted").default(props)
    root.dataset.updateOnly = String(props.updateOnly)
    return root
  },
}))
vi.mock("./steps/RoleStep", () => ({
  // The real step keeps its answer in local signals seeded from these props,
  // so what it would show on mount is `role` / `roleDetail` here.
  default: (props: {
    eyebrow?: unknown
    role: string
    roleDetail: string
    onChange?: (role: string, detail: string) => void
    onSubmit: (role: string, detail: string) => void
    onSkip: () => void
  }) => (
    <div
      data-testid="step-role"
      data-role={props.role}
      data-detail={props.roleDetail}
      data-eyebrow={String(props.eyebrow ?? "")}
    >
      <button type="button" onClick={() => props.onSubmit("marketing", "")}>
        role-next
      </button>
      <button
        type="button"
        onClick={() => {
          props.onChange?.("developer", "")
          props.onSubmit("developer", "")
        }}
      >
        role-developer
      </button>
      <button
        type="button"
        onClick={() => props.onChange?.("other", "Real estate agent")}
      >
        role-other-unsent
      </button>
      <button type="button" onClick={() => props.onSkip()}>
        role-skip
      </button>
    </div>
  ),
}))
vi.mock("./steps/HandleStep", () => stepMock("handle", "onClaimed"))
vi.mock("./steps/AppsStep", () => ({
  default: (props: { onContinue: (count: number) => void }) => (
    <div data-testid="step-apps">
      <button type="button" onClick={() => props.onContinue(2)}>
        apps-next
      </button>
    </div>
  ),
}))
vi.mock("./steps/AgentStep", () => ({
  default: (props: { onDone: (connected: boolean) => void }) => (
    <div data-testid="step-agent">
      <button type="button" onClick={() => props.onDone(true)}>
        agent-next
      </button>
    </div>
  ),
}))
vi.mock("./steps/NotificationsStep", () => stepMock("notifications", "onDone"))
vi.mock("./steps/DoneStep", () => ({
  default: (props: {
    onFinish: () => void
    template?: { open: () => void }
  }) => (
    <div data-testid="step-done">
      <button
        type="button"
        onClick={() =>
          props.template ? props.template.open() : props.onFinish()
        }
      >
        done-next
      </button>
    </div>
  ),
}))

import { setTestFeaturesAnswer, setTestFlags } from "@/test/featureFlags"
import { readLanding } from "@/lib/landingNote"
import OnboardingScreen from "./OnboardingScreen"

const click = (name: string) => {
  flush()
  fireEvent.click(screen.getByRole("button", { name }))
  flush()
}

describe("OnboardingScreen", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    setTestFlags({})
    setTestFeaturesAnswer("current")
    mocks.settled = () => true
    mocks.params = {}
    mocks.profile = { ...EMPTY_ONBOARDING_PROFILE }
    mocks.handle = ""
    mocks.tosStatus = { has_accepted: false }
    const [uid] = createSignal("fresh")
    mocks.uid = uid
    const [accepted, setAccepted] = createSignal(false)
    mocks.tosAccepted = accepted
    mocks.setTosAccepted = setAccepted
  })
  afterEach(() => {
    cleanup()
    platform.isPWA = false
    vi.unstubAllGlobals()
  })

  describe("a website sign-up under conversational onboarding (DITTO-3132)", () => {
    const visit = (search: string) => {
      window.history.replaceState({}, "", `/onboarding${search}`)
      mocks.params = Object.fromEntries(new URLSearchParams(search))
      render(() => <OnboardingScreen />)
      flush()
    }
    beforeEach(() => {
      setTestFlags({ conversational_onboarding: true, chat_onboarding: true })
      mocks.tosStatus = { has_accepted: false, ever_accepted: false }
      flush()
    })
    afterEach(() => window.history.replaceState({}, "", "/"))

    it("hands a never-consented account to Ditto's chat and keeps its landing", () => {
      visit("?landing=home&utm_source=chatgpt.com")
      expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith("/", {
        replace: true,
      })
      expect(screen.queryByTestId("step-terms")).toBeNull()
      // Nothing reaches the server before consent.
      expect(mocks.patch).not.toHaveBeenCalled()
      expect(readLanding("fresh")).toMatchObject({
        landing: "home",
        utm_source: "chatgpt.com",
      })
      expect(readLanding("someone-else")).toBeNull()
    })

    it("sends an account already in chat setup back to it", () => {
      mocks.tosStatus = { has_accepted: true, ever_accepted: true }
      mocks.setTosAccepted(true)
      mocks.profile = {
        ...EMPTY_ONBOARDING_PROFILE,
        exists: true,
        steps: { terms: "completed", "chat-consent": "completed" },
      }
      visit("?landing=pricing")
      expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith("/", {
        replace: true,
      })
    })

    it.each([
      ["a template", "?template=google-docs-notion&landing=home"],
      ["a saved journey", "?journey=j1"],
      ["saved setups", "?view=saved"],
      ["resuming", "?resume=1"],
      ["a Terms re-acceptance", "?return=%2Ffiles"],
      ["a paid ad's setup", "?intent=switch-ai&landing=home-xad-02"],
      ["a coding-agent visit", "?intent=claude-code&landing=mcp"],
    ])("keeps %s on this page", (_name, search) => {
      visit(search)
      expect(mocks.navigate).not.toHaveBeenCalled()
      expect(readLanding("fresh")).toBeNull()
    })

    it("keeps the steps while the flag is off", () => {
      setTestFlags({ chat_onboarding: true })
      flush()
      visit("?landing=home")
      expect(mocks.navigate).not.toHaveBeenCalled()
      expect(screen.getByTestId("step-terms")).toBeInTheDocument()
    })

    it("keeps a stale setup on this page, as the gate no longer holds it", () => {
      mocks.tosStatus = { has_accepted: true, ever_accepted: true }
      mocks.setTosAccepted(true)
      mocks.profile = {
        ...EMPTY_ONBOARDING_PROFILE,
        exists: true,
        startedAt: new Date(Date.now() - 48 * 3600_000).toISOString(),
        steps: { terms: "completed", "chat-consent": "completed" },
      }
      visit("?landing=home")
      expect(mocks.navigate).not.toHaveBeenCalled()
      expect(readLanding("fresh")).toBeNull()
    })

    it("waits out a flags re-read before starting the steps", () => {
      // Latch the flags while the account is still loading, then re-read.
      const [settled, setSettled] = createSignal(false)
      mocks.settled = settled
      visit("?landing=home")
      setTestFeaturesAnswer("waiting")
      setSettled(true)
      flush()
      expect(screen.queryByTestId("step-terms")).toBeNull()
      setTestFeaturesAnswer("current")
      flush()
      expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith("/", {
        replace: true,
      })
    })

    it("leaves an established account alone", () => {
      mocks.tosStatus = { has_accepted: true, ever_accepted: true }
      mocks.setTosAccepted(true)
      visit("?landing=home")
      expect(mocks.navigate).not.toHaveBeenCalled()
    })

    it("never moves someone out of steps already on screen", () => {
      setTestFlags({ chat_onboarding: true })
      flush()
      visit("?landing=home")
      setTestFlags({ conversational_onboarding: true, chat_onboarding: true })
      flush()
      expect(mocks.navigate).not.toHaveBeenCalled()
      expect(screen.getByTestId("step-terms")).toBeInTheDocument()
    })
  })

  it("starts a brand-new account on the terms, with no way to skip them", () => {
    render(() => <OnboardingScreen />)
    expect(screen.getByTestId("step-terms")).toBeInTheDocument()
    expect(screen.queryByTestId("onboarding-skip-setup")).toBeNull()
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument()
  })

  it("walks terms → role → handle → apps → finish and records each answer", async () => {
    render(() => <OnboardingScreen />)
    mocks.setTosAccepted(true)
    click("terms-next")
    expect(mocks.patch).toHaveBeenCalledWith({ steps: { terms: "completed" } })
    click("role-next")
    expect(mocks.patch).toHaveBeenCalledWith({
      role: "marketing",
      roleDetail: "",
      steps: { role: "completed" },
    })
    click("handle-next")
    click("apps-next")
    expect(mocks.patch).toHaveBeenCalledWith({
      steps: { apps: "completed" },
    })
    click("done-next")
    expect(mocks.patch).toHaveBeenCalledWith({
      completed: true,
      steps: { done: "completed" },
    })
    await waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledWith("/", { replace: true })
    )
  })

  it("never asks for a role under chat-first onboarding", () => {
    setTestFlags({ chat_onboarding: true })
    render(() => <OnboardingScreen />)
    mocks.setTosAccepted(true)
    click("terms-next")
    expect(screen.queryByTestId("step-role")).toBeNull()
    expect(screen.getByTestId("step-handle")).toBeInTheDocument()
  })

  it("keeps an open role step when chat-first onboarding turns on mid-flow", () => {
    render(() => <OnboardingScreen />)
    mocks.setTosAccepted(true)
    click("terms-next")
    expect(screen.getByTestId("step-role")).toBeInTheDocument()
    setTestFlags({ chat_onboarding: true })
    flush()
    expect(screen.getByTestId("step-role")).toBeInTheDocument()
    click("role-next")
    expect(screen.getByTestId("step-handle")).toBeInTheDocument()
  })

  it("starts a newly signed-in account at its own first step", () => {
    const [uid, setUid] = createSignal("fresh")
    mocks.uid = uid
    setTestFlags({ chat_onboarding: true })
    render(() => <OnboardingScreen />)
    mocks.setTosAccepted(true)
    click("terms-next")
    expect(screen.getByTestId("step-handle")).toBeInTheDocument()

    // A different account without chat-first onboarding is asked its role.
    setTestFlags({})
    setUid("second")
    flush()
    expect(screen.getByTestId("step-role")).toBeInTheDocument()
  })

  // DITTO-1767: the About you answer was lost after Back then forward.
  it("keeps an About you answer that was changed but not sent across Back", () => {
    render(() => <OnboardingScreen />)
    mocks.setTosAccepted(true)
    click("terms-next")
    click("role-other-unsent")
    click("Back")
    expect(screen.getByTestId("step-terms")).toBeInTheDocument()
    click("terms-next")
    const role = screen.getByTestId("step-role")
    expect(role.dataset.role).toBe("other")
    expect(role.dataset.detail).toBe("Real estate agent")
  })

  it("shows a sent answer on Back even before the profile reflects it", () => {
    render(() => <OnboardingScreen />)
    mocks.setTosAccepted(true)
    click("terms-next")
    // The mocked PATCH never updates the profile: a slow or failed write.
    click("role-developer")
    expect(screen.getByTestId("step-handle")).toBeInTheDocument()
    click("Back")
    expect(screen.getByTestId("step-role").dataset.role).toBe("developer")
  })

  it("forgets an unsent choice when the step is skipped", () => {
    render(() => <OnboardingScreen />)
    mocks.setTosAccepted(true)
    click("terms-next")
    click("role-other-unsent")
    click("role-skip")
    expect(screen.getByTestId("step-handle")).toBeInTheDocument()
    click("Back")
    expect(screen.getByTestId("step-role").dataset.role).toBe("")
  })

  it("offers developers the coding-agent step", () => {
    mocks.setTosAccepted(true)
    mocks.handle = "fresh"
    mocks.profile = {
      ...EMPTY_ONBOARDING_PROFILE,
      exists: true,
      role: "developer",
      steps: { apps: "skipped" },
    }
    render(() => <OnboardingScreen />)
    expect(screen.getByTestId("step-agent")).toBeInTheDocument()
  })

  it("resumes at the first step the account has not answered", () => {
    mocks.setTosAccepted(true)
    mocks.profile = {
      ...EMPTY_ONBOARDING_PROFILE,
      exists: true,
      role: "sales",
      steps: { terms: "completed", role: "completed" },
    }
    render(() => <OnboardingScreen />)
    expect(screen.getByTestId("step-handle")).toBeInTheDocument()
  })

  it("asks about device notifications in an installed web app, not a browser tab", () => {
    // A browser that supports Web Push either way; only installation differs.
    vi.stubGlobal("PushManager", function PushManager() {})
    vi.stubGlobal("Notification", { permission: "default" })
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: new EventTarget(),
    })
    mocks.setTosAccepted(true)
    mocks.handle = "fresh"
    mocks.profile = {
      ...EMPTY_ONBOARDING_PROFILE,
      exists: true,
      role: "sales",
      steps: {
        terms: "completed",
        role: "completed",
        handle: "completed",
        apps: "completed",
      },
    }
    render(() => <OnboardingScreen />)
    expect(screen.getByTestId("step-done")).toBeInTheDocument()
    cleanup()

    platform.isPWA = true
    render(() => <OnboardingScreen />)
    expect(screen.getByTestId("step-notifications")).toBeInTheDocument()
  })

  it("replaces the generic apps step with the template's setup", () => {
    mocks.setTosAccepted(true)
    mocks.params = { template: "google-docs-notion" }
    mocks.handle = "fresh"
    mocks.profile = {
      ...EMPTY_ONBOARDING_PROFILE,
      exists: true,
      role: "marketing",
    }
    render(() => <OnboardingScreen />)
    expect(screen.getByText("You're setting up")).toBeInTheDocument()
    expect(screen.queryByTestId("step-apps")).toBeNull()
    click("template-setup")
    expect(mocks.patch).toHaveBeenCalledWith({
      steps: { template: "completed" },
    })
    expect(screen.getByTestId("step-done")).toBeInTheDocument()
  })

  it("returns an established account to where it was after new terms", () => {
    mocks.params = { return: "/chat/abc?graph=x" }
    render(() => <OnboardingScreen />)
    expect(screen.queryByLabelText("Setup progress")).toBeNull()
    mocks.setTosAccepted(true)
    click("terms-next")
    expect(mocks.navigate).toHaveBeenCalledWith("/chat/abc?graph=x", {
      replace: true,
    })
    expect(mocks.patch).not.toHaveBeenCalled()
  })

  it("offers a new account the signup emails even when it only accepts the terms", () => {
    // A brand-new account that lands on a deep link or an app sign-in.
    mocks.params = { return: "/chat/abc" }
    mocks.tosStatus = { has_accepted: false, ever_accepted: false }
    render(() => <OnboardingScreen />)
    expect(screen.getByTestId("step-terms").dataset.updateOnly).toBe("false")
  })

  it("does not offer signup emails to an account accepting revised terms", () => {
    mocks.tosStatus = { has_accepted: false, ever_accepted: true }
    render(() => <OnboardingScreen />)
    expect(screen.getByTestId("step-terms").dataset.updateOnly).toBe("true")
  })

  it("lets a consented account skip the rest of setup", async () => {
    mocks.setTosAccepted(true)
    render(() => <OnboardingScreen />)
    fireEvent.click(screen.getByTestId("onboarding-skip-setup"))
    expect(mocks.patch).toHaveBeenCalledWith({ dismissed: true })
    await waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledWith("/", { replace: true })
    )
  })
})
