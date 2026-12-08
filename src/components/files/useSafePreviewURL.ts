import { type Accessor, createEffect, createSignal } from "solid-js"

/**
 * Tracks thumbnail load failures for a reactive preview URL while the Android
 * rendering stability flag is enabled, and clears any recorded failure whenever
 * the source URL changes so a reused URL can be retried cleanly.
 */
export function useSafePreviewURL(
  rawURL: Accessor<string>,
  enabled: Accessor<boolean>
) {
  const [failedURL, setFailedURL] = createSignal("")

  createEffect(rawURL, () => {
    setFailedURL("")
  })

  const previewURL = () => {
    const url = rawURL()
    if (!url) return ""
    if (enabled() && failedURL() === url) return ""
    return url
  }

  const markFailed = (url: string) => {
    if (!enabled() || url !== rawURL()) return
    setFailedURL(url)
  }

  return { previewURL, markFailed }
}
