import { onMount } from "solid-js"

/**
 * Handles the Google OAuth redirect callback.
 * Extracts the authorization code from the URL and posts it
 * back to the opener window (the popup parent), then closes.
 *
 * Uses "*" as the target origin because the opener may be on a
 * different origin (e.g. a Firebase preview URL) while this
 * callback page loads on the canonical registered redirect URI.
 * This is safe because the message payload only contains the
 * auth code (which is single-use and short-lived).
 */
export default function GoogleOAuthCallback() {
  onMount(() => {
    const params = new URLSearchParams(window.location.search)
    const code = params.get("code")
    const error = params.get("error")

    if (window.opener) {
      window.opener.postMessage(
        { type: "google-oauth-callback", code, error },
        "*"
      )
    }

    window.close()
  })

  return (
    <div class="flex items-center justify-center h-screen">
      <p class="text-muted-foreground">Connecting Google account...</p>
    </div>
  )
}
