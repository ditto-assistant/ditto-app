import { createSignal } from "solid-js"

/**
 * A test double for `@/hooks/useFeatures`: flags a test sets, read
 * reactively, with nothing fetched.
 *
 *   vi.mock("@/hooks/useFeatures", async () =>
 *     (await import("@/test/featureFlags")).featuresMock)
 *   beforeEach(() => setTestFlags({ workflow_from_chat: true }))
 *
 * Like the real hook, a flag that isn't set is off.
 */
const [flags, setFlags] = createSignal<Record<string, boolean>>({})

const [answer, setAnswer] = createSignal<"current" | "waiting" | "unreadable">(
  "current"
)

/** Replace what `useFeaturesAnswer` says ("current" until a test sets it). */
export const setTestFeaturesAnswer = (
  next: "current" | "waiting" | "unreadable"
): void => {
  setAnswer(next)
}

type Halves = Record<string, "treatment" | "control">
const [halves, setHalves] = createSignal<Halves>({})

/** Replace the flags (every flag not listed is off) and the rollout halves. */
export const setTestFlags = (
  next: Record<string, boolean>,
  rollouts: Halves = {}
): void => {
  setFlags({ ...next })
  setHalves({ ...rollouts })
}

/** The workflow flags, all on. */
export const WORKFLOW_FLAGS_ON = {
  workflow_from_chat: true,
  workflow_inline_suggestions: true,
  workflow_recommendations: true,
}

export const featuresMock = {
  FEATURES_QUERY_KEY: "features",
  featuresQueryKey: (uid: string | undefined) => ["features", uid],
  // The double never fails to load: whatever is set is the answer.
  featuresLoaded: () => true,
  useFeatureFlags: (keys: readonly string[]) =>
    keys.map((key) => () => flags()[key] === true),
  useFeature: (key: string) => () => flags()[key] === true,
  useCachedFeature: (key: string) => () => flags()[key] === true,
  useCachedRolloutHalf: (key: string) => () => halves()[key],
  useFeaturesCurrent: () => () => answer() === "current",
  useFeaturesAnswer: () => answer,
  useFeatures: () => ({
    isSuccess: true,
    isPending: false,
    isLoading: false,
    dataUpdatedAt: 1,
    get data() {
      return { features: flags() }
    },
  }),
}
