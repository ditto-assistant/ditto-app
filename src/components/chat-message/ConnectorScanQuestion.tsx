import {
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  Show,
  untrack,
} from "solid-js"
import { completeComposioConnection } from "@/api/composio"
import { Button } from "@/components/ui/button"
import { msg, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { dismissScan, scanKey, scanOffers } from "@/lib/connectorScan"

const EVENT_NAMES = {
  gmail: "Gmail",
  googlecalendar: "Calendar",
  googlesuper: "Google",
} as const

/** Render the optional question as the last turn in the scrollable chat. */
export default function ConnectorScanQuestion(props: {
  uid: string
  threadId: string
  kgID: string
}) {
  const t = useT()
  const [refresh, setRefresh] = createSignal(0)
  const [sending, setSending] = createSignal("")
  const [failed, setFailed] = createSignal("")
  const offer = createMemo(() => {
    refresh()
    return scanOffers(props.uid).find(
      (row) => row.threadId === props.threadId && row.kgID === props.kgID
    )
  })
  const sync = (event: StorageEvent) => {
    if (!event.key || event.key === scanKey(props.uid)) setRefresh((n) => n + 1)
  }
  window.addEventListener("storage", sync)
  onCleanup(() => window.removeEventListener("storage", sync))
  createEffect(
    () => offer()?.id,
    (id) => {
      const row = untrack(offer)
      if (!id || !row) return
      track(`${EVENT_NAMES[row.slug]} Scan Offered`)
      const timer = setTimeout(
        () => setRefresh((n) => n + 1),
        Math.max(0, row.expires - Date.now())
      )
      return () => clearTimeout(timer)
    }
  )
  let disposed = false
  onCleanup(() => {
    disposed = true
  })
  const answer = async (go: boolean) => {
    const row = offer()
    const uid = props.uid
    if (!uid || !row || sending()) return
    if (!scanOffers(uid).some((item) => item.id === row.id)) {
      setRefresh((n) => n + 1)
      return
    }
    const name = EVENT_NAMES[row.slug]
    if (!go) {
      track(`${name} Scan Skipped`)
      dismissScan(uid, row.id)
      return
    }
    setSending(row.id)
    setFailed("")
    track(`${name} Scan Accepted`)
    try {
      // A provider may briefly lose sight of the verified account. Keep
      // Go disabled during bounded rechecks and stop if the offer changes.
      for (const delay of [0, 500, 1500, 3000]) {
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay))
        if (
          disposed ||
          props.uid !== uid ||
          offer()?.id !== row.id ||
          !scanOffers(uid).some((item) => item.id === row.id)
        )
          return
        const result = await completeComposioConnection(
          uid,
          row.slug,
          row.id,
          { threadId: row.threadId, kgID: row.kgID },
          "yes"
        )
        if (result.ok?.status === "pending") continue
        if (
          result.ok?.status === "active" &&
          (result.ok.reused || result.ok.connectedAccountId === row.id)
        ) {
          dismissScan(uid, row.id)
          return
        }
        break
      }
      setFailed(row.id)
    } catch {
      setFailed(row.id)
    } finally {
      setSending("")
    }
  }
  return (
    <Show when={offer()}>
      {(row) => (
        <section
          class="flex w-full flex-col items-start gap-2 pb-3 text-foreground"
          aria-label={t(msg("Ditto"))}
          aria-live="polite"
        >
          <span class="text-sm font-medium text-primary">Ditto</span>
          <div class="max-w-[95%] rounded-2xl rounded-bl-sm bg-muted px-4 py-3">
            <Show
              when={sending() !== row().id}
              fallback={<p role="status">{t(msg("Starting…"))}</p>}
            >
              <p>
                {row().slug === "googlesuper"
                  ? t(msg("Want me to look through your inbox and calendar?"))
                  : row().slug === "gmail"
                    ? t(msg("Do you want me to scan your inbox?"))
                    : t(msg("Want me to take a look through your calendar?"))}
              </p>
              <Show when={failed() === row().id}>
                <p role="alert">
                  {t(msg("I couldn’t start the scan. Try again or skip."))}
                </p>
              </Show>
              <div class="mt-2 flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  class="min-h-11 rounded-full px-5"
                  disabled={!!sending()}
                  onClick={() => void answer(true)}
                >
                  {t(msg("Yes"))}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  class="min-h-11 rounded-full px-5"
                  disabled={!!sending()}
                  onClick={() => void answer(false)}
                >
                  {t(msg("No"))}
                </Button>
              </div>
            </Show>
          </div>
        </section>
      )}
    </Show>
  )
}
