import { Show, Suspense } from "solid-js"
import { V2Glyph } from "@/components/v2/V2Brand"
import V2ThreadList from "@/components/v2/V2ThreadList"
import V2WorkspaceStrip from "@/components/v2/V2WorkspaceStrip"
import { useMediaQuery } from "@/hooks/useMediaQuery"

export default function V2HomeSurface() {
  const isDesktop = useMediaQuery("(min-width: 960px)")

  return (
    <section class="v2-home-surface" aria-label="Chats home">
      <Show when={!isDesktop()}>
        <Suspense
          fallback={<div class="v2-workspace-skeleton" aria-hidden="true" />}
        >
          <V2WorkspaceStrip />
        </Suspense>
      </Show>

      <Show
        when={isDesktop()}
        fallback={
          <div class="v2-mobile-chat-directory">
            <V2ThreadList showCreate />
          </div>
        }
      >
        <V2ThreadEmptyState />
      </Show>
    </section>
  )
}

export function V2ThreadEmptyState() {
  return (
    <section class="v2-thread-zero" aria-label="Start a conversation">
      <div class="v2-thread-zero-compact">
        <div class="v2-thread-zero-copy">
          <span class="v2-thread-zero-avatar" aria-hidden="true">
            <V2Glyph />
          </span>
          <h2>What should Ditto work on?</h2>
          <p>
            Your conversation will appear here after you send the first message.
          </p>
        </div>
      </div>
    </section>
  )
}
