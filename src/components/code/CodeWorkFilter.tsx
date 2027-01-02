import { removesListItem } from "@/lib/doubleClick"
import { ListFilter } from "lucide-solid"
import { createSignal, createUniqueId, For, Show } from "solid-js"
import { BrandIcon } from "@/components/shell/Brand"
import { X } from "@/components/shell/AppIcons"
import { Dialog, DialogContent } from "@/components/ui/dialog"
import {
  Popover,
  PopoverContent,
  PopoverPortal,
  PopoverTrigger,
} from "@/components/ui/popover"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { msg, T, useT } from "@/i18n"
import { DESKTOP_MEDIA_QUERY } from "@/lib/shell"
import type { CodeListSort } from "./codeTasks"
import type { WorkFilter } from "./codeWorkList"
import type { JSX } from "@solidjs/web"

const SORTS: readonly { id: CodeListSort; label: string }[] = [
  { id: "needs", label: msg("What needs you") },
  { id: "recent", label: msg("Most recent") },
  { id: "project", label: msg("Project") },
  { id: "manual", label: msg("My order") },
]
const PLACES: readonly { id: WorkFilter["where"]; label: string }[] = [
  { id: "all", label: msg("Anywhere") },
  { id: "cloud", label: msg("Ditto Cloud") },
  { id: "computer", label: msg("Your computers") },
]
const KINDS: readonly { id: WorkFilter["kind"]; label: string }[] = [
  { id: "all", label: msg("Everything") },
  { id: "pr", label: msg("Pull requests") },
  { id: "task", label: msg("Tasks") },
  { id: "workflow", label: msg("Workflows") },
  { id: "session", label: msg("Remote sessions") },
  { id: "router", label: msg("Router chats") },
]

export interface WorkProjectOption {
  key: string
  name: string
}

interface FilterProps {
  sort: CodeListSort
  onSort: (sort: CodeListSort) => void
  filter: WorkFilter
  onFilter: (patch: Partial<WorkFilter>) => void
  projects: readonly WorkProjectOption[]
}

function Choices<Id extends string>(props: {
  label: string
  options: readonly { id: Id; label: string }[]
  value: Id
  onChange: (id: Id) => void
  /** Full-width rows for the sort; pills for the filters. */
  rows?: boolean
}): JSX.Element {
  const id = createUniqueId()
  return (
    <div class="code-choices" role="group" aria-labelledby={id}>
      <h3 id={id}>{props.label}</h3>
      <div class={props.rows ? "code-choice-rows" : "code-choice-pills"}>
        <For each={props.options} keyed={(option) => option.id}>
          {(option) => (
            <button
              type="button"
              class={props.rows ? "code-choice-row" : "code-choice-pill"}
              aria-pressed={props.value === option().id ? "true" : "false"}
              data-choice={option().id}
              onClick={() => props.onChange(option().id)}
            >
              <span>{option().label}</span>
              <Show when={props.rows && props.value === option().id}>
                <BrandIcon name="check" size={16} />
              </Show>
            </button>
          )}
        </For>
      </div>
    </div>
  )
}

function FilterBody(props: FilterProps): JSX.Element {
  const t = useT()
  const named = <Id extends string>(
    options: readonly { id: Id; label: string }[]
  ) => options.map((option) => ({ ...option, label: t(option.label) }))
  return (
    <>
      <Choices
        rows
        label={t(msg("Sort by"))}
        options={named(SORTS)}
        value={props.sort}
        onChange={props.onSort}
      />
      <Choices
        label={t(msg("Where"))}
        options={named(PLACES)}
        value={props.filter.where}
        onChange={(where) => props.onFilter({ where })}
      />
      <Show when={props.projects.length > 0}>
        <Choices
          label={t(msg("Project"))}
          options={[
            { id: "", label: t(msg("All projects")) },
            ...props.projects.map(({ key, name }) => ({
              id: key,
              label: name,
            })),
          ]}
          value={props.filter.project}
          onChange={(project) => props.onFilter({ project })}
        />
      </Show>
      <Choices
        label={t(msg("Type"))}
        options={named(KINDS)}
        value={props.filter.kind}
        onChange={(kind) => props.onFilter({ kind })}
      />
    </>
  )
}

