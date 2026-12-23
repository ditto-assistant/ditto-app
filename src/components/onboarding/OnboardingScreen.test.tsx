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
  type OnboardingProfilePatch,
} from "@/api/onboardingProfile"
import { readLanding } from "@/lib/landingNote"
import { rememberOnboardingPatch } from "@/lib/onboardingLocalState"

type StepProps = Record<string, (...args: unknown[]) => void>

const { stepMock } = vi.hoisted(() => ({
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
  patchImpl: null as
    | ((patch: OnboardingProfilePatch) => Promise<unknown>)
    | null,
  signOut: vi.fn(() => Promise.resolve()),
  tosAccepted: null as unknown as () => boolean,
  tosStatus: { has_accepted: false } as {
    has_accepted: boolean
    ever_accepted?: boolean
  },
  setTosAccepted: null as unknown as (value: boolean) => void,
  profile: null as unknown as OnboardingProfile,
  openAgent: vi.fn(() => Promise.resolve()),
  uid: (() => "fresh") as () => string,
  settled: (() => true) as () => boolean,
  crossToolSuccess: true,
}))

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
    mutate: (patch: OnboardingProfilePatch) => {
      mocks.patch(patch)
      if (mocks.patchImpl) return mocks.patchImpl(patch)
      return Promise.resolve(patch)
    },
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
    query: { isSuccess: mocks.crossToolSuccess, isError: false },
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
vi.mock("@/components/brand/DittoLogo", () => ({ default: () => <span /> }))
vi.mock("@/components/brand/DittoStepDots", () => ({
  default: () => <span />,
}))
vi.mock("@/components/ui/loading/PageLoader", () => ({
  default: () => <div data-testid="page-loader" />,
}))
vi.mock("@/screens/TemplateOnboarding", () => ({
  default: (props: {
    onActivated?: (agentId?: string) => void
    onFinishLater?: () => void
  }) => (
    <div data-testid="step-template">
      <button type="button" onClick={() => props.onActivated?.("agent-1")}>
        template-activate
      </button>
      <button type="button" onClick={() => props.onFinishLater?.()}>
        template-later
      </button>
    </div>
  ),
  useTemplateAgentOpener: () => ({
    open: mocks.openAgent,
    opening: () => false,
  }),
}))

vi.mock("./steps/TermsStep", () => ({
  default: (props: StepProps & { updateOnly?: unknown }) => {
    const root = stepMock("terms", "onAccepted").default(props)
    root.dataset.updateOnly = String(props.updateOnly)
    return root
  },
}))
vi.mock("./crosstool/ToolsStep", () => stepMock("ct-tools", "onDone"))
vi.mock("./crosstool/BriefStep", () => stepMock("ct-brief", "onDone"))
vi.mock("./crosstool/ConnectStep", () => stepMock("ct-connect", "onDone"))
vi.mock("./crosstool/VerifyStep", () => stepMock("ct-verify", "onDone"))
vi.mock("./crosstool/CrossToolDone", () => stepMock("ct-done", "onFinish"))
vi.mock("./crosstool/CrossToolSample", () => stepMock("ct-sample", "onConnect"))

import OnboardingScreen from "./OnboardingScreen"

const click = (name: string) => {
  flush()
  fireEvent.click(screen.getByRole("button", { name }))
  flush()
}

