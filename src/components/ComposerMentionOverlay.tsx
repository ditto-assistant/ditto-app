import { createEffect, createMemo, For, Show } from "solid-js"
import {
  ContextMentionBadge,
  ContextMentionIcon,
} from "@/components/ContextMentionText"
import type { ComposerContextMention } from "@/lib/contextMentions"
import { syncTextareaOverlay } from "@/lib/chat/textareaOverlay"

interface ComposerMentionOverlayProps {
  message: string
  mentions: readonly ComposerContextMention[]
  scrollTop: number
  /** The composer textarea this overlay paints the text of. */
  textarea: HTMLTextAreaElement | undefined
}

export type ComposerMentionSegment =
  | { key: string; text: string; mention?: undefined }
  | { key: string; text: string; mention: ComposerContextMention }

/**
 * The message split into plain text and mentions. Keys are stable while
 * someone types: the nth run of text stays `text:n` and a mention keeps its
 * key until it is removed, so a keystroke updates one text node instead of
 * rebuilding every chip (and reloading every repository avatar) in the field.
 */
export const composerMentionSegments = (
  message: string,
  mentions: readonly ComposerContextMention[]
): ComposerMentionSegment[] => {
  const byToken = new Map<string, ComposerContextMention>()
  for (const mention of mentions)
    if (mention.displayToken && !byToken.has(mention.displayToken))
      byToken.set(mention.displayToken, mention)
  if (byToken.size === 0) return [{ key: "text:0", text: message }]

  // Longest first, so "@Google Docs" is not read as "@Google" + " Docs".
  const matcher = new RegExp(
    [...byToken.keys()]
      .sort((a, b) => b.length - a.length)
      .map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("|"),
    "g"
  )
  const segments: ComposerMentionSegment[] = []
  const seen = new Map<string, number>()
  let cursor = 0
  const pushText = (text: string) => {
    if (text) segments.push({ key: `text:${segments.length}`, text })
  }
  for (const match of message.matchAll(matcher)) {
    const index = match.index ?? 0
    pushText(message.slice(cursor, index))
    const mention = byToken.get(match[0])!
    const identity = `${mention.mention.type}:${mention.mention.id}`
    const occurrence = seen.get(identity) ?? 0
    seen.set(identity, occurrence + 1)
    segments.push({
      key: `mention:${identity}:${occurrence}`,
      text: match[0],
      mention,
    })
    cursor = index + match[0].length
  }
  pushText(message.slice(cursor))
  return segments
}

/**
 * Paints the composer's text with its mentions as chips, behind a textarea
 * whose own text is transparent. The native caret and selection belong to the
 * textarea, so this layer is only correct if it lays every character out where
 * the textarea does. Two rules keep it there:
 *
 * - Geometry comes from the textarea itself (see syncTextareaOverlay), not
 *   from CSS restated per shell, and includes its scrollbar.
 * - A chip is the mention's own text, inline. Its icon is painted over the
 *   "@" and its background follows the text, so the chip wraps exactly where
 *   the textarea wraps it ("@ditto-assistant/ditto-" | "app") instead of
 *   jumping to the next line as one box while the caret stays behind.
 */
export function ComposerMentionOverlay(props: ComposerMentionOverlayProps) {
  return (
    <Show when={props.message && props.mentions.length > 0}>
      <MentionLayer {...props} />
    </Show>
  )
}

function MentionLayer(props: ComposerMentionOverlayProps) {
  let overlay: HTMLDivElement | undefined
  const segments = createMemo(() =>
    composerMentionSegments(props.message, props.mentions)
  )

  createEffect(
    () => props.textarea,
    (textarea) => {
      if (!textarea || !overlay) return
      const node = overlay
      const update = () => syncTextareaOverlay(textarea, node)
      update()
      // Fires for a resize, a shell layout change and a scrollbar appearing
      // or going away: each changes the textarea's content box.
      const observer =
        typeof ResizeObserver === "undefined"
          ? undefined
          : new ResizeObserver(update)
      observer?.observe(textarea)
      return () => observer?.disconnect()
    }
  )

  return (
    <div
      ref={(node) => {
        overlay = node
      }}
      aria-hidden="true"
      inert
      data-composer-mention-overlay
      class="composer-mention-overlay pointer-events-none absolute inset-0 z-0 overflow-hidden whitespace-pre-wrap break-words text-base text-foreground md:text-sm"
    >
      <div style={{ transform: `translateY(-${props.scrollTop}px)` }}>
        <For each={segments()} keyed={(segment) => segment.key}>
          {(segment) => (
            <Show when={segment().mention} fallback={segment().text}>
              {(mention) => (
                <MentionChip text={segment().text} mention={mention()} />
              )}
            </Show>
          )}
        </For>
        {"​"}
      </div>
    </div>
  )
}

function MentionChip(props: { text: string; mention: ComposerContextMention }) {
  const kind = () => props.mention.mention.type
  return (
    <Show
      when={kind() !== "memory"}
      fallback={
        // A memory chip shows the memory's title, not its token, so it cannot
        // be the text it covers. The token ("@memory:" and a ten-character
        // id) has nowhere to break, so reserving it as one box wraps it the
        // way the textarea does.
        <span
          data-composer-mention
          data-mention-kind="memory"
          data-mention-token={props.text}
          class="relative inline-block align-baseline"
        >
          <span class="invisible" data-testid="composer-mention-reservation">
            {props.text}
          </span>
          <span class="absolute inset-0 whitespace-nowrap">
            <ContextMentionBadge kind="memory" id={props.mention.mention.id} />
          </span>
        </span>
      }
    >
      <span
        data-composer-mention
        data-mention-kind={kind()}
        data-mention-token={props.text}
        class="context-mention rounded-sm bg-primary/15 text-primary box-decoration-clone"
      >
        <span class="relative" aria-hidden="true">
          <span class="text-transparent">{props.text.slice(0, 1)}</span>
          <span class="absolute inset-0 flex items-center justify-center">
            <ContextMentionIcon
              kind={kind()}
              id={props.mention.mention.id}
              iconUrl={props.mention.iconUrl}
            />
          </span>
        </span>
        {props.text.slice(1)}
      </span>
    </Show>
  )
}
