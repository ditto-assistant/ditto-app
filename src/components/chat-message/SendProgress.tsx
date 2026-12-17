import {
  createContext,
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
  useContext,
} from "solid-js"
import { type JSX, Portal } from "@solidjs/web"
import { msg, T, useT } from "@/i18n"
import { revealElement } from "@/lib/chat/scrollController"
import type { TelegramCardState } from "./TelegramSendApproval"

type Entry = {
  id: string
  app: string
  destination: string
  state: TelegramCardState
  confirmed: boolean
  failedDelivery?: boolean
}
type Card = { read: () => Entry }
type Group = {
  register: (card: Card, id: string) => () => void
  first: () => Card | undefined
  selected: () => Card | undefined
  panel: () => JSX.Element
  host: () => HTMLDivElement | undefined
}
const Review = createContext<Group | null>(null)

// Keep each native editor and decision handler in its original owner. Switching
// destinations only changes visibility, so unsaved fields survive navigation.
export function useSendProgress(read: () => Entry) {
  const group = useContext(Review)
  if (!group) return (render: () => JSX.Element) => render()
  const instance = { read }
  createEffect(
    () => read().id,
    (id) => group.register(instance, id)
  )
  return (render: () => JSX.Element) => (
    <>
      <Show when={group.first() === instance}>{group.panel()}</Show>
      <Show when={group.first()} fallback={render()}>
        <Show when={group.host()}>
          {(host) => (
            <Portal mount={host()}>
              <div
                data-current-send={
                  group.selected() === instance ? "true" : undefined
                }
                hidden={group.selected() !== instance}
              >
                {render()}
              </div>
            </Portal>
          )}
        </Show>
      </Show>
    </>
  )
}

function bucket(entry: Entry) {
  if (entry.failedDelivery) return "failed"
  switch (entry.state) {
    case "pending":
      return "pending"
    case "applied":
      return entry.confirmed ? "completed" : "unconfirmed"
    case "rejected":
      return "skipped"
    case "failed":
      return "failed"
    case "approving":
    case "rejecting":
    case "loading":
      return "working"
    default:
      return "unavailable"
  }
}

type Selection = {
  id?: string
  choice: object
  status?: ReturnType<typeof bucket>
}

