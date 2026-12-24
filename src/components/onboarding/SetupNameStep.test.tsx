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
import SetupNameStep, { useSetupNameStep } from "./SetupNameStep"

const mocks = vi.hoisted(() => ({
  authUser: () =>
    ({ uid: "u1", displayName: null as string | null }) as {
      uid: string
      displayName?: string | null
    },
  setAuthUser: (_u: { uid: string; displayName?: string | null }) => {},
  profile: () =>
    ({ firstName: "", lastName: "" }) as {
      firstName?: string
      lastName?: string
    } | null,
  setProfile: (_p: { firstName?: string; lastName?: string } | null) => {},
  isSuccess: () => true as boolean,
  setIsSuccess: (_v: boolean) => {},
  isError: () => false as boolean,
  setIsError: (_v: boolean) => {},
  steps: () => ({}) as Readonly<Record<string, OnboardingStepResolution>>,
  setSteps: (_s: Readonly<Record<string, OnboardingStepResolution>>) => {},
  stepsReady: () => true as boolean,
  setStepsReady: (_v: boolean) => {},
  syncing: false,
  updateUserName: vi.fn(),
  patchMutate: vi.fn(),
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
  userQueryKey: (id: string | undefined) => ["user", id] as const,
}))

vi.mock("@/hooks/useProfileNameSync", () => ({
  isProfileNameSyncing: () => mocks.syncing,
}))

vi.mock("@/hooks/useOnboardingProfile", () => ({
  usePatchOnboardingProfile: () => ({ mutate: mocks.patchMutate }),
}))

vi.mock("@/api/updateUserName", () => ({
  updateUserName: mocks.updateUserName,
}))

vi.mock("@/api/getUser", () => ({
  normalizeUserHandle: (u: unknown) => u,
}))

vi.mock("./conversationalOnboardingState", () => ({
  useSetupSteps: () => mocks.steps,
  useSetupStepsReady: () => mocks.stepsReady,
}))

