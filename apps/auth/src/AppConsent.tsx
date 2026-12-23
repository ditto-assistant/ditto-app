import { For, Show } from "solid-js"
import { ShieldCheck, TriangleAlert } from "lucide-solid"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { msg, T, useT, Var } from "@/i18n"
import {
  isMainScope,
  scopeDescription,
  scopeLabel,
} from "@/lib/appConsentScopes"
import type { AuthPageData } from "./contracts"
import { ConsentPublicError, ConsentRequestFields } from "./consentElements"

export default function AppConsent(props: { page: AuthPageData }) {
  const t = useT()
  const request = () => props.page.appConsent
  const actionable = () =>
    request()?.status === "pending" && props.page.session?.canAccess

  return (
    <Card class="mx-auto w-full max-w-lg" data-testid="auth-app-consent">
      <CardHeader class="text-center">
        <div class="mb-3 flex justify-center">
          <ShieldCheck class="h-12 w-12 text-primary" />
        </div>
        <CardTitle>
          <h1 class="auth-title">
            <T>Authorize app access</T>
          </h1>
        </CardTitle>
      </CardHeader>
      <CardContent class="space-y-4">
        <ConsentPublicError page={props.page} />
        <Show
          when={request()}
          fallback={
            <p role="alert" class="text-sm text-muted-foreground">
              <T>
                This authorization request could not be found. It may have
                expired or already been used. Start again from the app.
              </T>
            </p>
          }
        >
          <p class="text-center text-sm">
            <T>
              <Var>{request()?.appName || t(msg("This app"))}</Var> is asking to
              access your Ditto account.
            </T>
          </p>
          <Show when={request()?.adminEmail}>
            <p class="text-center text-xs text-muted-foreground">
              <T>
                Requested by <Var>{request()?.adminEmail}</Var>
              </T>
            </p>
          </Show>
          <Show
            when={actionable()}
            fallback={
              <p role="status" class="text-sm text-muted-foreground">
                <T>
                  This request is no longer pending. You can close this window
                  and return to the app.
                </T>
              </p>
            }
          >
            <form
              method="post"
              action="/auth/consent/approve"
              class="space-y-4"
            >
              <ConsentRequestFields page={props.page} />
              <fieldset class="space-y-3">
                <legend class="mb-2 text-sm">
                  <T>
                    Choose what to share. You can approve only some of these
                    permissions.
                  </T>
                </legend>
                <For each={request()?.requestedScopes ?? []}>
                  {(scope) => (
                    <label
                      class={[
                        "flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3",
                        isMainScope(scope)
                          ? "border-amber-500/60 bg-amber-500/5"
                          : "border-border",
                      ]}
                    >
                      <input
                        type="checkbox"
                        name="approved_scope"
                        value={scope}
                        checked={!isMainScope(scope)}
                        class="mt-1 h-4 w-4 shrink-0 accent-primary"
                      />
                      <span class="min-w-0 space-y-1">
                        <span class="block text-sm font-medium">
                          {t(scopeLabel(scope))}
                        </span>
                        <span class="block text-xs text-muted-foreground">
                          {t(scopeDescription(scope))}
                        </span>
                        <Show when={isMainScope(scope)}>
                          <span class="flex gap-1 text-xs font-medium text-amber-700 dark:text-amber-400">
                            <TriangleAlert class="h-3 w-3 shrink-0" />
                            <T>
                              This grants access to your personal Space, which
                              is private to you.
                            </T>
                          </span>
                        </Show>
                      </span>
                    </label>
                  )}
                </For>
                <Show when={request()?.requestedScopes.length === 0}>
                  <p class="text-sm text-muted-foreground">
                    <T>This app isn't requesting any permissions.</T>
                  </p>
                </Show>
              </fieldset>
              <div class="flex gap-3">
                <Button type="submit" class="min-h-11 flex-1">
                  <T>Approve</T>
                </Button>
                <Button
                  type="submit"
                  formaction="/auth/consent/deny"
                  formnovalidate
                  variant="outline"
                  class="min-h-11 flex-1"
                >
                  <T>Decline</T>
                </Button>
              </div>
            </form>
          </Show>
        </Show>
      </CardContent>
    </Card>
  )
}
