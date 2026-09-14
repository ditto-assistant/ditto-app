import { For, Show } from "solid-js"
import { ContextMentionBadge } from "@/components/ContextMentionText"
import type { ComposerContextMention } from "@/lib/contextMentions"

interface ComposerMentionOverlayProps {
  message: string
  mentions: readonly ComposerContextMention[]
  scrollTop: number
}

type Segment = { text: string; mention?: ComposerContextMention }

const splitMessage = (
  message: string,
  mentions: readonly ComposerContextMention[]
): Segment[] => {
  const tokens = mentions
    .map(({ displayToken }) => displayToken)
    .filter((token, index, values) => token && values.indexOf(token) === index)
    .sort((a, b) => b.length - a.length)
  if (tokens.length === 0) return [{ text: message }]

  const escaped = tokens.map((token) =>
    token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  )
  const matcher = new RegExp(`(${escaped.join("|")})`, "g")
  return message
    .split(matcher)
    .filter(Boolean)
    .map((text) => ({
      text,
      mention: mentions.find(({ displayToken }) => displayToken === text),
    }))
}

export function ComposerMentionOverlay(props: ComposerMentionOverlayProps) {
  return (
    <Show when={props.message && props.mentions.length > 0}>
      <div
        aria-hidden="true"
        inert
        data-composer-mention-overlay
        class="composer-mention-overlay pointer-events-none absolute inset-0 z-0 min-h-[64px] max-h-[200px] overflow-hidden whitespace-pre-wrap break-words text-base text-foreground md:text-sm"
      >
        <div style={{ transform: `translateY(-${props.scrollTop}px)` }}>
          <For each={splitMessage(props.message, props.mentions)}>
            {(segment) => (
              <Show when={segment.mention} fallback={segment.text}>
                {(mention) => (
                  <span
                    data-composer-mention
                    class="relative inline-block align-baseline"
                  >
                    {/* The native caret advances through displayToken, not the
                        badge markup. Keep that exact text in flow and paint the
                        badge over it so following text and the caret share the
                        same horizontal position on every platform. */}
                    <span
                      aria-hidden="true"
                      class="invisible"
                      data-testid="composer-mention-reservation"
                    >
                      {segment.text}
                    </span>
                    <span class="absolute inset-0 whitespace-nowrap">
                      <ContextMentionBadge
                        kind={mention().mention.type}
                        id={mention().mention.id}
                        label={segment.text.slice(1)}
                        iconUrl={mention().iconUrl}
                      />
                    </span>
                  </span>
                )}
              </Show>
            )}
          </For>
          {"\u200b"}
        </div>
      </div>
    </Show>
  )
}
