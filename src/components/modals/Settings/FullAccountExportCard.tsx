import { createSignal, Match, Show, Switch } from "solid-js"
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  Mail,
} from "@/components/shell/AppIcons"
import { Button } from "@/components/ui/button"
import {
  SettingsGroup,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { Skeleton } from "@/components/ui/skeleton"
import {
  useAccountExports,
  useRequestAccountExport,
} from "@/hooks/useAccountExports"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT, Var } from "@/i18n"
import { notifyError, toUserFacingError } from "@/lib/errors"
import { accountExportRefusalMessage } from "@/lib/accountExportErrors"
import { fullExportView, maskEmail } from "@/lib/accountExportView"
import { queryData } from "@/lib/queryData"
import { formatBytes } from "./passport/formatters"

const WHERE = "Settings › Export & backup › Full export"

function formatWhen(iso: string | undefined): string {
  if (!iso) return ""
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ""
  return date.toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  })
}

/**
 * "Email me a full export": the large export of everything in the account,
 * built in the background and delivered as an expiring link to the verified
 * email address (DITTO-2790). The Passport card above stays the immediate
 * download of one memory space.
 */
export default function FullAccountExportCard() {
  const t = useT()
  const { user } = useAuth()
  const exports = useAccountExports()
  const request = useRequestAccountExport()
  const [requestError, setRequestError] = createSignal<string | null>(null)

  const list = () => queryData(exports)
  const latest = () => list()?.exports[0]
  const view = () => fullExportView(latest())
  const available = () => list()?.available !== false
  const hasEmail = () => Boolean(user()?.email?.trim())
  const recipient = () =>
    latest()?.recipientEmail ||
    (hasEmail() ? maskEmail(user()?.email?.trim()) : "")
  const canRequest = () =>
    available() && hasEmail() && view() !== "preparing" && view() !== "sending"

  const handleRequest = async () => {
    setRequestError(null)
    try {
      await request.mutate()
    } catch (err) {
      // "Too soon", "already in progress" and "verify your email first" are
      // answers, not faults: say them in the card instead of a toast.
      const refusal = accountExportRefusalMessage(err, t)
      if (refusal) {
        setRequestError(refusal)
        return
      }
      notifyError(err, t, {
        operation: t(msg("Couldn't start your export")),
        where: WHERE,
      })
    }
  }

  return (
    <SettingsGroup
      title={<T>Email me a full export</T>}
      description={
        <T>
          A copy of everything in your account, including chats, memories,
          to-dos, settings and receipts, as files you can keep. We email you a
          download link when it's ready.
        </T>
      }
    >
      <Show
        when={!exports.isPending}
        fallback={
          <SettingsRow
            title={<Skeleton class="h-4 w-40" />}
            description={<Skeleton class="h-4 w-64" />}
          />
        }
      >
        <Switch>
          <Match when={view() === "preparing"}>
            <SettingsRow
              title={<T>Preparing your export</T>}
              description={
                <T>
                  We'll email <Var>{recipient()}</Var> when it's ready. This can
                  take a few minutes; you can close this page.
                </T>
              }
              icon={<Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />}
              iconStyle="bare"
              role="status"
              ariaLive="polite"
            />
          </Match>
          <Match when={view() === "sending"}>
            <SettingsRow
              title={<T>Sending the email</T>}
              description={
                <T>
                  Your export is ready. We're emailing the link to{" "}
                  <Var>{recipient()}</Var>.
                </T>
              }
              icon={<Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />}
              iconStyle="bare"
              role="status"
              ariaLive="polite"
            />
          </Match>
          <Match when={view() === "sent"}>
            <SettingsRow
              title={<T>Sent to your email</T>}
              description={
                <span class="block space-y-1">
                  <span class="block">
                    <T>
                      Open the link we sent to <Var>{recipient()}</Var> to
                      download it. You'll be asked to sign in to this account.
                    </T>
                  </span>
                  <span class="block text-xs">
                    <T>
                      The link works until{" "}
                      <Var>{formatWhen(latest()?.expiresAt)}</Var>.
                    </T>
                    <Show when={latest()?.sizeBytes}>
                      {(size) => (
                        <>
                          {" "}
                          <T>
                            Size: <Var>{formatBytes(size())}</Var>.
                          </T>
                        </>
                      )}
                    </Show>
                  </span>
                </span>
              }
              icon={<CheckCircle2 class="h-4 w-4" aria-hidden="true" />}
              iconStyle="bare"
              tone="positive"
              role="status"
              ariaLive="polite"
            />
          </Match>
          <Match when={view() === "expired"}>
            <SettingsRow
              title={<T>Your last export expired</T>}
              description={
                <T>
                  It was deleted on <Var>{formatWhen(latest()?.expiredAt)}</Var>
                  . Ask for a new one any time.
                </T>
              }
              icon={<Clock class="h-4 w-4" aria-hidden="true" />}
              iconStyle="bare"
              role="status"
            />
          </Match>
          <Match when={view() === "failed"}>
            <SettingsRow
              title={<T>Your last export didn't finish</T>}
              description={
                <Show
                  when={latest()?.failureCode === "too_large"}
                  fallback={
                    <T>Nothing was sent. You can ask for a new one now.</T>
                  }
                >
                  <T>
                    Your account holds more than one export can carry right now,
                    so there's nothing to download. Nothing in your account
                    changed.
                  </T>
                </Show>
              }
              icon={<AlertTriangle class="h-4 w-4" aria-hidden="true" />}
              iconStyle="bare"
              tone="warning"
              role="status"
            />
          </Match>
        </Switch>

        <Show when={exports.isError && !list()}>
          <SettingsRow
            title={<T>Couldn't load your exports</T>}
            description={
              toUserFacingError(exports.error, t, {
                operation: t(msg("Couldn't load your exports")),
              }).message
            }
            icon={<AlertTriangle class="h-4 w-4" aria-hidden="true" />}
            iconStyle="bare"
            tone="danger"
            role="alert"
          />
        </Show>

        <Show when={requestError()}>
          {(message) => (
            <SettingsRow
              title={<T>Not started</T>}
              description={message()}
              icon={<AlertTriangle class="h-4 w-4" aria-hidden="true" />}
              iconStyle="bare"
              tone="warning"
              role="alert"
              ariaLive="polite"
            />
          )}
        </Show>

        <Show when={!available()}>
          <SettingsRow
            title={<T>Not available right now</T>}
            description={
              <T>
                Full exports can't be prepared at the moment. Try again later.
              </T>
            }
            icon={<AlertTriangle class="h-4 w-4" aria-hidden="true" />}
            iconStyle="bare"
            role="status"
          />
        </Show>

        <SettingsRow
          title={<T>Where it goes</T>}
          description={
            <Show
              when={recipient()}
              fallback={
                <Show
                  when={hasEmail()}
                  fallback={
                    <T>
                      Add an email address in Sign-in &amp; security to receive
                      a full account export.
                    </T>
                  }
                >
                  <T>The link goes to your account's verified email address.</T>
                </Show>
              }
            >
              <T>
                The link goes to <Var>{recipient()}</Var> and expires after 7
                days. One export a day.
              </T>
            </Show>
          }
          icon={<Mail class="h-4 w-4" aria-hidden="true" />}
          iconStyle="bare"
          action={
            <Button
              size="sm"
              class="min-h-11 sm:min-h-8"
              disabled={!canRequest() || request.isPending}
              aria-busy={request.isPending ? "true" : "false"}
              onClick={() => void handleRequest()}
            >
              <Show
                when={request.isPending}
                fallback={
                  <span class="inline-flex items-center gap-2">
                    <Mail class="h-4 w-4" aria-hidden="true" />
                    <T>Email me a full export</T>
                  </span>
                }
              >
                <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
                <T>Starting…</T>
              </Show>
            </Button>
          }
          class="settings-row-compact-action"
        />
      </Show>
    </SettingsGroup>
  )
}
