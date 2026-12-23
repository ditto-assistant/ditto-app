import type { JSX } from "@solidjs/web"
import { Search } from "lucide-solid"
import {
  Component,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
} from "solid-js"
import { Input } from "@/components/ui/input"
import { useWorkflowTemplates } from "@/hooks/useWorkflowTemplates"
import { msg, T, useT, Var } from "@/i18n"
import { cn } from "@/lib/utils"
import { ConnectAppButton } from "./ConnectAppButton"
import { helperText, sectionHeading, sectionStack } from "./WorkflowActions"
import {
  featuredTemplates,
  searchTemplates,
  templateWhen,
  type WorkflowTemplate,
  workflowTemplateCategories,
} from "./workflowTemplates"

/** The first group: the few starters most people want. */
const POPULAR = "popular"

/**
 * Starter workflows for someone with nothing built yet. It sits under
 * "describe it" on a new workflow and opens on a handful of everyday starters
 * as cards; the rest are one tap away by kind of job, or by searching.
 *
 * Templates come from the backend catalog, resolved against this person's
 * connections. One that needs an app (Gmail, Calendar…) says so and offers
 * Connect on its card; it can still be opened to see what it does.
 *
 * Picking one hands it to the caller, which opens it in the editor as an
 * outline of what it will do.
 */
export const WorkflowTemplateGallery: Component<{
  onPick: (t: WorkflowTemplate) => void
}> = (props) => {
  const t = useT()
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
  const [picked, setGroup] = createSignal(POPULAR)
  const [search, setSearch] = createSignal("")
  const searching = () => search().trim().length > 0
  const popular = createMemo(() => featuredTemplates(templates()))
  // A catalog with nothing to lead with (only developer templates, say) has
  // no Popular group: it opens on its first kind instead of on nothing.
  const group = () =>
    picked() === POPULAR && popular().length === 0
      ? (cats()[0] ?? POPULAR)
      : picked()
  const shown = createMemo(() => {
    if (searching()) return searchTemplates(templates(), search())
    if (group() === POPULAR) return popular()
    return templates().filter((tpl) => tpl.category === group())
  })

  return (
    <Show when={!(query.isSuccess && templates().length === 0)}>
      <section
        aria-labelledby="wf-starters-heading"
        class={sectionStack}
        data-testid="workflow-starters"
      >
        <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h4 id="wf-starters-heading" class={sectionHeading}>
            <T>Or start from a ready-made one</T>
          </h4>
          <label class="relative block w-full sm:w-72">
            <span class="sr-only">
              <T>Search ready-made workflows</T>
            </span>
            <Search
              size={14}
              class="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              type="search"
              value={search()}
              onInput={(e) => setSearch(e.currentTarget.value)}
              placeholder={t(msg("Search: email, meals, money…"))}
              class="h-11 pl-8 text-ellipsis md:h-8"
              data-testid="workflow-starters-search"
            />
          </label>
        </div>

        <Show when={query.isError && templates().length === 0}>
          <p class={helperText} role="status">
            <T>
              Ready-made workflows couldn't load. You can still describe what
              you want above.
            </T>
          </p>
        </Show>

        {/* What kind of job. A search looks across all of them, so the
            groups step back while one is typed. */}
        <Show when={!searching() && cats().length > 0}>
          <ChipStrip label={t(msg("Kinds of workflow"))}>
            <Show when={popular().length > 0}>
              <GroupChip
                label={t(msg("Popular"))}
                active={group() === POPULAR}
                onPick={() => setGroup(POPULAR)}
              />
            </Show>
            <For each={cats()}>
              {(cat) => (
                <GroupChip
                  label={cat}
                  active={group() === cat}
                  onPick={() => setGroup(cat)}
                />
              )}
            </For>
          </ChipStrip>
        </Show>

        <Show
          when={shown().length > 0}
          fallback={
            // Nothing is said about what matches until there is a catalog to
            // look in: while it loads, or after it failed, an empty list is
            // not a search that found nothing.
            <Show when={query.isSuccess}>
              <Show
                when={searching()}
                fallback={
                  <p class={helperText} role="status">
                    <T>Nothing ready-made in this group yet.</T>
                  </p>
                }
              >
                <p class={helperText} role="status">
                  <T>
                    Nothing ready-made matches "
                    <Var name="search">{search()}</Var>
                    ". Describe it above and Ditto drafts it for you.
                  </T>
                </p>
              </Show>
            </Show>
          }
        >
          <ul class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <For each={shown()}>
              {(tpl) => (
                <li class="flex">
                  <TemplateCard
                    template={tpl}
                    onPick={() => props.onPick(tpl)}
                  />
                </li>
              )}
            </For>
          </ul>
        </Show>
      </section>
    </Show>
  )
}

