import { useNavigate, useSearchParams } from "@solidjs/router"
import { signInWithCustomToken } from "firebase/auth"
import { CheckCircle2, Loader2, XCircle } from "lucide-solid"
import { createSignal, onMount, Show } from "solid-js"
import { toast } from "sonner-solid"
import {
  clearOpenRouterOAuthState,
  exchangeOpenRouterConnect,
  exchangeOpenRouterLogin,
  readOpenRouterOAuthState,
} from "@/api/openRouterAuth"
import { Button } from "@/components/ui/button"
import { auth } from "@/lib/firebase"
import { queryClient } from "@/lib/queryClient"

const OpenRouterConnect = () => {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams<{ code?: string; error?: string }>()
  const [status, setStatus] = createSignal<"loading" | "success" | "error">(
    "loading"
  )
  const [message, setMessage] = createSignal("Connecting OpenRouter...")
  const [nextPath, setNextPath] = createSignal("/settings/usage")

  onMount(() => {
    void completeOpenRouterAuth()
  })

  const completeOpenRouterAuth = async () => {
    const state = readOpenRouterOAuthState()
    const code = searchParams.code?.trim()
    const error = searchParams.error?.trim()
    const fallbackRedirect =
      state?.mode === "login" ? state.redirect || "/" : "/settings/usage"
    setNextPath(fallbackRedirect)

    if (error) {
      clearOpenRouterOAuthState()
      setStatus("error")
      setMessage(`OpenRouter returned an error: ${error}`)
      return
    }
    if (!state || !code) {
      clearOpenRouterOAuthState()
      setStatus("error")
      setMessage("OpenRouter sign-in expired. Please start again.")
      return
    }

    const body = {
      code,
      codeVerifier: state.codeVerifier,
      codeChallengeMethod: state.codeChallengeMethod,
    }

    if (state.mode === "login") {
      const result = await exchangeOpenRouterLogin(body)
      clearOpenRouterOAuthState()
      if (result.err) {
        setStatus("error")
        setMessage(result.err.message)
        return
      }
      await signInWithCustomToken(auth, result.ok.firebaseCustomToken)
      setStatus("success")
      setMessage("OpenRouter connected. Taking you to Ditto...")
      toast.success("Signed in with OpenRouter")
      navigate(fallbackRedirect)
      return
    }

    const result = await exchangeOpenRouterConnect(body)
    clearOpenRouterOAuthState()
    if (result.err) {
      setStatus("error")
      setMessage(result.err.message)
      return
    }
    await queryClient.invalidateQueries({ queryKey: ["keyStorage"] })
    setStatus("success")
    setMessage("OpenRouter is connected.")
    toast.success("OpenRouter connected")
    navigate(fallbackRedirect)
  }

  return (
    <main class="flex min-h-dvh items-center justify-center bg-background px-4">
      <section class="w-full max-w-sm rounded-lg border bg-card p-5 text-center shadow-sm">
        <Show
          when={status() !== "loading"}
          fallback={
            <Loader2 class="mx-auto h-8 w-8 animate-spin text-muted-foreground" />
          }
        >
          <Show
            when={status() === "success"}
            fallback={<XCircle class="mx-auto h-8 w-8 text-destructive" />}
          >
            <CheckCircle2 class="mx-auto h-8 w-8 text-[var(--status-positive)]" />
          </Show>
        </Show>
        <h1 class="mt-4 text-lg font-semibold">OpenRouter</h1>
        <p class="mt-2 text-sm text-muted-foreground">{message()}</p>
        <Show when={status() === "error"}>
          <Button
            type="button"
            class="mt-4 w-full"
            onClick={() => navigate(nextPath())}
          >
            Back to Ditto
          </Button>
        </Show>
      </section>
    </main>
  )
}

export default OpenRouterConnect
