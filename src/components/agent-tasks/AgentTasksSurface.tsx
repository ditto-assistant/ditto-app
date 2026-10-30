import { createSignal, Show } from "solid-js"
import {
  FilesDesktopActions,
  FilesFolderBrowser,
} from "@/components/files/FilesSurface"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { msg, T, useT } from "@/i18n"
import { DESKTOP_MEDIA_QUERY } from "@/lib/shell"
import { AgentJobsList } from "./AgentJobsList"

export function AgentTasksSurface() {
  const t = useT()
  const isDesktop = useMediaQuery(DESKTOP_MEDIA_QUERY)
  const [createActionTarget, setCreateActionTarget] =
    createSignal<HTMLElement>()
  const [statusActionTarget, setStatusActionTarget] =
    createSignal<HTMLElement>()

  return (
    <section
      class="depth-surface files-surface v2-tasks-surface"
      aria-label={t(msg("Tasks"))}
      data-main-surface="agent-tasks"
    >
      <div class="files-workspace">
        <div class="files-library-pane">
          <div
            class={[
              "overflow-y-auto native-bottom-reachability-scroll",
              {
                "storage-overview": isDesktop(),
                "depth-scroll": !isDesktop(),
              },
            ]}
          >
            <Show when={!isDesktop()}>
              <FilesFolderBrowser layout="carousel" tasksSelected />
            </Show>
            <div class="storage-files-tray tasks-files-tray">
              <header
                class={["storage-file-heading", { "is-desktop": isDesktop() }]}
              >
                <div>
                  <h2
                    class={[
                      "text-xl font-semibold tracking-tight",
                      { "sr-only": !isDesktop() },
                    ]}
                  >
                    <T>Tasks</T>
                  </h2>
                  <div
                    ref={setStatusActionTarget}
                    class={["min-w-0 max-w-48", { hidden: isDesktop() }]}
                  />
                </div>
                <div class="flex min-w-0 items-center justify-end gap-2">
                  <div ref={setCreateActionTarget} class="shrink-0" />
                  <Show when={isDesktop()}>
                    <FilesDesktopActions tasksSelected />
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
