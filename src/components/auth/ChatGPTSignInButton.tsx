import { createEffect, createSignal, Show } from "solid-js"
import { getAPIBaseURL } from "@/lib/apiBase"
import { Button } from "@/components/ui/button"

type ChatGPTAuthStatus = {
  enabled: boolean
  planInferenceEnabled: boolean
  clientId?: string
}

function ChatGPTMark() {
  return (
    <svg
      viewBox="0 0 24 24"
      class="h-4 w-4 shrink-0"
      aria-hidden="true"
      fill="currentColor"
    >
      <path d="M22.28 9.82a5.98 5.98 0 0 0-.52-4.91 6.05 6.05 0 0 0-6.51-2.9A6.07 6.07 0 0 0 4.98 4.18a5.98 5.98 0 0 0-4 2.9 6.05 6.05 0 0 0 .74 7.1 5.98 5.98 0 0 0 .51 4.91 6.05 6.05 0 0 0 6.51 2.9A5.98 5.98 0 0 0 13.26 24a6.06 6.06 0 0 0 5.77-4.21 5.99 5.99 0 0 0 4-2.9 6.06 6.06 0 0 0-.75-7.07ZM13.26 22.43a4.48 4.48 0 0 1-2.88-1.04l.14-.08 4.78-2.76a.8.8 0 0 0 .39-.68v-6.74l2.02 1.17a.07.07 0 0 1 .04.05v5.58a4.5 4.5 0 0 1-4.49 4.5Zm-9.66-4.13a4.47 4.47 0 0 1-.53-3.01l.14.09 4.78 2.75a.77.77 0 0 0 .78 0l5.84-3.37v2.33a.08.08 0 0 1-.03.06L9.74 20a4.5 4.5 0 0 1-6.14-1.7ZM2.34 7.9a4.49 4.49 0 0 1 2.37-1.97V11.6a.77.77 0 0 0 .39.68l5.81 3.35-2.02 1.17a.08.08 0 0 1-.07 0l-4.83-2.79A4.5 4.5 0 0 1 2.34 7.9Zm16.6 3.86-5.84-3.37 2.02-1.16a.08.08 0 0 1 .07 0l4.83 2.79a4.49 4.49 0 0 1-.68 8.1v-5.68a.79.79 0 0 0-.4-.68Zm2.01-3.02-.14-.09-4.77-2.78a.78.78 0 0 0-.79 0L9.41 9.23V6.9a.07.07 0 0 1 .03-.06l4.83-2.79a4.5 4.5 0 0 1 6.68 4.66ZM8.31 12.86l-2.02-1.16a.08.08 0 0 1-.04-.06V6.07a4.5 4.5 0 0 1 7.38-3.45l-.14.08L8.7 5.46a.8.8 0 0 0-.39.68v6.72Zm1.1-2.37 2.6-1.5 2.6 1.5v3l-2.6 1.5-2.6-1.5v-3Z" />
    </svg>
  )
}

/**
 * "Continue with ChatGPT" button following OpenAI Sign in with ChatGPT
 * branding rules (comparable prominence, approved mark, data-oai-siwc-button).
 * Only renders when the backend `sign_in_with_chatgpt` flag is enabled.
 */
export function ChatGPTSignInButton(props: {
  disabled?: boolean
  apiBaseUrl?: string
}) {
  const [status, setStatus] = createSignal<ChatGPTAuthStatus | null>(null)
  const [pending, setPending] = createSignal(false)
  const [error, setError] = createSignal("")

  let fetched = false
  createEffect(
    () => props.apiBaseUrl ?? getAPIBaseURL(),
    (base) => {
      if (fetched) return
      fetched = true
      void fetch(`${base}/api/v5/auth/chatgpt/status`, {
        credentials: "include",
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data: ChatGPTAuthStatus | null) => {
          if (data && data.enabled) {
            setStatus(data)
          }
        })
        .catch(() => undefined)
    }
  )

  const handleClick = async () => {
    if (pending() || props.disabled) return
    setPending(true)
    setError("")
    try {
      const base = props.apiBaseUrl ?? getAPIBaseURL()
      const redirectUri = `${window.location.origin}/auth/openai/callback`
      const res = await fetch(`${base}/api/v5/auth/chatgpt/start`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          redirectUri,
          surface: "web",
        }),
      })
      if (!res.ok) {
        setError("Could not start Sign in with ChatGPT. Please try again.")
        return
      }
      const payload = (await res.json()) as { authorizationUrl?: string }
      if (!payload.authorizationUrl) {
        setError("Could not start Sign in with ChatGPT. Please try again.")
        return
      }
      window.location.assign(payload.authorizationUrl)
    } catch {
      setError("Could not start Sign in with ChatGPT. Please try again.")
    } finally {
      setPending(false)
    }
  }

  return (
    <Show when={status()?.enabled}>
      <div class="flex w-full flex-col gap-1.5">
        <Button
          type="button"
          variant="outline"
          class="w-full justify-center gap-2"
          disabled={props.disabled || pending()}
          data-oai-siwc-button=""
          data-oai-siwc-button-client={status()?.clientId ?? undefined}
          data-testid="sign-in-chatgpt"
          onClick={() => void handleClick()}
        >
          <ChatGPTMark />
          <span>Continue with ChatGPT</span>
        </Button>
        <Show when={error()}>
          <p class="text-center text-xs text-destructive" role="alert">
            {error()}
          </p>
        </Show>
      </div>
    </Show>
  )
}
