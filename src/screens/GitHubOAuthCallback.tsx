import { createSignal, onSettled, Show } from "solid-js"
import { msg, useT } from "@/i18n"
import { resolveOAuthReturnUrl } from "@/lib/desktopOAuthReturn"
import {
  createGitHubCallbackMessage,
  createGitHubCallbackReadyMessage,
  createGitHubNativeCallbackURL,
  GITHUB_CALLBACK_CHANNEL_NAME,
  isAllowedGitHubReturnOrigin,
  isGitHubCallbackTargetMessage,
} from "@/lib/githubOAuth"

/**
 * Handles the GitHub OAuth redirect callback.
 * Extracts the authorization code from the URL and posts it
 * back to the opener window (the popup parent), then closes.
 */
export default function GitHubOAuthCallback() {
  const t = useT()
  const [message, setMessage] = createSignal(t(msg("Connecting GitHub...")))
  const [returnURL, setReturnURL] = createSignal("")

  onSettled(() => {
    const callback = createGitHubCallbackMessage(window.location.search)

    if (typeof BroadcastChannel !== "undefined") {
      try {
        const channel = new BroadcastChannel(GITHUB_CALLBACK_CHANNEL_NAME)
        channel.postMessage(callback)
        channel.close()
      } catch {
        // The opener channel below remains available in older/restricted browsers.
      }
    }

    const opener = window.opener
    if (opener) {
      const handleTargetMessage = (event: MessageEvent) => {
        if (
          event.source !== opener ||
          !isGitHubCallbackTargetMessage(event.data) ||
          !isAllowedGitHubReturnOrigin(event.origin)
        ) {
          return
        }

        window.removeEventListener("message", handleTargetMessage)
        opener.postMessage(callback, event.origin)
        window.close()
      }

      window.addEventListener("message", handleTargetMessage)
      // Preserve the existing same-origin return path for already-open clients.
      // Cross-origin openers cannot receive this message and use the handshake.
      opener.postMessage(callback, window.location.origin)
      opener.postMessage(createGitHubCallbackReadyMessage(), "*")
      setMessage(t(msg("Returning to Ditto...")))
      return () => {
        window.removeEventListener("message", handleTargetMessage)
      }
    }

    setMessage(t(msg("Returning to Ditto...")))
    const targetURL = resolveOAuthReturnUrl({
      hostedCallbackUrl: window.location.href,
      nativeMobileUrl: createGitHubNativeCallbackURL(window.location.search),
    })
    setReturnURL(targetURL)
    window.location.href = targetURL

    const timer = window.setTimeout(() => {
      setMessage(t(msg("Return to Ditto to finish connecting GitHub.")))
    }, 1000)
    return () => window.clearTimeout(timer)
  })

  return (
    <div class="flex h-screen items-center justify-center p-6">
      <div class="flex flex-col items-center gap-4 text-center">
        <p class="text-muted-foreground">{message()}</p>
        <Show when={returnURL()}>
          {(url) => (
            <a
              class="inline-flex min-h-11 items-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
              href={url()}
            >
              {t(msg("Open Ditto"))}
            </a>
          )}
        </Show>
      </div>
    </div>
  )
}
