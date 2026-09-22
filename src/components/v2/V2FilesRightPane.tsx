import { Show, Suspense } from "solid-js"
import V2FilePreview from "@/components/v2/V2FilePreview"
import { useV2FilesDirectory } from "@/components/v2/V2FilesDirectory"
import { msg, T, useT } from "@/i18n"

export default function V2FilesRightPane() {
  const t = useT()
  return (
    <aside
      class="relative z-20 col-start-2 row-start-1 row-end-3 flex min-h-0 min-w-0 flex-col overflow-hidden border-l border-border bg-background"
      aria-label={t(msg("File preview"))}
      role="complementary"
      data-testid="v2-files-right-pane"
    >
      <V2FilesRightPaneContent />
    </aside>
  )
}

export function V2FilesRightPaneContent(props: { onBack?: () => void } = {}) {
  const t = useT()
  const directory = useV2FilesDirectory()

  return (
    <div class="flex min-h-0 flex-1 flex-col overflow-hidden">
      <Suspense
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
            <V2FilePreview
              target={target()}
              onBack={props.onBack ?? directory.showList}
              backLabel={t(msg("Close file preview"))}
              onArtifactResolved={directory.noteOpenedArtifact}
            />
          )}
        </Show>
      </Suspense>
    </div>
  )
}