describe("OnboardingScreen", () => {
  const visit = (search: string) => {
    window.history.replaceState({}, "", `/onboarding${search}`)
    mocks.params = Object.fromEntries(new URLSearchParams(search))
    render(() => <OnboardingScreen />)
    flush()
  }

  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mocks.settled = () => true
    mocks.patchImpl = null
    mocks.params = {}
    mocks.profile = { ...EMPTY_ONBOARDING_PROFILE }
    mocks.tosStatus = { has_accepted: false, ever_accepted: false }
    mocks.crossToolSuccess = true
    const [uid] = createSignal("fresh")
    mocks.uid = uid
    const [accepted, setAccepted] = createSignal(false)
    mocks.tosAccepted = accepted
    mocks.setTosAccepted = setAccepted
  })

  afterEach(() => {
    cleanup()
    window.history.replaceState({}, "", "/")
  })

  describe("retired generic onboarding redirects to Ditto's chat", () => {
    it.each(["plus", "pro"])(
      "takes a %s buyer through terms directly to review",
      (plan) => {
        visit(`?landing=pricing&intent=choose-${plan}`)
        expect(mocks.navigate).not.toHaveBeenCalled()
        expect(mocks.patch).not.toHaveBeenCalled()
        mocks.setTosAccepted(true)
        click("terms-next")
        expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith(
          `/settings/usage?plan=${plan}`,
          { replace: true }
        )
      }
    )
    it("opens review for returning buyers without repeating consent", () => {
      mocks.setTosAccepted(true)
      visit("?landing=pricing&intent=choose-pro")
      expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith(
        "/settings/usage?plan=pro",
        { replace: true }
      )
    })
    it("redirects a new website sign-up to / and notes its landing context", () => {
      visit("?landing=home&utm_source=chatgpt.com")
      expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith("/", {
        replace: true,
      })
      expect(screen.queryByTestId("step-terms")).toBeNull()
      expect(screen.queryByLabelText("Setup progress")).toBeNull()
      // Nothing reaches the server before consent.
      expect(mocks.patch).not.toHaveBeenCalled()
      expect(readLanding("fresh")).toMatchObject({
        landing: "home",
        utm_source: "chatgpt.com",
      })
      expect(readLanding("someone-else")).toBeNull()
    })

    it("redirects an established finished account visiting /onboarding?landing=home straight to /", () => {
      mocks.tosStatus = { has_accepted: true, ever_accepted: true }
      mocks.setTosAccepted(true)
      mocks.profile = {
        ...EMPTY_ONBOARDING_PROFILE,
        exists: true,
        role: "developer",
        completedAt: "2026-10-01T00:00:00Z",
        steps: {
          terms: "completed",
          handle: "completed",
          apps: "completed",
          agent: "completed",
          done: "completed",
        },
      }
      visit("?landing=home")
      expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith("/", {
        replace: true,
      })
      expect(screen.queryByLabelText("Setup progress")).toBeNull()
      expect(readLanding("fresh")).toBeNull()
    })

    it("redirects developer/coding-agent visits and bare /onboarding to /", () => {
      visit("?intent=claude-code&landing=mcp&audience=developers")
      expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith("/", {
        replace: true,
      })
      expect(readLanding("fresh")).toMatchObject({
        intent: "claude-code",
        landing: "mcp",
        audience: "developers",
      })

      cleanup()
      vi.clearAllMocks()
      visit("")
      expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith("/", {
        replace: true,
      })
    })

    it("does not re-enter an already finished cross-tool setup on a plain /onboarding?landing=home visit", () => {
      mocks.tosStatus = { has_accepted: true, ever_accepted: true }
      mocks.setTosAccepted(true)
      mocks.profile = {
        ...EMPTY_ONBOARDING_PROFILE,
        exists: true,
        acquisition: { intent: "tell-once" },
        completedAt: "2026-11-15T00:00:00Z",
      }
      visit("?landing=home")
      expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith("/", {
        replace: true,
      })
      expect(screen.queryByTestId("step-ct-brief")).toBeNull()
    })

    it("redirects a signed-out visitor to / without leaving them on the loader or writing a landing note", () => {
      const [emptyUid] = createSignal("")
      mocks.uid = emptyUid
      visit("?landing=home")
      expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith("/", {
        replace: true,
      })
      expect(localStorage.length).toBe(0)
    })

    it("waits for the profile to settle before redirecting so unfinished cross-tool setups are not bounced", () => {
      const [settled, setSettled] = createSignal(false)
      mocks.settled = settled
      mocks.profile = {
        ...EMPTY_ONBOARDING_PROFILE,
        exists: true,
        lastTouch: { intent: "switch-ai" },
      }
      visit("")
      expect(mocks.navigate).not.toHaveBeenCalled()
      expect(screen.getByTestId("page-loader")).toBeInTheDocument()

      setSettled(true)
      flush()
      expect(mocks.navigate).not.toHaveBeenCalled()
      expect(screen.getByTestId("step-terms")).toBeInTheDocument()
    })
  })

  describe("preserved focused flows on /onboarding", () => {
    it("walks a paid-ad cross-tool setup through terms and cross-tool steps", () => {
      visit("?intent=switch-ai&landing=home-xad-02")
      expect(mocks.navigate).not.toHaveBeenCalled()
      expect(screen.getByTestId("step-terms")).toBeInTheDocument()
      expect(screen.queryByTestId("onboarding-skip-setup")).toBeNull()
      expect(
        screen.getByRole("button", { name: "Sign out" })
      ).toBeInTheDocument()

      mocks.setTosAccepted(true)
      click("terms-next")
      expect(mocks.patch).toHaveBeenCalledWith({
        steps: { terms: "completed" },
      })
      expect(screen.getByTestId("step-ct-tools")).toBeInTheDocument()
      expect(screen.getByTestId("onboarding-skip-setup")).toBeInTheDocument()
    })

    it("lets a consented cross-tool account skip setup and leave to /", async () => {
      mocks.tosStatus = { has_accepted: true, ever_accepted: true }
      mocks.setTosAccepted(true)
      visit("?intent=one-memory")
      fireEvent.click(screen.getByTestId("onboarding-skip-setup"))
      expect(mocks.patch).toHaveBeenCalledWith({ dismissed: true })
      await waitFor(() =>
        expect(mocks.navigate).toHaveBeenCalledWith("/", { replace: true })
      )
    })

    it("keeps a resumed cross-tool completion step visible while the optimistic finish write is in flight", async () => {
      mocks.tosStatus = { has_accepted: true, ever_accepted: true }
      mocks.setTosAccepted(true)
      mocks.profile = {
        ...EMPTY_ONBOARDING_PROFILE,
        exists: true,
        lastTouch: { intent: "switch-ai" },
        steps: {
          terms: "completed",
          "ct-tools": "skipped",
          "ct-brief": "skipped",
          "ct-connect": "skipped",
          "ct-verify": "skipped",
        },
      }
      let resolvePatch!: () => void
      mocks.patchImpl = (patch) => {
        // Mirror usePatchOnboardingProfile's optimistic local write before the
        // server responds, which flips effective().finished to true.
        rememberOnboardingPatch("fresh", patch)
        return new Promise<void>((resolve) => {
          resolvePatch = resolve
        })
      }
      visit("")
      expect(screen.getByTestId("step-ct-done")).toBeInTheDocument()

      click("ct-done-next")
      expect(screen.getByTestId("step-ct-done")).toBeInTheDocument()
      expect(screen.queryByTestId("page-loader")).toBeNull()
      expect(mocks.navigate).not.toHaveBeenCalled()

      resolvePatch()
      await waitFor(() =>
        expect(mocks.navigate).toHaveBeenCalledWith("/", { replace: true })
      )
    })

    it("walks a template visit straight from terms to template setup and opens the agent on activation", async () => {
      visit("?template=google-docs-notion&landing=home")
      expect(screen.getByText("You're setting up")).toBeInTheDocument()
      expect(screen.getByTestId("step-terms")).toBeInTheDocument()

      mocks.setTosAccepted(true)
      click("terms-next")
      expect(screen.getByTestId("step-template")).toBeInTheDocument()

      click("template-activate")
      expect(mocks.patch).toHaveBeenCalledWith({
        completed: true,
        steps: { done: "completed" },
      })
      await waitFor(() =>
        expect(mocks.openAgent).toHaveBeenCalledWith("agent-1")
      )
    })

    it("leaves to / when a template visitor clicks finish later", async () => {
      mocks.tosStatus = { has_accepted: true, ever_accepted: true }
      mocks.setTosAccepted(true)
      visit("?template=google-docs-notion")
      expect(screen.getByTestId("step-template")).toBeInTheDocument()
      click("template-later")
      expect(mocks.patch).toHaveBeenCalledWith({
        dismissed: true,
        steps: { template: "skipped" },
      })
      await waitFor(() =>
        expect(mocks.navigate).toHaveBeenCalledWith("/", { replace: true })
      )
    })

    it("does not mark an already completed profile as dismissed when clicking finish later on a template", async () => {
      mocks.tosStatus = { has_accepted: true, ever_accepted: true }
      mocks.setTosAccepted(true)
      mocks.profile = {
        ...EMPTY_ONBOARDING_PROFILE,
        exists: true,
        completedAt: "2026-10-01T00:00:00Z",
      }
      visit("?template=google-docs-notion")
      expect(screen.getByTestId("step-template")).toBeInTheDocument()
      click("template-later")
      expect(mocks.patch).toHaveBeenCalledWith({
        steps: { template: "skipped" },
      })
      await waitFor(() =>
        expect(mocks.navigate).toHaveBeenCalledWith("/", { replace: true })
      )
    })

    it("renders saved unfinished setups for ?view=saved", () => {
      visit("?view=saved")
      expect(mocks.navigate).not.toHaveBeenCalled()
      expect(screen.getByTestId("step-template")).toBeInTheDocument()
      expect(screen.queryByLabelText("Setup progress")).toBeNull()
    })

    it("returns an established account to where it was after new terms", () => {
      visit("?return=%2Fchat%2Fabc%3Fgraph%3Dx")
      expect(screen.queryByLabelText("Setup progress")).toBeNull()
      mocks.setTosAccepted(true)
      click("terms-next")
      expect(mocks.navigate).toHaveBeenCalledWith("/chat/abc?graph=x", {
        replace: true,
      })
      expect(mocks.patch).not.toHaveBeenCalled()
    })

    it("offers a new account the signup emails even when it only accepts the terms", () => {
      mocks.tosStatus = { has_accepted: false, ever_accepted: false }
      visit("?return=%2Fchat%2Fabc")
      expect(screen.getByTestId("step-terms").dataset.updateOnly).toBe("false")
    })

    it("does not offer signup emails to an account accepting revised terms", () => {
      mocks.tosStatus = { has_accepted: false, ever_accepted: true }
      visit("?return=%2Fchat%2Fabc")
      expect(screen.getByTestId("step-terms").dataset.updateOnly).toBe("true")
    })
  })
})
