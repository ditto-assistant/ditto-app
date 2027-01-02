import { createSignal, For, onCleanup, Show } from "solid-js"
import {
  getAutomationRun,
  listAutomationRuns,
  type ProposedAction,
} from "@/api/automations"
import { sovereignHttpTransport } from "@/api/sovereignMemory"
import { SovereignFactsUnlock } from "@/components/memories/SovereignFactsUnlock"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import {
  sovereignPlatform,
  useSovereignMemoryEnabled,
} from "@/hooks/useSovereignMemory"
import { T } from "@/i18n"
import { runRecall, searchDevice } from "@/lib/sovereign/deviceRecall"
import { openFactSession } from "@/lib/sovereign/facts"
import { createBrowserDeviceStore } from "@heyditto/sovereign-memory/opfsStore"
import {
  recallWindow,
  repeatQueries,
  waitForRecall,
} from "@/lib/sovereign/scheduledRecall"
import type { UnlockRequest } from "@heyditto/sovereign-memory/unlock"

export function ScheduledRecall(props: { action: ProposedAction }) {
  const { user } = useAuth()
  const enabled = useSovereignMemoryEnabled()
  // Remount on a new action, changed query or owner. The grant never enters a query cache.
  const scope = () => {
    const a = props.action
    if (!enabled() || user()?.uid !== a.userId) return
    const queries = repeatQueries(a)
    if (queries)
      return JSON.stringify([a.userId, a.automationId, a.runId, a.id, queries])
  }
  return (
    <Show keyed when={scope()}>
      {(key) => <Grant action={props.action} current={() => scope() === key} />}
    </Show>
  )
}

function Grant(props: { action: ProposedAction; current: () => boolean }) {
  const [phase, setPhase] = createSignal<
    "idle" | "confirm" | "waiting" | "failed" | "ready" | "show" | "expired"
  >("idle")
  const [results, setResults] = createSignal<string[]>([])
  let generation = 0
  let deadline: ReturnType<typeof setTimeout> | undefined
  let wake: ReturnType<typeof setTimeout> | undefined
  const stop = (next: "idle" | "failed" | "expired" = "idle") => {
    generation++
    clearTimeout(deadline)
    clearTimeout(wake)
    setResults([])
    setPhase(next)
  }
  const hide = () => {
    if (document.hidden) stop()
  }
  document.addEventListener("visibilitychange", hide)
  const leave = () => stop()
  window.addEventListener("pagehide", leave)
  onCleanup(() => {
    generation++
    clearTimeout(deadline)
    clearTimeout(wake)
    document.removeEventListener("visibilitychange", hide)
    window.removeEventListener("pagehide", leave)
  })
  const unlock = async (request: UnlockRequest) => {
    const attempt = ++generation
    const uid = props.action.userId
    const live = () =>
      attempt === generation && props.current() && !document.hidden
    const ctx = {
      uid,
      current: live,
      store: createBrowserDeviceStore(),
      platform: sovereignPlatform(),
      transport: sovereignHttpTransport,
    }
    if (!live() || !(await ctx.store.loadDevice(uid)))
      throw new Error("Device unavailable")
    const session = await openFactSession(ctx, request)
    if (live()) arm(ctx, session)
  }

  function arm(
    ctx: Parameters<typeof openFactSession>[0],
    session: Awaited<ReturnType<typeof openFactSession>>
  ) {
    const until = Date.now() + recallWindow
    const current = () => ctx.current() && Date.now() < until
    const poll = waitForRecall(props.action, {
      current,
      now: Date.now,
      runs: listAutomationRuns,
      detail: getAutomationRun,
      execute: (action) =>
        runRecall({ ...ctx, current }, action, (queries) =>
          searchDevice(session, queries)
        ),
    })
    setPhase("waiting")
    deadline = setTimeout(() => stop("expired"), recallWindow)
    const tick = async () => {
      if (!current()) return
      try {
        const found = await poll()
        if (!current()) return
        if (found) {
          stop()
          setResults(found)
          setPhase("ready")
          deadline = setTimeout(() => stop(), 60000)
        } else wake = setTimeout(() => void tick(), 30000)
      } catch {
        if (current()) stop("failed")
      }
    }
    wake = setTimeout(() => void tick(), 30000)
  }
  return (
    <div class="mt-2 space-y-2 text-sm">
      <Show
        when={
          phase() === "idle" || phase() === "failed" || phase() === "expired"
        }
        fallback={
          <>
            <Show when={phase() === "confirm"}>
              <T>
                For 15 minutes, this device can run the next identical scheduled
                search in this workflow once. Keep this view visible. Only
                completion is shared. Results stay here for one minute.
              </T>
              <For each={repeatQueries(props.action)}>
                {(q) => <p class="break-all">{q}</p>}
              </For>
              <SovereignFactsUnlock vault unlock={unlock} />
            </Show>
            <Show when={phase() === "waiting"}>
              <T>
                Waiting for the next matching search. Leaving this view cancels
                permission.
              </T>
            </Show>
            <Show when={phase() === "ready"}>
              <Button onClick={() => setPhase("show")}>
                <T>View local results</T>
              </Button>
            </Show>
            <Show when={phase() === "show"}>
              <For each={results()} fallback={<T>No matching facts</T>}>
                {(v) => <p class="break-all">{v}</p>}
              </For>
            </Show>
            <Button onClick={() => stop()}>
              <T>Stop and clear</T>
            </Button>
          </>
        }
      >
        <Show when={phase() === "expired"}>
          <T>Permission expired.</T>
        </Show>
        <Show when={phase() === "failed"}>
          <T>Local search stopped. Check the latest run before trying again.</T>
        </Show>
        <Button onClick={() => setPhase("confirm")}>
          <T>Allow the next scheduled search</T>
        </Button>
      </Show>
    </div>
  )
}
