import { ChevronRight, Sparkles } from "lucide-solid"
import { Component, createSignal, For, Show } from "solid-js"
import {
  WORKFLOW_TEMPLATE_CATEGORIES,
  WORKFLOW_TEMPLATES,
  type WorkflowTemplate,
} from "./workflowTemplates"

/**
 * The single template gallery for the workflow create flow: every one-step
 * "quick job" and multi-step graph template in one collapsible list, each tagged
 * with its step count so the complexity is legible before you commit. Collapsed
 * by default so a new workflow opens straight into the (simple) editor and the
 * templates stay one click away rather than crowding the page.
 */
export const WorkflowTemplateGallery: Component<{
  onPick: (t: WorkflowTemplate) => void
  defaultOpen?: boolean
}> = (props) => {
  const [open, setOpen] = createSignal(props.defaultOpen ?? false)
  return (
    <div class="rounded-lg border border-border bg-muted/20">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open()}
        class="flex w-full items-center justify-between gap-2 px-3 py-2 text-left"
      >
        <span class="flex items-center gap-2 text-sm font-medium">
          <Sparkles size={14} class="text-primary" />
          Start from a template
        </span>
        <ChevronRight
          size={16}
          class="text-muted-foreground transition-transform"
          classList={{ "rotate-90": open() }}
        />
      </button>
      <Show when={open()}>
        <div class="border-t border-border p-2">
          <For each={WORKFLOW_TEMPLATE_CATEGORIES()}>
            {(cat) => (
              <div class="mb-3 last:mb-1">
                <p class="px-1 pb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground/80">
                  {cat}
                </p>
                <div class="flex flex-col gap-0.5">
                  <For
                    each={WORKFLOW_TEMPLATES.filter((t) => t.category === cat)}
                  >
                    {(t) => (
                      <button
                        type="button"
                        onClick={() => props.onPick(t)}
                        class="group flex items-start gap-3 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-muted/60"
                      >
                        <div class="min-w-0 flex-1">
                          <div class="flex items-center gap-2">
                            <span class="truncate text-sm font-medium">
                              {t.label}
                            </span>
                            <span class="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                              {t.steps === 1 ? "1 step" : `${t.steps} steps`}
                            </span>
                          </div>
                          <Show when={t.description}>
                            <p class="truncate text-xs text-muted-foreground">
                              {t.description}
                            </p>
                          </Show>
                        </div>
                        <ChevronRight
                          size={14}
                          class="mt-0.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100"
                        />
                      </button>
                    )}
                  </For>
                </div>
              </div>
            )}
          </For>
        </div>
      </Show>
    </div>
  )
}
