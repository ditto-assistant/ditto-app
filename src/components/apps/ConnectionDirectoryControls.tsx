import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  List,
  Loader2,
  type LucideProps,
  Search,
  X,
} from "lucide-solid"
import {
  type Component,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Show,
} from "solid-js"
import { msg, T, useT, Var } from "@/i18n"
import {
  Popover,
  PopoverContent,
  PopoverPortal,
  PopoverTrigger,
} from "../ui/popover"

export type DirectoryLayout = "grid" | "list"

export type DirectoryCategoryOption = {
  value: string
  label: string
  icon?: Component<LucideProps>
}

/**
 * One compact trigger for a catalog with ~90 categories. The list opens in a
 * popover with its own filter field, so the toolbar stays a single row no
 * matter how many categories the provider catalog grows to.
 */
export const DirectoryCategoryPicker: Component<{
  value: string
  options: DirectoryCategoryOption[]
  onChange: (value: string) => void
}> = (props) => {
  const t = useT()
  const listboxId = createUniqueId()
  const [open, setOpen] = createSignal(false)
  const [query, setQuery] = createSignal("")
  const [active, setActive] = createSignal(0)
  const selected = () =>
    props.options.find((option) => option.value === props.value) ??
    props.options[0]
  const filtered = createMemo(() => {
    const needle = query().trim().toLocaleLowerCase()
    if (!needle) return props.options
    return props.options.filter(
      (option) =>
        option.value !== "" && option.label.toLocaleLowerCase().includes(needle)
    )
  })
  const optionId = (index: number) => `${listboxId}-${index}`
  const pick = (value: string) => {
    props.onChange(value)
    setOpen(false)
    setQuery("")
  }
  const onKeyDown = (event: KeyboardEvent) => {
    const count = filtered().length
    if (event.key === "ArrowDown") {
      event.preventDefault()
      setActive((index) => (count ? (index + 1) % count : 0))
    } else if (event.key === "ArrowUp") {
      event.preventDefault()
      setActive((index) => (count ? (index - 1 + count) % count : 0))
    } else if (event.key === "Escape") {
      // Close only the popover; the Settings surface also listens for Escape.
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      setQuery("")
      return
    } else if (event.key === "Enter") {
      event.preventDefault()
      const option = filtered()[active()]
      if (option) pick(option.value)
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      document
        .getElementById(optionId(active()))
        ?.scrollIntoView?.({ block: "nearest" })
    }
  }

  return (
    <div class="v2-directory-category">
      <Popover
        open={open()}
        onOpenChange={(next) => {
          setOpen(next)
          if (next) {
            setActive(
              Math.max(
                0,
                props.options.findIndex(
                  (option) => option.value === props.value
                )
              )
            )
          } else setQuery("")
        }}
        placement="bottom-start"
        gutter={6}
        fitViewport
      >
        <PopoverTrigger
          class="v2-directory-control"
          data-active={props.value ? "true" : undefined}
          aria-label={t(msg("App category"))}
        >
          <Show when={selected()?.icon} keyed>
            {(Icon) => <Icon class="h-4 w-4 shrink-0" aria-hidden="true" />}
          </Show>
          <span class="v2-directory-control-label">
            {props.value ? selected()?.label : t(msg("All categories"))}
          </span>
          <ChevronDown class="h-4 w-4 shrink-0 opacity-60" aria-hidden="true" />
        </PopoverTrigger>
        <PopoverPortal>
          <PopoverContent class="v2-directory-category-popover v2-floating-menu v2-portal-scope">
            <label class="v2-directory-category-search">
              <Search class="h-4 w-4 shrink-0" aria-hidden="true" />
              <input
                type="text"
                role="combobox"
                aria-label={t(msg("Filter categories"))}
                aria-controls={listboxId}
                aria-expanded="true"
                aria-autocomplete="list"
                aria-activedescendant={optionId(active())}
                placeholder={t(msg("Filter categories…"))}
                value={query()}
                autocomplete="off"
                onInput={(event) => {
                  setQuery(event.currentTarget.value)
                  setActive(0)
                }}
                onKeyDown={onKeyDown}
              />
            </label>
            <div
              id={listboxId}
              role="listbox"
              aria-label={t(msg("App category"))}
              class="v2-directory-category-list"
            >
              <For
                each={filtered()}
                fallback={
                  <p class="v2-directory-category-empty">
                    <T>No matching categories</T>
                  </p>
                }
              >
                {(option, index) => (
                  <button
                    id={optionId(index())}
                    type="button"
                    role="option"
                    tabindex={-1}
                    aria-selected={option.value === props.value}
                    class="v2-directory-category-option"
                    classList={{ "is-active": active() === index() }}
                    onMouseEnter={() => setActive(index())}
                    onClick={() => pick(option.value)}
                  >
                    <Show when={option.icon} keyed>
                      {(Icon) => (
                        <Icon class="h-4 w-4 shrink-0" aria-hidden="true" />
                      )}
                    </Show>
                    <span class="min-w-0 flex-1 truncate">{option.label}</span>
                    <Show when={option.value === props.value}>
                      <Check class="h-4 w-4 shrink-0" aria-hidden="true" />
                    </Show>
                  </button>
                )}
              </For>
            </div>
          </PopoverContent>
        </PopoverPortal>
      </Popover>
      <Show when={props.value}>
        <button
          type="button"
          class="v2-directory-category-clear"
          aria-label={t(msg("Clear category"))}
          onClick={() => props.onChange("")}
        >
          <X class="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </Show>
    </div>
  )
}

