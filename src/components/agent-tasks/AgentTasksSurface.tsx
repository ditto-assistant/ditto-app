import { createSignal, Show } from "solid-js"
import {
  V2FilesDesktopActions,
  V2FilesFolderBrowser,
} from "@/components/v2/V2FilesSurface"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import {
  agentTasksReturnSurface,
  returnFromAgentTasks,
} from "@/hooks/useHomeScreen"
import { V2Icon } from "@/components/v2/V2Brand"
import { runAfterSurfaceLeave } from "@/lib/surfaceLeaveGuard"
import { msg, T, useT } from "@/i18n"
import { V2_DESKTOP_MEDIA_QUERY } from "@/lib/v2Shell"
import { AgentJobsList } from "./AgentJobsList"

export function AgentTasksSurface() {
  const t = useT()
  const isDesktop = useMediaQuery(V2_DESKTOP_MEDIA_QUERY)
  const canReturnToConversation = () =>
    ["chat", "new-chat", "temporary"].includes(agentTasksReturnSurface())
  const [createActionTarget, setCreateActionTarget] =
    createSignal<HTMLElement>()
  const [statusActionTarget, setStatusActionTarget] =
    createSignal<HTMLElement>()

  return (
    <section
      class="v2-depth-surface v2-files-surface v2-tasks-surface"
      aria-label={t(msg("Tasks"))}
      data-main-surface="agent-tasks"
    >
      <div class="v2-files-workspace">
        <div class="v2-files-library-pane">
          <div
            class="overflow-y-auto native-bottom-reachability-scroll"
            classList={{
              "v2-storage-overview": isDesktop(),
              "v2-depth-scroll": !isDesktop(),
            }}
          >
            <Show when={!isDesktop()}>
              <V2FilesFolderBrowser layout="carousel" tasksSelected />
            </Show>
            <div class="v2-storage-files-tray v2-tasks-files-tray">
              <Show when={canReturnToConversation()}>
                <button
                  type="button"
                  class="v2-surface-return-button"
                  onClick={() => runAfterSurfaceLeave(returnFromAgentTasks)}
                >
                  <V2Icon name="back" />
                  <T>Back to conversation</T>
                </button>
              </Show>
              <header
                class="v2-storage-file-heading"
                classList={{ "is-desktop": isDesktop() }}
              >
                <div>
                  <h2
                    class="text-xl font-semibold tracking-tight"
                    classList={{ "sr-only": !isDesktop() }}
                  >
                    <T>Tasks</T>
                  </h2>
                  <div
                    ref={setStatusActionTarget}
                    class="min-w-0 max-w-48"
                    classList={{ hidden: isDesktop() }}
                  />
                </div>
                <div class="flex min-w-0 items-center justify-end gap-2">
                  <div ref={setCreateActionTarget} class="shrink-0" />
                  <Show when={isDesktop()}>
                    <V2FilesDesktopActions tasksSelected />
                  </Show>
                </div>
              </header>
              <div class="v2-tasks-folder-content">
                {/* Keep task content mounted while its creation action moves
                    between the desktop header and the mobile list. */}
                <AgentJobsList
                  createActionTarget={
                    isDesktop() ? createActionTarget() : undefined
                  }
                  statusActionTarget={
                    isDesktop() ? undefined : statusActionTarget()
                  }
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
