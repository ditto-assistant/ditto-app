import { ExternalLink } from "lucide-solid"
import { type Accessor, type Component, Show } from "solid-js"
import { FLAG_CHAT_CARD_OPEN_IN_APP } from "@/api/features"
import { useCachedFeature } from "@/hooks/useFeatures"
import { msg, useT } from "@/i18n"
import {
  openChatAppLink,
  preferredChatAppHref,
  type ResolvedChatAppLink,
} from "@/lib/chatAppLinks"
import { cn } from "@/lib/utils"

/**
 * Shared read-only "Open in <App>" button for connected chat app send, read,
 * and status cards. Gated behind `chat_card_open_in_app` (fail-closed, off by
 * default) and hidden whenever no valid deep link or web URL exists.
 *
 * Strictly opens a view — never triggers send, approval, or card collapse.
 */
export const OpenInChatAppButton: Component<{
  target: Accessor<ResolvedChatAppLink | null | undefined>
  compact?: boolean
  class?: string
}> = (props) => {
  const t = useT()
  const enabled = useCachedFeature(FLAG_CHAT_CARD_OPEN_IN_APP)

  return (
    <Show when={enabled() ? props.target() : undefined}>
      {(resolved) => (
        <a
          href={preferredChatAppHref(resolved())}
          target="_blank"
          rel="noopener noreferrer"
          data-open-in-app={resolved().provider}
          data-deep-link={resolved().deepLink}
          data-web-url={resolved().webUrl}
          onClick={(event) => {
            event.preventDefault()
            event.stopPropagation()
            void openChatAppLink(resolved())
          }}
          class={cn(
            "relative z-10 inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border bg-background font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            props.compact
              ? "min-h-8 px-2.5 text-xs"
              : "min-h-9 px-3 text-xs sm:min-h-8",
            props.class
          )}
        >
          <ExternalLink size={12} class="shrink-0" aria-hidden="true" />
          <span>{t(msg("Open in {{app}}"), { app: resolved().appName })}</span>
        </a>
      )}
    </Show>
  )
}
