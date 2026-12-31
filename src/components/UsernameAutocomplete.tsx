import { queryData } from "@/lib/queryData"
import {
  type Accessor,
  Component,
  createMemo,
  createSignal,
  For,
  Show,
} from "solid-js"
import type { FriendUser } from "@/api/friends"
import { Input } from "@/components/ui/input"
import { useUserSearch } from "@/hooks/useFriends"
import { useT } from "@/i18n"
import { peopleSearchLimitLine } from "@/lib/errors/limitRefusal"
import { cn } from "@/lib/utils"

/** A search hook compatible with useUserSearch: takes a term, returns results. */
type SuggestionSource = (term: Accessor<string>) => {
  data: FriendUser[] | undefined
  isSuccess: boolean
  isRefetchError: boolean
  isLoading: boolean
  isPending: boolean
  error?: unknown
}

/**
 * A username text input with a live suggestions dropdown. Backed by
 * GET /api/v4/users/search (via useUserSearch). Suggestions appear once the
 * trimmed term reaches MIN_CHARS; the field still accepts free text (e.g. an
 * email) so callers that allow either can keep using onInput.
 */
const MIN_CHARS = 3

export const UsernameAutocomplete: Component<{
  value: string
  onInput: (value: string) => void
  /** Called when a suggestion is picked; receives the bare username. */
  onSelect: (username: string) => void
  placeholder?: string
  "aria-label"?: string
  "aria-invalid"?: "true"
  "aria-describedby"?: string
  /** Optional submit-on-Enter (when the dropdown isn't capturing it). */
  onEnter?: () => void
  /**
   * Override the suggestion source. Defaults to a general username search; pass
   * e.g. useSubscribableGraphSearch to scope suggestions to subscribable graphs.
   */
  useSuggestions?: SuggestionSource
  class?: string
}> = (props) => {
  const t = useT()
  const [open, setOpen] = createSignal(false)
  const term = () => props.value.trim().replace(/^@/, "")
  // The source is fixed for the component's lifetime, so calling it once here is
  // safe (Solid sets up the query in this scope just like the default).
  const search = (props.useSuggestions ?? useUserSearch)(term)
  // Suspense-safe: never read search.data while pending. isLoading alone is NOT
  // enough — the query re-keys on every keystroke and passes through
  // status:pending/fetchStatus:idle where isLoading is false but the .data read
  // still suspends, unmounting the input mid-typing (focus loss).
  const results = createMemo<FriendUser[]>(() =>
    term().length >= 2 && !search.isPending ? (queryData(search) ?? []) : []
  )
  const limitLine = () =>
    open() && !search.isPending && results().length === 0
      ? peopleSearchLimitLine(search.error, t)
      : undefined
  const show = () =>
    open() && term().length >= MIN_CHARS && results().length > 0

  return (
    <div class={cn("relative flex-1", props.class)}>
      <Input
        value={props.value}
        placeholder={props.placeholder}
        aria-label={props["aria-label"]}
        aria-invalid={props["aria-invalid"]}
        aria-describedby={props["aria-describedby"]}
        autocomplete="off"
        onInput={(e) => {
          props.onInput(e.currentTarget.value)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        // Delay so a suggestion click registers before the list unmounts.
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            setOpen(false)
            props.onEnter?.()
          } else if (e.key === "Escape") {
            setOpen(false)
          }
        }}
      />
      <Show when={limitLine()}>
        {(line) => (
          <p
            role="status"
            class="absolute z-50 mt-1 w-full rounded-md border border-border bg-popover px-3 py-2 text-sm text-muted-foreground shadow-md"
          >
            {line()}
          </p>
        )}
      </Show>
      <Show when={show()}>
        <ul class="absolute z-50 mt-1 max-h-56 w-full overflow-auto rounded-md border border-border bg-popover py-1 shadow-md">
          <For each={results()}>
            {(u) => (
              <li>
                <button
                  type="button"
                  class="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-muted"
                  // mousedown fires before the input's blur, so the click lands.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    props.onSelect(u.username ?? "")
                    setOpen(false)
                  }}
                >
                  <span class="truncate font-medium">@{u.username}</span>
                  <Show when={u.firstName || u.lastName}>
                    <span class="truncate text-xs text-muted-foreground">
                      {[u.firstName, u.lastName].filter(Boolean).join(" ")}
                    </span>
                  </Show>
                </button>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </div>
  )
}

export default UsernameAutocomplete
