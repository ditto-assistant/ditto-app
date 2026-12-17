import {
  createContext,
  createEffect,
  createMemo,
  createSignal,
  Show,
  useContext,
} from "solid-js"
import type { JSX } from "@solidjs/web"
import { T } from "@/i18n"
import { revealElement } from "@/lib/chat/scrollController"
import type { TelegramCardState } from "./TelegramSendApproval"

type Entry = {
  id: string
  state: TelegramCardState
  confirmed: boolean
  failedDelivery: boolean
  heading: () => HTMLElement | undefined
}

const Register = createContext<((entry: Entry) => () => void) | null>(null)

export function useSendProgress(read: () => Entry) {
  const register = useContext(Register)
  if (register) createEffect(read, (entry) => register(entry))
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

// Scope navigation to this answer. The summary has no access to decisions
// or message text, and duplicate presentations count once per approval.
export function SendProgress(props: { children: JSX.Element }) {
  const [entries, setEntries] = createSignal<Entry[]>([])
  const register = (entry: Entry) => {
    setEntries((rows) => [...rows, entry])
    return () => setEntries((rows) => rows.filter((row) => row !== entry))
  }
  const rows = createMemo(() => [
    ...new Map(entries().map((row) => [row.id, row])).values(),
  ])
  const count = (key: ReturnType<typeof bucket>) =>
    rows().filter((row) => bucket(row) === key).length
  let bar: HTMLDivElement | undefined
  let last: HTMLElement | undefined
  function next() {
    const headings = rows()
      .filter((row) => bucket(row) === "pending")
      .map((row) => row.heading())
      .filter((node): node is HTMLElement => !!node?.isConnected)
    headings.sort((a, b) =>
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
    )
    const target =
      headings.find(
        (node) =>
          !last?.isConnected ||
          Boolean(
            last.compareDocumentPosition(node) &
            Node.DOCUMENT_POSITION_FOLLOWING
          )
      ) ?? headings[0]
    if (!target) return
    last = target
    target.focus({ preventScroll: true })
    revealElement(target, {
      block: "start",
      insetPx: (bar?.offsetHeight ?? 0) + 32,
    })
  }
  return (
    <Register value={register}>
      <Show when={rows().length > 1}>
        <div
          ref={bar}
          data-send-progress
          class="sticky top-0 z-10 flex items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-1 shadow-sm"
        >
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
          <Show when={count("pending") > 0}>
            <button
              type="button"
              class="min-h-11 shrink-0 rounded-md px-2 text-sm font-medium hover:bg-muted focus-visible:ring-2"
              onClick={next}
            >
              <T>Next pending</T>
            </button>
          </Show>
        </div>
      </Show>
      {props.children}
    </Register>
  )
}