/** The one filter button beside search: a menu on desktop, a sheet on phones. */
export function CodeWorkFilter(props: FilterProps): JSX.Element {
  const t = useT()
  const isDesktop = useMediaQuery(DESKTOP_MEDIA_QUERY)
  const [open, setOpen] = createSignal(false)
  const titleId = createUniqueId()
  return (
    <Show
      when={isDesktop()}
      fallback={
        <>
          <button
            type="button"
            class="studio-icon-button code-filter-trigger"
            aria-label={t(msg("Sort and filter"))}
            aria-haspopup="dialog"
            aria-expanded={open() ? "true" : "false"}
            onClick={() => setOpen(true)}
          >
            <ListFilter class="h-4 w-4" aria-hidden="true" />
          </button>
          <Dialog open={open()} onOpenChange={setOpen}>
            <DialogContent
              hideCloseButton
              class="code-repo-sheet code-filter-sheet top-drawer-dialog"
              aria-labelledby={titleId}
            >
              <header class="code-repo-sheet-header">
                <h2 id={titleId}>
                  <T>Sort and filter</T>
                </h2>
                <button
                  type="button"
                  class="code-filter-done"
                  onClick={() => setOpen(false)}
                >
                  <T>Done</T>
                </button>
              </header>
              <div class="code-filter-sheet-body">
                <FilterBody {...props} />
              </div>
            </DialogContent>
          </Dialog>
        </>
      }
    >
      <Popover open={open()} onOpenChange={setOpen} placement="bottom-end">
        <PopoverTrigger
          class="studio-icon-button code-filter-trigger"
          aria-label={t(msg("Sort and filter"))}
          title={t(msg("Sort and filter"))}
        >
          <ListFilter class="h-4 w-4" aria-hidden="true" />
        </PopoverTrigger>
        <PopoverPortal>
          <PopoverContent
            class="floating-menu portal-scope code-filter-menu"
            aria-label={t(msg("Sort and filter"))}
          >
            <FilterBody {...props} />
          </PopoverContent>
        </PopoverPortal>
      </Popover>
    </Show>
  )
}

/** What is filtered right now, each one tap to clear. */
export function CodeFilterChips(props: {
  filter: WorkFilter
  onFilter: (patch: Partial<WorkFilter>) => void
  projects: readonly WorkProjectOption[]
}): JSX.Element {
  const t = useT()
  const chips = () => {
    const { where, project, kind } = props.filter
    const out: { id: string; label: string; clear: Partial<WorkFilter> }[] = []
    if (where !== "all") {
      const place = PLACES.find((entry) => entry.id === where)
      out.push({
        id: "where",
        label: place ? t(place.label) : where,
        clear: { where: "all" },
      })
    }
    if (project) {
      out.push({
        id: "project",
        label:
          props.projects.find((entry) => entry.key === project)?.name ??
          t(msg("Project")),
        clear: { project: "" },
      })
    }
    if (kind !== "all") {
      const type = KINDS.find((entry) => entry.id === kind)
      out.push({
        id: "kind",
        label: type ? t(type.label) : kind,
        clear: { kind: "all" },
      })
    }
    return out
  }
  return (
    <Show when={chips().length > 0}>
      <div class="code-filter-chips">
        <For each={chips()} keyed={(chip) => chip.id}>
          {(chip) => (
            <button
              ref={removesListItem}
              type="button"
              class="code-filter-chip"
              aria-label={t(msg("Remove filter: {{name}}"), {
                name: chip().label,
              })}
              onClick={() => props.onFilter(chip().clear)}
            >
              <span>{chip().label}</span>
              <X class="h-3 w-3" aria-hidden="true" />
            </button>
          )}
        </For>
      </div>
    </Show>
  )
}
