import { onSettled, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { msg, T, useT } from "@/i18n"
import type { AuthPageData } from "./contracts"

/**
 * Single-button desktop sign-in handoff on auth.heyditto.ai:
 * 1. Confirms the 6-digit pairing code displayed in Ditto Desktop.
 * 2. After server-side custom token minting (/api/v5/auth/session/handoff),
 *    form-POSTs the one-time token to Ditto Desktop's loopback listener.
 */
export default function DesktopSignIn(props: { page: AuthPageData }) {
  const t = useT()
  let handoffForm: HTMLFormElement | undefined

  onSettled(() => {
    if (props.page.desktopHandoff && handoffForm) {
      handoffForm.submit()
    }
  })

  return (
    <section
      class="auth-panel space-y-4 text-center"
      aria-labelledby="desktop-sign-in-title"
    >
      <h1 id="desktop-sign-in-title" class="auth-title">
        <T>Sign in to Ditto Desktop</T>
      </h1>
      <Show when={props.page.error}>
        {(err) => (
          <p role="alert" class="text-sm text-destructive">
            {t(err().message)}
          </p>
        )}
      </Show>
      <Show
        when={props.page.desktopHandoff}
        fallback={
          <Show
            when={props.page.desktopSignIn}
            fallback={
              <p class="auth-muted text-sm">
                <T>
                  This desktop sign-in link is incomplete or expired. Start sign
                  in again from Ditto Desktop.
                </T>
              </p>
            }
          >
            {(req) => (
              <form
                method="post"
                action="/auth/desktop-sign-in/confirm"
                class="space-y-4"
              >
                <input
                  type="hidden"
                  name="csrfToken"
                  value={props.page.csrfToken}
                />
                <input
                  type="hidden"
                  name="actingUserID"
                  value={props.page.session?.userID ?? ""}
                />
                <input
                  type="hidden"
                  name="returnTo"
                  value={props.page.returnTo}
                />
                <input type="hidden" name="port" value={String(req().port)} />
                <input type="hidden" name="state" value={req().state} />
                <input type="hidden" name="code" value={req().pairingCode} />
                <p class="auth-muted text-sm">
                  <T>
                    Continue only if Ditto Desktop on this computer shows this
                    code:
                  </T>
                </p>
                <p
                  class="font-mono text-3xl font-semibold tracking-[0.3em]"
                  data-testid="desktop-pairing-code"
                  aria-label={t(msg("Pairing code {{code}}"), {
                    code: req().pairingCode.split("").join(" "),
                  })}
                >
                  {req().pairingCode}
                </p>
                <Button type="submit" class="h-11 w-full font-semibold">
                  <T>Continue to Ditto Desktop</T>
                </Button>
                <p class="auth-muted text-xs">
                  <T>
                    If you didn't just click Sign in in Ditto Desktop, close
                    this tab.
                  </T>
                </p>
              </form>
            )}
          </Show>
        }
      >
        {(handoff) => (
          <form
            ref={(el) => {
              handoffForm = el
            }}
            method="post"
            action={`http://127.0.0.1:${handoff().port}/callback`}
            class="space-y-4"
          >
            <input type="hidden" name="state" value={handoff().state} />
            <input
              type="hidden"
              name="customToken"
              value={handoff().customToken}
            />
            <p class="auth-muted text-sm">
              <T>Returning you to Ditto Desktop…</T>
            </p>
            <Button type="submit" class="h-11 w-full font-semibold">
              <T>Open Ditto Desktop</T>
            </Button>
          </form>
        )}
      </Show>
    </section>
  )
}
