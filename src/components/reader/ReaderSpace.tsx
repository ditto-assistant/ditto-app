import { createSignal, For, onCleanup, onSettled, Show } from "solid-js"
import { ArrowUp, LockKeyhole, Settings2 } from "lucide-solid"
import { z } from "zod"
import type { KGGraph } from "@/api/kg"
import SpaceGraph from "@/components/space-graph/SpaceGraph"
import { DittoHTTPError } from "@/types/errors"
import { ask, loadGraph, type Turn } from "./reader"

const agentSchema = z.object({
  name: z.string().trim().min(1).max(40),
  focus: z.string().max(240),
})
type Agent = z.infer<typeof agentSchema>
function saved(key: string) {
  try {
    return agentSchema.parse(JSON.parse(localStorage.getItem(key) ?? "null"))
  } catch {
    return null
  }
}

// Mounted with a key for the viewer and graph. Turns never enter the shared
// session store, the personal memory graph or persistent browser storage.
export default function ReaderSpace(props: {
  uid: string
  kg: string
  label: string
}) {
  const controller = new AbortController()
  const scope = { uid: props.uid, kg: props.kg, signal: controller.signal }
  const key = JSON.stringify(["space-reader", scope.uid, scope.kg])
  const [agent, setAgent] = createSignal<Agent | null>(saved(key))
  const [editing, setEditing] = createSignal(false)
  const [graph, setGraph] = createSignal<KGGraph>()
  const [selected, setSelected] = createSignal<string>()
  const [history, setHistory] = createSignal<Turn[]>([])
  const [draft, setDraft] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const [expanded, setExpanded] = createSignal(false)
  const [error, setError] = createSignal("")
  let log: HTMLDivElement | undefined
  function reveal() {
    setExpanded(true)
    requestAnimationFrame(() => {
      if (log) log.scrollTop = log.scrollHeight
    })
  }
  function fail(err: unknown) {
    if (scope.signal.aborted) return
    if (err instanceof DittoHTTPError && [401, 403, 404].includes(err.status)) {
      controller.abort()
      setGraph(undefined)
      setHistory([])
      setDraft("")
      setError("This Space is unavailable. Reopen it to check access.")
    } else
      setError(
        err instanceof DittoHTTPError && err.status === 402
          ? "You need more credits to ask."
          : "Couldn’t load this response. Try again."
      )
  }
  async function refresh() {
    try {
      const latest = await loadGraph(scope)
      if (!scope.signal.aborted) {
        setGraph(latest)
        setError("")
      }
    } catch (err) {
      fail(err)
    }
  }
  onSettled(() => {
    void refresh()
    const check = () => {
      if (!document.hidden && !scope.signal.aborted) void refresh()
    }
    document.addEventListener("visibilitychange", check)
    onCleanup(() => {
      controller.abort()
      document.removeEventListener("visibilitychange", check)
    })
  })
  async function submit() {
    const text = draft().trim()
    if (!text || busy() || !graph()) return
    setBusy(true)
    setError("")
    try {
      const turn = await ask(
        scope,
        text,
        agent()?.focus ?? "",
        history(),
        selected()
      )
      if (scope.signal.aborted) return
      setHistory((items) => [...items, turn])
      setDraft("")
      reveal()
    } catch (err) {
      fail(err)
    } finally {
      setBusy(false)
    }
  }
  function save(value: Agent | null) {
    try {
      if (value) localStorage.setItem(key, JSON.stringify(value))
      else localStorage.removeItem(key)
    } catch {
      setError("This device couldn’t save your guide.")
      return
    }
    setAgent(value)
    setHistory([])
    setEditing(false)
  }
  return (
    <section
      class="flex h-full min-h-0 flex-col bg-background text-foreground"
      aria-label={props.label}
    >
      <div class="relative min-h-0 flex-1">
        <Show
          when={graph()}
          fallback={
            <div class="grid h-full place-items-center text-sm">
              {error() || "Loading graph…"}
            </div>
          }
        >
          {(data) => (
            <SpaceGraph
              memoryEdges
              data={data()}
              onSelect={(node) => setSelected(node?.id)}
            />
          )}
        </Show>
        <Show when={expanded() && history().length > 0}>
          <div class="absolute inset-x-0 bottom-0 z-20 mx-auto flex max-h-[85%] max-w-2xl flex-col rounded-t-2xl border border-border bg-background shadow-xl">
            <div class="flex items-center justify-between p-3 text-sm">
              <strong>Private chat</strong>
              <button
                type="button"
                disabled={busy()}
                onClick={() => setHistory([])}
              >
                Clear
              </button>
              <button type="button" onClick={() => setExpanded(false)}>
                Show graph
              </button>
            </div>
            <div
              ref={log}
              role="log"
              class="min-h-0 overflow-y-auto px-4 pb-4 text-sm leading-relaxed"
            >
              <For each={history()}>
                {(turn) => (
                  <article class="mb-4 break-words">
                    <p class="mb-2 ml-auto w-fit max-w-[90%] rounded-2xl bg-muted px-4 py-2">
                      {turn.question}
                    </p>
                    <Answer turn={turn} />
                  </article>
                )}
              </For>
            </div>
          </div>
        </Show>
      </div>
      <Show when={graph()}>
        <div class="mx-auto w-full max-w-2xl px-3 py-2">
          <Show when={editing()}>
            <form
              class="mb-3 grid gap-2 rounded-xl border border-border p-3 text-sm"
              onSubmit={(e) => {
                e.preventDefault()
                const data = new FormData(e.currentTarget)
                const value = agentSchema.safeParse(Object.fromEntries(data))
                if (value.success) save(value.data)
              }}
            >
              <strong>Your private guide for {props.label}</strong>
              <input
                class="rounded-lg border border-border bg-background p-2"
                name="name"
                placeholder="Guide name"
                aria-label="Guide name"
                required
                maxlength={40}
                value={agent()?.name ?? ""}
              />
              <textarea
                class="rounded-lg border border-border bg-background p-2"
                name="focus"
                aria-label="Guide focus"
                placeholder="What should your guide focus on?"
                maxlength={240}
                value={agent()?.focus ?? ""}
              />
              <p>Saved on this device. Changing guides clears this chat.</p>
              <div class="flex justify-between">
                <button type="submit">
                  {agent() ? "Save guide" : "Create guide"}
                </button>
                <Show when={agent()}>
                  <button type="button" onClick={() => save(null)}>
                    Remove guide
                  </button>
                </Show>
              </div>
            </form>
          </Show>
          <Show when={error()}>
            <p role="alert" class="text-sm">
              {error()}
            </p>
          </Show>
          <form
            class="flex items-center gap-2 rounded-2xl border border-border bg-muted px-3 py-1"
            onSubmit={(event) => {
              event.preventDefault()
              void submit()
            }}
          >
            <input
              class="h-11 min-w-0 flex-1 bg-transparent text-base"
              aria-label="Ask this Space"
              placeholder={
                busy()
                  ? "Reading sources…"
                  : history().length
                    ? "Ask a follow-up…"
                    : "Ask this Space…"
              }
              value={draft()}
              onInput={(e) => setDraft(e.currentTarget.value)}
              maxlength={800}
              disabled={busy()}
            />
            <button
              type="submit"
              aria-label="Ask"
              class="grid size-10 place-items-center rounded-full bg-primary text-primary-foreground disabled:opacity-40"
              disabled={busy() || editing() || !draft().trim()}
            >
              <ArrowUp size={18} />
            </button>
          </form>
          <div class="flex flex-wrap items-center justify-between gap-1 py-1 text-xs text-muted-foreground">
            <button
              class="flex items-center gap-1 py-2"
              type="button"
              disabled={busy()}
              onClick={() => setEditing(!editing())}
            >
              <Settings2 size={15} />
              {editing() ? "Close" : (agent()?.name ?? "Personalize guide")}
            </button>
            <Show when={history().length && !expanded()}>
              <button type="button" onClick={reveal}>
                Show chat
              </button>
            </Show>
            <span class="flex items-center gap-1">
              <LockKeyhole size={13} />
              Private until you leave · Your credits
            </span>
          </div>
        </div>
      </Show>
    </section>
  )
}

