import { useNavigate } from "@solidjs/router"
import { signInWithCustomToken } from "firebase/auth"
import { AlertCircle } from "lucide-solid"
import { Component, createSignal, onMount, Show } from "solid-js"
import { exchangeAuthHandoff } from "@/api/authHandoff"
import { Button } from "@/components/ui/button"
import FullScreenSpinner from "@/components/ui/loading/LoadingSpinner"
import { auth } from "@/lib/firebase"
import { parseAuthHandoffURL } from "@/lib/authHandoff"

const AuthHandoff: Component = () => {
  const navigate = useNavigate()
  const [next, setNext] = createSignal("/")
  const [error, setError] = createSignal("")

  onMount(async () => {
    const params = parseAuthHandoffURL(
      window.location.hash,
      window.location.search
    )
    setNext(params.next)

    if (!params.code) {
      clearAuthHandoffURL()
      setError("Missing sign-in code. Please start the handoff again.")
      return
    }

    try {
      const { customToken } = await exchangeAuthHandoff(params.code)
      await signInWithCustomToken(auth, customToken)
      clearAuthHandoffURL()
      navigate(params.next, { replace: true })
    } catch (handoffError) {
      console.error(
        "[AuthHandoff] Failed to exchange handoff code",
        handoffError
      )
      clearAuthHandoffURL()
      setError("This sign-in link expired. Please start the handoff again.")
    }
  })

  return (
    <main class="min-h-dvh flex items-center justify-center px-6 bg-background text-foreground">
      <Show
        when={error()}
        fallback={
          <div class="flex flex-col items-center gap-4 text-center">
            <FullScreenSpinner />
            <p class="text-sm text-muted-foreground">
              Signing you into Ditto...
            </p>
          </div>
        }
      >
        {(message) => (
          <div class="w-full max-w-sm rounded-lg border border-border bg-card p-6 text-center shadow-sm">
            <div class="mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-full bg-destructive/10 text-destructive">
              <AlertCircle class="h-5 w-5" />
            </div>
            <h1 class="mb-2 text-lg font-semibold">Sign-in link expired</h1>
            <p class="mb-5 text-sm text-muted-foreground">{message()}</p>
            <Button
              as="a"
              href={`/login?next=${encodeURIComponent(next())}`}
              class="w-full"
            >
              Sign in to Ditto
            </Button>
          </div>
        )}
      </Show>
    </main>
  )
}

function clearAuthHandoffURL() {
  window.history.replaceState(null, "", "/auth/handoff")
}

export default AuthHandoff
