import { removesListItem } from "@/lib/doubleClick"
import {
  Component,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  onSettled,
  Show,
  untrack,
} from "solid-js"
import {
  type EditorInput,
  humanizeInputName,
  type InputProblem,
  type InputShape,
  inputShape,
  shapeFromValue,
  shapeHasChoices,
  shapeValue,
} from "./workflowInputs"
import { Input } from "@/components/ui/input"
import { msg, T, useT } from "@/i18n"
import { cn } from "@/lib/utils"
import {
  ActionRow,
  cardBox,
  DeleteAction,
  fieldControl,
  fieldLabel,
  fieldStack,
  helperText,
  SecondaryAction,
  sectionHeading,
  sectionStack,
  TextAction,
} from "./WorkflowActions"

// The kinds of value the simple editor offers. "Structured data" (an object)
// is kept intact when a workflow already has one, but is not offered for new
// inputs: there is no plain control for it.
const KIND_OPTIONS: [InputShape, string][] = [
  ["text", msg("Text")],
  ["longtext", msg("Long text")],
  ["choice", msg("One of a list")],
  ["choices", msg("Several of a list")],
  ["date", msg("Date")],
  ["number", msg("Number")],
  ["yesno", msg("Yes or no")],
  ["list", msg("List")],
]

/**
 * "Things that change each time": the workflow's inputs, in plain words. Each
 * one is a name, the kind of value it holds, its usual value, and whether a run
 * needs it. The "Name" is the input's label; the name steps read it by is
 * derived from it and never shown here. The model and its rules live in
 * workflowInputs.ts; WorkflowEditor owns the state because inserting an input
 * also touches steps.
 */
