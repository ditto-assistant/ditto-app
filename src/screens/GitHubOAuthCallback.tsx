import { onMount } from "solid-js"

/**
 * Handles the GitHub OAuth redirect callback.
 * Extracts the authorization code from the URL and posts it
 * back to the opener window (the popup parent), then closes.
 */
export default function GitHubOAuthCallback() {
  onMount(() => {
    const params = new URLSearchParams(window.location.search)
    const code = params.get("code")
    const error = params.get("error")

    if (window.opener) {
      window.opener.postMessage(
        { type: "github-oauth-callback", code, error },
        window.location.origin
      )
    }

    window.close()
  })

  return (
    <div class="flex items-center justify-center h-screen">
      <p class="text-muted-foreground">Connecting GitHub...</p>
    </div>
  )
}
