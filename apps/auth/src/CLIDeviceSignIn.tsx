import { For, Match, Show, Switch } from "solid-js"
import { Lock, SquareTerminal } from "lucide-solid"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { msg, T, useT, Var } from "@/i18n"
import type { AuthPageData } from "./contracts"
import { ConsentPublicError, ConsentRequestFields } from "./consentElements"

/**
 * The heyditto CLI's device sign-in on auth.heyditto.ai (DITTO-3976).
 * `heyditto login` opens /device?code=XXXX-XXXX; the person compares the code
 * with their terminal, picks which extra permissions to grant (none by
 * default), and approves. Other intents approve in the app's /device.
 */
export default function CLIDeviceSignIn(props: { page: AuthPageData }) {
  const t = useT()
  const device = () => props.page.device
  const context = () => device()?.context ?? null
  const keyAccess = () => context()?.intent === "keys"
  const clientLabel = () => {
    const client = context()?.client.trim() || t(msg("Ditto CLI"))
    const version = context()?.clientVersion.trim()
    return version ? `${client} ${version}` : client
  }
  const account = () => {
    const session = props.page.session
    const active = session?.accounts.find(
      (entry) => entry.userID === session.userID
    )
    return session?.email || active?.displayName || ""
  }

  return (
    <Card class="mx-auto w-full max-w-lg" data-testid="auth-cli-device">
      <CardHeader class="text-center">
        <div class="mb-3 flex justify-center">
          <SquareTerminal class="h-12 w-12 text-primary" aria-hidden="true" />
        </div>
        <CardTitle>
          <h1 class="auth-title">
            <Switch
              fallback={
                <Show
                  when={keyAccess()}
                  fallback={<T>Sign in to the Ditto CLI</T>}
                >
                  <T>Sign in with access to your provider keys</T>
                </Show>
              }
            >
              <Match when={device()?.outcome === "approved"}>
                <T>You're signed in</T>
              </Match>
              <Match when={device()?.outcome === "cancelled"}>
                <T>Sign-in not approved</T>
              </Match>
            </Switch>
          </h1>
        </CardTitle>
      </CardHeader>
      <CardContent class="space-y-4">
        <ConsentPublicError page={props.page} />
        <Switch
          fallback={
            <p role="status" class="text-sm text-muted-foreground">
              <T>
                Couldn't load this sign-in. Reload the page to try again. If it
                keeps failing, run heyditto login again.
              </T>
            </p>
          }
        >
          <Match when={device()?.outcome === "approved"}>
            <p
              role="status"
              class="text-center text-sm"
              data-testid="auth-cli-device-approved"
            >
              <T>You're signed in. Return to your terminal.</T>
            </p>
          </Match>
          <Match when={device()?.outcome === "cancelled"}>
            <p role="status" class="text-center text-sm text-muted-foreground">
              <T>
                Nothing was approved, so the CLI is not signed in. You can close
                this tab.
              </T>
            </p>
          </Match>
          <Match when={device()?.lookup === "invalid"}>
            <p role="status" class="text-sm text-muted-foreground">
              <T>
                This sign-in link is missing its code. Run heyditto login again
                and open the link it prints.
              </T>
            </p>
          </Match>
          <Match when={device()?.lookup === "not_found"}>
            <p role="status" class="text-sm text-muted-foreground">
              <T>
                This sign-in code was already used or has expired. Run heyditto
                login again.
              </T>
            </p>
          </Match>
          <Match when={context()?.status === "approved"}>
            <p
              role="status"
              class="text-sm text-muted-foreground"
              data-testid="auth-cli-device-already-approved"
            >
              <T>This sign-in was already approved. Return to your terminal.</T>
            </p>
          </Match>
          <Match when={context()?.status === "denied"}>
            <p role="status" class="text-sm text-muted-foreground">
              <T>
                This sign-in was not approved. Run heyditto login again to start
                over.
              </T>
            </p>
          </Match>
          <Match when={context()?.status === "expired"}>
            <p
              role="status"
              class="text-sm text-muted-foreground"
              data-testid="auth-cli-device-expired"
            >
              <T>This sign-in code has expired. Run heyditto login again.</T>
            </p>
          </Match>
          <Match when={context()?.status === "pending" && context()}>
            {(pending) => (
              <form
                method="post"
                action="/auth/device/approve"
                class="space-y-4"
              >
                <ConsentRequestFields page={props.page} />
                <p class="text-center text-sm text-muted-foreground">
                  <Show
                    when={pending().hostname}
                    fallback={
                      <T>
                        Confirm the code shown in your terminal to sign the CLI
                        in to Ditto.
                      </T>
                    }
                  >
                    <T>
                      Confirm the code from <Var>{pending().hostname}</Var> to
                      sign the CLI in to Ditto.
                    </T>
                  </Show>
                </p>
                <p
                  class="text-center font-mono text-3xl font-semibold tracking-[0.2em]"
                  data-testid="auth-cli-device-code"
                >
                  <span aria-hidden="true">{device()?.userCode}</span>
                  <span class="sr-only">
                    {t(msg("Sign-in code {{code}}"), {
                      code: (device()?.userCode ?? "").split("").join(" "),
                    })}
                  </span>
                </p>
                <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-lg border border-border p-3 text-sm">
                  <dt class="text-muted-foreground">
                    <T>App</T>
                  </dt>
                  <dd class="min-w-0 break-words">{clientLabel()}</dd>
                  <Show when={pending().hostname}>
                    <dt class="text-muted-foreground">
                      <T>Computer</T>
                    </dt>
                    <dd class="min-w-0 break-words">{pending().hostname}</dd>
                  </Show>
                  <Show when={account()}>
                    <dt class="text-muted-foreground">
                      <T>Account</T>
                    </dt>
                    <dd class="min-w-0 break-words">{account()}</dd>
                  </Show>
                </dl>
                <Show
                  when={pending().clientUnverified || pending().networkMismatch}
                >
                  <div
                    class="flex gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-foreground"
                    data-testid="auth-cli-device-unverified"
                  >
                    <Lock
                      class="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
                      aria-hidden="true"
                    />
                    <p>
                      <Show
                        when={pending().networkMismatch}
                        fallback={
                          <T>
                            The app name and computer shown above are
                            self-reported and unverified. Approve only if you
                            requested this code yourself.
                          </T>
                        }
                      >
                        <T>
                          This sign-in code was requested from a different
                          network than your browser, and the app name and
                          computer are unverified. Do not approve if someone
                          sent you this link.
                        </T>
                      </Show>
                    </p>
                  </div>
                </Show>
                <Show when={keyAccess()}>
                  <div
                    class="flex gap-2 rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground"
                    data-testid="auth-cli-device-key-access"
                  >
                    <Lock class="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <p>
                      <T>
                        This sign-in can also save, replace, turn off and remove
                        the AI provider keys in your Ditto account (GM,
                        OpenRouter, OpenAI and others). It can't read them back.
                        Approve only if you started it.
                      </T>
                    </p>
                  </div>
                </Show>
                <Show when={pending().permissions.length > 0}>
                  <fieldset
                    class="space-y-3"
                    data-testid="auth-cli-device-permissions"
                  >
                    <legend class="mb-2 text-sm font-medium">
                      <T>This sign-in also asks to:</T>
                    </legend>
                    <For each={pending().permissions}>
                      {(permission) => (
                        <label class="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-border p-3 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring">
                          <input
                            type="checkbox"
                            name="permission"
                            value={permission.id}
                            class="mt-1 h-4 w-4 shrink-0 accent-primary"
                          />
                          <span class="min-w-0 space-y-1">
                            <span class="block text-sm font-medium">
                              {permission.title || permission.id}
                            </span>
                            <Show when={permission.description}>
                              <span class="block text-xs text-muted-foreground">
                                {permission.description}
                              </span>
                            </Show>
                          </span>
                        </label>
                      )}
                    </For>
                    <p class="text-xs text-muted-foreground">
                      <T>
                        Tick only what you want to allow. The CLI signs in
                        without the rest.
                      </T>
                    </p>
                  </fieldset>
                </Show>
                <div class="flex gap-3">
                  <Button type="submit" class="min-h-11 flex-1 font-semibold">
                    <T>Approve</T>
                  </Button>
                  <Button
                    type="submit"
                    formaction="/auth/device/cancel"
                    formnovalidate
                    variant="outline"
                    class="min-h-11 flex-1"
                  >
                    <T>Cancel</T>
                  </Button>
                </div>
                <p class="auth-muted text-center text-xs">
                  <T>
                    If you didn't just run heyditto login, cancel and close this
                    tab.
                  </T>
                </p>
              </form>
            )}
          </Match>
        </Switch>
      </CardContent>
    </Card>
  )
}
