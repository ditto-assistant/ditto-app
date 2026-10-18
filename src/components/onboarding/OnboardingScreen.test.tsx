/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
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
  setTosAccepted: null as unknown as (value: boolean) => void,
  profile: null as unknown as OnboardingProfile,
  handle: "",
  openAgent: vi.fn(),
}))

vi.mock("@solidjs/router", () => ({
  useSearchParams: () => [mocks.params, vi.fn()],
  useNavigate: () => mocks.navigate,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "fresh", email: "fresh@example.com" }),
    signOut: mocks.signOut,
  }),
}))
vi.mock("@/hooks/useTermsOfService", () => ({
  useTermsOfService: () => ({
    status: { has_accepted: false },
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
    settled: () => true,
    unavailable: () => false,
  }),
  usePatchOnboardingProfile: () => ({
    mutate: mocks.patch,
    mutateAsync: (patch: unknown) => {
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

vi.mock("./steps/TermsStep", () => stepMock("terms", "onAccepted"))
vi.mock("./steps/RoleStep", () => ({
  default: (props: { onSubmit: (role: string, detail: string) => void }) => (
    <div data-testid="step-role">
      <button type="button" onClick={() => props.onSubmit("marketing", "")}>
        role-next
      </button>
    </div>
  ),
}))
vi.mock("./steps/HandleStep", () => stepMock("handle", "onClaimed"))
vi.mock("./steps/GuideStep", () => stepMock("guide", "onContinue"))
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

import OnboardingScreen from "./OnboardingScreen"

const click = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }))

describe("OnboardingScreen", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mocks.params = {}
    mocks.profile = { ...EMPTY_ONBOARDING_PROFILE }
    mocks.handle = ""
    const [accepted, setAccepted] = createSignal(false)
    mocks.tosAccepted = accepted
    mocks.setTosAccepted = setAccepted
  })
  afterEach(() => {
    cleanup()
    platform.isPWA = false
    vi.unstubAllGlobals()
  })

  it("starts a brand-new account on the terms, with no way to skip them", () => {
    render(() => <OnboardingScreen />)
    expect(screen.getByTestId("step-terms")).toBeInTheDocument()
    expect(screen.queryByTestId("onboarding-skip-setup")).toBeNull()
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument()
  })

  it("walks terms → role → handle → guide → apps → finish and records each answer", async () => {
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
    click("guide-next")
    expect(mocks.patch).toHaveBeenCalledWith({
      steps: { guide: "completed" },
    })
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

  it("offers developers the coding-agent step", () => {
    mocks.setTosAccepted(true)
    mocks.handle = "fresh"
    mocks.profile = {
      ...EMPTY_ONBOARDING_PROFILE,
      exists: true,
      role: "developer",
      steps: { guide: "completed", apps: "skipped" },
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
    click("guide-next")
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

  it("explains the workspace model before anything is connected, and can be skipped", () => {
    mocks.setTosAccepted(true)
    mocks.handle = "fresh"
    mocks.profile = {
      ...EMPTY_ONBOARDING_PROFILE,
      exists: true,
      role: "marketing",
    }
    render(() => <OnboardingScreen />)
    expect(screen.getByTestId("step-guide")).toBeInTheDocument()
    click("guide-skip")
    expect(mocks.patch).toHaveBeenCalledWith({ steps: { guide: "skipped" } })
    expect(screen.getByTestId("step-apps")).toBeInTheDocument()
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
