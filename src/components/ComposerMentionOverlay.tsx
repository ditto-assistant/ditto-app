import { createEffect, createMemo, For, Match, Show, Switch } from "solid-js"
import {
  ContextMentionBadge,
  ContextMentionIcon,
} from "@/components/ContextMentionText"
import type { ComposerContextMention } from "@/lib/contextMentions"
import {
  type ComposerDocumentLine,
  type ComposerInlineToken,
  hasMarkdownSyntax,
  type IncrementalMarkdownDocument,
  reconcileMarkdownDocument,
} from "@/lib/chat/chatMarkdownEditor"
import { syncTextareaOverlay } from "@/lib/chat/textareaOverlay"
import "@/components/composer/composerMarkdownOverlay.css"

interface ComposerMentionOverlayProps {
  message: string
  mentions: readonly ComposerContextMention[]
  scrollTop: number
  /** The composer textarea this overlay paints the text of. */
  textarea: HTMLTextAreaElement | undefined
  /** Render Obsidian-style live markdown formatting in addition to mentions. Defaults to true. */
  markdown?: boolean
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
 * Paints the composer's text with live Obsidian-style markdown formatting and
 * mention chips behind a textarea whose own text is transparent. The native
 * caret and selection belong to the textarea, so this layer is only correct if
 * every character lays out where the textarea puts it:
 *
 * - Geometry comes from the textarea itself (see syncTextareaOverlay), not
 *   from CSS restated per shell, and includes its scrollbar.
 * - Inline styles preserve horizontal glyph advance width (bullet dots paint
 *   inside the `-` glyph box just like mention icons paint over `@`; bold uses
 *   zero-width stroke/shadow; inline code uses background + inset ring).
 * - Long messages reconcile incrementally line-by-line (prefix/suffix diff),
 *   so a keystroke re-parses and re-renders only the edited line.
 */
export function ComposerMentionOverlay(props: ComposerMentionOverlayProps) {
  const active = createMemo(
    () =>
      !!props.message &&
      (props.mentions.length > 0 ||
        (props.markdown !== false && hasMarkdownSyntax(props.message)))
  )
  return (
    <Show when={active()}>
      <MentionLayer {...props} />
    </Show>
  )
}

function MentionLayer(props: ComposerMentionOverlayProps) {
  let overlay: HTMLDivElement | undefined
  let prevDoc: IncrementalMarkdownDocument | null = null
  const documentState = createMemo(() => {
    const next = reconcileMarkdownDocument(
      prevDoc,
      props.message,
      props.mentions,
      props.markdown !== false
    )
    prevDoc = next
    return next
  })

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
      window.addEventListener("resize", update, { passive: true })
      return () => {
        observer?.disconnect()
        window.removeEventListener("resize", update)
      }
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
      data-composer-markdown-overlay="true"
      class="composer-mention-overlay pointer-events-none absolute inset-0 z-0 overflow-hidden whitespace-pre-wrap break-words text-base text-foreground md:text-sm"
    >
      <div style={{ transform: `translateY(-${props.scrollTop}px)` }}>
        <For each={documentState().lines} keyed={(line) => line.id}>
          {(line) => <MarkdownDocumentLine line={line()} />}
        </For>
      </div>
    </div>
  )
}

function MarkdownDocumentLine(props: { line: ComposerDocumentLine }) {
  const lineClass = () => {
    const kind = props.line.blockKind
    if (kind === "heading") return "composer-md-line composer-md-heading-line"
    if (kind === "blockquote")
      return "composer-md-line composer-md-blockquote-line"
    return "composer-md-line"
  }

  return (
    <div
      class={lineClass()}
      data-md-line
      data-md-block-kind={props.line.blockKind}
    >
      <Show when={props.line.tokens.length > 0} fallback={"\u200b"}>
        <For each={props.line.tokens} keyed={(token) => token.key}>
          {(token) => <MarkdownInlineTokenView token={token()} />}
        </For>
      </Show>
    </div>
  )
}

function MarkdownInlineTokenView(props: { token: ComposerInlineToken }) {
  return (
    <Switch>
      <Match when={props.token.kind === "text" ? props.token : undefined}>
        {(token) => <>{token().text}</>}
      </Match>
      <Match when={props.token.kind === "mention" ? props.token : undefined}>
        {(token) => (
          <MentionChip text={token().text} mention={token().mention} />
        )}
      </Match>
      <Match
        when={props.token.kind === "bullet-marker" ? props.token : undefined}
      >
        {(token) => (
          <>
            {token().indent}
            <span
              data-md-list-marker="bullet"
              data-md-list-depth={Math.min(token().depth, 2)}
              class="relative"
            >
              <span class="text-transparent">{token().marker}</span>
              <span
                aria-hidden="true"
                class="absolute inset-0 flex items-center justify-center"
              >
                <span
                  class="composer-md-bullet-dot"
                  data-depth={Math.min(token().depth, 2)}
                />
              </span>
            </span>
            {token().space}
          </>
        )}
      </Match>
      <Match
        when={props.token.kind === "ordered-marker" ? props.token : undefined}
      >
        {(token) => (
          <>
            {token().indent}
            <span
              data-md-list-marker="ordered"
              class="composer-md-ordered-marker"
            >
              {token().marker}
            </span>
            {token().space}
          </>
        )}
      </Match>
      <Match
        when={props.token.kind === "heading-marker" ? props.token : undefined}
      >
        {(token) => (
          <>
            {token().indent}
            <span data-md-heading-marker class="composer-md-syntax">
              {token().marker}
            </span>
            {token().space}
          </>
        )}
      </Match>
      <Match
        when={
          props.token.kind === "blockquote-marker" ? props.token : undefined
        }
      >
        {(token) => (
          <>
            {token().indent}
            <span
              data-md-blockquote-marker
              class="composer-md-blockquote-marker"
            >
              {token().marker}
            </span>
            {token().space}
          </>
        )}
      </Match>
      <Match when={props.token.kind === "code" ? props.token : undefined}>
        {(token) => (
          <span data-md-inline="code" class="composer-md-code">
            <span class="composer-md-syntax">{token().open}</span>
            {token().content}
            <span class="composer-md-syntax">{token().close}</span>
          </span>
        )}
      </Match>
      <Match when={props.token.kind === "bold" ? props.token : undefined}>
        {(token) => (
          <span data-md-inline="bold">
            <span class="composer-md-syntax">{token().open}</span>
            <span class="composer-md-bold">{token().content}</span>
            <span class="composer-md-syntax">{token().close}</span>
          </span>
        )}
      </Match>
      <Match when={props.token.kind === "italic" ? props.token : undefined}>
        {(token) => (
          <span data-md-inline="italic">
            <span class="composer-md-syntax">{token().open}</span>
            <span class="composer-md-italic">{token().content}</span>
            <span class="composer-md-syntax">{token().close}</span>
          </span>
        )}
      </Match>
      <Match
        when={props.token.kind === "bold-italic" ? props.token : undefined}
      >
        {(token) => (
          <span data-md-inline="bold-italic">
            <span class="composer-md-syntax">{token().open}</span>
            <span class="composer-md-bold composer-md-italic">
              {token().content}
            </span>
            <span class="composer-md-syntax">{token().close}</span>
          </span>
        )}
      </Match>
      <Match when={props.token.kind === "strike" ? props.token : undefined}>
        {(token) => (
          <span data-md-inline="strike">
            <span class="composer-md-syntax">{token().open}</span>
            <span class="composer-md-strike">{token().content}</span>
            <span class="composer-md-syntax">{token().close}</span>
          </span>
        )}
      </Match>
    </Switch>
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
