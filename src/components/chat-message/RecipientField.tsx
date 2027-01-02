import { removesListItem } from "@/lib/doubleClick"
import { Loader2, X } from "lucide-solid"
import { createSignal, For, onCleanup, Show } from "solid-js"
import type { Accessor, Component } from "solid-js"
import type { ApprovalContact, ApprovalContacts } from "@/api/approvalContacts"
import { msg, useT } from "@/i18n"
import { isComposingKey } from "@/lib/isComposingKey"
import {
  hasAddress,
  MAX_RECIPIENTS,
  normalizeAddress,
  splitAddressInput,
} from "@/lib/sendEdit"
import { cn } from "@/lib/utils"
import type { Result } from "@/types/common"

/**
 * One recipient list of an email held for approval (DITTO-2469): the
 * addresses as chips and a field to add more, with suggestions from the
 * sending account's own contacts when the server can offer them.
 *
 * What is added is always an address, never a name: a suggestion shows the
 * person's name and the exact address it adds, and typed text is accepted
 * only as a bare address. Suggestions are a convenience; typing the address
 * always works, whether contacts are unavailable, slow or failing.
 *
 * The text still being typed belongs to the card, not to this field
 * (`pending`): it is kept with the rest of the draft, and Send commits a
 * valid address or refuses to send while something unresolved is left, so
 * a typed recipient is never silently dropped.
 */

export type ContactSearch = (
  query: string,
  signal: AbortSignal
) => Promise<Result<ApprovalContacts>>

const SEARCH_DELAY_MS = 250
const MIN_QUERY = 2

