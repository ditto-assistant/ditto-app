import { createSignal, onMount } from "solid-js"
import {
  createGitHubNativeCallbackURL,
  GITHUB_OAUTH_CALLBACK_MESSAGE_TYPE,
} from "@/lib/githubOAuth"

/**
 * Handles the GitHub OAuth redirect callback.
 * Extracts the authorization code from the URL and posts it
 * back to the opener window (the popup parent), then closes.
 */
export default function GitHubOAuthCallback() {
  const [message, setMessage] = createSignal("Connecting GitHub...")

  onMount(() => {
    const params = new URLSearchParams(window.location.search)
    const code = params.get("code")
    const state = params.get("state")
    const error = params.get("error")

    if (window.opener) {
      window.opener.postMessage(
        { type: GITHUB_OAUTH_CALLBACK_MESSAGE_TYPE, code, state, error },
        window.location.origin
      )
      setMessage("Returning to Ditto...")
      window.close()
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
