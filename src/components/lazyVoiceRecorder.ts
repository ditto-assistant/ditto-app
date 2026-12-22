import { lazy } from "solid-js"

/**
 * The composer's recorder, fetched when the app is first idle
 * (`prefetchModals`). Once fetched it renders synchronously, so a tap on the
 * microphone starts recording at once.
 */
export const InlineVoiceRecorder = lazy(
  () => import("@/components/InlineVoiceRecorder")
)