export function SendProgress(props: { children: JSX.Element }) {
  const t = useT()
  const [cards, setCards] = createSignal<Card[]>([])
  const [host, setHost] = createSignal<HTMLDivElement>()
  // Hydration can replace individual cards when a decision settles. Preserve
  // the original order and user selection across those component remounts.
  const order = new Map<string, number>()
  const [choice, choose] = createSignal<{ id?: string }>({})
  const rows = createMemo(() => {
    const unique = new Map<string, Card>()
    for (const card of cards()) {
      const id = card.read().id
      if (!unique.has(id)) unique.set(id, card)
    }
    return [...unique.values()].sort(
      (a, b) => (order.get(a.read().id) ?? 0) - (order.get(b.read().id) ?? 0)
    )
  })
  const count = (key: ReturnType<typeof bucket>) =>
    rows().filter((row) => bucket(row.read()) === key).length
  const pendingAfter = (current?: Card) => {
    const list = rows()
    const start = current ? list.indexOf(current) + 1 : 0
    return [...list.slice(start), ...list.slice(0, start)].find(
      (card) => bucket(card.read()) === "pending"
    )
  }
  const settled = (card: Card) =>
    ["completed", "skipped"].includes(bucket(card.read()))
  const selection = createMemo<Selection | undefined>((previous) => {
    const request = choice()
    const list = rows()
    if (list.length < 2) return
    if ("id" in request && !request.id && !count("pending"))
      return { choice: request }
    const manual = request !== previous?.choice
    const id = manual ? request.id : previous?.id
    let card = list.find((row) => row.read().id === id)
    if (
      !card ||
      (!manual && settled(card) && previous?.status !== bucket(card.read()))
    ) {
      card = pendingAfter(card) ?? list.find((row) => !settled(row))
    }
    return {
      id: card?.read().id,
      choice: request,
      status: card ? bucket(card.read()) : undefined,
    }
  })
  const active = () => rows().find((card) => card.read().id === selection()?.id)
  const labels = () => ({
    pending: t(msg("Pending")),
    completed: t(msg("Completed")),
    skipped: t(msg("Skipped")),
    failed: t(msg("Failed")),
    working: t(msg("In progress")),
    unconfirmed: t(msg("Unconfirmed")),
    unavailable: t(msg("Unavailable")),
  })
  // An immediate response can put the next recipient's Send or Don't send
  // under the same finger before a double tap finishes. Catch the second
  // pointer click before it can reach either native decision handler.
  let lastTap: { at: number; x: number; y: number } | undefined
  function guardDecision(event: MouseEvent) {
    if (
      !event.detail ||
      !(event.target instanceof Element) ||
      !event.target.closest("[data-send-decision]")
    )
      return
    const now = performance.now()
    const repeat =
      lastTap &&
      now - lastTap.at < 500 &&
      Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) <= 20
    lastTap = { at: now, x: event.clientX, y: event.clientY }
    if (repeat) {
      event.preventDefault()
      event.stopPropagation()
    }
  }
  function nextPending() {
    const next = pendingAfter(active())
    if (!next) return
    const id = next.read().id
    choose({ id })
    requestAnimationFrame(() => {
      if (active()?.read().id !== id) return
      const heading = host()?.querySelector<HTMLElement>(
        "[data-current-send] [data-tool-approval-title]"
      )
      if (!heading?.isConnected) return
      heading.tabIndex = -1
      heading.focus({ preventScroll: true })
      revealElement(heading, { block: "nearest" })
    })
  }
  const panel = () => (
    <section
      data-send-progress
      class="my-2 min-w-0 rounded-xl border border-border bg-card"
    >
      <div class="px-3 py-2">
        <div class="mb-2 flex items-center justify-between gap-2">
          <Show
            when={active()}
            fallback={
              <h3 class="font-medium">
                {t(msg("{{count}} messages"), { count: rows().length })}
              </h3>
            }
          >
            <select
              aria-label={t(msg("Review destination"))}
              class="min-h-11 flex-1 min-w-0 truncate rounded-md border border-border bg-background px-2 text-sm"
              onChange={(event) =>
                choose({
                  id: rows()[Number(event.currentTarget.value)]?.read().id,
                })
              }
            >
              {/* A decision can replace the mounted card without changing
                  the selected approval. Keep the native option stable. */}
              <For each={rows()} keyed={(card) => card.read().id}>
                {(row, index) => (
                  <option value={String(index())} selected={row() === active()}>
                    {index() + 1}/{rows().length} · {row().read().app} ·{" "}
                    {row().read().destination} —{" "}
                    {labels()[bucket(row().read())]}
                  </option>
                )}
              </For>
            </select>
          </Show>
          <Show
            when={count("pending") > 0}
            fallback={
              <button
                type="button"
                class="min-h-11 text-sm underline"
                onClick={() =>
                  choose({ id: active() ? undefined : rows()[0]?.read().id })
                }
              >
                {active() ? t(msg("Collapse")) : t(msg("Review messages"))}
              </button>
            }
          >
            <button
              type="button"
              class="min-h-11 shrink-0 rounded-md px-2 text-sm font-medium hover:bg-muted focus-visible:ring-2"
              onClick={nextPending}
            >
              <T>Next pending</T>
            </button>
          </Show>
        </div>
        <div
          role="status"
          aria-atomic="true"
          class="flex flex-wrap gap-x-3 gap-y-1 text-xs tabular-nums text-muted-foreground"
        >
          <span class="font-medium text-foreground">
            {count("pending")} <T>pending</T>
          </span>
          <span>
            {count("completed")} <T>completed</T>
          </span>
          <span>
            {count("skipped")} <T>skipped</T>
          </span>
          <span>
            {count("failed")} <T>failed</T>
          </span>
          <Show when={count("working") > 0}>
            <span>
              {count("working")} <T>in progress</T>
            </span>
          </Show>
          <Show when={count("unconfirmed") > 0}>
            <span>
              {count("unconfirmed")} <T>unconfirmed</T>
            </span>
          </Show>
          <Show when={count("unavailable") > 0}>
            <span>
              {count("unavailable")} <T>unavailable</T>
            </span>
          </Show>
        </div>
      </div>
      <div
        ref={(element: HTMLDivElement) => {
          element.addEventListener("click", guardDecision, true)
          setHost(element)
        }}
        class="[&_[data-tool-approval]]:my-0 [&_[data-tool-approval]]:border-x-0 [&_[data-tool-approval]]:border-b-0"
      />
    </section>
  )
  const group: Group = {
    register(card, id) {
      if (!order.has(id)) order.set(id, order.size)
      setCards((list) => [...list, card])
      return () => setCards((list) => list.filter((item) => item !== card))
    },
    first: () => (rows().length > 1 ? rows()[0] : undefined),
    selected: () => active(),
    host,
    panel,
  }
  return <Review value={group}>{props.children}</Review>
}
