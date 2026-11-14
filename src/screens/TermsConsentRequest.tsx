import { useNavigate, useSearchParams } from "@solidjs/router"
import { CheckCircle, Loader2, ShieldCheck, XCircle } from "lucide-solid"
import { createSignal, Match, onSettled, Show, Switch } from "solid-js"
import {
  completeTermsConsentRequest,
  getTermsConsentRequest,
  type TermsConsentRequest as Request,
  termsConsentErrorCode,
} from "@/api/termsConsent"
import { ActingAccountChooser } from "@/components/ActingAccountChooser"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { msg, T, useT, Var } from "@/i18n"

type PageState =
  | "loading"
  | "done"
  | "otherAccount"
  | "expired"
  | "invalid"
  | "error"

/**
 * /mcp/consent?code=XXXX-XXXX (DITTO-2772): the link `heyditto consent` and
 * the request_consent MCP tool hand an account's owner. By the time this
 * renders, ConsentGate has signed the person in and taken them through the
 * Terms of Service and AI processing step, so all that is left is to tell the
 * waiting agent: complete the request, as this account. A link made for
 * another account says so and offers to switch.
 */
export default function TermsConsentRequest() {
  const t = useT()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams<{ code?: string }>()
  const code = () =>
    (Array.isArray(searchParams.code)
      ? searchParams.code[0]
      : (searchParams.code ?? "")
    ).trim()

  const [state, setState] = createSignal<PageState>("loading")
  const [request, setRequest] = createSignal<Request | null>(null)
  // An account switch in flight. The chooser stays mounted throughout, so a
  // switch that fails leaves its own error and retry controls on screen.
  const [switching, setSwitching] = createSignal(false)

  const settle = (err: unknown) => {
    switch (termsConsentErrorCode(err)) {
      case "consent_request_not_found":
        setState("invalid")
        return
      case "consent_request_expired":
        setState("expired")
        return
      case "consent_request_other_account":
        setState("otherAccount")
        return
    }
    setState("error")
  }

  const run = async () => {
    const current = code()
    if (!current) {
      setState("invalid")
      return
    }
    setState("loading")
    const read = await getTermsConsentRequest(current)
    if (read.err) {
      settle(read.err)
      return
    }
    setRequest(read.ok)
    if (!read.ok.forThisAccount) {
      setState("otherAccount")
      return
    }
    if (read.ok.status === "expired") {
      setState("expired")
      return
    }
    if (read.ok.status === "completed") {
      setState("done")
      return
    }
    const done = await completeTermsConsentRequest(current)
    if (done.err) {
      settle(done.err)
      return
    }
    setRequest(done.ok)
    setState("done")
  }

  onSettled(() => {
    void run()
  })

  const asker = () => {
    const r = request()
    if (r?.clientKind === "heyditto-cli" && r.cliVersion) {
      return `heyditto ${r.cliVersion}`
    }
    return "heyditto"
  }

  return (
    <main class="flex items-center justify-center min-h-[80vh] px-4 bg-background">
      <Card class="w-full max-w-md" data-testid="terms-consent-request">
        <CardHeader class="text-center">
          <div class="flex justify-center mb-4">
            <div class="h-16 w-16 rounded-full bg-primary/10 flex items-center justify-center">
              <ShieldCheck class="h-8 w-8 text-primary" />
            </div>
          </div>
          <CardTitle class="text-2xl">
            <T>Accept for your agent</T>
          </CardTitle>
          <Show when={code()}>
            <p class="text-sm text-muted-foreground mt-2">
              <T>Code</T>: <code class="font-mono">{code()}</code>
            </p>
          </Show>
        </CardHeader>
        <CardContent class="space-y-4">
          <Switch>
            <Match when={state() === "loading"}>
              <div class="flex justify-center py-6" role="status">
                <Loader2 class="h-8 w-8 animate-spin text-muted-foreground" />
                <span class="sr-only">
                  <T>Loading</T>
                </span>
              </div>
            </Match>
            <Match when={state() === "done"}>
              <div class="text-center space-y-3 py-2" role="status">
                <div class="flex justify-center">
                  <CheckCircle class="h-14 w-14 text-green-500" />
                </div>
                <h2 class="text-lg font-semibold">
                  <T>You're all set</T>
                </h2>
                <p class="text-sm text-muted-foreground">
                  <Show
                    when={request()?.fromAgent}
                    fallback={
                      <T>
                        Your account has accepted. You can close this page and
                        go back to <Var>{asker()}</Var>.
                      </T>
                    }
                  >
                    <T>
                      Your account has accepted. Your agent can continue; you
                      can close this page.
                    </T>
                  </Show>
                </p>
                <Button
                  class="w-full"
                  variant="outline"
                  onClick={() => navigate("/")}
                >
                  <T>Go to Ditto</T>
                </Button>
              </div>
            </Match>
            <Match when={state() === "otherAccount"}>
              <div class="space-y-3" role="alert">
                <p class="text-sm">
                  <T>
                    This link was made for a different Ditto account. For an
                    agent, that is the person who claimed it. Switch to that
                    account to continue.
                  </T>
                </p>
                <ActingAccountChooser
                  id="terms-consent"
                  heading={<T>Signed in as</T>}
                  onPendingChange={setSwitching}
                  onSwitched={() => void run()}
                />
                <Button
                  class="w-full"
                  variant="outline"
                  onClick={() => void run()}
                  disabled={switching()}
                >
                  <T>Try again</T>
                </Button>
              </div>
            </Match>
            <Match when={state() === "expired" || state() === "invalid"}>
              <div class="text-center space-y-3 py-2" role="alert">
                <div class="flex justify-center">
                  <XCircle class="h-14 w-14 text-destructive" />
                </div>
                <p class="text-sm text-muted-foreground">
                  <Show
                    when={state() === "expired"}
                    fallback={t(
                      msg(
                        "This link isn't valid. Ask for a new one: run 'heyditto consent' again."
                      )
                    )}
                  >
                    {t(
                      msg(
                        "This link has expired. Ask for a new one: run 'heyditto consent' again."
                      )
                    )}
                  </Show>
                </p>
              </div>
            </Match>
            <Match when={state() === "error"}>
              <div class="text-center space-y-3 py-2" role="alert">
                <p class="text-sm text-muted-foreground">
                  <T>Ditto couldn't finish this just now.</T>
                </p>
                <Button class="w-full" onClick={() => void run()}>
                  <T>Try again</T>
                </Button>
              </div>
            </Match>
          </Switch>
        </CardContent>
      </Card>
    </main>
  )
}
