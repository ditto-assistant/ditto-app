import { createMemo, createSignal, onCleanup, onMount, Show } from "solid-js"
import { useRunningJobCount } from "@/hooks/useAgentJobs"
import { mainSurface } from "@/hooks/useHomeScreen"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { getActivityIslandDeviceContext } from "@/lib/activityIslandDevice"
import { V2Icon } from "@/components/v2/V2Brand"
import {
  toggleV2CardSurface,
  v2CardAttentionCount,
  v2CardSurfaceView,
} from "@/components/v2/v2CardSurfaceState"

const surfaceNames = {
  "agent-tasks": "Tasks",
  chat: "Chat",
  files: "Files",
  friends: "Friends",
  memories: "Memories",
  "new-chat": "Chats",
  search: "Search",
  settings: "Account",
} as const

export default function V2ActivityIsland() {
  const [expanded, setExpanded] = createSignal(false)
  const { count: runningJobCount } = useRunningJobCount()
  const surfaces = useSurfaceCoordinator()
  const deviceContext = getActivityIslandDeviceContext()
  const cardsActive = () =>
    v2CardAttentionCount() > 0 && v2CardSurfaceView() === "cards"
  let rootRef: HTMLDivElement | undefined
  const setRootRef = (element: HTMLDivElement): void => {
    rootRef = element
  }

  const context = createMemo(() => {
    const count = runningJobCount()
    if (count > 0) {
      return {
        kicker: "Background work",
        title: `${count} ${count === 1 ? "task" : "tasks"} running`,
        detail: "Ditto is continuing the work without displacing this screen.",
        action: "Open tasks",
        live: "Live",
      }
    }

    const surface = surfaceNames[mainSurface()]
    return {
      kicker: "Ready",
      title: `${surface} is up to date`,
      detail: "Ditto will surface relevant work here when something changes.",
      action:
        mainSurface() === "new-chat" ? "Message Ditto" : `Stay in ${surface}`,
      live: "Ready",
    }
  })

  const runAction = (): void => {
    if (runningJobCount() > 0) {
      surfaces.openAgentTasks()
    } else if (mainSurface() === "new-chat") {
      surfaces.openMainAgent()
    }
    setExpanded(false)
  }

  onMount(() => {
    const handlePointerDown = (event: PointerEvent): void => {
      if (expanded() && rootRef && !rootRef.contains(event.target as Node)) {
        setExpanded(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && expanded()) setExpanded(false)
    }
    document.addEventListener("pointerdown", handlePointerDown)
    document.addEventListener("keydown", handleKeyDown)
    onCleanup(() => {
      document.removeEventListener("pointerdown", handlePointerDown)
      document.removeEventListener("keydown", handleKeyDown)
    })
  })

  return (
    <div
      ref={setRootRef}
      class="v2-island-anchor"
      classList={{ "is-expanded": expanded() }}
      data-device-context={deviceContext.runtime}
      data-native-runtime={deviceContext.isNative ? "true" : "false"}
      data-safe-area-aware={deviceContext.safeAreaAware ? "true" : "false"}
      data-hardware-replica="false"
    >
      <button
        type="button"
        class="v2-island-toggle"
        classList={{ "is-cards-active": cardsActive() }}
        aria-expanded={v2CardAttentionCount() > 0 ? cardsActive() : expanded()}
        aria-controls={
          v2CardAttentionCount() > 0
            ? "v2-attention-card-surface"
            : "v2-island-panel"
        }
        aria-label={
          v2CardAttentionCount() > 0
            ? cardsActive()
              ? "Show chat"
              : `Show ${v2CardAttentionCount()} ${v2CardAttentionCount() === 1 ? "card" : "cards"} needing attention`
            : expanded()
              ? "Close Ditto activity"
              : "Open Ditto activity"
        }
        onClick={() => {
          if (v2CardAttentionCount() > 0) {
            setExpanded(false)
            toggleV2CardSurface()
            return
          }
          setExpanded((value) => !value)
        }}
      >
        <span class="v2-island-mark" aria-hidden="true">
          <V2Icon name="bolt" />
        </span>
        <span class="v2-island-summary">
          {v2CardAttentionCount() > 0
            ? "@ditto"
            : runningJobCount() > 0
              ? `${runningJobCount()} active`
              : "@ditto"}
        </span>
        <Show when={v2CardAttentionCount() > 0}>
          <span class="v2-island-card-count" aria-hidden="true">
            {v2CardAttentionCount()}
          </span>
        </Show>
        <Show when={runningJobCount() > 0 && v2CardAttentionCount() === 0}>
          <span class="v2-island-live-dot" aria-hidden="true" />
        </Show>
      </button>

      <section
        id="v2-island-panel"
        class="v2-island-panel"
        aria-hidden={!expanded() || v2CardAttentionCount() > 0}
        inert={!expanded() || v2CardAttentionCount() > 0 ? true : undefined}
        aria-live="polite"
      >
        <div class="v2-island-panel-heading">
          <span>
            <small>{context().kicker}</small>
            <strong>{context().title}</strong>
          </span>
          <b>{context().live}</b>
        </div>
        <p>{context().detail}</p>
        <button type="button" class="v2-island-action" onClick={runAction}>
          <span>{context().action}</span>
          <V2Icon name="forward" />
        </button>
      </section>
    </div>
  )
}