export const DirectoryLayoutToggle: Component<{
  value: DirectoryLayout
  onChange: (value: DirectoryLayout) => void
}> = (props) => {
  const t = useT()
  const options = [
    { value: "grid", label: msg("Grid view"), icon: LayoutGrid },
    { value: "list", label: msg("List view"), icon: List },
  ] as const
  return (
    <div
      class="v2-directory-layout-toggle"
      role="radiogroup"
      aria-label={t(msg("Layout"))}
    >
      <For each={options}>
        {(option) => (
          <button
            type="button"
            role="radio"
            aria-checked={props.value === option.value}
            aria-label={t(option.label)}
            title={t(option.label)}
            onClick={() => props.onChange(option.value)}
          >
            <option.icon class="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </For>
    </div>
  )
}

export const DirectoryPagination: Component<{
  page: number
  pageCount: number
  rangeStart: number
  rangeEnd: number
  total: number
  canPrevious: boolean
  canNext: boolean
  loadingNext: boolean
  onPrevious: () => void
  onNext: () => void
}> = (props) => {
  const t = useT()
  return (
    <nav class="v2-directory-pagination" aria-label={t(msg("Pagination"))}>
      <p class="v2-directory-pagination-range" aria-live="polite">
        <T>
          <Var>{props.rangeStart.toLocaleString()}</Var>–
          <Var>{props.rangeEnd.toLocaleString()}</Var> of{" "}
          <Var>{props.total.toLocaleString()}</Var>
        </T>
      </p>
      <div class="v2-directory-pagination-controls">
        <button
          type="button"
          class="v2-directory-control"
          disabled={!props.canPrevious}
          onClick={props.onPrevious}
          aria-label={t(msg("Previous page"))}
        >
          <ChevronLeft class="h-4 w-4" aria-hidden="true" />
          <span class="v2-directory-pagination-word">
            <T>Previous</T>
          </span>
        </button>
        <span class="v2-directory-pagination-page">
          <T>
            Page <Var>{props.page + 1}</Var> of{" "}
            <Var>{Math.max(1, props.pageCount)}</Var>
          </T>
        </span>
        <button
          type="button"
          class="v2-directory-control"
          disabled={!props.canNext || props.loadingNext}
          onClick={props.onNext}
          aria-label={t(msg("Next page"))}
        >
          <span class="v2-directory-pagination-word">
            <T>Next</T>
          </span>
          <Show
            when={props.loadingNext}
            fallback={<ChevronRight class="h-4 w-4" aria-hidden="true" />}
          >
            <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
          </Show>
        </button>
      </div>
    </nav>
  )
}
