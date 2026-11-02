import { useNavigate, useSearchParams } from "@solidjs/router"
import { CheckCircle, Loader2, ShieldX, Terminal, XCircle } from "lucide-solid"
import { createMemo, createSignal, Match, Show, Switch } from "solid-js"
import { ActingAccountChooser } from "@/components/ActingAccountChooser"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT } from "@/i18n"
import { isOmniauraAdmin } from "@/lib/authAccess"

type AuthorizeState = "idle" | "sending" | "success" | "error"

// Bridge page for the `jobctl -remote` loopback auth flow. A local CLI starts an
// HTTP listener on 127.0.0.1:<port> with a random <state> nonce, then opens this
// page. After the operator confirms, we hand the operator's Firebase ID token to
// that loopback listener so the CLI can call the v5 admin agent endpoints
// (RequireOmniauraAdmin) without needing a Postgres connection.
//
// Security:
//   - Gated to verified @omniaura.ai admins (isOmniauraAdmin). Non-admins never
//     get a button — the backend would 403 anyway, but we fail loud and early.
//   - The token is POSTed ONLY to http://127.0.0.1:<port> (loopback). Chrome
//     treats loopback as a trustworthy origin, so https→http is not blocked.
//   - <state> is echoed back so the CLI can reject any callback it didn't start.
//   - Wrapped in <AuthenticatedRoute>, so an unauthenticated visitor is bounced
//     to /login first.
export default function CLIAuth() {
  const t = useT()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { user, getToken } = useAuth()

  const [authorizeState, setAuthorizeState] =
    createSignal<AuthorizeState>("idle")
  const [errorMessage, setErrorMessage] = createSignal("")

  const port = createMemo(() => {
    const raw = searchParams.port
    const value = typeof raw === "string" ? Number.parseInt(raw, 10) : NaN
    // Only allow unprivileged loopback ports; jobctl binds an ephemeral one.
    if (!Number.isInteger(value) || value < 1024 || value > 65535) return null
    return value
  })

  const state = createMemo(() => {
    const raw = searchParams.state
    return typeof raw === "string" && raw.length > 0 ? raw : null
  })

  const isAdmin = createMemo(() => isOmniauraAdmin(user()))
  const paramsValid = createMemo(() => port() !== null && state() !== null)

  const handleAuthorize = async () => {
    const p = port()
    const s = state()
    if (p === null || s === null) return

    setAuthorizeState("sending")
    setErrorMessage("")

    try {
      const token = await getToken()
      if (!token) throw new Error("Could not obtain a Firebase ID token")

      const res = await fetch(`http://127.0.0.1:${p}/callback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, state: s }),
      })
      if (!res.ok) {
        throw new Error(`Local CLI rejected the token (HTTP ${res.status})`)
      }
      setAuthorizeState("success")
    } catch (err) {
      setAuthorizeState("error")
      setErrorMessage(
        err instanceof Error
          ? err.message
          : t(msg("Failed to deliver the token to the local CLI"))
      )
    }
  }

  return (
    <div class="flex items-center justify-center min-h-[80vh] px-4">
      <Card class="w-full max-w-md">
        <CardHeader class="text-center">
          <div class="flex justify-center mb-4">
            <div class="h-16 w-16 rounded-full bg-primary/10 flex items-center justify-center">
              <Terminal class="h-8 w-8 text-primary" />
            </div>
          </div>
          <CardTitle class="text-2xl">
            <T>Authorize CLI Access</T>
          </CardTitle>
          <p class="text-sm text-muted-foreground mt-2">
            <T>
              A command-line tool on this machine is requesting admin access
              using your Ditto identity.
            </T>
          </p>
        </CardHeader>
        <CardContent>
          {/* Only an Omniaura admin can authorize; a browser signed in to a
              personal account first needs to switch to (or add) that one. */}
          <Show when={paramsValid() && authorizeState() !== "success"}>
            <ActingAccountChooser
              id="cli-auth"
              class="mb-6"
              heading={<T>Signed in as</T>}
              disabled={authorizeState() === "sending"}
              onBeforeSwitch={() => {
                setErrorMessage("")
                setAuthorizeState("idle")
              }}
            />
          </Show>
          <Switch>
            {/* Invalid / missing params */}
            <Match when={!paramsValid()}>
              <div class="text-center space-y-4 py-4">
                <div class="flex justify-center">
                  <XCircle class="h-16 w-16 text-destructive" />
                </div>
                <div>
                  <h3 class="text-lg font-semibold">
                    <T>Invalid Request</T>
                  </h3>
                  <p class="text-sm text-muted-foreground mt-1">
                    <T>
                      This page was opened without a valid local port and state.
                      Re-run the CLI command to start over.
                    </T>
                  </p>
                </div>
              </div>
            </Match>

            {/* Not an OmniAura admin */}
            <Match when={paramsValid() && !isAdmin()}>
              <div class="text-center space-y-4 py-4">
                <div class="flex justify-center">
                  <ShieldX class="h-16 w-16 text-destructive" />
                </div>
                <div>
                  <h3 class="text-lg font-semibold">
                    <T>Admin Access Required</T>
                  </h3>
                  <p class="text-sm text-muted-foreground mt-1">
                    <T>
                      This tool is restricted to verified OmniAura
                      administrators.
                    </T>
                    {user()?.email
                      ? ` ${t(msg("Signed in as {{email}}."), { email: user()!.email! })}`
                      : ""}
                  </p>
                </div>
                <Button
                  variant="outline"
                  onClick={() => navigate("/")}
                  class="w-full"
                >
                  <T>Go to Ditto</T>
                </Button>
              </div>
            </Match>

            {/* Success */}
            <Match when={authorizeState() === "success"}>
              <div class="text-center space-y-4 py-4">
                <div class="flex justify-center">
                  <CheckCircle class="h-16 w-16 text-green-500" />
                </div>
                <div>
                  <h3 class="text-lg font-semibold">
                    <T>CLI Authorized</T>
                  </h3>
                  <p class="text-sm text-muted-foreground mt-1">
                    <T>
                      The command-line tool now has your token. You can close
                      this page and return to your terminal.
                    </T>
                  </p>
                </div>
              </div>
            </Match>

            {/* Error */}
            <Match when={authorizeState() === "error"}>
              <div class="text-center space-y-4 py-4">
                <div class="flex justify-center">
                  <XCircle class="h-16 w-16 text-destructive" />
                </div>
                <div>
                  <h3 class="text-lg font-semibold">
                    <T>Authorization Failed</T>
                  </h3>
                  <p class="text-sm text-muted-foreground mt-1">
                    {errorMessage() ||
                      t(
                        msg(
                          "Could not reach the local CLI. It may have timed out."
                        )
                      )}
                  </p>
                </div>
                <Button
                  onClick={() => setAuthorizeState("idle")}
                  class="w-full"
                >
                  <T>Try Again</T>
                </Button>
              </div>
            </Match>

            {/* Confirm (idle / sending) */}
            <Match
              when={
                authorizeState() === "idle" || authorizeState() === "sending"
              }
            >
              <div class="space-y-6 py-2">
                <div class="rounded-md bg-muted/50 px-4 py-3 text-sm">
                  <p class="text-muted-foreground">
                    <T>Signed in as</T>
                  </p>
                  <p class="font-medium break-all">{user()?.email}</p>
                  <p class="text-muted-foreground mt-3">
                    <T>Delivering token to</T>
                  </p>
                  <p class="font-mono">127.0.0.1:{port()}</p>
                </div>
                <p class="text-xs text-muted-foreground text-center">
                  <T>
                    Only authorize if you just started a Ditto CLI command in
                    your terminal.
                  </T>
                </p>
                <Button
                  onClick={handleAuthorize}
                  class="w-full"
                  disabled={authorizeState() === "sending"}
                >
                  <Show
                    when={authorizeState() === "sending"}
                    fallback={<T>Authorize CLI</T>}
                  >
                    <Loader2 class="h-4 w-4 mr-2 animate-spin" />
                    <T>Authorizing...</T>
                  </Show>
                </Button>
              </div>
            </Match>
          </Switch>
        </CardContent>
      </Card>
    </div>
  )
}
