import { createSignal, onSettled } from "solid-js"
import { msg, useT } from "@/i18n"
import {
  createDiscordNativeCallbackURL,
  DISCORD_OAUTH_CALLBACK_MESSAGE_TYPE,
} from "@/lib/discordOAuth"

/**
 * Handles the Discord OAuth redirect callback.
 * Extracts the authorization code from the URL and posts it
 * back to the opener window (the popup parent), then closes.
 */
export default function DiscordOAuthCallback() {
  const t = useT()
  const [message, setMessage] = createSignal(t(msg("Connecting Discord...")))

  onSettled(() => {
    const params = new URLSearchParams(window.location.search)
    const code = params.get("code")
    const state = params.get("state")
    const error = params.get("error")

    if (window.opener) {
      window.opener.postMessage(
        { type: DISCORD_OAUTH_CALLBACK_MESSAGE_TYPE, code, state, error },
        window.location.origin
      )
      setMessage(t(msg("Returning to Ditto...")))
      window.close()
      return
    }

    setMessage(t(msg("Returning to Ditto...")))
    window.location.href = createDiscordNativeCallbackURL(
      window.location.search
    )

    window.setTimeout(() => {
      setMessage(t(msg("Return to Ditto to finish connecting Discord.")))
    }, 1000)
  })

  return (
    <div class="flex items-center justify-center h-screen">
      <p class="text-muted-foreground">{message()}</p>
    </div>
  )
}
