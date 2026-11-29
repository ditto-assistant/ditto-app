/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { OnboardingStepResolution } from "@/api/onboardingProfile"
import SetupEmailStep, { useSetupEmailStep } from "./SetupEmailStep"

const mocks = vi.hoisted(() => ({
  authUser: () =>
    ({ uid: "u1", email: null as string | null }) as {
      uid: string
      email?: string | null
    },
  setAuthUser: (_u: { uid: string; email?: string | null }) => {},
  profile: () =>
    ({ email: "" }) as {
      email?: string
    } | null,
  setProfile: (_p: { email?: string } | null) => {},
  isSuccess: () => true as boolean,
  setIsSuccess: (_v: boolean) => {},
  isError: () => false as boolean,
  setIsError: (_v: boolean) => {},
  steps: () => ({}) as Readonly<Record<string, OnboardingStepResolution>>,
  setSteps: (_s: Readonly<Record<string, OnboardingStepResolution>>) => {},
  stepsReady: () => true as boolean,
  setStepsReady: (_v: boolean) => {},
  verifyBeforeUpdateEmail: vi.fn(),
  patchMutate: vi.fn(),
}))

vi.mock("firebase/auth", () => ({
  verifyBeforeUpdateEmail: mocks.verifyBeforeUpdateEmail,
}))

vi.mock("@/lib/authActionCodeSettings", () => ({
  withActionCodeSettingsFallback: async (
    run: (settings?: { url: string }) => Promise<void>
  ) => run({ url: "https://app.heyditto.ai/auth/action" }),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => mocks.authUser() }),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({
    get data() {
      return mocks.profile() ?? undefined
    },
    get isSuccess() {
      return mocks.isSuccess()
    },
    get isError() {
      return mocks.isError()
    },
    get isPlaceholderData() {
      return false
    },
  }),
}))

vi.mock("@/hooks/useOnboardingProfile", () => ({
  usePatchOnboardingProfile: () => ({ mutate: mocks.patchMutate }),
}))

vi.mock("./conversationalOnboardingState", () => ({
  useSetupSteps: () => mocks.steps,
  useSetupStepsReady: () => mocks.stepsReady,
}))

describe("SetupEmailStep", () => {
  let queryClient: QueryClient

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    const [authUser, setAuthUser] = createSignal<{
      uid: string
      email?: string | null
    }>({ uid: "u1", email: null })
    const [profile, setProfile] = createSignal<{ email?: string } | null>({
      email: "",
    })
    const [isSuccess, setIsSuccess] = createSignal(true)
    const [isError, setIsError] = createSignal(false)
    const [steps, setSteps] = createSignal<
      Readonly<Record<string, OnboardingStepResolution>>
    >({})
    const [stepsReady, setStepsReady] = createSignal(true)
    mocks.authUser = authUser
    mocks.setAuthUser = setAuthUser
    mocks.profile = profile
    mocks.setProfile = setProfile
    mocks.isSuccess = isSuccess
    mocks.setIsSuccess = setIsSuccess
    mocks.isError = isError
    mocks.setIsError = setIsError
    mocks.steps = steps
    mocks.setSteps = setSteps
    mocks.stepsReady = stepsReady
    mocks.setStepsReady = setStepsReady
    mocks.verifyBeforeUpdateEmail.mockReset().mockResolvedValue(undefined)
    mocks.patchMutate.mockReset().mockResolvedValue({})
  })

  afterEach(() => {
    cleanup()
    queryClient.clear()
  })

  function Harness() {
    const state = useSetupEmailStep()
    return (
      <>
        <SetupEmailStep state={state} />
        <div data-testid="after-email">
          {state.holding() ? "holding" : "ready"}
        </div>
      </>
    )
  }

  function mount() {
    return render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))
  }

  it("prompts wallet-only accounts without an email and sends a verification link", async () => {
    mount()

    expect(screen.getByTestId("setup-email-card")).toBeInTheDocument()
    expect(screen.getByTestId("after-email")).toHaveTextContent("holding")

    const input = screen.getByTestId("setup-email-input") as HTMLInputElement
    await fireEvent.input(input, { target: { value: "Wallet@Example.com" } })
    await fireEvent.submit(screen.getByTestId("setup-email-card"))

    await waitFor(() => {
      expect(mocks.verifyBeforeUpdateEmail).toHaveBeenCalledWith(
        expect.objectContaining({ uid: "u1" }),
        "wallet@example.com",
        { url: "https://app.heyditto.ai/auth/action" }
      )
      expect(mocks.patchMutate).toHaveBeenCalledWith({
        steps: { email: "completed" },
      })
    })
    expect(screen.getByTestId("setup-email-answer")).toHaveTextContent(
      "wallet@example.com"
    )
    expect(screen.getByTestId("setup-email-sent")).toHaveTextContent(
      "wallet@example.com"
    )
    expect(screen.getByTestId("after-email")).toHaveTextContent("ready")
  })

  it("silently skips when the account already has an email", () => {
    mocks.setAuthUser({ uid: "u1", email: "existing@example.com" })
    mount()

    expect(screen.queryByTestId("setup-email")).not.toBeInTheDocument()
    expect(screen.getByTestId("after-email")).toHaveTextContent("ready")
  })

  it("records skipped when the user clicks Skip", async () => {
    mount()

    await fireEvent.click(screen.getByTestId("setup-email-skip"))
    flush()

    expect(mocks.patchMutate).toHaveBeenCalledWith({
      steps: { email: "skipped" },
    })
    expect(screen.queryByTestId("setup-email")).not.toBeInTheDocument()
    expect(screen.getByTestId("after-email")).toHaveTextContent("ready")
  })

  it("shows an inline error when verification link sending fails", async () => {
    mocks.verifyBeforeUpdateEmail.mockRejectedValue(
      Object.assign(new Error("in use"), { code: "auth/email-already-in-use" })
    )
    mount()

    const input = screen.getByTestId("setup-email-input") as HTMLInputElement
    await fireEvent.input(input, { target: { value: "taken@example.com" } })
    await fireEvent.submit(screen.getByTestId("setup-email-card"))

    expect(await screen.findByTestId("setup-email-error")).toHaveTextContent(
      /already used by another Ditto account/i
    )
    expect(screen.getByTestId("after-email")).toHaveTextContent("holding")
  })

  it("resets skipped and input state when the signed-in account UID changes", async () => {
    mount()

    const input = screen.getByTestId("setup-email-input") as HTMLInputElement
    await fireEvent.input(input, { target: { value: "first@example.com" } })
    await fireEvent.click(screen.getByTestId("setup-email-skip"))
    flush()
    expect(screen.queryByTestId("setup-email")).not.toBeInTheDocument()

    mocks.setAuthUser({ uid: "u2", email: null })
    flush()

    expect(screen.getByTestId("setup-email-card")).toBeInTheDocument()
    expect(
      (screen.getByTestId("setup-email-input") as HTMLInputElement).value
    ).toBe("")
  })
})