function Answer(props: { turn: Turn }) {
  const [selected, setSelected] = createSignal<number>()
  const source = () => props.turn.sources[selected() ?? -1]
  const toggle = (index: number) =>
    setSelected((old) => (old === index ? undefined : index))
  return (
    <>
      <p class="whitespace-pre-wrap">
        <For each={props.turn.answer.split(/(\[\d+\])/g)}>
          {(part) => {
            const index = Number(part.slice(1, -1)) - 1
            return /^\[\d+\]$/.test(part) && props.turn.sources[index] ? (
              <button
                type="button"
                class="font-medium underline"
                title={props.turn.sources[index].title}
                onClick={() => toggle(index)}
              >
                {part}
              </button>
            ) : (
              part
            )
          }}
        </For>
      </p>
      <Show when={source()}>
        {(node) => (
          <div class="mt-2 rounded-lg border border-border px-3 py-2">
            <strong>{node().title}</strong>
            <p class="mt-1 whitespace-pre-wrap text-muted-foreground">
              {node().description || node().title}
            </p>
          </div>
        )}
      </Show>
      <details class="mt-2 text-xs text-muted-foreground">
        <summary class="cursor-pointer">
          Sources ({props.turn.sources.length})
        </summary>
        <For each={props.turn.sources}>
          {(node, i) => (
            <button
              class="block py-2 text-left underline"
              type="button"
              onClick={() => toggle(i())}
            >
              [{i() + 1}] {node.title}
            </button>
          )}
        </For>
      </details>
    </>
  )
}
