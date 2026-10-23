import {
  createMemo,
  createSignal,
  For,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import type { ConnectorAttachment } from "@/api/connectors"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import { groupMeReactionSprite } from "@/lib/connectorReactionIdentity"
import { msg, useT } from "@/i18n"

const placeholder = "\uFFFD"

/** Preserve the sanitized renderer's links, code, mentions and raw copy text. */
function DecoratedMessage(props: {
  text: string
  emojis: readonly ConnectorAttachment[]
}) {
  const t = useT()
  const [consumed, setConsumed] = createSignal<Set<number>>(new Set())
  let root: HTMLDivElement | null = null
  onMount(() => {
    const element = root
    if (!element || !props.emojis.length) return
    let active = true,
      queued = false
    const restore = () => {
      for (const span of element.querySelectorAll(
        "[data-groupme-inline-emoji]"
      ))
        span.replaceWith(document.createTextNode(placeholder))
    }
    const decorate = () => {
      queued = false
      if (!active) return
      observer.disconnect()
      restore()
      const nodes: Text[] = []
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
      while (walker.nextNode()) {
        const node = walker.currentNode as Text
        if (node.data.includes(placeholder)) nodes.push(node)
      }
      const rawCount = props.text.split(placeholder).length - 1
      const renderedCount = nodes.reduce(
        (count, node) => count + node.data.split(placeholder).length - 1,
        0
      )
      const used = new Set<number>()
      // Without offsets, a mismatch is ambiguous. Keep all original text and references.
      if (rawCount === props.emojis.length && renderedCount === rawCount) {
        let index = 0
        for (const node of nodes) {
          const fragment = document.createDocumentFragment()
          const parts = node.data.split(placeholder)
          parts.forEach((part, partIndex) => {
            fragment.append(document.createTextNode(part))
            if (partIndex === parts.length - 1) return
            const emojiIndex = index++
            const attachment = props.emojis[emojiIndex]
            const sprite = groupMeReactionSprite({
              customEmojiId: attachment.sourceId ?? "",
            })
            if (!sprite) {
              fragment.append(document.createTextNode(placeholder))
              return
            }
            const span = document.createElement("span")
            span.dataset.groupmeInlineEmoji = attachment.sourceId
            span.setAttribute("role", "img")
            span.setAttribute(
              "aria-label",
              attachment.sourceId === "groupme:emoji:1:52"
                ? t(msg("Beer"))
                : `${t(msg("GroupMe emoji"))} ${attachment.sourceId}`
            )
            span.textContent = placeholder
            Object.assign(span.style, {
              display: "inline-block",
              width: "16px",
              height: "16px",
              fontSize: "0",
              verticalAlign: "text-bottom",
              backgroundImage: `url("${sprite.url}")`,
              backgroundSize: "16px auto",
              backgroundPosition: `0 ${sprite.offset}px`,
              backgroundRepeat: "no-repeat",
            })
            fragment.append(span)
            used.add(emojiIndex)
          })
          node.replaceWith(fragment)
        }
      }
      setConsumed(used)
      observer.observe(element, {
        subtree: true,
        childList: true,
        characterData: true,
      })
    }
    const observer = new MutationObserver(() => {
      if (!active || queued) return
      queued = true
      queueMicrotask(decorate)
    })
    queueMicrotask(decorate)
    onCleanup(() => {
      active = false
      observer.disconnect()
    })
  })
  return (
    <>
      <div
        ref={(element) => {
          root = element
        }}
      >
        <MarkdownRenderer>{props.text}</MarkdownRenderer>
      </div>
      <For
        each={props.emojis
          .map((attachment, index) => ({ attachment, index }))
          .filter(({ index }) => !consumed().has(index))}
      >
        {({ attachment }) => (
          <p class="text-sm text-muted-foreground break-words">
            {attachment.name || t(msg("GroupMe emoji"))}
            {attachment.sourceId
              ? ` (${attachment.sourceId})`
              : ` · ${t(msg("Unavailable"))}`}
          </p>
        )}
      </For>
    </>
  )
}

/** Only emoji-bearing GroupMe messages use this observer-backed subtree. */
export default function GroupMeMessageText(props: {
  text: string
  attachments: readonly ConnectorAttachment[]
  identity: string
}) {
  const content = createMemo(
    () => {
      const emojis = props.attachments.filter(
        (attachment) => attachment.type === "emoji"
      )
      return {
        text: props.text,
        emojis,
        key: JSON.stringify([props.identity, props.text, emojis]),
      }
    },
    undefined,
    { equals: (left, right) => left.key === right.key }
  )
  return (
    <Show when={content()} keyed>
      {(value) => <DecoratedMessage text={value.text} emojis={value.emojis} />}
    </Show>
  )
}
