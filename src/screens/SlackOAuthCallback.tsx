import { createSignal, onSettled, Show } from "solid-js"
import { msg, useT } from "@/i18n"
import { resolveOAuthReturnUrl } from "@/lib/desktopOAuthReturn"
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
  const t = useT()
  const [message, setMessage] = createSignal(t(msg("Connecting Slack...")))
  const [nativeReturnURL, setNativeReturnURL] = createSignal("")

  onSettled(() => {
    const params = new URLSearchParams(window.location.search)
    const code = params.get("code")
    const state = params.get("state")
    const error = params.get("error")

    if (window.opener) {
      window.opener.postMessage(
        { type: SLACK_OAUTH_CALLBACK_MESSAGE_TYPE, code, state, error },
        window.location.origin
      )
      setMessage(t(msg("Returning to Ditto...")))
      window.close()
      return
    }

    setMessage(t(msg("Returning to Ditto...")))
    const returnURL = resolveOAuthReturnUrl({
      hostedCallbackUrl: window.location.href,
      nativeMobileUrl: createSlackNativeCallbackURL(window.location.search),
    })
    setNativeReturnURL(returnURL)
    window.location.assign(returnURL)

    window.setTimeout(() => {
      setMessage(t(msg("Return to Ditto to finish connecting Slack.")))
    }, 1000)
  })

  return (
    <div class="flex h-screen items-center justify-center p-6">
      <div class="flex flex-col items-center gap-4 text-center">
        <p class="text-muted-foreground">{message()}</p>
        <Show when={nativeReturnURL()}>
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
