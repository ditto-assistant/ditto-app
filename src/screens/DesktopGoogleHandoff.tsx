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
const CONFIRMED_HANDOFF_KEY = "ditto.desktopGoogleHandoff.v1"

type Phase = "confirm" | "working" | "sent" | "error"

export type DesktopHandoffRequest = {
  port: number
  state: string
  pairingCode: string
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
  const pairingCode = params.get("code") ?? ""
  if (!/^\d{6}$/.test(pairingCode)) return null
  return { port, state, pairingCode }
}

function handoffKey(request: DesktopHandoffRequest): string {
  return `${request.port}:${request.state}:${request.pairingCode}`
}

/** Remembers, across the Google redirect, which handoff the person confirmed. */
function rememberConfirmedHandoff(request: DesktopHandoffRequest): void {
  window.sessionStorage.setItem(CONFIRMED_HANDOFF_KEY, handoffKey(request))
}

/**
 * True only when this tab is coming back from a Google redirect that this
 * page started for exactly this request. A redirect left pending by the web
 * Login flow, or a confirmation for a different link, does not count.
 */
export function isReturningForHandoff(request: DesktopHandoffRequest): boolean {
  let confirmed: string | null = null
  try {
    confirmed = window.sessionStorage.getItem(CONFIRMED_HANDOFF_KEY)
    window.sessionStorage.removeItem(CONFIRMED_HANDOFF_KEY)
  } catch {
    return false
  }
  return confirmed === handoffKey(request) && hasPendingGoogleRedirect()
}

/**
 * Always ask Google to show its account chooser: this page acts for an app,
 * so Google must never finish without the person picking the account.
 */
function googleProvider(): GoogleAuthProvider {
  const provider = new GoogleAuthProvider()
  provider.setCustomParameters({ prompt: "select_account" })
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
async function popupCredential(): Promise<OAuthCredential> {
  const app =
    getApps().find((candidate) => candidate.name === POPUP_APP_NAME) ??
    initializeApp(firebaseConfig, POPUP_APP_NAME)
  const auth = getAuth(app)
  await setPersistence(auth, inMemoryPersistence)
  try {
    const result = await signInWithPopup(auth, googleProvider())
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
 *
 * Anyone can link to this page with a port of their choosing, so nothing
 * starts until the person confirms the pairing code their Ditto app shows.
 */
export default function DesktopGoogleHandoff() {
  const t = useT()
  const request = parseDesktopHandoffRequest(window.location.search)
  const returningFromGoogle = request !== null && isReturningForHandoff(request)
  const [phase, setPhase] = createSignal<Phase>(
    !request ? "error" : returningFromGoogle ? "working" : "confirm"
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

  const confirm = async () => {
    if (!request) return
    setPhase("working")
    try {
      if (supportsGoogleRedirectHostname(window.location.hostname)) {
        rememberConfirmedHandoff(request)
        await startGoogleRedirect(googleProvider())
        return
      }
      finish(await popupCredential())
    } catch (error) {
      fail(error)
    }
  }

  onSettled(() => {
    // Only a redirect this page started (after the person confirmed) resumes
    // on its own.
    if (!returningFromGoogle) return
    void (async () => {
      try {
        const credential = await takeGoogleRedirectCredential()
        if (!credential) throw new Error("No Google redirect to finish.")
        finish(credential)
      } catch (error) {
        fail(error)
      }
    })()
  })

  return (
    <main class="flex h-screen items-center justify-center p-6">
      <div class="flex w-full max-w-sm flex-col items-center gap-4 text-center">
        <h1 class="text-lg font-semibold">
          {t(msg("Sign in to the Ditto desktop app"))}
        </h1>
        <Switch>
          <Match when={phase() === "confirm"}>
            <p class="text-sm text-muted-foreground">
              {t(
                msg(
                  "Continue only if the Ditto app on this computer shows this code:"
                )
              )}
            </p>
            <p
              class="font-mono text-3xl font-semibold tracking-[0.3em]"
              aria-label={t(msg("Pairing code {{code}}"), {
                code: request?.pairingCode.split("").join(" ") ?? "",
              })}
            >
              {request?.pairingCode}
            </p>
            <Button class="w-full" onClick={() => void confirm()}>
              {t(msg("Codes match, continue with Google"))}
            </Button>
            <p class="text-xs text-muted-foreground">
              {t(
                msg(
                  "If you didn't just choose Continue with Google in the Ditto app, close this tab."
                )
              )}
            </p>
          </Match>
          <Match when={phase() === "working"}>
            <Loader2 class="h-8 w-8 animate-spin text-primary" />
            <p class="text-sm text-muted-foreground">
              {t(msg("Opening Google…"))}
            </p>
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
