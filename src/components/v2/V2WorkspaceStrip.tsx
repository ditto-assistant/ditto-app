import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import { V2Icon } from "@/components/v2/V2Brand"
import {
  useWorkspaceDirectory,
  workspaceLabel,
  type WorkspaceMode,
  workspaceModeForGraph,
} from "@/hooks/useWorkspaceDirectory"

export default function V2WorkspaceStrip() {
  const directory = useWorkspaceDirectory()
  const [mode, setMode] = createSignal<WorkspaceMode>("life")

  const availableModes = createMemo<WorkspaceMode[]>(() => {
    const modes: WorkspaceMode[] = []
    if (directory.lifeWorkspaces().length > 0) modes.push("life")
    if (directory.workWorkspaces().length > 0) modes.push("work")
    return modes
  })

  createEffect(() => {
    if (directory.isPending()) return

    const active = directory.activeWorkspace()
    if (active) {
      const activeMode = workspaceModeForGraph(active)
      if (availableModes().includes(activeMode)) {
        setMode(activeMode)
        return
      }
    }

    const firstAvailableMode = availableModes()[0]
    if (firstAvailableMode && !availableModes().includes(mode())) {
      setMode(firstAvailableMode)
    }
  })

  const visibleWorkspaces = createMemo(() =>
    mode() === "life" ? directory.lifeWorkspaces() : directory.workWorkspaces()
  )

  const selectMode = (nextMode: WorkspaceMode): void => {
    const candidates =
      nextMode === "life"
        ? directory.lifeWorkspaces()
        : directory.workWorkspaces()
    if (candidates.length === 0) return
    setMode(nextMode)
    const active = directory.activeWorkspace()
    if (!active || workspaceModeForGraph(active) !== nextMode) {
      directory.selectWorkspace(candidates[0])
    }
  }

  const hasModeChoice = createMemo(() => availableModes().length > 1)
  const hasWorkspaceChoice = createMemo(() => visibleWorkspaces().length > 1)
  const hasVisibleChoice = createMemo(
    () => !directory.isPending() && (hasModeChoice() || hasWorkspaceChoice())
  )

  return (
    <Show when={hasVisibleChoice()}>
      <section class="v2-workspace-context" aria-label="Workspace context">
        <Show when={hasModeChoice()}>
          <div
            class="v2-workspace-pill"
            aria-label="Life or Work"
            data-option-count={availableModes().length}
          >
            <For each={availableModes()}>
              {(availableMode) => (
                <button
                  type="button"
                  classList={{ "is-selected": mode() === availableMode }}
                  aria-pressed={mode() === availableMode}
                  onClick={() => selectMode(availableMode)}
                >
                  {availableMode === "life" ? "Life" : "Work"}
                </button>
              )}
            </For>
          </div>
        </Show>

        <Show when={hasWorkspaceChoice()}>
          <div
            class="v2-workspace-switcher"
            aria-label={`${mode() === "life" ? "Life" : "Work"} workspaces`}
            data-option-count={visibleWorkspaces().length}
          >
            <For each={visibleWorkspaces()}>
              {(workspace) => {
                const selected = () =>
                  directory.activeWorkspace()?.kgID === workspace.kgID
                return (
                  <button
                    type="button"
                    class="v2-workspace-choice"
                    classList={{ "is-selected": selected() }}
                    aria-pressed={selected()}
                    onClick={() => directory.selectWorkspace(workspace)}
                  >
                    <span>{workspaceLabel(workspace)}</span>
                    <Show when={!workspace.canWrite && workspace.canRead}>
                      <V2Icon name="lock" label="Read only" />
                    </Show>
                  </button>
                )
              }}
            </For>
          </div>
        </Show>
      </section>
    </Show>
  )
}
