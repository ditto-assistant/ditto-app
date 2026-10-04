import { ChevronRight, Sparkles } from "lucide-solid"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useWorkflowTemplates } from "@/hooks/useWorkflowTemplates"
import { Plural, T } from "@/i18n"
import { ConnectAppButton } from "./ConnectAppButton"
import {
  type WorkflowTemplate,
  workflowTemplateCategories,
} from "./workflowTemplates"

/**
 * The single template gallery for the workflow create flow: every starter in one
 * place, condensed. The whole gallery is collapsed by default (a new workflow
 * opens straight into the editor); once opened, each category is its own
 * collapsible section showing a count, so the list never floods the page.
 *
 * Templates come from the backend catalog, resolved against this person's
 * connections. One that needs an app (Gmail, Calendar, Slack…) says so and
 * offers Connect right on its row; it can still be opened to look at.
 */
export const WorkflowTemplateGallery: Component<{
  onPick: (t: WorkflowTemplate) => void
  defaultOpen?: boolean
}> = (props) => {
  const [open, setOpen] = createSignal(props.defaultOpen ?? false)
  const query = useWorkflowTemplates()
  const templates = createMemo(() =>
    query.isSuccess ? query.data.templates : []
  )
  const cats = createMemo(() =>
    workflowTemplateCategories(
      templates(),
      query.isSuccess ? query.data.categories : []
    )
  )
  // Each category collapsed by default so the gallery stays condensed; the first
  // one opens so there's always something to see on expand.
  const [expanded, setExpanded] = createStore<Record<string, boolean>>({})
  const isExpanded = (c: string) => expanded[c] ?? c === cats()[0]
  const inCat = (c: string) => templates().filter((t) => t.category === c)

  return (
    <div class="rounded-xl border border-border bg-card">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open()}
        class="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl px-4 py-2 text-left focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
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
        <div class="border-t border-border p-2">
          <Show when={query.isError && templates().length === 0}>
            <p class="px-2 py-1.5 text-xs text-muted-foreground">
              <T>Templates couldn't load. Try again in a moment.</T>
            </p>
          </Show>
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
                  <span class="text-xs font-medium text-muted-foreground">
                    {cat}
                  </span>
                  <span class="text-xs text-muted-foreground/60">
                    {inCat(cat).length}
                  </span>
                </button>
                <Show when={isExpanded(cat)}>
                  <div class="flex flex-col gap-0.5 pb-1 pl-4">
                    <For each={inCat(cat)}>
                      {(t) => (
                        <TemplateRow
                          template={t}
                          onPick={() => {
                            // Fold the gallery away so the seeded editor below
                            // is what the person sees next.
                            setOpen(false)
                            props.onPick(t)
                          }}
                        />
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

const TemplateRow: Component<{
  template: WorkflowTemplate
  onPick: () => void
}> = (props) => {
  const t = () => props.template
  return (
    <div class="rounded-md transition-colors hover:bg-muted/60">
      <div class="group flex items-start gap-3 px-2 py-1.5">
        <button
          type="button"
          onClick={props.onPick}
          class="min-w-0 flex-1 text-left"
        >
          <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span class="truncate text-sm font-medium">{t().label}</span>
            <span class="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
              <Plural
                n={(t().spec.steps ?? []).length}
                one="{n} step"
                other="{n} steps"
              />
            </span>
            <TemplateAppChips template={t()} />
          </div>
          <Show when={t().description}>
            <p class="line-clamp-2 text-xs text-muted-foreground">
              {t().description}
            </p>
          </Show>
        </button>
        <ChevronRight
          size={14}
          class="mt-0.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100"
        />
      </div>
      {/* Below the text, so a narrow screen never squeezes the title. */}
      <Show when={t().missing.length > 0}>
        <div class="flex flex-wrap gap-1.5 px-2 pb-1.5">
          <For each={t().missing}>
            {(req) => <ConnectAppButton requirement={req} size="xs" />}
          </For>
        </div>
      </Show>
    </div>
  )
}

/**
 * The apps a template uses: required ones (amber until connected), and the
 * optional ones it adds when present ("+ Slack"), so a Morning brief reads as
 * more than a calendar summary.
 */
export const TemplateAppChips: Component<{ template: WorkflowTemplate }> = (
  props
) => (
  <>
    <For each={props.template.apps}>
      {(app) => (
        <span
          class="shrink-0 rounded px-1.5 py-0.5 text-xs font-medium"
          classList={{
            "bg-primary/10 text-primary": props.template.ready,
            "bg-amber-500/10 text-amber-700 dark:text-amber-300":
              !props.template.ready,
          }}
        >
          {app}
        </span>
      )}
    </For>
    <For
      each={props.template.enhancements.filter(
        (e) => !props.template.apps.includes(e.app)
      )}
    >
      {(e) => (
        <span
          class="shrink-0 rounded border border-dashed border-border px-1.5 py-0.5 text-xs text-muted-foreground"
          title={e.why || undefined}
        >
          + {e.app}
        </span>
      )}
    </For>
  </>
)
