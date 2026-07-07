import { createSignal, onMount } from "solid-js"
import {
  createSlackNativeCallbackURL,
  SLACK_OAUTH_CALLBACK_MESSAGE_TYPE,
} from "@/lib/slackOAuth"

/**
 * Handles the Slack OAuth redirect callback.
 * Extracts the authorization code from the URL and posts it
 * back to the opener window (the popup parent), then closes.
 */
export default function SlackOAuthCallback() {
  const [message, setMessage] = createSignal("Connecting Slack...")

  onMount(() => {
    const params = new URLSearchParams(window.location.search)
    const code = params.get("code")
    const state = params.get("state")
    const error = params.get("error")

    if (window.opener) {
      window.opener.postMessage(
        { type: SLACK_OAUTH_CALLBACK_MESSAGE_TYPE, code, state, error },
        window.location.origin
      )
      setMessage("Returning to Ditto...")
      window.close()
      return
    }

    setMessage("Returning to Ditto...")
    window.location.href = createSlackNativeCallbackURL(window.location.search)

    window.setTimeout(() => {
      setMessage("Return to Ditto to finish connecting Slack.")
    }, 1000)
  })

  return (
    <div class="flex items-center justify-center h-screen">
      <p class="text-muted-foreground">{message()}</p>
    </div>
  )
}
