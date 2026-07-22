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

  createEffect(() => {
    const active = directory.activeWorkspace()
    if (active) setMode(workspaceModeForGraph(active))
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

  return (
    <section class="v2-workspace-context" aria-label="Workspace context">
      <div class="v2-workspace-pill" aria-label="Life or Work">
        <button
          type="button"
          classList={{ "is-selected": mode() === "life" }}
          aria-pressed={mode() === "life"}
          disabled={
            directory.isPending() || directory.lifeWorkspaces().length === 0
          }
          onClick={() => selectMode("life")}
        >
          Life
        </button>
        <button
          type="button"
          classList={{ "is-selected": mode() === "work" }}
          aria-pressed={mode() === "work"}
          disabled={
            directory.isPending() || directory.workWorkspaces().length === 0
          }
          title={
            !directory.isPending() && directory.workWorkspaces().length === 0
              ? "No company workspaces are available"
              : undefined
          }
          onClick={() => selectMode("work")}
        >
          Work
        </button>
      </div>

      <Show
        when={!directory.isPending()}
        fallback={
          <div class="v2-workspace-loading" role="status">
            Loading workspaces…
          </div>
        }
      >
        <Show
          when={visibleWorkspaces().length > 0}
          fallback={
            <p class="v2-workspace-empty">
              {directory.error()
                ? "Workspaces could not be loaded."
                : "No workspaces are available here."}
            </p>
          }
        >
          <div
            class="v2-workspace-switcher"
            aria-label={`${mode() === "life" ? "Life" : "Work"} workspaces`}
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
      </Show>
    </section>
  )
}

export function V2SidebarWorkspaceSummary() {
  const directory = useWorkspaceDirectory()
  const active = () => directory.activeWorkspace()
  const mode = () => (active() ? workspaceModeForGraph(active()!) : "life")
  const detail = () => {
    const workspace = active()
    if (!workspace) {
      return directory.error()
        ? "Workspace unavailable"
        : "Loading your workspace"
    }
    if (!workspace.canWrite && workspace.canRead) return "Read-only workspace"
    if (workspace.isMain) return "Your private workspace"
    return workspace.companyID ? "Company workspace" : "Active workspace"
  }

  return (
    <section class="v2-sidebar-workspace-card" aria-live="polite">
      <small>{mode() === "life" ? "Life workspace" : "Work workspace"}</small>
      <strong>{active() ? workspaceLabel(active()!) : "Personal"}</strong>
      <span>{detail()}</span>
    </section>
  )
}
