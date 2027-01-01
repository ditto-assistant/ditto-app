import { render, screen, waitFor } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import * as testFlags from "@/test/featureFlags"
import ConversationalWelcome from "./ConversationalWelcome"
import {
  exposureHeldForTests,
  ExposureMark,
  resetSetupVariantForTests,
  useInboxFirstSetup,
} from "./setupVariant"

// The holdout gate and exposure calls (DITTO-2989): what the server answers,
// and every call the app makes, with the account it was made for.
const rollouts = vi.hoisted(() => ({
  answer: null as unknown,
  resolveAssignment: undefined as undefined | (() => void),
  hold: false,
  assignments: [] as Array<{ rollout: string; uid: string }>,
  exposures: [] as Array<{
    rollout: string
    uid: string
    variant: string
    surface: string
  }>,
  exposureOutcome: "done" as "done" | "retry",
  exposureThrows: false,
  throwAssignment: false,
  // When set, the next report stays in flight until it resolves.
  holdExposure: undefined as undefined | PromiseWithResolvers<void>,
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openMainAgent: vi.fn() }),
}))
vi.mock("@/api/featureRollouts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/featureRollouts")>()),
  requestRolloutAssignment: vi.fn(async (rollout: string, uid: string) => {
    rollouts.assignments.push({ rollout, uid })
    if (rollouts.throwAssignment) throw new Error("network")
    if (rollouts.hold)
      await new Promise<void>((resolve) => {
        rollouts.resolveAssignment = resolve
      })
    return rollouts.answer
  }),
  reportRolloutExposure: vi.fn(
    async (
      rollout: string,
      uid: string,
      e: { variant: string; surface: string }
    ) => {
      rollouts.exposures.push({ rollout, uid, ...e })
      const hold = rollouts.holdExposure
      rollouts.holdExposure = undefined
      if (hold) await hold.promise
      if (rollouts.exposureThrows) throw new Error("network")
      return rollouts.exposureOutcome
    }
  ),
}))
const invalidated = vi.hoisted(() => [] as unknown[])
vi.mock("@/lib/queryClient", () => ({
  queryClient: {
    invalidateQueries: vi.fn(async (opts: { queryKey: unknown }) => {
      invalidated.push(opts.queryKey)
    }),
  },
}))
vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)
const account = vi.hoisted(() => ({ uid: "u1" }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: account.uid }) }),
}))
vi.mock("@/components/onboarding/useAcceptTerms", () => ({
  useAcceptTerms: () => ({
    tos: { tos: null, status: { has_accepted: true }, error: null },
    loading: () => false,
    saving: () => false,
    saveError: () => null,
    setSaveError: vi.fn(),
    accept: vi.fn(),
    decline: vi.fn(),
  }),
}))
vi.mock("@/hooks/useOnboardingProfile", () => ({
  usePatchOnboardingProfile: () => ({ mutate: vi.fn(async () => ({})) }),
}))
vi.mock("@/components/AIDataConsentDetails", () => ({
  AIDataConsentDetails: () => null,
}))
vi.mock("@/components/MarkdownRenderer", () => ({ default: () => null }))
vi.mock("@/components/onboarding/InboxFirstSetup", () => ({
  default: (props: { exposureRef?: (el: HTMLDivElement) => void }) => (
    <div data-testid="setup-inbox" ref={(el) => props.exposureRef?.(el)} />
  ),
}))
vi.mock("@/hooks/useComposioConnectionCompletion", () => ({
  useComposioConnectionCompletion: vi.fn(),
}))
vi.mock("@/components/modals/Settings/APIKeysTabContent", () => ({
  default: () => null,
}))

const ROLLOUT = "inbox-first-setup-2026-12"

// Flush each change, so a render after it never starts from the old flags.
const setTestFlags = (flags: Record<string, boolean>) => {
  testFlags.setTestFlags(flags)
  flush()
}
const setTestFeaturesAnswer = (
  answer: Parameters<typeof testFlags.setTestFeaturesAnswer>[0]
) => {
  testFlags.setTestFeaturesAnswer(answer)
  flush()
}
const askAnything = () => screen.queryByText(/Ask me anything to get started/)

let isInViewport = true
const intersectionCallbacks = new Set<IntersectionObserverCallback>()

