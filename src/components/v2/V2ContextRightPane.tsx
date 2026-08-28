import { Suspense } from "solid-js"
import { Files, ListChecks, X } from "lucide-solid"
import { AgentJobsList } from "@/components/agent-tasks/AgentJobsList"
import { V2FilesRightPaneContent } from "@/components/v2/V2FilesRightPane"
import { useV2FilesDirectory } from "@/components/v2/V2FilesDirectory"
import {
  rightPaneTab,
  type RightPaneTab,
  setRightPaneTab,
  setRightSidebarOpen,
} from "@/hooks/useArtifactViewer"
import { msg, T, useT } from "@/i18n"
import { withScrollPreservationSync } from "@/lib/scroll-preservation"

export default function V2ContextRightPane() {
  const directory = useV2FilesDirectory()
  const t = useT()
  let filesTabRef: HTMLButtonElement | undefined
  let tasksTabRef: HTMLButtonElement | undefined
  const selectTab = (tab: RightPaneTab): void => {
    if (rightPaneTab() === tab) return
    withScrollPreservationSync(() => setRightPaneTab(tab))
  }
  const selectAndFocusTab = (tab: RightPaneTab): void => {
    selectTab(tab)
    if (tab === "files") filesTabRef?.focus()
    else tasksTabRef?.focus()
  }
  const handleTabKeyDown = (event: KeyboardEvent): void => {
    let nextTab: RightPaneTab | null = null
    switch (event.key) {
      case "ArrowLeft":
      case "ArrowRight":
        nextTab = rightPaneTab() === "files" ? "agent-tasks" : "files"
        break
      case "Home":
        nextTab = "files"
        break
      case "End":
        nextTab = "agent-tasks"
        break
    }
    if (!nextTab) return
    event.preventDefault()
    selectAndFocusTab(nextTab)
  }
  const closePane = (): void => {
    if (rightPaneTab() === "files") {
      directory.showList()
      return
    }
    withScrollPreservationSync(() => setRightSidebarOpen(false))
  }

  return (
    <aside
      class="relative z-20 col-start-2 row-start-1 row-end-3 flex min-h-0 min-w-0 flex-col overflow-hidden border-l border-border bg-background"
      aria-label={t(msg("Context pane"))}
      role="complementary"
      data-testid="v2-context-right-pane"
    >
      <div class="flex min-h-12 shrink-0 items-center justify-between gap-2 border-b border-border px-2">
        <div
          class="flex min-w-0 items-center gap-1"
          role="tablist"
          aria-label={t(msg("Context"))}
        >
          <button
            ref={(element) => {
              filesTabRef = element
            }}
            id="v2-context-tab-files"
            type="button"
            role="tab"
            aria-controls="v2-context-panel-files"
            aria-selected={rightPaneTab() === "files"}
            tabindex={rightPaneTab() === "files" ? 0 : -1}
            class="flex h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground aria-selected:bg-muted aria-selected:text-foreground"
            onClick={() => selectTab("files")}
            onKeyDown={handleTabKeyDown}
          >
            <Files class="h-4 w-4" aria-hidden="true" />
            <T>Files</T>
          </button>
          <button
            ref={(element) => {
              tasksTabRef = element
            }}
            id="v2-context-tab-agent-tasks"
            type="button"
            role="tab"
            aria-controls="v2-context-panel-agent-tasks"
            aria-selected={rightPaneTab() === "agent-tasks"}
            tabindex={rightPaneTab() === "agent-tasks" ? 0 : -1}
            class="flex h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground aria-selected:bg-muted aria-selected:text-foreground"
            onClick={() => selectTab("agent-tasks")}
            onKeyDown={handleTabKeyDown}
          >
            <ListChecks class="h-4 w-4" aria-hidden="true" />
            <T>Tasks</T>
          </button>
        </div>
        <button
          type="button"
          class="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          aria-label={t(msg("Close context pane"))}
          onClick={closePane}
        >
          <X class="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div
        id="v2-context-panel-files"
        class="flex min-h-0 flex-1 flex-col overflow-hidden"
        role="tabpanel"
        aria-labelledby="v2-context-tab-files"
        hidden={rightPaneTab() !== "files"}
        inert={rightPaneTab() !== "files"}
      >
        <V2FilesRightPaneContent />
      </div>
      <div
        id="v2-context-panel-agent-tasks"
        class="min-h-0 flex-1 overflow-y-auto bg-background"
        role="tabpanel"
        aria-labelledby="v2-context-tab-agent-tasks"
        hidden={rightPaneTab() !== "agent-tasks"}
        inert={rightPaneTab() !== "agent-tasks"}
      >
        <Suspense
          fallback={
            <div
              class="flex min-h-full items-center justify-center text-sm text-muted-foreground"
              role="status"
            >
              <T>Opening tasks…</T>
            </div>
          }
        >
          <AgentJobsList />
        </Suspense>
      </div>
    </aside>
  )
}
