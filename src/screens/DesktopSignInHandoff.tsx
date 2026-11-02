import { Loader2, XCircle } from "lucide-solid"
import { createSignal, Match, Show, Switch } from "solid-js"
import { getApps, initializeApp } from "firebase/app"
import {
  type AuthProvider,
  browserPopupRedirectResolver,
  getAuth,
  GithubAuthProvider,
  GoogleAuthProvider,
  initializeAuth,
  inMemoryPersistence,
  type OAuthCredential,
  OAuthProvider,
  signInWithPopup,
  TwitterAuthProvider,
  type UserCredential,
} from "firebase/auth"
import { Button } from "@/components/ui/button"
import { firebaseConfig } from "@/firebaseConfig"
import { msg, useT } from "@/i18n"

const POPUP_APP_NAME = "ditto-desktop-sign-in-handoff"

type Phase = "confirm" | "working" | "sent" | "error" | "account-exists"

export type DesktopSignInProvider = "google" | "apple" | "github" | "twitter"

export type DesktopHandoffRequest = {
  provider: DesktopSignInProvider
  port: number
  state: string
  pairingCode: string
}

type ProviderSetup = {
  label: string
  create(): AuthProvider
  credentialFromResult(result: UserCredential): OAuthCredential | null
}

const PROVIDERS: Record<DesktopSignInProvider, ProviderSetup> = {
  google: {
    label: "Google",
    // This page acts for an app, so the provider must never finish without
    // the person picking the account.
    create: () => {
      const provider = new GoogleAuthProvider()
      provider.setCustomParameters({ prompt: "select_account" })
      return provider
    },
    credentialFromResult: (result) =>
      GoogleAuthProvider.credentialFromResult(result),
  },
  apple: {
    label: "Apple",
    create: () => {
      const provider = new OAuthProvider("apple.com")
      provider.addScope("email")
      provider.addScope("name")
      return provider
    },
    credentialFromResult: (result) =>
      OAuthProvider.credentialFromResult(result),
  },
  github: {
    label: "GitHub",
    create: () => {
      const provider = new GithubAuthProvider()
      provider.setCustomParameters({ prompt: "select_account" })
      return provider
    },
    credentialFromResult: (result) =>
      GithubAuthProvider.credentialFromResult(result),
  },
  twitter: {
    label: "X.com",
    create: () => new TwitterAuthProvider(),
    credentialFromResult: (result) =>
      TwitterAuthProvider.credentialFromResult(result),
  },
}

function isProvider(value: string): value is DesktopSignInProvider {
  return Object.hasOwn(PROVIDERS, value)
}

/** Reads and validates the request the desktop app put in this page's URL. */
export function parseDesktopHandoffRequest(
  search: string
): DesktopHandoffRequest | null {
  const params = new URLSearchParams(search)
  // Desktop 3.5.3 opens /connect/desktop-google without a provider.
  const provider = params.get("provider") ?? "google"
  if (!isProvider(provider)) return null
  const port = Number(params.get("port"))
  const state = params.get("state") ?? ""
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return null
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(state)) return null
  const pairingCode = params.get("code") ?? ""
  if (!/^\d{6}$/.test(pairingCode)) return null
  return { provider, port, state, pairingCode }
}

/**
 * Hands the credential to the desktop app's one-time loopback listener. A
 * top-level form POST keeps the tokens out of the URL and browser history.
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
    credential: JSON.stringify(credential.toJSON()),
    // Desktop 3.5.3 reads these two fields for Google.
    idToken: request.provider === "google" ? credential.idToken : undefined,
    accessToken:
      request.provider === "google" ? credential.accessToken : undefined,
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
 * Signs in with a popup through its own in-memory Firebase app, so this
 * browser is never left signed in to Ditto. The popup uses the configured
 * firebaseapp.com auth domain, which no Ditto service worker controls.
 */
