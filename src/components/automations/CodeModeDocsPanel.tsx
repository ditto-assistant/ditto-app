import { Code2, ExternalLink, XIcon } from "lucide-solid"
import { Component, Show } from "solid-js"
import { Portal } from "solid-js/web"
import type { AutomationTool } from "@/api/automations"
import { msg, T, useT } from "@/i18n"
import { CodeModeReference } from "./CodeModeReference"

/**
 * CodeModeDocsPanel is a NON-MODAL right-side panel showing the compact Code
 * Mode reference (worked example + searchable, collapsible tool API) next to
 * the script editors in the Automation/Recipe forms. It deliberately has no
 * overlay and no focus trap so the user can keep editing their script while
 * the docs stay open alongside; a link leads to the full /settings/code-mode
 * page for the conceptual intro sections the panel omits.
 */
export const CodeModeDocsPanel: Component<{
  open: boolean
  onClose: () => void
  catalog: AutomationTool[]
  loading?: boolean
  error?: boolean
}> = (props) => {
  const t = useT()
  return (
    <Show when={props.open}>
      <Portal mount={document.getElementById("modal-root") ?? document.body}>
        <aside
          role="complementary"
          aria-label={t(msg("Code Mode reference"))}
          class="fixed inset-y-0 right-0 z-40 flex w-full flex-col border-l border-border bg-background shadow-xl duration-200 animate-in slide-in-from-right sm:max-w-md"
        >
          <div class="flex items-center gap-2 border-b border-border px-4 py-3">
            <Code2 size={18} class="shrink-0 text-primary" />
            <h2 class="min-w-0 flex-1 truncate text-sm font-semibold">
              <T>Code Mode reference</T>
            </h2>
            <a
              href="/settings/code-mode"
              target="_blank"
              rel="noopener noreferrer"
              class="flex shrink-0 items-center gap-1 text-xs font-medium text-primary underline-offset-2 hover:underline"
            >
              <T>Open full page</T> <ExternalLink size={12} />
            </a>
            <button
              type="button"
              class="rounded-full p-1 transition-colors hover:bg-muted"
              aria-label={t(msg("Close Code Mode reference"))}
              onClick={() => props.onClose()}
            >
              <XIcon class="h-5 w-5 text-muted-foreground" />
            </button>
          </div>
          <div class="flex-1 overflow-y-auto px-4 py-4">
            <CodeModeReference
              compact
              catalog={props.catalog}
              loading={props.loading}
              error={props.error}
            />
          </div>
        </aside>
      </Portal>
    </Show>
  )
}

export default CodeModeDocsPanel
