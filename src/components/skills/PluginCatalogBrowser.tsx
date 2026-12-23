import { Loader2 } from "lucide-solid"
import { createMemo, createSignal, createUniqueId, For, Show } from "solid-js"
import type { PluginCatalog, PluginEntry } from "@/api/plugins"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ThemedSelect } from "@/components/ui/themed-select"
import { msg, T, useT } from "@/i18n"
import { entryCategories, entryState, filterEntries } from "@/lib/pluginSkills"
import { LicenseBadge, SourceLink } from "./PluginParts"
import { entryBadgeVariant, entryStateLabel, formatLabel } from "./pluginLabels"

const PAGE_SIZE = 40

function EntryRow(props: {
  entry: PluginEntry
  loading: boolean
  disabled: boolean
  onChoose: () => void
}) {
  const t = useT()
  const state = () => entryState(props.entry)
  const licence = () =>
    props.entry.summary?.license.spdx || props.entry.license || ""
  return (
    <li
      class="flex flex-wrap items-start gap-x-3 gap-y-2 py-3"
      data-testid="plugin-catalog-entry"
    >
      <div class="grid min-w-0 flex-1 basis-60 gap-1">
        <p class="flex flex-wrap items-baseline gap-x-2">
          <span class="break-words font-medium">{props.entry.name}</span>
          <Show when={props.entry.category}>
            <span class="text-xs text-muted-foreground">
              {props.entry.category}
            </span>
          </Show>
        </p>
        <Show when={props.entry.description}>
          <p class="line-clamp-2 text-sm text-muted-foreground">
            {props.entry.description}
          </p>
        </Show>
        <p class="flex flex-wrap items-center gap-1.5">
          <Badge
            variant={entryBadgeVariant(state())}
            class="max-w-full whitespace-normal text-left"
          >
            {entryStateLabel(state(), t)}
          </Badge>
          <Show when={licence()}>
            <Badge variant="outline" class="font-mono">
              {licence()}
            </Badge>
          </Show>
          <Show
            when={
              props.entry.summary &&
              props.entry.summary.license.status !== "allowed"
            }
          >
            <LicenseBadge status={props.entry.summary!.license.status} />
          </Show>
        </p>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        class="min-h-11 shrink-0 md:min-h-8"
        disabled={props.disabled || state().kind === "unsupported"}
        aria-label={t(msg("Review {{name}}"), { name: props.entry.name })}
        aria-busy={props.loading ? "true" : "false"}
        onClick={() => props.onChoose()}
      >
        <Show when={props.loading}>
          <Loader2 class="size-4 animate-spin" aria-hidden="true" />
        </Show>
        <T>Review</T>
      </Button>
    </li>
  )
}

/**
 * A marketplace's plugins, filterable: the large ones list 300+. Each entry
 * says what choosing it would bring; entries in another repository are read
 * only when chosen.
 */
export function PluginCatalogBrowser(props: {
  catalog: PluginCatalog
  /** The entry whose preview is loading, by reference: names can repeat. */
  loadingEntry?: PluginEntry
  /** Another preview is loading (an entry or a new source): rows wait. */
  busy?: boolean
  onChoose: (entry: PluginEntry) => void
}) {
  const t = useT()
  const filterId = createUniqueId()
  const [query, setQuery] = createSignal("")
  const [importableOnly, setImportableOnly] = createSignal(false)
  const [category, setCategory] = createSignal("")
  const [limit, setLimit] = createSignal(PAGE_SIZE)
  const categories = createMemo(() => entryCategories(props.catalog.entries))
  const visible = createMemo(() =>
    filterEntries(props.catalog.entries, {
      query: query(),
      importableOnly: importableOnly(),
      category: category(),
    })
  )
  const shown = () => visible().slice(0, limit())
  const total = () => props.catalog.entries.length

  return (
    <div class="grid min-w-0 gap-4" data-testid="plugin-catalog">
      <div class="grid min-w-0 gap-1">
        <p class="break-words font-medium">{props.catalog.name}</p>
        <Show when={props.catalog.description}>
          <p class="text-sm text-muted-foreground">
            {props.catalog.description}
          </p>
        </Show>
        <p class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span>
            {total() === 1
              ? t(msg("1 plugin"))
              : t(msg("{{count}} plugins"), { count: total() })}
          </span>
          <SourceLink
            source={{
              repository: props.catalog.repository,
              commit: props.catalog.commit,
              path: props.catalog.path,
            }}
          />
          <Show when={props.catalog.formats.length > 0}>
            <span>
              {props.catalog.formats
                .map((format) => formatLabel(format, t))
                .join(", ")}
            </span>
          </Show>
        </p>
        <Show when={props.catalog.problems.length > 0}>
          <ul class="grid gap-1 text-xs text-muted-foreground">
            <For each={props.catalog.problems}>
              {(problem) => <li class="break-words">{problem}</li>}
            </For>
          </ul>
        </Show>
      </div>

      <div class="flex min-w-0 flex-wrap items-end gap-3">
        <label class="grid min-w-0 flex-1 basis-56 gap-1 text-sm">
          <span id={filterId}>
            <T>Filter plugins</T>
          </span>
          <Input
            type="search"
            value={query()}
            placeholder={t(msg("Name, category, author or licence"))}
            aria-labelledby={filterId}
            onInput={(event) => {
              setQuery(event.currentTarget.value)
              setLimit(PAGE_SIZE)
            }}
          />
        </label>
        <Show when={categories().length > 1}>
          <div class="w-full sm:w-56">
            <ThemedSelect
              value={category()}
              aria-label={t(msg("Category"))}
              options={[
                { value: "", label: t(msg("All categories")) },
                ...categories().map((each) => ({
                  value: each.name,
                  label: `${each.name} (${each.count})`,
                })),
              ]}
              onChange={(value) => {
                setCategory(value)
                setLimit(PAGE_SIZE)
              }}
            />
          </div>
        </Show>
        <label class="flex min-h-11 items-center gap-2 text-sm md:min-h-9">
          <input
            type="checkbox"
            class="size-4"
            checked={importableOnly()}
            onChange={(event) => {
              setImportableOnly(event.currentTarget.checked)
              setLimit(PAGE_SIZE)
            }}
          />
          <T>Only plugins with skills to import</T>
        </label>
      </div>

      <p class="text-xs text-muted-foreground" aria-live="polite">
        {t(msg("Showing {{shown}} of {{total}}"), {
          shown: Math.min(visible().length, limit()),
          total: visible().length,
        })}
      </p>

      <Show
        when={visible().length > 0}
        fallback={
          <p class="text-sm text-muted-foreground">
            <T>No plugins match. Clear the filter to see them all.</T>
          </p>
        }
      >
        <ul class="divide-y divide-border border-y border-border">
          {/* Keyed by reference: a malformed marketplace can repeat a name. */}
          <For each={shown()}>
            {(entry) => (
              <EntryRow
                entry={entry}
                loading={props.loadingEntry === entry}
                disabled={!!props.busy || !!props.loadingEntry}
                onChoose={() => props.onChoose(entry)}
              />
            )}
          </For>
        </ul>
      </Show>
      <Show when={visible().length > limit()}>
        <Button
          type="button"
          variant="outline"
          class="min-h-11 justify-self-start md:min-h-9"
          onClick={() => setLimit(limit() + PAGE_SIZE)}
        >
          {t(msg("Show {{count}} more"), {
            count: Math.min(PAGE_SIZE, visible().length - limit()),
          })}
        </Button>
      </Show>
    </div>
  )
}
