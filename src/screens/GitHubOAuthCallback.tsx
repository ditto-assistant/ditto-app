import { createSignal, onCleanup, onMount } from "solid-js"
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
  const [message, setMessage] = createSignal("Connecting GitHub...")

  onMount(() => {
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
      onCleanup(() => {
        window.removeEventListener("message", handleTargetMessage)
      })
      // Preserve the existing same-origin return path for already-open clients.
      // Cross-origin openers cannot receive this message and use the handshake.
      opener.postMessage(callback, window.location.origin)
      opener.postMessage(createGitHubCallbackReadyMessage(), "*")
      setMessage("Returning to Ditto...")
      return
    }

    setMessage("Returning to Ditto...")
    window.location.href = createGitHubNativeCallbackURL(window.location.search)

    window.setTimeout(() => {
      setMessage("Return to Ditto to finish connecting GitHub.")
    }, 1000)
  })

  return (
    <div class="flex items-center justify-center h-screen">
      <p class="text-muted-foreground">{message()}</p>
    </div>
  )
}
