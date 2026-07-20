import { createMemo, createSignal, onCleanup, onMount, Show } from "solid-js"
import { useRunningJobCount } from "@/hooks/useAgentJobs"
import { mainSurface, requestAgentTasks } from "@/hooks/useHomeScreen"
import { getActivityIslandDeviceContext } from "@/lib/activityIslandDevice"
import { V2Icon } from "@/components/v2/V2Brand"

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
  const deviceContext = getActivityIslandDeviceContext()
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
      requestAgentTasks()
    } else if (mainSurface() === "new-chat") {
      document
        .querySelector<HTMLTextAreaElement>(
          'textarea[placeholder*="Message Ditto"]'
        )
        ?.focus()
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
        aria-expanded={expanded()}
        aria-controls="v2-island-panel"
        aria-label={expanded() ? "Close Ditto activity" : "Open Ditto activity"}
        onClick={() => setExpanded((value) => !value)}
      >
        <span class="v2-island-mark" aria-hidden="true">
          <V2Icon name="bolt" />
        </span>
        <span class="v2-island-summary">
          {runningJobCount() > 0 ? `${runningJobCount()} active` : "Ditto"}
        </span>
        <Show when={runningJobCount() > 0}>
          <span class="v2-island-live-dot" aria-hidden="true" />
        </Show>
      </button>

      <section
        id="v2-island-panel"
        class="v2-island-panel"
        aria-hidden={!expanded()}
        inert={!expanded() ? true : undefined}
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