export const WorkflowInputsSection: Component<{
  inputs: EditorInput[]
  problems: InputProblem[]
  // The step numbers (1-based) that read this input.
  usedBy: (input: EditorInput) => number[]
  // Runs on a schedule, where nobody is there to fill a missing value in.
  scheduled: boolean
  onAdd: () => void
  // The label changed.
  onLabel: (id: number, label: string) => void
  // The person finished typing a name.
  onLabelDone: () => void
  onShape: (id: number, shape: InputShape) => void
  // The choices of a "one of a list" or "several of a list" input.
  onOptions: (id: number, text: string) => void
  onAllowOther: (id: number, allow: boolean) => void
  onDefault: (id: number, text: string) => void
  onRequired: (id: number, required: boolean) => void
  onRemove: (id: number) => void
}> = (props) => {
  const t = useT()
  const headingId = createUniqueId()
  const [confirming, setConfirming] = createSignal<number | null>(null)
  const nameFields = new Map<number, HTMLInputElement>()
  let addButton: HTMLButtonElement | undefined

  // A field left empty is only called out once the person has moved on from
  // it. Moving on is often a press on another button, and the message pushes
  // that button down: it waits for the press to end, or the click would miss.
  let pressed = false
  let waiting: (() => void)[] = []
  const afterPress = (then: () => void) => {
    if (pressed) waiting.push(then)
    else setTimeout(then)
  }
  onSettled(() => {
    const press = () => {
      pressed = true
    }
    const release = () => {
      pressed = false
      const due = waiting
      waiting = []
      setTimeout(() => due.forEach((then) => then()))
    }
    window.addEventListener("pointerdown", press, true)
    window.addEventListener("pointerup", release, true)
    window.addEventListener("pointercancel", release, true)
    return () => {
      window.removeEventListener("pointerdown", press, true)
      window.removeEventListener("pointerup", release, true)
      window.removeEventListener("pointercancel", release, true)
    }
  })

  const stepList = (steps: number[]) => {
    const names = steps.map((n) => t(msg("Step {{n}}"), { n }))
    try {
      return new Intl.ListFormat(undefined, {
        style: "long",
        type: "conjunction",
      }).format(names)
    } catch {
      return names.join(", ")
    }
  }
  const displayName = (i: EditorInput) => i.label.trim() || t(msg("this input"))
  // What the card is called: the input's own label, else its name in plain
  // words; only a brand-new, unnamed input is "Input 2".
  const cardTitle = (i: EditorInput, n: number) =>
    i.label.trim() || humanizeInputName(i.name) || t(msg("Input {{n}}"), { n })

  const add = () => {
    props.onAdd()
    // Put the person straight into the new input's name.
    queueMicrotask(() => {
      const last = props.inputs[props.inputs.length - 1]
      if (last) nameFields.get(last.id)?.focus()
    })
  }
  const remove = (i: EditorInput) => {
    if (props.usedBy(i).length && confirming() !== i.id) {
      setConfirming(i.id)
      return
    }
    setConfirming(null)
    nameFields.delete(i.id)
    props.onRemove(i.id)
    queueMicrotask(() => addButton?.focus())
  }

  const problemFor = (index: number, kind: InputProblem["kind"]) =>
    props.problems.find((p) => p.index === index && p.kind === kind)

  const defaultMessage = (i: EditorInput) => {
    switch (inputShape(i)) {
      case "number":
        return t(msg("Use a number here, like 10 or 2.5."))
      case "yesno":
        return t(msg("Pick yes or no."))
      case "list":
        return t(msg("Separate items with commas."))
      case "choice":
        return t(msg("Use one of the choices."))
      case "choices":
        return t(msg("Use the choices, separated by commas."))
      case "date":
        return t(msg("Pick a day."))
      default:
        return ""
    }
  }

  return (
    <section aria-labelledby={headingId} class={sectionStack}>
      <div>
        <h4 id={headingId} class={sectionHeading}>
          <T>Things that change each time</T>
        </h4>
        <p class={cn("mt-1", helperText)}>
          <Show
            when={props.inputs.length > 0}
            fallback={
              <T>
                Add one for anything you'd change between runs, like a topic or
                a person's name.
              </T>
            }
          >
            <T>
              Ditto asks for these when you start a run. Scheduled runs use the
              usual value.
            </T>
          </Show>
        </p>
      </div>

      <Show when={props.inputs.length > 0}>
        <ul class="flex flex-col gap-3" role="list">
          <For each={props.inputs}>
            {(input, index) => {
              const id = createUniqueId()
              const nameId = `${id}-name`
              const kindId = `${id}-kind`
              const usualId = `${id}-usual`
              const usualHintId = `${id}-usual-hint`
              const nameErrorId = `${id}-name-error`
              const requiredHintId = `${id}-required-hint`
              const kind = () => inputShape(input)
              const optionsId = `${id}-options`
              const optionsHintId = `${id}-options-hint`
              // What was loaded with a gap says so at once.
              const loaded = untrack(() => !!input.original)
              const [nameLeft, setNameLeft] = createSignal(loaded)
              const [choicesLeft, setChoicesLeft] = createSignal(loaded)
              const leave = (e: FocusEvent) => {
                const target = e.target as HTMLElement
                // Switching to another window is not leaving the field.
                if (document.activeElement === target) return
                const row = e.currentTarget as HTMLElement
                const leftRow = !row.contains(e.relatedTarget as Node | null)
                const name = leftRow || target.id === nameId
                const choices = leftRow || target.id === optionsId
                afterPress(() => {
                  if (name) setNameLeft(true)
                  if (choices) setChoicesLeft(true)
                })
              }
              const noChoices = () =>
                choicesLeft() && problemFor(index(), "noChoices")
              const used = () => props.usedBy(input)
              const unnamed = () => nameLeft() && problemFor(index(), "unnamed")
              const duplicate = () => problemFor(index(), "duplicate")
              const badDefault = () => problemFor(index(), "badDefault")
              const noUsual = () => !input.defaultText.trim()
              // A scheduled run can't ask: this input keeps Create waiting.
              const needsUsual = () =>
                props.scheduled && input.required && noUsual()
              onCleanup(() => nameFields.delete(input.id))
              return (
                <li class={cardBox} onFocusOut={leave}>
                  <fieldset class="flex flex-col gap-3">
                    <legend class="sr-only">
                      {cardTitle(input, index() + 1)}
                    </legend>
                    <div class="grid gap-3 sm:grid-cols-[minmax(0,3fr)_minmax(0,2fr)_minmax(0,3fr)]">
                      <div class={fieldStack}>
                        <label for={nameId} class={fieldLabel}>
                          <T>Name</T>
                        </label>
                        <Input
                          id={nameId}
                          ref={(el) => {
                            nameFields.set(input.id, el)
                            // A row removed by the parent (a reset, a loaded
                            // draft) leaves no element behind.
                          }}
                          value={input.label}
                          placeholder={t(msg("e.g. Topic"))}
                          class="min-h-11 md:min-h-9"
                          aria-invalid={
                            duplicate() || unnamed() ? "true" : "false"
                          }
                          aria-describedby={
                            duplicate() || unnamed() ? nameErrorId : undefined
                          }
                          onInput={(e) =>
                            props.onLabel(input.id, e.currentTarget.value)
                          }
                          // Enter saves without leaving the field; it
                          // fires change first.
                          onChange={() => props.onLabelDone()}
                          onBlur={() => props.onLabelDone()}
                        />
                        <Show when={duplicate() || unnamed()}>
                          <p id={nameErrorId} class="text-xs text-destructive">
                            <Show
                              when={duplicate()}
                              fallback={<T>Give this input a name.</T>}
                            >
                              <T>Another input already has this name.</T>
                            </Show>
                          </p>
                        </Show>
                      </div>

                      <div class={fieldStack}>
                        <label for={kindId} class={fieldLabel}>
                          <T>Kind</T>
                        </label>
                        <select
                          data-slot="input"
                          id={kindId}
                          class={fieldControl}
                          value={shapeValue(kind())}
                          disabled={kind() === "structured"}
                          onChange={(e) => {
                            setChoicesLeft(false)
                            props.onShape(
                              input.id,
                              shapeFromValue(e.currentTarget.value)
                            )
                          }}
                        >
                          <For each={KIND_OPTIONS}>
                            {([value, label]) => (
                              <option
                                class="bg-background text-foreground"
                                value={shapeValue(value)}
                              >
                                {t(label)}
                              </option>
                            )}
                          </For>
                          <Show when={kind() === "structured"}>
                            <option
                              class="bg-background text-foreground"
                              value="object"
                            >
                              {t(msg("Structured data"))}
                            </option>
                          </Show>
                        </select>
                      </div>

                      <div class={fieldStack}>
                        <label for={usualId} class={fieldLabel}>
                          <T>Usually</T>
                        </label>
                        <Show
                          when={kind() !== "structured"}
                          fallback={
                            <p
                              id={usualId}
                              class="flex min-h-11 items-center text-xs text-muted-foreground md:min-h-9"
                            >
                              <T>Set in the graph editor.</T>
                            </p>
                          }
                        >
                          <Show
                            when={kind() === "yesno"}
                            fallback={
                              <Input
                                id={usualId}
                                type={kind() === "date" ? "date" : "text"}
                                value={input.defaultText}
                                inputmode={
                                  kind() === "number" ? "decimal" : undefined
                                }
                                placeholder={
                                  kind() === "list"
                                    ? t(msg("e.g. design, research"))
                                    : t(msg("Optional"))
                                }
                                class="min-h-11 md:min-h-9"
                                aria-invalid={
                                  !!badDefault() || needsUsual() || undefined
                                    ? "true"
                                    : "false"
                                }
                                aria-describedby={
                                  needsUsual()
                                    ? requiredHintId
                                    : kind() === "list" || badDefault()
                                      ? usualHintId
                                      : undefined
                                }
                                onInput={(e) =>
                                  props.onDefault(
                                    input.id,
                                    e.currentTarget.value
                                  )
                                }
                              />
                            }
                          >
                            <select
                              data-slot="input"
                              id={usualId}
                              class={fieldControl}
                              value={input.defaultText.trim()}
                              aria-invalid={badDefault() ? "true" : "false"}
                              onChange={(e) =>
                                props.onDefault(input.id, e.currentTarget.value)
                              }
                            >
                              <option
                                class="bg-background text-foreground"
                                value=""
                              >
                                {t(msg("No usual value"))}
                              </option>
                              <option
                                class="bg-background text-foreground"
                                value="true"
                              >
                                {t(msg("Yes"))}
                              </option>
                              <option
                                class="bg-background text-foreground"
                                value="false"
                              >
                                {t(msg("No"))}
                              </option>
                            </select>
                          </Show>
                          <Show when={kind() === "list" || badDefault()}>
                            <p
                              id={usualHintId}
                              class={[
                                "text-xs",
                                {
                                  "text-destructive": !!badDefault(),
                                  "text-muted-foreground": !badDefault(),
                                },
                              ]}
                            >
                              {defaultMessage(input)}
                            </p>
                          </Show>
                        </Show>
                      </div>
                    </div>

                    <Show when={shapeHasChoices(kind())}>
                      <div class={fieldStack}>
                        <label for={optionsId} class={fieldLabel}>
                          <T>Choices</T>
                        </label>
                        <Input
                          id={optionsId}
                          value={input.optionsText}
                          placeholder={t(msg("e.g. Warm, Brief, Formal"))}
                          class="min-h-11 md:min-h-9"
                          aria-invalid={
                            !!noChoices() || undefined ? "true" : "false"
                          }
                          aria-describedby={optionsHintId}
                          onInput={(e) =>
                            props.onOptions(input.id, e.currentTarget.value)
                          }
                        />
                        <p
                          id={optionsHintId}
                          class={[
                            "text-xs",
                            {
                              "text-destructive": !!noChoices(),
                              "text-muted-foreground": !noChoices(),
                            },
                          ]}
                        >
                          <Show
                            when={noChoices()}
                            fallback={<T>Separate choices with commas.</T>}
                          >
                            <T>Add at least one choice, separated by commas.</T>
                          </Show>
                        </p>
                        <label class="flex min-h-11 items-center gap-2 text-sm md:min-h-9">
                          <input
                            type="checkbox"
                            class="size-4"
                            checked={input.allowOther}
                            onChange={(e) =>
                              props.onAllowOther(
                                input.id,
                                e.currentTarget.checked
                              )
                            }
                          />
                          <T>Allow an answer that isn't listed</T>
                        </label>
                      </div>
                    </Show>

                    <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                      <label class="flex min-h-11 items-center gap-2 text-sm md:min-h-9">
                        <input
                          type="checkbox"
                          class="size-4"
                          checked={input.required}
                          aria-describedby={
                            input.required && noUsual()
                              ? requiredHintId
                              : undefined
                          }
                          onChange={(e) =>
                            props.onRequired(input.id, e.currentTarget.checked)
                          }
                        />
                        <T>Required</T>
                      </label>
                      <p class="min-w-0 flex-1 text-xs text-muted-foreground">
                        {used().length
                          ? t(msg("Used in {{steps}}"), {
                              steps: stepList(used()),
                            })
                          : t(msg("No step uses this yet."))}
                      </p>
                      <DeleteAction
                        ref={removesListItem}
                        aria-label={t(msg("Remove “{{name}}”"), {
                          name: displayName(input),
                        })}
                        title={t(msg("Remove input"))}
                        onClick={() => remove(input)}
                      />
                    </div>

                    {/* On a schedule this blocks Create: said here, on the
                        input it is about, with both ways out. */}
                    <Show when={input.required && noUsual()}>
                      <p
                        id={requiredHintId}
                        data-needs-usual-value={
                          props.scheduled ? "" : undefined
                        }
                        role={props.scheduled ? "alert" : undefined}
                        class={{
                          "text-sm text-destructive": props.scheduled,
                          "text-xs text-muted-foreground": !props.scheduled,
                        }}
                      >
                        {props.scheduled
                          ? t(
                              msg(
                                "A scheduled run can't ask for this. Add a usual value, or run it only when you start it."
                              )
                            )
                          : t(
                              msg(
                                "You'll fill this in each time you start a run."
                              )
                            )}
                      </p>
                    </Show>

                    <Show when={confirming() === input.id}>
                      <div
                        role="alert"
                        class="flex flex-col gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm"
                      >
                        <p>
                          {used().length === 1
                            ? t(
                                msg(
                                  "Step {{n}} uses “{{name}}”. If you remove it, that step gets nothing in its place."
                                ),
                                { n: used()[0], name: displayName(input) }
                              )
                            : t(
                                msg(
                                  "{{steps}} use “{{name}}”. If you remove it, those steps get nothing in its place."
                                ),
                                {
                                  steps: stepList(used()),
                                  name: displayName(input),
                                }
                              )}
                        </p>
                        {/* Removing is never a filled button; keeping is
                            where focus lands. */}
                        <ActionRow>
                          <DeleteAction onClick={() => remove(input)}>
                            {t(msg("Remove “{{name}}”"), {
                              name: displayName(input),
                            })}
                          </DeleteAction>
                          <SecondaryAction
                            ref={(el: HTMLButtonElement) =>
                              queueMicrotask(() => el.focus())
                            }
                            onClick={() => {
                              setConfirming(null)
                              nameFields.get(input.id)?.focus()
                            }}
                          >
                            <T>Keep it</T>
                          </SecondaryAction>
                        </ActionRow>
                      </div>
                    </Show>
                  </fieldset>
                </li>
              )
            }}
          </For>
        </ul>
      </Show>

      <ActionRow>
        <TextAction
          ref={(el: HTMLButtonElement) => (addButton = el)}
          onClick={add}
        >
          <Show when={props.inputs.length} fallback={<T>Add one</T>}>
            <T>Add another</T>
          </Show>
        </TextAction>
      </ActionRow>
    </section>
  )
}
