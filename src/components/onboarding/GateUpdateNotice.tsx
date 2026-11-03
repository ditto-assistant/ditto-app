import { Loader2, RefreshCw } from "lucide-solid"
import { createSignal, onCleanup, Show } from "solid-js"
import { T } from "@/i18n"
import {
  applyUpdate,
  getUpdateState,
  UPDATE_ERROR,
  UPDATE_READY,
  updateApplyError,
  updateApplying,
} from "@/lib/updateService"
import { cn } from "@/lib/utils"
import type { UpdateServiceState } from "@/types/common"

const isPending = (state: UpdateServiceState) =>
  state.needsRefresh || state.status === "outdated"

/**
 * A waiting app update, offered inside a gate the person cannot leave.
 *
 * Updates wait for consent, and the only other Update button is the shell's
 * notification bell. The welcome modal isolates the shell and the /onboarding
 * route renders without it, so a bug in either gate used to strand people on
 * the broken build after the fix had shipped: a reader stayed on 3.11.x for
 * hours with the fixed build already waiting (DITTO-2140).
 */
export default function GateUpdateNotice(props: { class?: string }) {
  const [pending, setPending] = createSignal(isPending(getUpdateState()))

  const onReady = (event: Event) => {
    setPending(isPending((event as CustomEvent<UpdateServiceState>).detail))
  }
  const onError = (event: Event) => {
    if ((event as CustomEvent<{ outdated?: boolean }>).detail?.outdated) {
      setPending(true)
    }
  }
  window.addEventListener(UPDATE_READY, onReady)
  window.addEventListener(UPDATE_ERROR, onError)
  onCleanup(() => {
    window.removeEventListener(UPDATE_READY, onReady)
    window.removeEventListener(UPDATE_ERROR, onError)
  })

  return (
    <Show when={pending()}>
      <div
        role="status"
        data-testid="gate-update-notice"
        data-qa-build="deploy-boundary-1"
        class={cn(
          "flex items-center gap-3 rounded-xl border border-border bg-muted/40 px-4 py-2 text-left text-xs leading-5",
          props.class
        )}
      >
        <p class="min-w-0 flex-1 text-muted-foreground">
          <Show
            when={updateApplyError()}
            fallback={<T>A new version of Ditto is ready.</T>}
          >
            <T>The update didn’t finish. Try again.</T>
          </Show>
        </p>
        <button
          type="button"
          class="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-md px-3 font-medium text-foreground underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
          disabled={updateApplying()}
          aria-busy={updateApplying() ? "true" : "false"}
          data-testid="gate-update-apply"
          onClick={() => applyUpdate()}
        >
          <Show
            when={updateApplying()}
            fallback={<RefreshCw class="h-3.5 w-3.5" aria-hidden="true" />}
          >
            <Loader2 class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          </Show>
          <T>Update now</T>
        </button>
      </div>
    </Show>
  )
}