async function popupCredential(
  provider: DesktopSignInProvider
): Promise<OAuthCredential> {
  // Everything before signInWithPopup stays synchronous: Safari only lets a
  // click open a popup if nothing was awaited first.
  const existing = getApps().find((app) => app.name === POPUP_APP_NAME)
  const auth = existing
    ? getAuth(existing)
    : initializeAuth(initializeApp(firebaseConfig, POPUP_APP_NAME), {
        persistence: inMemoryPersistence,
        popupRedirectResolver: browserPopupRedirectResolver,
      })
  const setup = PROVIDERS[provider]
  try {
    const result = await signInWithPopup(auth, setup.create())
    const credential = setup.credentialFromResult(result)
    if (!credential) {
      throw new Error("Sign-in returned without an OAuth credential.")
    }
    return credential
  } finally {
    await auth.signOut().catch(() => undefined)
  }
}

function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error
    ? String((error as { code: unknown }).code)
    : undefined
}

/**
 * /oauth/desktop-sign-in (and the older /connect/desktop-google): opened by
 * the Ditto desktop app in the person's default browser so sign-in uses the
 * provider session they already have there. The page never signs this browser
 * in to Ditto; it only passes the credential back to the app that opened it.
 *
 * Anyone can link to this page with a port of their choosing, so nothing
 * starts until the person confirms the pairing code their Ditto app shows.
 */
export default function DesktopSignInHandoff() {
  const t = useT()
  const request = parseDesktopHandoffRequest(window.location.search)
  const [phase, setPhase] = createSignal<Phase>(request ? "confirm" : "error")
  const label = () => (request ? PROVIDERS[request.provider].label : "")

  const confirm = async () => {
    if (!request) return
    setPhase("working")
    try {
      const credential = await popupCredential(request.provider)
      setPhase("sent")
      sendToDesktop(request, credential)
    } catch (error) {
      const code = errorCode(error)
      console.info("[desktop-sign-in] sign-in did not finish", code ?? error)
      if (
        code === "auth/popup-closed-by-user" ||
        code === "auth/cancelled-popup-request"
      ) {
        setPhase("confirm")
        return
      }
      console.error("Desktop sign-in handoff failed", error)
      setPhase(
        code === "auth/account-exists-with-different-credential"
          ? "account-exists"
          : "error"
      )
    }
  }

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
            <Show when={request}>
              {(current) => (
                <p
                  class="font-mono text-3xl font-semibold tracking-[0.3em]"
                  aria-label={t(msg("Pairing code {{code}}"), {
                    code: current().pairingCode.split("").join(" "),
                  })}
                >
                  {current().pairingCode}
                </p>
              )}
            </Show>
            <Button class="w-full" onClick={() => void confirm()}>
              {t(msg("Codes match, continue with {{provider}}"), {
                provider: label(),
              })}
            </Button>
            <p class="text-xs text-muted-foreground">
              {t(
                msg(
                  "If you didn't just choose to sign in in the Ditto app, close this tab."
                )
              )}
            </p>
          </Match>
          <Match when={phase() === "working"}>
            <Loader2 class="h-8 w-8 animate-spin text-primary" />
            <p class="text-sm text-muted-foreground">
              {t(msg("Opening {{provider}}…"), { provider: label() })}
            </p>
          </Match>
          <Match when={phase() === "sent"}>
            <Loader2 class="h-8 w-8 animate-spin text-primary" />
            <p class="text-sm text-muted-foreground">
              {t(msg("Returning you to the Ditto app…"))}
            </p>
          </Match>
          <Match when={phase() === "account-exists"}>
            <XCircle class="h-8 w-8 text-destructive" />
            <p class="text-sm text-muted-foreground">
              {t(
                msg(
                  "An account with this email already exists. In the Ditto app, sign in with the method you used before."
                )
              )}
            </p>
          </Match>
          <Match when={phase() === "error"}>
            <XCircle class="h-8 w-8 text-destructive" />
            <p class="text-sm text-muted-foreground">
              {t(
                msg(
                  "Sign-in couldn't finish. Go back to the Ditto app and try again."
                )
              )}
            </p>
          </Match>
        </Switch>
      </div>
    </main>
  )
}
