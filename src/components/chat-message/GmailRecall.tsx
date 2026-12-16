import { createSignal, onCleanup, onSettled, Show } from "solid-js"
import { msg, T, useT } from "@/i18n"
import { genUIDraftFor, saveGenUIDraft } from "@/lib/genUIDrafts"
import { track } from "@/lib/analytics"
import { copyTextToClipboard } from "@/lib/clipboard"
import type { GenUICardValue } from "./genUIProtocol"

export function recallSource(card: GenUICardValue) {
  if (
    card.actions.length !== 1 ||
    card.actions[0]?.id !== "recall_context" ||
    card.actions[0].kind !== "respond" ||
    card.sections.length !== 2 ||
    !card.sections.every((s) => s.type === "text") ||
    card.inputs.length ||
    card.settingControl ||
    card.billingControl
  )
    return
  if (card.uiId.startsWith("gmail-recall-mail-")) return "mail"
  if (card.uiId.startsWith("gmail-recall-memory-")) return "memory"
}

// Never include a card ID, sender, mail or draft in analytics.
const seen = new Set<string>()
export function GmailRecall(props: { uiId: string; card: GenUICardValue }) {
  const t = useT()
  const card = props.card
  const source = recallSource(card)
  const text = () =>
    genUIDraftFor(props.uiId)?.gmailReply ?? card.sections[0]?.body ?? ""
  const [editing, setEditing] = createSignal(false)
  const [status, setStatus] = createSignal("")
  const [hidden, setHidden] = createSignal(false)
  let element: HTMLElement | undefined
  let observer: IntersectionObserver | undefined
  let visible = false
  let recorded = false
  const impression = () => {
    if (
      recorded ||
      !visible ||
      document.visibilityState !== "visible" ||
      seen.has(props.uiId)
    )
      return
    if (seen.size >= 256) {
      const oldest = seen.values().next().value
      if (oldest !== undefined) seen.delete(oldest)
    }
    recorded = true
    seen.add(props.uiId)
    track("Gmail Recall Shown", { source })
    observer?.disconnect()
    document.removeEventListener("visibilitychange", impression)
  }
  onSettled(() => {
    if (
      !element ||
      typeof IntersectionObserver === "undefined" ||
      seen.has(props.uiId)
    )
      return
    observer = new IntersectionObserver(
      (entries) => {
        const last = entries.at(-1)
        visible = !!last?.isIntersecting && last.intersectionRatio >= 0.5
        impression()
      },
      { threshold: 0.5 }
    )
    observer.observe(element)
    document.addEventListener("visibilitychange", impression)
  })
  onCleanup(() => {
    observer?.disconnect()
    document.removeEventListener("visibilitychange", impression)
  })
  async function copy() {
    const value = text()
    const copied = await copyTextToClipboard(value)
    if (copied) track("Gmail Recall Copied", { source })
    if (text() === value)
      setStatus(copied ? t(msg("Copied")) : t(msg("Couldn’t copy reply")))
  }
  return (
    <section class="gen-ui-section" ref={element}>
      <Show
        when={!hidden()}
        fallback={
          <button
            type="button"
            class="gen-ui-action"
            onClick={() => setHidden(false)}
          >
            <T>Show suggestion</T>
          </button>
        }
      >
        <h4>
          <T>Suggested reply</T>
        </h4>
        <Show
          when={editing()}
          fallback={
            <p class="gen-ui-section-body whitespace-pre-wrap">{text()}</p>
          }
        >
          <textarea
            class="w-full resize-y rounded-lg border p-2"
            rows={5}
            aria-label={t(msg("Edit reply"))}
            value={text()}
            onInput={(e) => {
              saveGenUIDraft(props.uiId, { gmailReply: e.currentTarget.value })
              setStatus("")
            }}
          />
        </Show>
        <div class="flex flex-wrap gap-2">
          <button
            type="button"
            class="gen-ui-action"
            disabled={!text().trim()}
            onClick={() => void copy()}
          >
            <T>Copy reply</T>
          </button>
          <button
            type="button"
            class="gen-ui-action"
            onClick={() => {
              if (!editing()) track("Gmail Recall Edit Opened", { source })
              setEditing(!editing())
            }}
          >
            {editing() ? t(msg("Done")) : t(msg("Edit"))}
          </button>
          <span role="status">{status()}</span>
        </div>
        <details
          onToggle={(event) => {
            if (event.currentTarget.open)
              track("Gmail Recall Source Opened", { source })
          }}
        >
          <summary class="cursor-pointer py-2 text-sm">
            {card.sections[1]?.title}
          </summary>
          <blockquote class="border-l-2 pl-3">
            {card.sections[1]?.body}
          </blockquote>
          <button
            type="button"
            class="gen-ui-action mt-2"
            onClick={() => {
              setHidden(true)
              track("Gmail Recall Dismissed", { source })
            }}
          >
            <T>Hide suggestion</T>
          </button>
        </details>
      </Show>
    </section>
  )
}
