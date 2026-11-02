import { Loader2, XCircle } from "lucide-solid"
import { createSignal, Match, onSettled, Switch } from "solid-js"
import { getApps, initializeApp } from "firebase/app"
import {
  getAuth,
  GoogleAuthProvider,
  inMemoryPersistence,
  type OAuthCredential,
  setPersistence,
  signInWithPopup,
} from "firebase/auth"
import { Button } from "@/components/ui/button"
import { firebaseConfig } from "@/firebaseConfig"
import { msg, useT } from "@/i18n"
import {
  hasPendingGoogleRedirect,
  startGoogleRedirect,
  supportsGoogleRedirectHostname,
  takeGoogleRedirectCredential,
} from "@/lib/googleAuthRedirect"

const POPUP_APP_NAME = "ditto-desktop-google-handoff"

type Phase = "working" | "needs-click" | "sent" | "error"

export type DesktopHandoffRequest = {
  port: number
  state: string
  chooseAccount: boolean
}

/** Reads and validates the request the desktop app put in this page's URL. */
export function parseDesktopHandoffRequest(
  search: string
): DesktopHandoffRequest | null {
  const params = new URLSearchParams(search)
  const port = Number(params.get("port"))
  const state = params.get("state") ?? ""
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return null
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(state)) return null
  return {
    port,
    state,
    chooseAccount: params.get("prompt") === "select_account",
  }
}

function googleProvider(chooseAccount: boolean): GoogleAuthProvider {
  const provider = new GoogleAuthProvider()
  if (chooseAccount) provider.setCustomParameters({ prompt: "select_account" })
  return provider
}

/**
 * Hands the Google credential to the desktop app's one-time loopback listener.
 * A top-level form POST keeps the tokens out of the URL and browser history.
 */
function sendToDesktop(
  request: DesktopHandoffRequest,
  credential: OAuthCredential
): void {
  const form = document.createElement("form")
  form.method = "POST"
  form.action = `http://127.0.0.1:${request.port}/callback`
  form.hidden = true
  const fields: Record<string, string | undefined> = {
    state: request.state,
    idToken: credential.idToken,
    accessToken: credential.accessToken,
  }
  for (const [name, value] of Object.entries(fields)) {
    if (!value) continue
    const input = document.createElement("input")
    input.type = "hidden"
    input.name = name
    input.value = value
    form.append(input)
  }
  document.body.append(form)
  form.submit()
}

/**
 * Popup fallback for hosts that cannot run the same-origin redirect helper
 * (local development, the dev channel). It uses its own in-memory Firebase
 * app, so this browser is never left signed in to Ditto.
 */
async function popupCredential(
  chooseAccount: boolean
): Promise<OAuthCredential> {
  const app =
    getApps().find((candidate) => candidate.name === POPUP_APP_NAME) ??
    initializeApp(firebaseConfig, POPUP_APP_NAME)
  const auth = getAuth(app)
  await setPersistence(auth, inMemoryPersistence)
  try {
    const result = await signInWithPopup(auth, googleProvider(chooseAccount))
    const credential = GoogleAuthProvider.credentialFromResult(result)
    if (!credential) {
      throw new Error("Google sign-in returned without an OAuth credential.")
    }
    return credential
  } finally {
    await auth.signOut().catch(() => undefined)
  }
}

/**
 * /connect/desktop-google: opened by the Ditto desktop app in the person's
 * default browser so Google sign-in uses the Google session they already have
 * there. The page never signs this browser in to Ditto; it only passes the
 * Google credential back to the app that opened it.
 */
export default function DesktopGoogleHandoff() {
  const t = useT()
  const [phase, setPhase] = createSignal<Phase>("working")
  const request = parseDesktopHandoffRequest(window.location.search)
  const redirectCapable = supportsGoogleRedirectHostname(
    window.location.hostname
  )

  const fail = (error: unknown) => {
    console.error("Desktop Google sign-in handoff failed", error)
    setPhase("error")
  }

  const finish = (credential: OAuthCredential) => {
    if (!request) return
    setPhase("sent")
    sendToDesktop(request, credential)
  }

  const startWithPopup = async () => {
    if (!request) return
    setPhase("working")
    try {
      finish(await popupCredential(request.chooseAccount))
    } catch (error) {
      fail(error)
    }
  }

  onSettled(() => {
    if (!request) {
      setPhase("error")
      return
    }
    void (async () => {
      try {
        if (hasPendingGoogleRedirect()) {
          const credential = await takeGoogleRedirectCredential()
          if (credential) {
            finish(credential)
            return
          }
        }
        if (redirectCapable) {
          await startGoogleRedirect(googleProvider(request.chooseAccount))
          return
        }
        // A popup needs a click from the person on this page.
        setPhase("needs-click")
      } catch (error) {
        fail(error)
      }
    })()
  })

  return (
    <main class="flex h-screen items-center justify-center p-6">
      <div class="flex w-full max-w-sm flex-col items-center gap-3 text-center">
        <h1 class="text-lg font-semibold">
          {t(msg("Sign in to the Ditto desktop app"))}
        </h1>
        <Switch>
          <Match when={phase() === "working"}>
            <Loader2 class="h-8 w-8 animate-spin text-primary" />
            <p class="text-sm text-muted-foreground">
              {t(msg("Opening Google…"))}
            </p>
          </Match>
          <Match when={phase() === "needs-click"}>
            <Button class="w-full" onClick={() => void startWithPopup()}>
              {t(msg("Continue with Google"))}
            </Button>
          </Match>
          <Match when={phase() === "sent"}>
            <Loader2 class="h-8 w-8 animate-spin text-primary" />
            <p class="text-sm text-muted-foreground">
              {t(msg("Returning you to the Ditto app…"))}
            </p>
          </Match>
          <Match when={phase() === "error"}>
            <XCircle class="h-8 w-8 text-destructive" />
            <p class="text-sm text-muted-foreground">
              {t(
                msg(
                  "Google sign-in couldn't finish. Go back to the Ditto app and choose Continue with Google again."
                )
              )}
            </p>
          </Match>
        </Switch>
      </div>
    </main>
  )
}
