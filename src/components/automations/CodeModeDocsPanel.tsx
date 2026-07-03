import { Dialog as DialogPrimitive } from "@kobalte/core/dialog"
import { Code2, ExternalLink, XIcon } from "lucide-solid"
import { Component } from "solid-js"
import type { AutomationTool } from "@/api/automations"
import { restoreFocusAfterModalClose } from "@/lib/modal-accessibility"
import { cn } from "@/lib/utils"
import { CodeModeReference } from "./CodeModeReference"

const DOCS_PANEL_Z_INDEX = 50

/**
 * CodeModeDocsPanel is a right-side overlay drawer showing the Code Mode
 * reference (runtime rules + the user's live tool catalog) next to the script
 * editors in the Automation/Recipe forms, with a link out to the full
 * /settings/code-mode page. The content is the same CodeModeReference the full
 * page renders — including its own search box.
 */
export const CodeModeDocsPanel: Component<{
  open: boolean
  onClose: () => void
  catalog: AutomationTool[]
  loading?: boolean
  error?: boolean
  returnFocusTo?: HTMLElement | null
}> = (props) => {
  return (
    <DialogPrimitive
      open={props.open}
      onOpenChange={(open) => !open && props.onClose()}
    >
      <DialogPrimitive.Portal
        mount={document.getElementById("modal-root") ?? document.body}
      >
        <DialogPrimitive.Overlay class="fixed inset-0 z-50 bg-background/80 data-[expanded]:animate-in data-[closed]:animate-out data-[closed]:fade-out-0 data-[expanded]:fade-in-0" />
        <DialogPrimitive.Content
          data-modal-root="true"
          data-modal-z-index={String(DOCS_PANEL_Z_INDEX)}
          aria-modal="true"
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            restoreFocusAfterModalClose(props.returnFocusTo)
          }}
          class={cn(
            "fixed inset-y-0 right-0 z-50 flex w-full flex-col sm:max-w-lg",
            "border-l border-border bg-background shadow-xl",
            "data-[expanded]:animate-in data-[closed]:animate-out",
            "data-[closed]:slide-out-to-right data-[expanded]:slide-in-from-right",
            "duration-300"
          )}
        >
          <div class="flex items-center gap-2 border-b border-border px-4 py-3">
            <Code2 size={18} class="shrink-0 text-primary" />
            <div class="min-w-0 flex-1">
              <DialogPrimitive.Title class="truncate text-sm font-semibold">
                Code Mode reference
              </DialogPrimitive.Title>
              <DialogPrimitive.Description class="sr-only">
                Code Mode runtime rules and the tools available to your scripts
              </DialogPrimitive.Description>
            </div>
            <a
              href="/settings/code-mode"
              target="_blank"
              rel="noopener noreferrer"
              class="flex shrink-0 items-center gap-1 text-xs font-medium text-primary underline-offset-2 hover:underline"
            >
              Open full page <ExternalLink size={12} />
            </a>
            <DialogPrimitive.CloseButton
              class="rounded-full p-1 transition-colors hover:bg-muted"
              aria-label="Close Code Mode reference"
            >
              <XIcon class="h-5 w-5 text-muted-foreground" />
            </DialogPrimitive.CloseButton>
          </div>
          <div class="flex-1 overflow-y-auto px-4 py-4">
            <CodeModeReference
              catalog={props.catalog}
              loading={props.loading}
              error={props.error}
            />
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive>
  )
}

export default CodeModeDocsPanel
