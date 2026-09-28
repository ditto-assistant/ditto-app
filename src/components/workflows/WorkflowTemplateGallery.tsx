import { ChevronRight, Sparkles } from "lucide-solid"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import { createStore } from "solid-js/store"
import type { CatalogTool } from "@/components/recipes/recipeTemplates"
import { Plural, T } from "@/i18n"
import {
  type WorkflowTemplate,
  workflowTemplateCategories,
  workflowTemplatesFor,
} from "./workflowTemplates"

/**
 * The single template gallery for the workflow create flow: every starter in one
 * place, condensed. The whole gallery is collapsed by default (a new workflow
 * opens straight into the editor); once opened, each category is its own
 * collapsible section showing a count, so the list never floods the page.
 * Templates that use a connected app (Gmail, Slack, …) appear once that app's
 * tools are in the person's catalog, marked with the apps they use.
 */
export const WorkflowTemplateGallery: Component<{
  onPick: (t: WorkflowTemplate) => void
  // The person's workflow tool catalog; connected-app templates come from it.
  catalog?: CatalogTool[]
  defaultOpen?: boolean
}> = (props) => {
  const [open, setOpen] = createSignal(props.defaultOpen ?? false)
  const templates = createMemo(() => workflowTemplatesFor(props.catalog ?? []))
  const cats = createMemo(() => workflowTemplateCategories(templates()))
  // Each category collapsed by default so the gallery stays condensed; the first
  // one opens so there's always something to see on expand.
  const [expanded, setExpanded] = createStore<Record<string, boolean>>({})
  const isExpanded = (c: string) => expanded[c] ?? c === cats()[0]
  const inCat = (c: string) => templates().filter((t) => t.category === c)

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
          <T>Start from a template</T>
        </span>
        <ChevronRight
          size={16}
          class="text-muted-foreground transition-transform"
          classList={{ "rotate-90": open() }}
        />
      </button>

      <Show when={open()}>
        <div class="border-t border-border p-1.5">
          <For each={cats()}>
            {(cat) => (
              <div>
                <button
                  type="button"
                  onClick={() => setExpanded(cat, !isExpanded(cat))}
                  aria-expanded={isExpanded(cat)}
                  class="flex w-full items-center gap-2 rounded-md px-1.5 py-1.5 text-left hover:bg-muted/50"
                >
                  <ChevronRight
                    size={13}
                    class="text-muted-foreground transition-transform"
                    classList={{ "rotate-90": isExpanded(cat) }}
                  />
                  <span class="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    {cat}
                  </span>
                  <span class="text-[11px] text-muted-foreground/60">
                    {inCat(cat).length}
                  </span>
                </button>
                <Show when={isExpanded(cat)}>
                  <div class="flex flex-col gap-0.5 pb-1 pl-4">
                    <For each={inCat(cat)}>
                      {(t) => (
                        <button
                          type="button"
                          onClick={() => {
                            // Fold the gallery away so the seeded editor below
                            // is what the person sees next.
                            setOpen(false)
                            props.onPick(t)
                          }}
                          class="group flex items-start gap-3 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-muted/60"
                        >
                          <div class="min-w-0 flex-1">
                            <div class="flex items-center gap-2">
                              <span class="truncate text-sm font-medium">
                                {t.label}
                              </span>
                              <span class="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                                <Plural
                                  n={t.steps}
                                  one="{n} step"
                                  other="{n} steps"
                                />
                              </span>
                              <For each={t.apps}>
                                {(app) => (
                                  <span class="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                                    {app}
                                  </span>
                                )}
                              </For>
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
                </Show>
              </div>
            )}
          </For>
        </div>
      </Show>
    </div>
  )
}