function notifyIntersection(callback: IntersectionObserverCallback) {
  callback(
    [
      { isIntersecting: isInViewport, intersectionRatio: isInViewport ? 1 : 0 },
    ] as IntersectionObserverEntry[],
    {} as IntersectionObserver
  )
}

class TestIntersectionObserver {
  constructor(private readonly callback: IntersectionObserverCallback) {}
  observe() {
    intersectionCallbacks.add(this.callback)
    queueMicrotask(() => {
      if (intersectionCallbacks.has(this.callback))
        notifyIntersection(this.callback)
    })
  }
  disconnect() {
    intersectionCallbacks.delete(this.callback)
  }
}

function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => state,
  })
}

describe("setup variant and exposure (DITTO-2989)", () => {
  beforeEach(() => {
    isInViewport = true
    intersectionCallbacks.clear()
    vi.stubGlobal("IntersectionObserver", TestIntersectionObserver)
    resetSetupVariantForTests()
    rollouts.answer = null
    rollouts.hold = false
    rollouts.resolveAssignment = undefined
    rollouts.assignments = []
    rollouts.exposures = []
    rollouts.exposureOutcome = "done"
    rollouts.exposureThrows = false
    rollouts.throwAssignment = false
    rollouts.holdExposure = undefined
    invalidated.length = 0
    setTestFeaturesAnswer("current")
    account.uid = "u1"
    setVisibility("visible")
    setTestFlags({})
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    setVisibility("visible")
  })

  it("without the gate: the flag decides, nothing is assigned, the drawn variant is reported once", async () => {
    setTestFlags({ inbox_first_setup: false })
    const first = render(() => <ConversationalWelcome phase="agreed" />)
    expect(askAnything()).toBeInTheDocument()
    await waitFor(() => expect(rollouts.exposures).toHaveLength(1))
    expect(rollouts.exposures[0]).toEqual({
      rollout: ROLLOUT,
      uid: "u1",
      variant: "control",
      surface: "setup_ask_anything",
    })
    expect(rollouts.assignments).toEqual([])
    // A remount (navigation, reload of the chat) reports nothing new.
    first.unmount()
    render(() => <ConversationalWelcome phase="agreed" />)
    await Promise.resolve()
    expect(rollouts.exposures).toHaveLength(1)
  })

  it("before consent nothing is assigned or reported", async () => {
    setTestFlags({ inbox_first_setup_holdout: true })
    render(() => <ConversationalWelcome phase="consent" />)
    await Promise.resolve()
    expect(rollouts.assignments).toEqual([])
    expect(rollouts.exposures).toEqual([])
  })

  it("with the gate: draws nothing until the arm is known, then the treatment", async () => {
    setTestFlags({ inbox_first_setup_holdout: true })
    rollouts.hold = true
    rollouts.answer = { variant: "treatment", arm: "treatment" }
    render(() => <ConversationalWelcome phase="agreed" />)
    await waitFor(() => expect(rollouts.assignments).toHaveLength(1))
    // Pending: the person's own answer, neither setup, nothing reported.
    const agreed = screen.getByTestId("consent-agreed")
    expect(askAnything()).toBeNull()
    expect(screen.queryByTestId("setup-inbox")).toBeNull()
    expect(rollouts.exposures).toEqual([])
    rollouts.resolveAssignment?.()
    await waitFor(() =>
      expect(screen.getByTestId("setup-inbox")).toBeInTheDocument()
    )
    // The same bubble stays while the setup arrives below it.
    expect(screen.getByTestId("consent-agreed")).toBe(agreed)
    await waitFor(() => expect(rollouts.exposures).toHaveLength(1))
    expect(rollouts.exposures[0]).toMatchObject({
      variant: "treatment",
      surface: "setup_inbox",
    })
    // The server pins the flag to the arm: this account's flags refetch.
    expect(invalidated).toContainEqual(["features", "u1"])
  })

  it("the holdout arm is served the existing setup even where the flag is on", async () => {
    setTestFlags({ inbox_first_setup: true, inbox_first_setup_holdout: true })
    rollouts.answer = { variant: "control", arm: "holdout" }
    render(() => <ConversationalWelcome phase="agreed" />)
    await waitFor(() => expect(askAnything()).toBeInTheDocument())
    expect(screen.queryByTestId("setup-inbox")).toBeNull()
    await waitFor(() =>
      expect(rollouts.exposures).toEqual([
        {
          rollout: ROLLOUT,
          uid: "u1",
          variant: "control",
          surface: "setup_ask_anything",
        },
      ])
    )
  })

  it("asks the gate once per account: remounts keep the arm", async () => {
    setTestFlags({ inbox_first_setup_holdout: true })
    rollouts.answer = { variant: "treatment", arm: "treatment" }
    const first = render(() => <ConversationalWelcome phase="agreed" />)
    await waitFor(() =>
      expect(screen.getByTestId("setup-inbox")).toBeInTheDocument()
    )
    first.unmount()
    // Even if the server would now answer differently, the page keeps the arm.
    rollouts.answer = { variant: "control", arm: "holdout" }
    render(() => <ConversationalWelcome phase="agreed" />)
    expect(screen.getByTestId("setup-inbox")).toBeInTheDocument()
    expect(rollouts.assignments).toHaveLength(1)
    await waitFor(() => expect(rollouts.exposures).toHaveLength(1))
  })

  it("a gate that cannot answer leaves the flag in charge and reports nothing", async () => {
    setTestFlags({ inbox_first_setup: true, inbox_first_setup_holdout: true })
    rollouts.answer = "unavailable"
    render(() => <ConversationalWelcome phase="agreed" />)
    await waitFor(() =>
      expect(screen.getByTestId("setup-inbox")).toBeInTheDocument()
    )
    // Reporting would make the account ineligible for its arm once the gate
    // can answer (backend refuses assignment after an exposure).
    await Promise.resolve()
    expect(rollouts.exposures).toEqual([])
  })

  it("an older backend (no gate flag at all) reports the flag's variant", async () => {
    setTestFlags({ inbox_first_setup: true })
    render(() => <ConversationalWelcome phase="agreed" />)
    await waitFor(() =>
      expect(rollouts.exposures[0]).toMatchObject({ variant: "treatment" })
    )
    expect(rollouts.assignments).toEqual([])
  })

  it("a gate request that throws leaves the flag in charge, not a blank setup", async () => {
    setTestFlags({ inbox_first_setup: false, inbox_first_setup_holdout: true })
    rollouts.throwAssignment = true
    render(() => <ConversationalWelcome phase="agreed" />)
    await waitFor(() => expect(askAnything()).toBeInTheDocument())
  })

  it("a stalled gate is asked again, then leaves the flag in charge", async () => {
    vi.useFakeTimers()
    try {
      setTestFlags({ inbox_first_setup_holdout: true })
      rollouts.hold = true
      render(() => <ConversationalWelcome phase="agreed" />)
      await vi.advanceTimersByTimeAsync(5_999)
      expect(rollouts.assignments).toHaveLength(1)
      expect(askAnything()).toBeNull()
      await vi.advanceTimersByTimeAsync(1)
      expect(rollouts.assignments).toHaveLength(2)
      expect(askAnything()).toBeNull()
      await vi.advanceTimersByTimeAsync(6_000)
      expect(askAnything()).toBeInTheDocument()
      // Not the gate's answer, so not an exposure.
      expect(rollouts.exposures).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it("an arm from the second ask is served", async () => {
    vi.useFakeTimers()
    try {
      setTestFlags({ inbox_first_setup_holdout: true })
      rollouts.hold = true
      rollouts.answer = { variant: "treatment", arm: "treatment" }
      render(() => <ConversationalWelcome phase="agreed" />)
      await vi.advanceTimersByTimeAsync(6_000)
      rollouts.resolveAssignment?.()
      await vi.advanceTimersByTimeAsync(0)
      expect(screen.getByTestId("setup-inbox")).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it("retries a failed report while the branch stays on screen", async () => {
    vi.useFakeTimers()
    try {
      rollouts.exposureOutcome = "retry"
      rollouts.exposureThrows = true
      render(() => <ConversationalWelcome phase="agreed" />)
      await vi.advanceTimersByTimeAsync(0)
      expect(rollouts.exposures).toHaveLength(1)
      rollouts.exposureThrows = false
      await vi.advanceTimersByTimeAsync(15_000)
      expect(rollouts.exposures).toHaveLength(2)
      rollouts.exposureOutcome = "done"
      await vi.advanceTimersByTimeAsync(15_000)
      expect(rollouts.exposures).toHaveLength(3)
      // Done: nothing more.
      await vi.advanceTimersByTimeAsync(60_000)
      expect(rollouts.exposures).toHaveLength(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it("retries only while the page is visible", async () => {
    vi.useFakeTimers()
    try {
      rollouts.exposureOutcome = "retry"
      render(() => <ConversationalWelcome phase="agreed" />)
      await vi.advanceTimersByTimeAsync(0)
      expect(rollouts.exposures).toHaveLength(1)
      setVisibility("hidden")
      rollouts.exposureOutcome = "done"
      await vi.advanceTimersByTimeAsync(15_000)
      // Hidden when the retry came due: nothing sent.
      expect(rollouts.exposures).toHaveLength(1)
      setVisibility("visible")
      document.dispatchEvent(new Event("visibilitychange"))
      await vi.advanceTimersByTimeAsync(0)
      expect(rollouts.exposures).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it("a remounted mark sends the retry the unmounted one started", async () => {
    vi.useFakeTimers()
    try {
      rollouts.exposureOutcome = "retry"
      const inFlight = Promise.withResolvers<void>()
      rollouts.holdExposure = inFlight
      const first = render(() => <ConversationalWelcome phase="agreed" />)
      await vi.advanceTimersByTimeAsync(0)
      expect(rollouts.exposures).toHaveLength(1)
      first.unmount()
      // Remounted while the first report is still in flight: it holds the
      // key, so the new mark sends nothing yet.
      render(() => <ConversationalWelcome phase="agreed" />)
      await vi.advanceTimersByTimeAsync(0)
      expect(rollouts.exposures).toHaveLength(1)
      // The first report fails after its mark is gone; the new mark retries.
      inFlight.resolve()
      await vi.advanceTimersByTimeAsync(0)
      rollouts.exposureOutcome = "done"
      await vi.advanceTimersByTimeAsync(15_000)
      expect(rollouts.exposures).toHaveLength(2)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(rollouts.exposures).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it("not eligible: the flag decides", async () => {
    setTestFlags({ inbox_first_setup: false, inbox_first_setup_holdout: true })
    rollouts.answer = null
    render(() => <ConversationalWelcome phase="agreed" />)
    await waitFor(() => expect(askAnything()).toBeInTheDocument())
    expect(rollouts.assignments).toHaveLength(1)
    expect(invalidated).toEqual([])
  })

  it("waits for current flags before asking or reporting", async () => {
    setTestFeaturesAnswer("waiting")
    setTestFlags({ inbox_first_setup_holdout: true })
    render(() => <ConversationalWelcome phase="agreed" />)
    await Promise.resolve()
    expect(rollouts.assignments).toEqual([])
    expect(rollouts.exposures).toEqual([])
    // Neither setup is drawn on flags that may be stale.
    expect(askAnything()).toBeNull()
    expect(screen.queryByTestId("setup-inbox")).toBeNull()
  })

  it("flags that cannot be read leave the last known flag in charge, unreported", async () => {
    setTestFeaturesAnswer("unreadable")
    setTestFlags({ inbox_first_setup_holdout: true })
    render(() => <ConversationalWelcome phase="agreed" />)
    await waitFor(() => expect(askAnything()).toBeInTheDocument())
    expect(rollouts.assignments).toEqual([])
    expect(rollouts.exposures).toEqual([])
  })

  it("re-reading the flags keeps the setup already on screen", async () => {
    setTestFlags({ inbox_first_setup: true })
    render(() => <ConversationalWelcome phase="agreed" />)
    const setup = await screen.findByTestId("setup-inbox")
    setTestFeaturesAnswer("waiting")
    expect(screen.getByTestId("setup-inbox")).toBe(setup)
    setTestFeaturesAnswer("current")
    expect(screen.getByTestId("setup-inbox")).toBe(setup)
  })

  it("what changes with the setup reads the arm, and stays off while it is asked", async () => {
    setTestFlags({ inbox_first_setup: true, inbox_first_setup_holdout: true })
    rollouts.hold = true
    rollouts.answer = { variant: "control", arm: "holdout" }
    const Probe = () => {
      const setupChat = useInboxFirstSetup()
      return <p data-testid="probe">{setupChat() ? "on" : "off"}</p>
    }
    render(() => (
      <>
        <ConversationalWelcome phase="agreed" />
        <Probe />
      </>
    ))
    await waitFor(() => expect(rollouts.assignments).toHaveLength(1))
    await waitFor(() =>
      expect(screen.getByTestId("probe")).toHaveTextContent("off")
    )
    rollouts.resolveAssignment?.()
    await waitFor(() => expect(askAnything()).toBeInTheDocument())
    expect(screen.getByTestId("probe")).toHaveTextContent("off")
  })

  it("sends a report again when the first one stalls", async () => {
    vi.useFakeTimers()
    try {
      rollouts.holdExposure = Promise.withResolvers<void>()
      render(() => <ConversationalWelcome phase="agreed" />)
      await vi.advanceTimersByTimeAsync(0)
      expect(rollouts.exposures).toHaveLength(1)
      // 15 s until it counts as failed, then the usual 15 s between attempts.
      await vi.advanceTimersByTimeAsync(29_999)
      expect(rollouts.exposures).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(rollouts.exposures).toHaveLength(2)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(rollouts.exposures).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it("reports only after the actual setup element enters the viewport", async () => {
    isInViewport = false
    setTestFlags({ inbox_first_setup: true })
    render(() => <ConversationalWelcome phase="agreed" />)
    expect(screen.getByTestId("setup-inbox")).toBeInTheDocument()
    await Promise.resolve()
    expect(rollouts.exposures).toEqual([])
    isInViewport = true
    for (const callback of intersectionCallbacks) notifyIntersection(callback)
    await waitFor(() => expect(rollouts.exposures).toHaveLength(1))
    expect(rollouts.exposures[0].variant).toBe("treatment")
  })

  it("observes the exposure element when its reference becomes available", async () => {
    const [element, setElement] = createSignal<HTMLElement>()
    render(() => (
      <>
        <ExposureMark
          element={element}
          rollout={ROLLOUT}
          surface="setup_inbox"
          variant="treatment"
        />
        <div data-testid="late-exposure-element" />
      </>
    ))
    await Promise.resolve()
    expect(rollouts.exposures).toEqual([])
    setElement(screen.getByTestId("late-exposure-element"))
    await waitFor(() => expect(rollouts.exposures).toHaveLength(1))
  })

  it("reports only once the page is visible", async () => {
    setVisibility("hidden")
    render(() => <ConversationalWelcome phase="agreed" />)
    await Promise.resolve()
    expect(rollouts.exposures).toEqual([])
    setVisibility("visible")
    document.dispatchEvent(new Event("visibilitychange"))
    await waitFor(() => expect(rollouts.exposures).toHaveLength(1))
  })

  it("keeps the retry delay and attempt cap across visibility events", async () => {
    vi.useFakeTimers()
    try {
      rollouts.exposureOutcome = "retry"
      render(() => <ConversationalWelcome phase="agreed" />)
      await vi.advanceTimersByTimeAsync(0)
      expect(rollouts.exposures).toHaveLength(1)
      for (const callback of intersectionCallbacks) notifyIntersection(callback)
      document.dispatchEvent(new Event("visibilitychange"))
      await vi.advanceTimersByTimeAsync(14_999)
      expect(rollouts.exposures).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(30_001)
      expect(rollouts.exposures).toHaveLength(4)
      for (const callback of intersectionCallbacks) notifyIntersection(callback)
      document.dispatchEvent(new Event("visibilitychange"))
      await vi.advanceTimersByTimeAsync(60_000)
      expect(rollouts.exposures).toHaveLength(4)
    } finally {
      vi.useRealTimers()
    }
  })

  it("shares retry delay across remounts and keys reports by account", async () => {
    vi.useFakeTimers()
    try {
      rollouts.exposureOutcome = "retry"
      const first = render(() => <ConversationalWelcome phase="agreed" />)
      await vi.advanceTimersByTimeAsync(0)
      expect(rollouts.exposures).toHaveLength(1)
      first.unmount()
      expect(exposureHeldForTests("u1", ROLLOUT)).toBe(false)
      rollouts.exposureOutcome = "done"
      const second = render(() => <ConversationalWelcome phase="agreed" />)
      await vi.advanceTimersByTimeAsync(14_999)
      expect(rollouts.exposures).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(rollouts.exposures).toHaveLength(2)
      second.unmount()
      account.uid = "u2"
      render(() => <ConversationalWelcome phase="agreed" />)
      await vi.advanceTimersByTimeAsync(0)
      expect(rollouts.exposures.map((e) => e.uid)).toEqual(["u1", "u1", "u2"])
    } finally {
      vi.useRealTimers()
    }
  })
})
