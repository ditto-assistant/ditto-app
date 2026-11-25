import { Show } from "solid-js"
import { ArrowUpRight, X } from "lucide-solid"
import { BrandIcon } from "@/components/shell/Brand"
import { useAuth } from "@/hooks/useAuth"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, useT } from "@/i18n"
import type { AwayDigestMessage } from "@/api/awayDigest"
import { awayDigestMessage, dismissAwayDigest } from "@/lib/awayDigest"
import { AwayDigestLabel } from "./AwayDigestLabel"

/**
 * Ditto's opening turn on Home after time away (DITTO-2887). The backend wrote
 * the same message into Main chat; this shows it where the person lands, as
 * Ditto speaking first, with the keyboard left closed. "Reply in chat" opens
 * Main, where the turn is in the history and the agent has it in context.
 */
export function AwayDigestTurn() {
  const auth = useAuth()
  const message = () => awayDigestMessage(auth.user()?.uid)
  return (
    <Show when={message()}>{(m) => <AwayDigestTurnBody message={m} />}</Show>
  )
}

/** Mounted only when there is a message, so Home without one needs no shell. */
function AwayDigestTurnBody(props: { message: () => AwayDigestMessage }) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const m = props.message
  return (
    <section
      class="mx-auto mb-5 mt-3 w-full max-w-[720px] motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1 motion-safe:duration-300 sm:mt-6"
      aria-label={t(msg("Ditto"))}
      data-away-digest-turn
    >
      <div class="flex items-start gap-3">
        <span
          class="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--app-raised,var(--muted))] text-[var(--app-ink,var(--foreground))]"
          aria-hidden="true"
        >
          <BrandIcon name="bot" />
        </span>
        <div class="min-w-0 flex-1">
          <p class="mb-1 text-[13px] font-semibold text-[var(--app-muted,var(--muted-foreground))]">
            <AwayDigestLabel at={m().createdAt} />
          </p>
          <p
            class="max-w-[62ch] whitespace-pre-wrap break-words text-[17px] leading-relaxed text-[var(--app-ink,var(--foreground))] [overflow-wrap:anywhere]"
            role="status"
          >
            {m().text}
          </p>
          <div class="mt-3 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              class="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[var(--app-line,var(--border))] px-3.5 text-[13px] font-semibold text-[var(--app-ink,var(--foreground))] transition-colors hover:bg-foreground/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              onClick={() => surfaces.openMainChat()}
              data-away-digest-reply
            >
              {t(msg("Reply in chat"))}
              <ArrowUpRight size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              class="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-[var(--app-muted,var(--muted-foreground))] transition-colors hover:bg-foreground/5 hover:text-[var(--app-ink,var(--foreground))] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              onClick={() => dismissAwayDigest(m().pairId)}
              aria-label={t(msg("Dismiss"))}
              data-away-digest-dismiss
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </section>
  )
}
