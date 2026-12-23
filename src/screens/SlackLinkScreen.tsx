import { useNavigate, useSearchParams } from "@solidjs/router"
import { CheckCircle2, Loader2, Slack, XCircle } from "lucide-solid"
import { createEffect, createSignal, Match, Show, Switch } from "solid-js"
import {
  consumeIdentityLink,
  type IdentityLinkContext,
  peekIdentityLink,
} from "@/api/slack"
import { ActingAccountChooser } from "@/components/ActingAccountChooser"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT } from "@/i18n"

type LinkState = "idle" | "linking" | "success" | "error"

// SlackLinkScreen is the landing page for a Slack identity-link URL
// (/connect/slack-link?token=…). Slack hands the user this link so the
// signed-in Ditto account can be tied to their external Slack identity. The
// route is wrapped in AuthenticatedRoute, so a signed-out visitor is bounced to
// login (preserving this URL) and returns here to finish linking.
//
// Before the user approves, the screen peeks the token to display the exact
// workspace and Slack user ID that will be bound to this Ditto account and
// refuses linking when the signed-in account does not belong to that workspace
// (P1-1 / DITTO-3914).
export default function SlackLinkScreen() {
  const t = useT()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const { user, isLoading } = useAuth()

  const token = () => {
    const t = searchParams.token
    return Array.isArray(t) ? (t[0] ?? "") : (t ?? "")
  }

  const [state, setState] = createSignal<LinkState>("idle")
  const [errMsg, setErrMsg] = createSignal("")
  const [accountChangePending, setAccountChangePending] = createSignal(false)
  const [peekInfo, setPeekInfo] = createSignal<IdentityLinkContext | null>(null)
  const [peekLoading, setPeekLoading] = createSignal(false)
  const [peekErr, setPeekErr] = createSignal("")

  createEffect(
    () =>
      [
        token(),
        user()?.uid ?? "",
        isLoading(),
        accountChangePending(),
      ] as const,
    ([rawToken, uid, authLoading, switching]) => {
      if (!rawToken || !uid || authLoading || switching) return
      let cancelled = false
      setPeekLoading(true)
      setPeekErr("")
      void peekIdentityLink(rawToken)
        .then((info) => {
          if (!cancelled) setPeekInfo(info)
        })
        .catch((err) => {
          if (!cancelled) {
            setPeekInfo(null)
            setPeekErr(
              err instanceof Error
                ? err.message
                : t(msg("This link is invalid, expired, or already used."))
            )
          }
        })
        .finally(() => {
          if (!cancelled) setPeekLoading(false)
        })
      return () => {
        cancelled = true
      }
    }
  )

  const canLink = () =>
    state() === "idle" &&
    !isLoading() &&
    !!user()?.uid &&
    !accountChangePending() &&
    !peekLoading() &&
    !peekErr() &&
    (peekInfo()?.authorized ?? false)

  const link = async () => {
    if (!canLink()) return
    setErrMsg("")
    setState("linking")
    try {
      await consumeIdentityLink(token())
      setState("success")
    } catch (err) {
      setErrMsg(
        err instanceof Error
          ? err.message
          : t(msg("This link is invalid, expired, or already used."))
      )
      setState("error")
    }
  }

  return (
    <div class="flex min-h-screen items-center justify-center p-4">
      <Card class="w-full max-w-md">
        <CardHeader>
          <CardTitle class="flex items-center gap-2">
            <Slack class="h-5 w-5" />
            <T>Link your Slack account</T>
          </CardTitle>
        </CardHeader>
        <CardContent class="space-y-4">
          <Switch>
            <Match when={!token()}>
              <div class="flex flex-col items-center gap-3 py-4 text-center">
                <XCircle class="h-10 w-10 text-destructive" />
                <p class="text-sm text-muted-foreground">
                  <T>This link is missing its token.</T>
                </p>
                <Button variant="outline" onClick={() => navigate("/")}>
                  <T>Back to Ditto</T>
                </Button>
              </div>
            </Match>

            <Match when={state() === "success"}>
              <div class="flex flex-col items-center gap-3 py-4 text-center">
                <CheckCircle2 class="h-10 w-10 text-green-500" />
                <p class="text-sm">
                  <T>
                    Your Slack account is linked. Head back to Slack and keep
                    chatting with Ditto there.
                  </T>
                </p>
                <Button class="w-full" onClick={() => navigate("/")}>
                  <T>Done</T>
                </Button>
              </div>
            </Match>

            <Match when={true}>
              <ActingAccountChooser
                id="slack-link"
                heading={<T>Linking to</T>}
                disabled={state() === "linking"}
                onBeforeSwitch={() => {
                  setErrMsg("")
                  setPeekErr("")
                  setPeekInfo(null)
                  setState("idle")
                }}
                onPendingChange={setAccountChangePending}
              />

              <Show when={peekInfo()}>
                {(info) => (
                  <div class="rounded-md border border-border bg-muted/40 p-3 text-sm space-y-1">
                    <div class="flex justify-between gap-2">
                      <span class="text-muted-foreground">
                        <T>Workspace</T>
                      </span>
                      <span class="font-medium truncate">
                        {info().teamName || info().teamId}
                      </span>
                    </div>
                    <div class="flex justify-between gap-2">
                      <span class="text-muted-foreground">
                        <T>Slack user</T>
                      </span>
                      <span class="font-mono text-xs truncate">
                        {info().externalUserId}
                      </span>
                    </div>
                    <Show when={!info().authorized}>
                      <p class="pt-2 text-xs text-destructive">
                        <T>
                          This Ditto account does not belong to this workspace.
                          Switch to the account that installed Ditto or belongs
                          to the organization, or close this page if you did not
                          request this link.
                        </T>
                      </p>
                    </Show>
                  </div>
                )}
              </Show>

              <Show
                when={state() === "error" || !!peekErr()}
                fallback={
                  <div class="space-y-3">
                    <p class="rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-900 dark:text-amber-200">
                      <T>
                        Only link if you just asked the Ditto bot for this link
                        yourself. If someone sent you this link, close this page
                        — linking lets that Slack user run messages against your
                        Ditto account.
                      </T>
                    </p>
                    <Button
                      class="w-full"
                      disabled={!canLink()}
                      onClick={() => void link()}
                    >
                      <Show
                        when={state() === "linking" || peekLoading()}
                        fallback={<T>Link Slack to this account</T>}
                      >
                        <Loader2 class="h-4 w-4 animate-spin" />
                        <T>{peekLoading() ? "Checking link…" : "Linking…"}</T>
                      </Show>
                    </Button>
                  </div>
                }
              >
                <div class="flex flex-col items-center gap-3 py-4 text-center">
                  <XCircle class="h-10 w-10 text-destructive" />
                  <p class="text-sm text-muted-foreground">
                    {errMsg() || peekErr()}
                  </p>
                  <Button variant="outline" onClick={() => navigate("/")}>
                    <T>Back to Ditto</T>
                  </Button>
                </div>
              </Show>
            </Match>
          </Switch>
        </CardContent>
      </Card>
    </div>
  )
}
