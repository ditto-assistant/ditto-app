import { Loading, Show } from "solid-js"
import FilePreview from "@/components/files/FilePreview"
import { useFilesDirectory } from "@/components/files/FilesDirectory"
import { msg, T, useT } from "@/i18n"

export default function FilesRightPane() {
  const t = useT()
  return (
    <aside
      class="relative z-20 col-start-2 row-start-1 row-end-3 flex min-h-0 min-w-0 flex-col overflow-hidden border-l border-border bg-background"
      aria-label={t(msg("File preview"))}
      role="complementary"
      data-testid="v2-files-right-pane"
    >
      <FilesRightPaneContent />
    </aside>
  )
}

export function FilesRightPaneContent(
  props: {
    onBack?: () => void
    dismissStyle?: "back" | "close"
    onFullscreenChange?: (fullscreen: boolean) => void
    onOpenInLibrary?: () => void
  } = {}
) {
  const t = useT()
  const directory = useFilesDirectory()

  return (
    <div class="flex min-h-0 flex-1 flex-col overflow-hidden">
      <Loading
        fallback={
          <div
            class="flex min-h-0 flex-1 items-center justify-center text-sm text-muted-foreground"
            role="status"
          >
            <T>Opening file…</T>
          </div>
        }
      >
        <Show
          when={directory.previewTarget()}
          fallback={
            <div
              class="flex min-h-0 flex-1 items-center justify-center text-sm text-muted-foreground"
              role="status"
            >
              <T>Select a file to preview it here.</T>
            </div>
          }
        >
          {(target) => (
            <FilePreview
              target={target()}
              onBack={() => (props.onBack ?? directory.showList)()}
              backLabel={t(msg("Close file preview"))}
              dismissStyle={props.dismissStyle}
              onFullscreenChange={props.onFullscreenChange}
              onOpenInLibrary={props.onOpenInLibrary}
              onArtifactResolved={directory.noteOpenedArtifact}
              folders={directory.knownFolders}
            />
          )}
        </Show>
      </Loading>
    </div>
  )
}
