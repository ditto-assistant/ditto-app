import { onMount } from "solid-js"

/**
 * Handles the Google OAuth redirect callback.
 * Extracts the authorization code from the URL and posts it
 * back to the opener window (the popup parent), then closes.
 */
export default function GoogleOAuthCallback() {
  onMount(() => {
    const params = new URLSearchParams(window.location.search)
    const code = params.get("code")
    const error = params.get("error")
    // Echo back Google's `state` so the opener can forward it to the backend,
    // which now requires + verifies it (CSRF protection on the connect flow).
    const state = params.get("state")

    if (window.opener) {
      window.opener.postMessage(
        { type: "google-oauth-callback", code, error, state },
        window.location.origin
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