/**
 * The row of group chips. It scrolls sideways when the groups don't fit, and
 * fades out at whichever edge has more chips past it, so a clipped chip reads
 * as "scroll for more" (the scrollbar itself hides until hovered, and never
 * shows on touch). The fade follows the scroll: none once at the end.
 */
const ChipStrip: Component<{ label: string; children: JSX.Element }> = (
  props
) => {
  const [edges, setEdges] = createSignal({ start: false, end: false })
  let el: HTMLDivElement | undefined
  const measure = () => {
    if (!el) return
    const left = el.scrollLeft
    const room = el.scrollWidth - el.clientWidth
    const next = { start: left > 1, end: room - left > 1 }
    const prev = edges()
    if (prev.start !== next.start || prev.end !== next.end) setEdges(next)
  }
  // The strip's width changes with the page; what it holds changes as the
  // catalog loads. Either can start or end the overflow.
  const resized =
    typeof ResizeObserver === "undefined"
      ? undefined
      : new ResizeObserver(() => measure())
  const changed =
    typeof MutationObserver === "undefined"
      ? undefined
      : new MutationObserver(() => measure())
  onCleanup(() => {
    resized?.disconnect()
    changed?.disconnect()
  })
  const fade = 28
  const mask = () => {
    const { start, end } = edges()
    if (!start && !end) return undefined
    const from = start ? `transparent, #000 ${fade}px` : "#000"
    const to = end ? `#000 calc(100% - ${fade}px), transparent` : "#000"
    return `linear-gradient(to right, ${from}, ${to})`
  }
  return (
    <div
      ref={(node: HTMLDivElement) => {
        el = node
        resized?.observe(node)
        changed?.observe(node, { childList: true, subtree: true })
        queueMicrotask(measure)
      }}
      class="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1"
      style={{
        "mask-image": mask(),
        "-webkit-mask-image": mask(),
      }}
      data-fade-start={edges().start ? "" : undefined}
      data-fade-end={edges().end ? "" : undefined}
      onScroll={measure}
      role="group"
      aria-label={props.label}
    >
      {props.children}
    </div>
  )
}

const GroupChip: Component<{
  label: string
  active: boolean
  onPick: () => void
}> = (props) => (
  <button
    type="button"
    aria-pressed={props.active ? "true" : "false"}
    onClick={props.onPick}
    class={cn(
      "min-h-11 shrink-0 rounded-full border px-3 text-sm! whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 md:min-h-8",
      props.active
        ? "border-primary/40 bg-primary/10 text-foreground!"
        : "border-border text-muted-foreground! hover:bg-muted/50 hover:text-foreground!"
    )}
  >
    {props.label}
  </button>
)

/**
 * One starter: its name, what you end up with, when it runs and the apps it
 * uses. The whole card opens it; Connect, for an app it still needs, sits
 * under it so it is never a button inside a button.
 */
const TemplateCard: Component<{
  template: WorkflowTemplate
  onPick: () => void
}> = (props) => {
  const tpl = () => props.template
  return (
    <div
      class="flex w-full flex-col rounded-xl border border-border bg-card transition-colors hover:border-primary/40 hover:bg-muted/40"
      data-testid="workflow-starter"
      data-template={tpl().id}
    >
      <button
        type="button"
        onClick={props.onPick}
        class="flex min-h-11 flex-1 flex-col gap-1 rounded-xl p-3 text-left focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <span class="text-sm font-medium text-foreground">{tpl().label}</span>
        <span class="line-clamp-2 text-xs text-muted-foreground">
          {tpl().outcome || tpl().description}
        </span>
        <span class="mt-auto flex flex-wrap items-center gap-x-2 gap-y-1 pt-1.5 text-xs text-muted-foreground">
          <span>
            <Show when={templateWhen(tpl())} fallback={<T>When you run it</T>}>
              {(when) => when()}
            </Show>
          </span>
          <TemplateAppChips template={tpl()} />
        </span>
      </button>
      <Show when={tpl().missing.length > 0}>
        <div class="flex flex-wrap items-center gap-1.5 px-3 pb-3">
          <For each={tpl().missing}>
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
          class={[
            "shrink-0 rounded px-1.5 py-0.5 text-xs font-medium",
            {
              "bg-primary/10 text-primary": props.template.ready,
              "bg-amber-500/10 text-amber-700 dark:text-amber-300":
                !props.template.ready,
            },
          ]}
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
