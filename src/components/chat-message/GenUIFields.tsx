import {
  type Component,
  createMemo,
  createSignal,
  createUniqueId,
  flush,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import { Check, ChevronDown } from "@/components/shell/AppIcons"
import {
  GEN_UI_OTHER_VALUE,
  type GenUIControl,
  type GenUIInput,
  isGenUIOptionControl,
  resolveGenUIControl,
} from "./genUIProtocol"
import { focusGenUIOther } from "./genUIFieldFocus"
import { isComposingKey } from "@/lib/isComposingKey"

/**
 * The controls a Gen UI card can ask with.
 *
 * Split out of `GenUICard` because the card is about answering — validation,
 * the submit envelope, the sent/resolved lifecycle — and this file is about
 * how a single question is asked. They change for unrelated reasons.
 *
 * Everything here speaks ONE value shape: a list of strings. A radio answer
 * is a one-element list, a multi-select answer is an n-element list, an empty
 * field is an empty list. The alternative — string for some kinds, array for
 * others — pushes a type test into the draft store, the validator, the
 * formatter and every test, to save nothing.
 */

type FieldProps = {
  input: GenUIInput
  values: string[]
  /** Text typed into the "Other…" box, kept separate from the selection. */
  otherText: string
  error?: string
  /** Marks the answer as needed (aria-invalid) without an error line: a
   *  required question left blank, named by the summary beside Save. */
  invalid?: boolean
  /** What a blank answer means here, said under the field. */
  note?: string
  /** Words that mark a required field in place of the star. */
  requiredText?: string
  disabled?: boolean
  onChange: (next: string[]) => void
  onOtherChange: (next: string) => void
}

const first = (values: string[]): string => values[0] ?? ""

/** The human label for a stored value, falling back to the raw token. */
export function genUIOptionLabel(input: GenUIInput, value: string): string {
  if (value === GEN_UI_OTHER_VALUE) return "Other"
  return input.options.find((option) => option.value === value)?.label ?? value
}

const OptionRow: Component<{
  role: "radio" | "checkbox"
  checked: boolean
  disabled?: boolean
  label: string
  description?: string
  onSelect: (event: MouseEvent) => void
}> = (props) => (
  <button
    type="button"
    role={props.role}
    aria-checked={props.checked ? "true" : "false"}
    class={["gen-ui-option", { "is-picked": props.checked }]}
    disabled={props.disabled}
    onClick={(event) => props.onSelect(event)}
  >
    <span class="gen-ui-option-mark" aria-hidden="true">
      <Show when={props.checked}>
        <Check />
      </Show>
    </span>
    <span class="gen-ui-option-copy">
      <strong>{props.label}</strong>
      <Show when={props.description}>
        <small>{props.description}</small>
      </Show>
    </span>
  </button>
)

/**
 * A single-select over a long list: type to filter, arrow keys to move,
 * Enter to take the highlighted one.
 *
 * A native `<select>` past roughly eight options makes the user hunt, and a
 * `<datalist>` looks like a text box until it is focused — neither says "the
 * answers are known and here they are". `allowOther` additionally lets the
 * typed text stand as the answer, which is the combobox half of a combobox.
 */
const GenUIComboBox: Component<
  FieldProps & { fieldId: string; describedBy: string | undefined }
> = (props) => {
  const listId = createUniqueId()
  const selected = () => first(props.values)
  const selectedLabel = () =>
    selected() === GEN_UI_OTHER_VALUE
      ? props.otherText
      : selected()
        ? genUIOptionLabel(props.input, selected())
        : ""
  const [query, setQuery] = createSignal<string | null>(null)
  const [open, setOpen] = createSignal(false)
  const [activeIndex, setActiveIndex] = createSignal(0)

  // `null` query means "not editing": the box shows the committed answer.
  const text = () => query() ?? selectedLabel()
  const matches = createMemo(() => {
    const needle = (query() ?? "").trim().toLowerCase()
    if (!needle) return props.input.options
    return props.input.options.filter(
      (option) =>
        option.label.toLowerCase().includes(needle) ||
        option.value.toLowerCase().includes(needle) ||
        option.description.toLowerCase().includes(needle)
    )
  })

  const commit = (value: string): void => {
    props.onChange(value ? [value] : [])
    if (value !== GEN_UI_OTHER_VALUE) props.onOtherChange("")
    setQuery(null)
    setOpen(false)
  }

  /** Leaving the box keeps a free-text answer only when the card allows one. */
  const settle = (): void => {
    const typed = (query() ?? "").trim()
    setOpen(false)
    if (query() === null) return
    if (!typed) {
      setQuery(null)
      props.onChange([])
      return
    }
    const exact = props.input.options.find(
      (option) => option.label.toLowerCase() === typed.toLowerCase()
    )
    if (exact) {
      commit(exact.value)
      return
    }
    if (props.input.allowOther) {
      props.onOtherChange(typed)
      props.onChange([GEN_UI_OTHER_VALUE])
      setQuery(null)
      return
    }
    // Nothing matched and free text is not allowed: snap back to the
    // committed answer rather than leaving a lie in the box.
    setQuery(null)
  }

  return (
    <div class="gen-ui-combobox">
      <div class="gen-ui-combobox-shell">
        <input
          id={props.fieldId}
          type="text"
          role="combobox"
          autocomplete="off"
          aria-expanded={open() ? "true" : "false"}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-invalid={props.error || props.invalid ? "true" : undefined}
          aria-describedby={props.describedBy}
          value={text()}
          placeholder={props.input.placeholder || "Type to filter…"}
          disabled={props.disabled}
          onInput={(event) => {
            setQuery(event.currentTarget.value)
            setActiveIndex(0)
            setOpen(true)
          }}
          onFocus={() => {
            // Enter takes the highlighted option, so an answer already given
            // (or a usual value) is the one it starts on.
            setActiveIndex(
              Math.max(
                0,
                props.input.options.findIndex((o) => o.value === selected())
              )
            )
            setOpen(true)
          }}
          onBlur={(event) => {
            // A click on an option blurs the input before the option's own
            // click fires; the option list is inside this container, so a
            // related target within it is not a real exit.
            const next = event.relatedTarget
            if (next instanceof Node && event.currentTarget.parentElement) {
              const shell = event.currentTarget.closest(".gen-ui-combobox")
              if (shell?.contains(next)) return
            }
            settle()
          }}
          onKeyDown={(event) => {
            if (isComposingKey(event)) return
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault()
              setOpen(true)
              const count = matches().length
              if (count === 0) return
              setActiveIndex((current) =>
                event.key === "ArrowDown"
                  ? (current + 1) % count
                  : (current - 1 + count) % count
              )
              return
            }
            if (event.key === "Enter") {
              if (!open()) return
              event.preventDefault()
              const option = matches()[activeIndex()]
              if (option) commit(option.value)
              else settle()
              return
            }
            if (event.key === "Escape" && open()) {
              event.preventDefault()
              setQuery(null)
              setOpen(false)
            }
          }}
        />
        <button
          type="button"
          class="gen-ui-combobox-toggle"
          aria-label={open() ? "Hide options" : "Show options"}
          tabindex="-1"
          disabled={props.disabled}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => setOpen((current) => !current)}
        >
          <ChevronDown aria-hidden="true" />
        </button>
      </div>
      <Show when={open()}>
        <ul class="gen-ui-combobox-list" id={listId} role="listbox">
          <For
            each={matches()}
            fallback={
              <li class="gen-ui-combobox-empty" role="presentation">
                {props.input.allowOther
                  ? "No match — your answer is kept as typed."
                  : "No match."}
              </li>
            }
          >
            {(option, index) => (
              <li role="presentation">
                <button
                  type="button"
                  role="option"
                  aria-selected={selected() === option.value ? "true" : "false"}
                  class={[
                    "gen-ui-combobox-option",
                    {
                      "is-active": index() === activeIndex(),
                      "is-picked": selected() === option.value,
                    },
                  ]}
                  onMouseEnter={() => setActiveIndex(index())}
                  onClick={() => commit(option.value)}
                >
                  <span>
                    <strong>{option.label}</strong>
                    <Show when={option.description}>
                      <small>{option.description}</small>
                    </Show>
                  </span>
                  <Show when={selected() === option.value}>
                    <Check aria-hidden="true" />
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

export const GenUIField: Component<FieldProps> = (props) => {
  const fieldId = () => `gen-ui-field-${props.input.id}`
  const errorId = () => `${fieldId()}-error`
  const helpId = () => `${fieldId()}-help`
  const noteId = () => `${fieldId()}-note`
  const describedBy = () =>
    [
      props.error ? errorId() : "",
      props.input.help ? helpId() : "",
      props.note ? noteId() : "",
    ]
      .filter(Boolean)
      .join(" ") || undefined
  const control = createMemo<GenUIControl>(() =>
    resolveGenUIControl(props.input)
  )
  const selected = () => first(props.values)
  const otherPicked = () => props.values.includes(GEN_UI_OTHER_VALUE)

  let fieldRef: HTMLDivElement | undefined
  /** Picks or unpicks "Other"; picking it readies its box for typing. */
  const chooseOther = (
    pick: (value: string) => void,
    event: MouseEvent
  ): void => {
    const opening = !otherPicked()
    pick(GEN_UI_OTHER_VALUE)
    if (!opening) return
    // The box is there only once the parent has taken the new answer.
    flush()
    focusGenUIOther(fieldRef, event)
  }

  // Arrow keys change a closed <select> one option at a time, so only a
  // pointer choice may move on to the "Other" box.
  let selectByPointer = false

  const pickOne = (value: string): void => {
    // Re-picking the current answer clears it, so an optional question can be
    // un-answered without reloading the card.
    const next = selected() === value ? [] : [value]
    props.onChange(next)
    if (!next.includes(GEN_UI_OTHER_VALUE)) props.onOtherChange("")
  }
  const toggleMany = (value: string): void => {
    const next = props.values.includes(value)
      ? props.values.filter((entry) => entry !== value)
      : [...props.values, value]
    props.onChange(next)
    if (!next.includes(GEN_UI_OTHER_VALUE)) props.onOtherChange("")
  }

  return (
    <div
      ref={(element) => (fieldRef = element)}
      class="gen-ui-field"
      data-gen-ui-field={props.input.id}
      data-invalid={props.error || props.invalid ? "true" : undefined}
    >
      {/* A group of buttons is labelled by its own legend-like label, not by
          a `for` that points at nothing clickable. */}
      <Show
        when={["radio", "multiselect", "boolean"].includes(control())}
        fallback={
          <label for={fieldId()}>
            {props.input.label}
            <Show when={props.input.required}>
              <Show
                when={props.requiredText}
                fallback={<span aria-hidden="true"> *</span>}
              >
                <span class="gen-ui-required-text"> {props.requiredText}</span>
              </Show>
            </Show>
          </label>
        }
      >
        <span class="gen-ui-field-label" id={`${fieldId()}-label`}>
          {props.input.label}
          <Show when={props.input.required}>
            <Show
              when={props.requiredText}
              fallback={
                <>
                  <span aria-hidden="true"> *</span>
                  {/* A group of buttons has no `required` to set, and the star
                      is for the eye only: say it in the group's name. */}
                  <span class="sr-only"> (required)</span>
                </>
              }
            >
              <span class="gen-ui-required-text"> {props.requiredText}</span>
            </Show>
          </Show>
        </span>
      </Show>

      <Switch
        fallback={
          <input
            id={fieldId()}
            type={
              control() === "number"
                ? "number"
                : control() === "date"
                  ? "date"
                  : "text"
            }
            value={first(props.values)}
            placeholder={props.input.placeholder}
            required={props.input.required}
            disabled={props.disabled}
            min={props.input.min}
            max={props.input.max}
            step={props.input.step}
            aria-invalid={props.error || props.invalid ? "true" : undefined}
            aria-describedby={describedBy()}
            onInput={(event) =>
              props.onChange(
                event.currentTarget.value ? [event.currentTarget.value] : []
              )
            }
          />
        }
      >
        <Match when={control() === "textarea"}>
          <textarea
            id={fieldId()}
            rows="3"
            value={first(props.values)}
            placeholder={props.input.placeholder}
            required={props.input.required}
            disabled={props.disabled}
            aria-invalid={props.error || props.invalid ? "true" : undefined}
            aria-describedby={describedBy()}
            onInput={(event) =>
              props.onChange(
                event.currentTarget.value ? [event.currentTarget.value] : []
              )
            }
          />
        </Match>

        <Match when={control() === "boolean"}>
          <div
            class="gen-ui-options-inline"
            role="radiogroup"
            aria-invalid={props.error || props.invalid ? "true" : undefined}
            aria-labelledby={`${fieldId()}-label`}
            aria-describedby={describedBy()}
          >
            <For each={["yes", "no"]}>
              {(value) => (
                <button
                  type="button"
                  role="radio"
                  aria-checked={selected() === value ? "true" : "false"}
                  class={["gen-ui-chip", { "is-picked": selected() === value }]}
                  disabled={props.disabled}
                  onClick={() => pickOne(value)}
                >
                  {value === "yes" ? "Yes" : "No"}
                </button>
              )}
            </For>
          </div>
        </Match>

        <Match when={control() === "radio"}>
          <div
            class="gen-ui-options"
            role="radiogroup"
            aria-invalid={props.error || props.invalid ? "true" : undefined}
            aria-labelledby={`${fieldId()}-label`}
            aria-describedby={describedBy()}
          >
            <For each={props.input.options}>
              {(option) => (
                <OptionRow
                  role="radio"
                  checked={selected() === option.value}
                  disabled={props.disabled}
                  label={option.label}
                  description={option.description}
                  onSelect={() => pickOne(option.value)}
                />
              )}
            </For>
            <Show when={props.input.allowOther}>
              <OptionRow
                role="radio"
                checked={otherPicked()}
                disabled={props.disabled}
                label="Other"
                onSelect={(event) => chooseOther(pickOne, event)}
              />
            </Show>
          </div>
        </Match>

        <Match when={control() === "multiselect"}>
          <div
            class="gen-ui-options"
            role="group"
            aria-labelledby={`${fieldId()}-label`}
            aria-describedby={describedBy()}
          >
            <For each={props.input.options}>
              {(option) => (
                <OptionRow
                  role="checkbox"
                  checked={props.values.includes(option.value)}
                  disabled={props.disabled}
                  label={option.label}
                  description={option.description}
                  onSelect={() => toggleMany(option.value)}
                />
              )}
            </For>
            <Show when={props.input.allowOther}>
              <OptionRow
                role="checkbox"
                checked={otherPicked()}
                disabled={props.disabled}
                label="Something else"
                onSelect={(event) => chooseOther(toggleMany, event)}
              />
            </Show>
          </div>
        </Match>

        <Match when={control() === "combobox"}>
          <GenUIComboBox
            {...props}
            fieldId={fieldId()}
            describedBy={describedBy()}
          />
        </Match>

        <Match when={control() === "select"}>
          <select
            id={fieldId()}
            value={first(props.values)}
            required={props.input.required}
            disabled={props.disabled}
            aria-invalid={props.error || props.invalid ? "true" : undefined}
            aria-describedby={describedBy()}
            onPointerDown={() => (selectByPointer = true)}
            onKeyDown={() => (selectByPointer = false)}
            onChange={(event) => {
              // Not `pickOne`: that toggles, and a <select> change is always
              // an assignment — "Choose…" is how it unpicks.
              const next = event.currentTarget.value
              props.onChange(next ? [next] : [])
              if (next !== GEN_UI_OTHER_VALUE) props.onOtherChange("")
              else if (selectByPointer) {
                flush()
                focusGenUIOther(fieldRef)
              }
            }}
          >
            <option value="">Choose…</option>
            <For each={props.input.options}>
              {(option) => <option value={option.value}>{option.label}</option>}
            </For>
            <Show when={props.input.allowOther}>
              <option value={GEN_UI_OTHER_VALUE}>Other…</option>
            </Show>
          </select>
        </Match>
      </Switch>

      {/* The "Other" box is nested under the choice that opened it, so it
          reads as part of that answer rather than as a seventh question. */}
      <Show when={isGenUIOptionControl(control()) && otherPicked()}>
        <input
          class="gen-ui-other"
          type="text"
          value={props.otherText}
          placeholder={props.input.placeholder || "Tell me more"}
          disabled={props.disabled}
          aria-label={`${props.input.label} — other`}
          onInput={(event) => props.onOtherChange(event.currentTarget.value)}
        />
      </Show>

      <Show when={props.input.help}>
        <small id={helpId()}>{props.input.help}</small>
      </Show>
      <Show when={props.note}>
        <small id={noteId()}>{props.note}</small>
      </Show>
      <Show when={props.error}>
        <small id={errorId()} class="gen-ui-field-error" role="alert">
          {props.error}
        </small>
      </Show>
    </div>
  )
}
