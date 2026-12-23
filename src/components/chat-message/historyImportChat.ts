import {
  type Accessor,
  createContext,
  createEffect,
  createMemo,
  createSignal,
  untrack,
  useContext,
} from "solid-js"
import type { ActiveGraphState } from "@/hooks/useActiveGraph"
import type { PendingAgentThread } from "@/hooks/usePendingAgentThread"
import type { HistoryImportIntent } from "@/lib/chatHistoryIntent"
import { track } from "@/lib/analytics"
import type { PassportVendorID } from "@/api/passport"
import { hasHistoryImport } from "./historyImportSession"

// Unlike generated card actions this capability only exists between the
// private feed and its own composer. Nothing in a message, tool result or
// URL can supply an import job id or invoke a commit.
export function privateHistoryScope(
  uid: string | undefined,
  graph: ActiveGraphState,
  host: string,
  thread: string | null,
  pending: PendingAgentThread | null
): string | null {
  if (
    !uid ||
    !graph.ready ||
    !graph.canWrite ||
    graph.status !== "main" ||
    graph.kgID ||
    graph.companyID ||
    graph.alias !== "main" ||
    host !== "main" ||
    (pending && pending.agentId !== "main")
  )
    return null
  const draft = pending && !pending.main && !pending.continueMain
  return JSON.stringify([
    uid,
    graph.alias,
    thread ?? (draft ? "draft:main" : "main"),
  ])
}

function turn(scope: string, input: HistoryImportIntent, prompt = "") {
  const [request, setRequest] = createSignal(prompt)
  return { scope, ...input, request, setRequest }
}
type Turn = ReturnType<typeof turn>

export function createHistoryImportChat(
  scope: Accessor<string | null>,
  reveal: () => void
) {
  const [selection, setSelection] = createSignal<Turn | undefined>(undefined, {
    equals: false,
  })
  const current = createMemo(() => {
    const key = scope()
    if (!key) return
    const selected = selection()
    if (selected?.scope === key) return selected
    if (hasHistoryImport(key)) return turn(key, {})
  })

  // A File is held only by the originating conversation. On return a
  // server-side preview can resume, but an unsubmitted export is gone.
  createEffect(scope, (key) => {
    const existing = untrack(selection)
    if (existing && existing.scope !== key) setSelection(undefined)
  })

  function present(input: HistoryImportIntent, prompt = "") {
    const key = scope()
    if (!key) return false
    const before = current()
    // Reveal a running or resumable job without consuming a new prompt.
    // Returning false preserves the draft for the next import.
    if (
      before &&
      (hasHistoryImport(key) ||
        (before.request() && before.file) ||
        (before.vendor &&
          input.vendor &&
          before.vendor !== input.vendor &&
          (before.file || before.request())))
    ) {
      reveal()
      return !input.file && before.request() === prompt
    }
    if (before && !input.file && before.file) {
      before.setRequest(prompt)
    } else {
      setSelection(turn(key, input, prompt || before?.request()))
    }
    reveal()
    return true
  }

  function dismiss(item: Turn) {
    if (current() === item) setSelection(undefined)
  }

  // Attribute one *inspected* recall to the explicit new thread. A click on
  // Try, or a reply with an unrelated memory, is not proof of retrieval.
  let trial:
    | { draft: PendingAgentThread; vendor: PassportVendorID; target?: string }
    | undefined
  function tryHistory(
    vendor: PassportVendorID | "",
    draft: PendingAgentThread
  ) {
    trial = vendor ? { vendor, draft } : undefined
  }
  function created(draft: PendingAgentThread, uid: string, id: string) {
    if (trial?.draft === draft) trial.target = JSON.stringify([uid, "main", id])
  }
  function recalled(source?: string) {
    if (
      !trial?.target ||
      trial.target !== scope() ||
      !source?.startsWith(`import:${trial.vendor}:`)
    )
      return
    track("passport", {
      action: "first_recall",
      source: "chat",
      vendor: trial.vendor,
    })
    trial = undefined
  }
  return { current, scope, present, dismiss, tryHistory, created, recalled }
}

export const HistoryImportContext = createContext<ReturnType<
  typeof createHistoryImportChat
> | null>(null)
export const useHistoryImportChat = () => useContext(HistoryImportContext)