export const RecipientField: Component<{
  /** Unique per card instance, so every label and hint points at its own field. */
  id: string
  label: string
  values: Accessor<readonly string[]>
  onChange: (next: string[]) => void
  /** Text typed but not yet added, kept by the card. */
  pending: Accessor<string>
  setPending: (value: string) => void
  /** Other recipients of the email, for the shared recipient limit. */
  otherCount?: Accessor<number>
  search?: ContactSearch
  disabled?: Accessor<boolean>
  invalid?: Accessor<boolean>
}> = (props) => {
  const t = useT()
  const inputId = `${props.id}-input`
  const listId = `${props.id}-suggestions`
  const hintId = `${props.id}-hint`
  // Solid 2 commits a signal write when the batch ends, so a handler that
  // writes the text and reads it back (a typed comma, a paste) would see
  // the old value. The field's own handlers read this mirror instead.
  let typed = props.pending()
  const setText = (value: string) => {
    typed = value
    props.setPending(value)
  }
  const [error, setError] = createSignal("")
  const [suggestions, setSuggestions] = createSignal<ApprovalContact[]>([])
  const [active, setActive] = createSignal(-1)
  const [open, setOpen] = createSignal(false)
  const [searching, setSearching] = createSignal(false)
  // Why suggestions are missing, said once and quietly; never an error.
  const [notice, setNotice] = createSignal("")
  // Names of addresses added from a suggestion, for their chips.
  const [names, setNames] = createSignal<Record<string, string>>({})
  // Set when the person leaves the field: an answer to a query typed
  // before that never reopens the list.
  let left = false
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let input!: HTMLInputElement

  const disabled = () => props.disabled?.() ?? false

  // Only the newest query may answer, and only while the field is still in
  // use: an earlier, slower response is dropped (and its request aborted),
  // and nothing reopens the list after the person has moved on.
  let generation = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let controller: AbortController | undefined
  // What the list on screen answers, kept outside Solid: a signal write
  // lands when the batch ends, so a handler running right after the text
  // changed (fill, then Enter, in one task) would still read the previous
  // query's list and pick its contact. Every choice, by keyboard or
  // pointer, is checked against this stamp and the field's live value.
  let shown:
    | { query: string; list: ApprovalContact[]; active: number }
    | undefined
  const current = (value: string) =>
    shown && shown.query === value.trim() && shown.list.length > 0
      ? shown
      : undefined
  const clearSuggestions = () => {
    shown = undefined
    generation += 1
    if (timer) clearTimeout(timer)
    timer = undefined
    controller?.abort()
    controller = undefined
    setSearching(false)
    setSuggestions([])
    setOpen(false)
    setActive(-1)
  }
  onCleanup(clearSuggestions)

  const scheduleSearch = (query: string) => {
    // Whatever the old list said answers a different query; it goes at
    // once, so Enter can never pick a contact for the previous name.
    clearSuggestions()
    const search = props.search
    const trimmed = query.trim()
    // Both bounds in characters (code points), as the server counts them.
    const length = [...trimmed].length
    if (!search || length < MIN_QUERY || length > 64) return
    const mine = generation
    timer = setTimeout(() => {
      timer = undefined
      controller = new AbortController()
      setSearching(true)
      void search(trimmed, controller.signal).then(
        (response) => {
          if (mine !== generation) return
          setSearching(false)
          if (response.err || response.ok.status !== "ok") {
            setNotice(
              !response.err && response.ok.status === "not_connected"
                ? t(
                    msg(
                      "Contact suggestions aren't set up for this account. Type the address."
                    )
                  )
                : t(msg("Suggestions aren't loading. Type the address."))
            )
            return
          }
          setNotice("")
          if (left || disabled() || (input?.value ?? typed).trim() !== trimmed)
            return
          const found = (response.ok.contacts ?? []).filter(
            (contact) =>
              normalizeAddress(contact.email) !== null &&
              !hasAddress(props.values(), contact.email)
          )
          shown = {
            query: trimmed,
            list: found,
            active: found.length > 0 ? 0 : -1,
          }
          setSuggestions(found)
          setActive(shown.active)
          setOpen(found.length > 0)
        },
        () => {
          if (mine !== generation) return
          setSearching(false)
          // A thrown request is the same as a failed one: type the address
          // (review f_406bbca8c98b).
          setNotice(t(msg("Suggestions aren't loading. Type the address.")))
        }
      )
    }, SEARCH_DELAY_MS)
  }

  const add = (addresses: string[], named?: ApprovalContact): boolean => {
    const next = [...props.values()]
    for (const raw of addresses) {
      const address = normalizeAddress(raw)
      if (!address) {
        setError(
          t(msg("“{{value}}” isn't an email address. Use name@example.com."), {
            value: raw.trim().slice(0, 80),
          })
        )
        return false
      }
      if (!hasAddress(next, address)) next.push(address)
    }
    if (next.length + (props.otherCount?.() ?? 0) > MAX_RECIPIENTS) {
      setError(
        t(msg("An email can have up to {{max}} recipients."), {
          max: MAX_RECIPIENTS,
        })
      )
      return false
    }
    if (named?.name)
      setNames((current) => ({
        ...current,
        [named.email.toLowerCase()]: named.name ?? "",
      }))
    setError("")
    props.onChange(next)
    return true
  }

  // Typed text becomes chips only when every part is an address; otherwise
  // it stays in the field with a hint, so nothing typed is lost.
  const commitText = (): boolean => {
    const parts = splitAddressInput(typed)
    if (parts.length === 0) {
      // Only separators or spaces: nothing to add and nothing to block on
      // (review f_f7daf6d156de).
      if (typed) setText("")
      // The pending value may not change ("" → "" in one batch), so Solid
      // would not rewrite the field.
      if (input) input.value = ""
      setError("")
      setNotice("")
      clearSuggestions()
      return true
    }
    if (!add(parts)) return false
    // Typed by hand and added: a hint to type the address is now stale.
    setNotice("")
    setText("")
    clearSuggestions()
    return true
  }

  const choose = (contact: ApprovalContact) => {
    if (add([contact.email], contact)) {
      setText("")
      clearSuggestions()
      input?.focus()
    }
  }

  const remove = (address: string) => {
    props.onChange(
      props
        .values()
        .filter((item) => item.toLowerCase() !== address.toLowerCase())
    )
    setError("")
    input?.focus()
  }

  // What typing into the field does: a separator commits what came before
  // it; anything else searches.
  const handleTyped = (value: string) => {
    left = false
    setError("")
    setText(value)
    if (/[,;\n]/.test(value)) {
      commitText()
      return
    }
    scheduleSearch(value)
  }

  const optionId = (index: number) => `${props.id}-option-${index}`
  const chipName = (address: string) => names()[address.toLowerCase()]

  return (
    <div class="min-w-0 flex-1" data-recipient-field={props.label}>
      <div
        class={cn(
          // relative: the suggestions list spans the whole field, never wider.
          "relative flex min-h-11 flex-wrap items-center gap-1.5 rounded-md border bg-muted/40 px-2 py-1.5 transition-colors",
          "focus-within:border-ring focus-within:bg-background focus-within:ring-2 focus-within:ring-ring/30",
          props.invalid?.() || error()
            ? "border-destructive/60"
            : "border-border hover:border-ring/50"
        )}
        onClick={(event) => {
          if (event.target === event.currentTarget) input?.focus()
        }}
      >
        <ul class="contents" aria-label={props.label}>
          <For each={props.values()} keyed={(address) => address.toLowerCase()}>
            {(address) => (
              <li
                class="inline-flex min-h-8 max-w-full items-center gap-1 rounded-2xl bg-background py-0.5 pl-2.5 pr-0.5 text-sm shadow-[0_1px_2px_rgb(0_0_0/0.08)] ring-1 ring-border"
                data-recipient={address()}
                title={address()}
              >
                {/* The address wraps rather than truncating: two contacts
                    with one name differ only by it. */}
                <span class="min-w-0 break-all">
                  <Show when={chipName(address())} fallback={address()}>
                    {(name) => (
                      <>
                        <span class="font-medium [word-break:normal]">
                          {name()}
                        </span>{" "}
                        <span class="text-muted-foreground">{address()}</span>
                      </>
                    )}
                  </Show>
                </span>
                <Show when={!disabled()}>
                  <button
                    ref={removesListItem}
                    type="button"
                    class="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:size-7 sm:pointer-coarse:size-11"
                    aria-label={t(msg("Remove {{address}}"), {
                      address: address(),
                    })}
                    onClick={() => remove(address())}
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                </Show>
              </li>
            )}
          </For>
        </ul>
        <Show when={!disabled()}>
          <div class="flex min-w-[10rem] flex-1 items-center">
            <label for={inputId} class="sr-only">
              {t(msg("Add to {{field}}"), { field: props.label })}
            </label>
            <input
              ref={(el: HTMLInputElement) => (input = el)}
              id={inputId}
              // Text, not email: a name is typed here to find a contact,
              // and an email field would strip what the person typed.
              type="text"
              inputmode="email"
              autocomplete="off"
              autocapitalize="off"
              spellcheck={false}
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={open() ? "true" : "false"}
              aria-controls={listId}
              aria-activedescendant={
                open() && active() >= 0 ? optionId(active()) : undefined
              }
              aria-describedby={hintId}
              aria-invalid={error() || props.invalid?.() ? "true" : undefined}
              // 16px on phones: smaller text makes iOS zoom on focus.
              class="h-11 w-full bg-transparent px-1 text-base text-foreground caret-foreground outline-none placeholder:text-muted-foreground sm:h-8 sm:text-sm"
              placeholder={
                props.values().length === 0
                  ? t(msg("Name or email address"))
                  : undefined
              }
              value={props.pending()}
              onInput={(event) => {
                const value = event.currentTarget.value
                // While an IME composes, the text is the IME's: keep it as
                // pending, but no separator commit, error or search until
                // the composition ends (review f_90e8181237f2).
                if ((event as InputEvent).isComposing) {
                  setText(value)
                  return
                }
                handleTyped(value)
              }}
              // Some IMEs deliver their last input inside the composition;
              // its end is then the moment the text is the person's.
              onCompositionEnd={(event) =>
                handleTyped(event.currentTarget.value)
              }
              onPaste={(event) => {
                const el = event.currentTarget
                const pasted = event.clipboardData?.getData("text") ?? ""
                // A name, spaces and all, is pasted the ordinary way: the
                // browser replaces the selection and the input event
                // searches for it. Only a list (or anything with a line
                // break, which could carry a header) is taken here.
                if (!/[,;\r\n]/.test(pasted)) return
                event.preventDefault()
                // Replace what is selected, as a paste would.
                const start = el.selectionStart ?? el.value.length
                const end = el.selectionEnd ?? start
                const next = `${el.value.slice(0, start)}${pasted}${el.value.slice(end)}`
                el.value = next
                setText(next)
                clearSuggestions()
                commitText()
                // What remains (nothing, or the part that wasn't an
                // address): the pending value may not have changed, so
                // Solid would not rewrite the field.
                el.value = typed
              }}
              onKeyDown={(event) => {
                // An IME composing text (its confirming Enter included)
                // owns its keystrokes: no contact, chip or send from them.
                if (isComposingKey(event)) {
                  event.stopPropagation()
                  return
                }
                // The field's own value is the truth: the card can clear
                // or restore the pending text (Undo, a remount).
                typed = event.currentTarget.value
                // Only a list that answers what is in the field right now.
                const live = current(typed)
                if (!live && shown) {
                  // Drop the stale list without cancelling a search for
                  // the new text that may already be on its way.
                  shown = undefined
                  setSuggestions([])
                  setOpen(false)
                  setActive(-1)
                }
                if (event.key === "ArrowDown" && live) {
                  event.preventDefault()
                  live.active = (live.active + 1) % live.list.length
                  setOpen(true)
                  setActive(live.active)
                } else if (event.key === "ArrowUp" && live) {
                  event.preventDefault()
                  live.active =
                    live.active <= 0 ? live.list.length - 1 : live.active - 1
                  setOpen(true)
                  setActive(live.active)
                } else if (event.key === "Enter") {
                  const chosen =
                    live && live.active >= 0
                      ? live.list[live.active]
                      : undefined
                  if (chosen) {
                    event.preventDefault()
                    choose(chosen)
                  } else if (typed.trim()) {
                    event.preventDefault()
                    commitText()
                  }
                } else if (event.key === "Escape" && open()) {
                  event.preventDefault()
                  event.stopPropagation()
                  clearSuggestions()
                } else if (event.key === "Tab" && typed.trim()) {
                  // Leaving the field keeps a valid address; an invalid
                  // one stays put with its hint, and focus moves on.
                  commitText()
                } else if (
                  event.key === "Backspace" &&
                  !typed &&
                  props.values().length > 0
                ) {
                  event.preventDefault()
                  const last = props.values()[props.values().length - 1]
                  remove(last)
                }
              }}
              onBlur={(event) => {
                typed = event.currentTarget.value
                left = true
                clearSuggestions()
                if (typed.trim()) commitText()
              }}
            />
            <Show when={searching()}>
              <Loader2
                size={14}
                class="mr-1 shrink-0 animate-spin text-muted-foreground"
                aria-hidden="true"
              />
            </Show>
            <ul
              id={listId}
              role="listbox"
              aria-label={t(msg("Suggestions for {{field}}"), {
                field: props.label,
              })}
              class={cn(
                "absolute inset-x-0 top-full z-20 mt-1 max-h-64 overflow-y-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-[0_8px_24px_-8px_rgb(0_0_0/0.25)]",
                !open() && "hidden"
              )}
            >
              <For
                each={suggestions()}
                keyed={(contact) => contact.email.toLowerCase()}
              >
                {(contact, index) => (
                  <li
                    id={optionId(index())}
                    role="option"
                    aria-selected={active() === index() ? "true" : "false"}
                    class={cn(
                      "flex min-h-11 cursor-pointer flex-col justify-center rounded-md px-2.5 py-1.5 text-sm",
                      active() === index() && "bg-accent text-accent-foreground"
                    )}
                    data-contact-suggestion={contact().email}
                    // Pointer down, not click: a click lands after the
                    // input's blur, which would commit the typed text first.
                    onPointerDown={(event) => {
                      event.preventDefault()
                      // A row left over from an earlier query is not a
                      // choice for what the field now says.
                      const live = current(input?.value ?? typed)
                      const picked = contact()
                      if (
                        !live?.list.some(
                          (item) =>
                            item.email.toLowerCase() ===
                            picked.email.toLowerCase()
                        )
                      )
                        return
                      choose(picked)
                    }}
                    onPointerEnter={() => {
                      if (shown) shown.active = index()
                      setActive(index())
                    }}
                  >
                    <Show when={contact().name}>
                      <span class="truncate font-medium">{contact().name}</span>
                    </Show>
                    <span
                      class={cn(
                        "break-all",
                        contact().name && "text-xs text-muted-foreground"
                      )}
                    >
                      {contact().email}
                    </span>
                  </li>
                )}
              </For>
            </ul>
          </div>
        </Show>
      </div>
      <p
        id={hintId}
        class={cn(
          "mt-1 text-xs",
          error() ? "text-destructive" : "text-muted-foreground",
          !error() && !notice() && "sr-only"
        )}
        aria-live="polite"
      >
        {error() || notice()}
      </p>
    </div>
  )
}
