import { createMemo, createSignal, For, Show } from "solid-js"
import { FLAG_SPACE_TEMPLATES } from "@/api/features"
import type { TemplateSummary } from "@/api/spaceTemplates"
import { Search } from "@/components/shell/AppIcons"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useFeature } from "@/hooks/useFeatures"
import { useSpaceTemplates } from "@/hooks/useSpaceTemplates"
import { msg, T, type TranslateFn, useT, Var } from "@/i18n"
import { queryData } from "@/lib/queryData"
import { cn } from "@/lib/utils"
import { SpaceTemplateDialog, templateAudience } from "./SpaceTemplateDialog"

const ALL = "all"
const YOURS = "yours"
const orgGroup = (companyId: string) => `org:${companyId}`

const groupOf = (template: TemplateSummary) =>
  template.visibility === "company" ? orgGroup(template.companyId) : YOURS

/** Name and description contain every word typed, in any order. */
export function searchSpaceTemplates(
  templates: readonly TemplateSummary[],
  query: string
): TemplateSummary[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return [...templates]
  return templates.filter((template) => {
    const haystack = `${template.name} ${template.description}`.toLowerCase()
    return words.every((word) => haystack.includes(word))
  })
}

function contentSummary(template: TemplateSummary, t: TranslateFn): string {
  const c = template.counts
  const part = (n: number, one: string, other: string) =>
    n > 0 ? (n === 1 ? t(one) : t(other, { n })) : ""
  return [
    part(c.agents, msg("1 agent"), msg("{{n}} agents")),
    part(c.docs, msg("1 doc"), msg("{{n}} docs")),
    part(c.workflows, msg("1 workflow"), msg("{{n}} workflows")),
    part(c.schedules, msg("1 schedule"), msg("{{n}} schedules")),
    part(
      c.connectorRequirements,
      msg("1 app to connect"),
      msg("{{n}} apps to connect")
    ),
  ]
    .filter(Boolean)
    .join(" · ")
}

/**
 * Templates the person can start a Space from: their own, and the ones an
 * organization they belong to shares. A row opens the preview, which is where
 * the Space is created. Renders nothing while `space_templates` is off.
 */
export function SpaceTemplateGallery() {
  const enabled = useFeature(FLAG_SPACE_TEMPLATES)
  return (
    <Show when={enabled()}>
      <GalleryBody />
    </Show>
  )
}

function GalleryBody() {
  const t = useT()
  const query = useSpaceTemplates()
  const [search, setSearch] = createSignal("")
  const [picked, setPicked] = createSignal(ALL)
  const [openId, setOpenId] = createSignal<string | null>(null)

  const spawnable = createMemo(() =>
    (queryData(query)?.templates ?? []).filter((tpl) => tpl.spawnable)
  )
  // "Yours" and one group per organization, offered only when there is more
  // than one to choose between.
  const groups = createMemo(() => {
    const seen = new Map<string, string>()
    for (const tpl of spawnable()) {
      const key = groupOf(tpl)
      if (!seen.has(key)) seen.set(key, templateAudience(tpl, t))
    }
    return [...seen].map(([key, label]) => ({ key, label }))
  })
  const group = () =>
    groups().some((g) => g.key === picked()) ? picked() : ALL
  const searching = () => search().trim().length > 0
  const shown = createMemo(() => {
    const inGroup =
      group() === ALL
        ? spawnable()
        : spawnable().filter((tpl) => groupOf(tpl) === group())
    return searchSpaceTemplates(inGroup, search())
  })

  return (
    <section
      aria-labelledby="space-template-gallery-heading"
      class="space-y-3"
      data-testid="space-template-gallery"
    >
      <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h4
          id="space-template-gallery-heading"
          class="text-sm font-semibold text-foreground"
        >
          <T>Start a Space from a template</T>
        </h4>
        <Show when={spawnable().length > 0}>
          <label class="relative block w-full sm:w-56">
            <span class="sr-only">
              <T>Search templates</T>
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
              placeholder={t(msg("Search templates"))}
              class="h-11 pl-8 md:h-8"
              data-testid="space-template-search"
            />
          </label>
        </Show>
      </div>

      <Show when={groups().length > 1}>
        <div
          class="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1"
          role="group"
          aria-label={t(msg("Whose templates"))}
        >
          <GroupChip
            label={t(msg("All"))}
            active={group() === ALL}
            onPick={() => setPicked(ALL)}
          />
          <For each={groups()} keyed={(g) => g.key}>
            {(g) => (
              <GroupChip
                label={g().label}
                active={group() === g().key}
                onPick={() => setPicked(g().key)}
              />
            )}
          </For>
        </div>
      </Show>

      <Show
        when={shown().length > 0}
        fallback={
          <Show
            when={query.isSuccess}
            fallback={
              <Show
                when={query.isError}
                fallback={
                  <p class="text-sm text-muted-foreground" role="status">
                    <T>Loading templates…</T>
                  </p>
                }
              >
                <div class="flex flex-wrap items-center gap-2" role="alert">
                  <p class="text-sm text-muted-foreground">
                    <T>Templates couldn't load.</T>
                  </p>
                  <Button
                    size="sm"
                    variant="outline"
                    class="min-h-11 md:min-h-8"
                    onClick={() => void query.refetch()}
                  >
                    <T>Try again</T>
                  </Button>
                </div>
              </Show>
            }
          >
            <Show
              when={searching()}
              fallback={
                <p class="text-sm text-muted-foreground" role="status">
                  <T>No templates to use yet.</T>
                </p>
              }
            >
              <p class="text-sm text-muted-foreground" role="status">
                <T>
                  No template matches "<Var name="search">{search()}</Var>".
                </T>
              </p>
            </Show>
          </Show>
        }
      >
        <ul class="divide-y divide-border rounded-lg border border-border">
          <For each={shown()} keyed={(tpl) => tpl.id}>
            {(tpl) => (
              <li>
                <button
                  type="button"
                  class="flex min-h-11 w-full flex-col gap-0.5 px-3 py-2.5 text-left transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  data-testid="space-template-row"
                  data-template={tpl().id}
                  aria-haspopup="dialog"
                  onClick={() => setOpenId(tpl().id)}
                >
                  <span class="flex flex-wrap items-baseline gap-x-2">
                    <span class="text-sm font-medium text-foreground">
                      {tpl().name}
                    </span>
                    <span class="text-xs text-muted-foreground">
                      {templateAudience(tpl(), t)}
                    </span>
                  </span>
                  <Show when={tpl().description}>
                    <span class="line-clamp-2 text-xs text-muted-foreground">
                      {tpl().description}
                    </span>
                  </Show>
                  <Show when={contentSummary(tpl(), t)}>
                    {(summary) => (
                      <span class="text-xs text-muted-foreground">
                        {summary()}
                      </span>
                    )}
                  </Show>
                </button>
              </li>
            )}
          </For>
        </ul>
      </Show>

      <SpaceTemplateDialog
        templateId={openId()}
        onClose={() => setOpenId(null)}
      />
    </section>
  )
}

function GroupChip(props: {
  label: string
  active: boolean
  onPick: () => void
}) {
  return (
    <button
      type="button"
      aria-pressed={props.active ? "true" : "false"}
      onClick={() => props.onPick()}
      class={cn(
        "min-h-11 shrink-0 rounded-full border px-3 text-sm whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 md:min-h-8",
        props.active
          ? "border-primary/40 bg-primary/10 text-foreground"
          : "border-border text-muted-foreground hover:bg-muted/50 hover:text-foreground"
      )}
    >
      {props.label}
    </button>
  )
}
