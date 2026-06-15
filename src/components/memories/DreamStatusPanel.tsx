import { type Component, createMemo, Show } from "solid-js"
import { Clock, Loader2, Moon, Sparkles } from "lucide-solid"
import { Button } from "@/components/ui/button"
import { describeRateLimitReset } from "@/api/insights"
import { useDreamStatus } from "@/hooks/useDreamStatus"

/**
 * Compact "memory dream" control for the Subjects subtab: shows whether the
 * prune+merge maintenance pass can run now and, if not, why (cooldown or too few
 * new subjects), with a one-tap "Dream now" trigger. Mirrors the insight
 * rate-limit panel.
 */
export const DreamStatusPanel: Component = () => {
  const dream = useDreamStatus()
  const status = dream.status

  const eligible = createMemo(() => status()?.eligible === true)
  const reason = createMemo(() => status()?.reason)
  const nextPhrase = createMemo(() =>
    describeRateLimitReset(status()?.nextEligibleAt)
  )
  const newCount = createMemo(() => status()?.newSubjects ?? 0)
  const required = createMemo(() => status()?.requiredNewSubjects ?? 0)

  return (
    <div class="space-y-2.5 rounded-xl border border-border bg-muted/40 p-3">
      <div class="flex items-center gap-2">
        <Moon class="h-4 w-4 text-primary" aria-hidden="true" />
        <span class="text-sm font-medium text-foreground">Memory dream</span>
      </div>
      <p class="text-[11px] leading-snug text-muted-foreground">
        Scans for duplicate subjects and noise, then suggests merges and
        removals for you to review — nothing changes without your approval.
      </p>

      <Show
        when={status()}
        fallback={
          <div class="flex items-center gap-2 text-[11px] text-muted-foreground">
            <Loader2 class="h-3 w-3 animate-spin" aria-hidden="true" />
            Checking availability…
          </div>
        }
      >
        <Button
          size="sm"
          class="w-full"
          onClick={() => void dream.invoke()}
          disabled={!eligible() || dream.invoking() || dream.dreaming()}
          title={eligible() ? "Run a dream now" : "Not available yet"}
        >
          <Show
            when={dream.invoking() || dream.dreaming()}
            fallback={
              <>
                <Sparkles class="mr-2 h-4 w-4" aria-hidden="true" />
                Dream now
              </>
            }
          >
            <Loader2 class="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
            {dream.dreaming() ? "Dreaming…" : "Starting…"}
          </Show>
        </Button>

        {/* Active dream: scanning + proposing in the background. */}
        <Show when={dream.dreaming()}>
          <div
            role="status"
            class="flex items-start gap-2 rounded-lg border border-primary/30 bg-primary/5 px-2.5 py-1.5 text-[11px] text-foreground"
          >
            <Loader2
              class="mt-0.5 h-3 w-3 shrink-0 animate-spin text-primary"
              aria-hidden="true"
            />
            <span>
              Scanning your memory for duplicates and noise — suggestions will
              appear here for you to review.
            </span>
          </div>
        </Show>

        <Show when={!dream.dreaming() && !eligible()}>
          <div
            role="status"
            class="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-foreground"
          >
            <Clock
              class="mt-0.5 h-3 w-3 shrink-0 text-amber-600 dark:text-amber-400"
              aria-hidden="true"
            />
            <span>
              <Show
                when={reason() === "rate_limited_interval"}
                fallback={
                  <>
                    Add a little more first — {newCount()} of {required()} new
                    subjects since your last dream.
                  </>
                }
              >
                Available again {nextPhrase() || "soon"}.
              </Show>
            </span>
          </div>
        </Show>

        <Show when={!dream.dreaming() && eligible() && newCount() > 0}>
          <p class="text-[11px] text-muted-foreground">
            {newCount()} new {newCount() === 1 ? "subject" : "subjects"} ready
            to tidy.
          </p>
        </Show>
      </Show>
    </div>
  )
}

export default DreamStatusPanel
