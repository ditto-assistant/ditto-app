import { batch, createSignal } from "solid-js"

export type WhatsNewReviewState =
  | "loading"
  | "error"
  | "retry-error"
  | "unavailable"

const [selectedVersion, setSelectedVersion] = createSignal<string | null>(null)
const [reviewState, setReviewState] = createSignal<WhatsNewReviewState>()

/** The version belongs to the drawer request, rather than a mounted caller. */
export const selectedWhatsNewVersion = selectedVersion
export const selectedWhatsNewReviewState = reviewState

export function openWhatsNewVersion(
  version: string,
  preview?: WhatsNewReviewState
): void {
  batch(() => {
    // Review overrides are unavailable in production builds.
    setReviewState(import.meta.env.VITE_SIMULATOR ? preview : undefined)
    setSelectedVersion(version)
  })
}

export function closeWhatsNew(): void {
  batch(() => {
    setSelectedVersion(null)
    setReviewState(undefined)
  })
}