describe("SetupNameStep", () => {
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
      displayName?: string | null
    }>({ uid: "u1", displayName: null })
    const [profile, setProfile] = createSignal<{
      firstName?: string
      lastName?: string
    } | null>({ firstName: "", lastName: "" })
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
    mocks.syncing = false
    mocks.updateUserName.mockReset()
    mocks.patchMutate.mockReset().mockResolvedValue({})
  })

  afterEach(() => {
    cleanup()
    queryClient.clear()
  })

  function Harness() {
    const state = useSetupNameStep()
    return (
      <>
        <SetupNameStep state={state} />
        <div data-testid="after-name">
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

  it("prompts for name when backend firstName is empty and saves first-name-only input", async () => {
    mocks.updateUserName.mockResolvedValue({
      ok: { firstName: "Peyton", lastName: "" },
    })
    mount()

    expect(screen.getByTestId("setup-name-card")).toBeInTheDocument()
    expect(screen.getByTestId("after-name")).toHaveTextContent("holding")

    const input = screen.getByTestId("setup-name-input") as HTMLInputElement
    await fireEvent.input(input, { target: { value: "Peyton" } })
    await fireEvent.click(screen.getByTestId("setup-name-submit"))

    await waitFor(() =>
      expect(mocks.updateUserName).toHaveBeenCalledWith(
        {
          firstName: "Peyton",
          lastName: "",
        },
        { expectedUserID: "u1" }
      )
    )
    expect(mocks.patchMutate).toHaveBeenCalledWith({
      steps: { name: "completed" },
    })
    expect(screen.getByTestId("setup-name-answer")).toHaveTextContent("Peyton")
    expect(screen.getByTestId("after-name")).toHaveTextContent("ready")
    expect(queryClient.getQueryData(["user", "u1"])).toEqual({
      firstName: "Peyton",
      lastName: "",
    })
  })

  it("splits multi-word names and prefills from auth displayName when present", async () => {
    mocks.setAuthUser({ uid: "u1", displayName: "Ada Lovelace King" })
    mocks.updateUserName.mockResolvedValue({
      ok: { firstName: "Ada", lastName: "Lovelace King" },
    })
    mount()

    const input = screen.getByTestId("setup-name-input") as HTMLInputElement
    expect(input.value).toBe("Ada Lovelace King")
    await fireEvent.click(screen.getByTestId("setup-name-submit"))

    await waitFor(() =>
      expect(mocks.updateUserName).toHaveBeenCalledWith(
        {
          firstName: "Ada",
          lastName: "Lovelace King",
        },
        { expectedUserID: "u1" }
      )
    )
    expect(screen.getByTestId("setup-name-answer")).toHaveTextContent(
      "Ada Lovelace King"
    )
  })

  it("skips silently with zero prompt when the user already has a persisted firstName", () => {
    mocks.setProfile({ firstName: "Maya", lastName: "Rivera" })
    mount()
    expect(screen.queryByTestId("setup-name")).toBeNull()
    expect(screen.getByTestId("after-name")).toHaveTextContent("ready")
  })

  it("allows skipping the name step and advances to inbox setup", async () => {
    mount()
    expect(screen.getByTestId("setup-name-card")).toBeInTheDocument()
    await fireEvent.click(screen.getByTestId("setup-name-skip"))

    expect(mocks.patchMutate).toHaveBeenCalledWith({
      steps: { name: "skipped" },
    })
    expect(screen.queryByTestId("setup-name-card")).toBeNull()
    expect(screen.getByTestId("after-name")).toHaveTextContent("ready")
  })

  it("shows an inline retry error when updateUserName fails", async () => {
    mocks.updateUserName.mockResolvedValueOnce({ err: new Error("offline") })
    mount()

    const input = screen.getByTestId("setup-name-input") as HTMLInputElement
    await fireEvent.input(input, { target: { value: "Peyton" } })
    await fireEvent.click(screen.getByTestId("setup-name-submit"))

    await waitFor(() =>
      expect(screen.getByTestId("setup-name-error")).toBeInTheDocument()
    )
    expect(screen.getByTestId("after-name")).toHaveTextContent("holding")
  })

  it("holds downstream setup while profile query is loading and fails open on error", () => {
    mocks.setIsSuccess(false)
    mocks.setProfile(null)
    mount()
    expect(screen.queryByTestId("setup-name-card")).toBeNull()
    expect(screen.getByTestId("after-name")).toHaveTextContent("holding")

    mocks.setIsError(true)
    flush()
    expect(screen.queryByTestId("setup-name-card")).toBeNull()
    expect(screen.getByTestId("after-name")).toHaveTextContent("ready")
  })

  it("holds downstream setup until setup steps are published for the active user", () => {
    mocks.setStepsReady(false)
    mount()
    expect(screen.queryByTestId("setup-name-card")).toBeNull()
    expect(screen.getByTestId("after-name")).toHaveTextContent("holding")

    mocks.setStepsReady(true)
    flush()
    expect(screen.getByTestId("setup-name-card")).toBeInTheDocument()
  })

  it("discards a pending submission if the active account changes mid-request", async () => {
    let resolveUpdate!: (value: unknown) => void
    mocks.updateUserName.mockReturnValue(
      new Promise((resolve) => {
        resolveUpdate = resolve
      })
    )
    mount()
    const input = screen.getByTestId("setup-name-input") as HTMLInputElement
    await fireEvent.input(input, { target: { value: "Peyton" } })
    await fireEvent.click(screen.getByTestId("setup-name-submit"))

    mocks.setAuthUser({ uid: "u2", displayName: null })
    flush()
    resolveUpdate({ ok: { firstName: "Peyton", lastName: "" } })
    await Promise.resolve()
    flush()

    expect(queryClient.getQueryData(["user", "u2"])).toBeUndefined()
    expect(mocks.patchMutate).not.toHaveBeenCalled()
    expect(screen.queryByTestId("setup-name-answer")).toBeNull()
    // The new account's form must not remain stuck in saving state.
    const nextInput = screen.getByTestId("setup-name-input") as HTMLInputElement
    expect(nextInput.disabled).toBe(false)
    mocks.updateUserName.mockResolvedValue({
      ok: { firstName: "Jordan", lastName: "" },
    })
    await fireEvent.input(nextInput, { target: { value: "Jordan" } })
    await fireEvent.click(screen.getByTestId("setup-name-submit"))
    await waitFor(() =>
      expect(screen.getByTestId("setup-name-answer")).toHaveTextContent(
        "Jordan"
      )
    )
  })
})
