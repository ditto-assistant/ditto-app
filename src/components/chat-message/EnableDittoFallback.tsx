import { Info, Loader2, ShieldCheck } from "lucide-solid"
import { type Component, createMemo, createSignal, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverPortal,
  PopoverTrigger,
} from "@/components/ui/popover"
import { useEnableDittoFallback, useUser } from "@/hooks/useUser"
import { msg, T, useT } from "@/i18n"
import { queryData } from "@/lib/queryData"

/** Default monthly limit, in US cents, when the person never set one. */
export const DEFAULT_BYOK_FALLBACK_LIMIT_CENTS = 500

function formatDollars(cents: number): string {
  return cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`
}

/**
 * EnableDittoFallback is the failure card's offer for a turn that failed on
 * the person's own API key (byokFallback on the failed frame). Tapping it is
 * the person's consent: it turns on Ditto-billed fallback (all keys, their
 * monthly limit or $5) and then retries the message. Hidden once the setting
 * is on. The info icon says what it does in plain words.
 */
export const EnableDittoFallback: Component<{
  /** Retries the failed message once the fallback is on. */
  onEnabled?: () => Promise<void> | void
}> = (props) => {
  const t = useT()
  const userQuery = useUser()
  const enable = useEnableDittoFallback()
  const [busy, setBusy] = createSignal(false)
  const setting = createMemo(
    () => queryData(userQuery)?.preferences.byokFallback
  )
  const alreadyOn = createMemo(() => setting()?.enabled === true)
  const limit = createMemo(() =>
    formatDollars(
      setting()?.monthlyLimitCents ?? DEFAULT_BYOK_FALLBACK_LIMIT_CENTS
    )
  )
  const explanation = createMemo(() =>
    t(
      msg(
        "When your own API key fails (out of credit, rate limited, revoked, or the provider is down), Ditto answers using Ditto credits, up to {{limit}} a month. Ask Ditto to turn it off or change the limit any time."
      ),
      { limit: limit() }
    )
  )

  const turnOn = async () => {
    if (busy()) return
    setBusy(true)
    try {
      // Solid Query v6's mutate returns the mutation's own promise: it
      // settles after the server has turned fallback on and rejects on
      // failure, so the retry never runs on the still-failing key.
      await enable.mutate()
      await props.onEnabled?.()
    } catch {
      // useEnableDittoFallback reports the failure.
    } finally {
      setBusy(false)
    }
  }

  return (
    <Show when={!alreadyOn()}>
      <div class="inline-flex items-center gap-1">
        <Button
          variant="default"
          class="h-11"
          data-testid="failed-prompt-enable-ditto-fallback"
          disabled={busy()}
          onClick={() => void turnOn()}
        >
          <Show
            when={!busy()}
            fallback={
              <Loader2 aria-hidden="true" class="size-4 animate-spin" />
            }
          >
            <ShieldCheck aria-hidden="true" class="size-4" />
          </Show>
          <T>Enable Ditto Fallback</T>
        </Button>
        <Popover>
          <PopoverTrigger
            as="button"
            type="button"
            data-testid="failed-prompt-ditto-fallback-info"
            aria-label={t(msg("What Ditto Fallback does"))}
            title={explanation()}
            class="inline-flex size-11 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring motion-reduce:transition-none"
          >
            <Info aria-hidden="true" class="size-4" />
          </PopoverTrigger>
          <PopoverPortal>
            <PopoverContent
              class="z-[95] w-72 p-3 text-sm leading-relaxed"
              data-testid="failed-prompt-ditto-fallback-explanation"
            >
              {explanation()}
            </PopoverContent>
          </PopoverPortal>
        </Popover>
      </div>
    </Show>
  )
}

export default EnableDittoFallback
