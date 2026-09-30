import { Plus, Trash2 } from "lucide-solid"
import { Component, createSignal, createUniqueId, For, Show } from "solid-js"
import {
  type EditorInput,
  humanizeInputName,
  inputKind,
  type InputProblem,
} from "./workflowInputs"
import type { InputType } from "@/api/recipes"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { msg, T, useT } from "@/i18n"

// The kinds of value the simple editor offers. "Structured data" (an object)
// is kept intact when a workflow already has one, but is not offered for new
// inputs: there is no plain control for it.
const KIND_OPTIONS: [InputType, string][] = [
  ["string", msg("Text")],
  ["number", msg("Number")],
  ["boolean", msg("Yes or no")],
  ["array", msg("List")],
]

const fieldClass =
  "min-h-11 w-full rounded-md border border-input bg-background px-3 text-base md:min-h-9 md:text-sm focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:border-ring aria-invalid:border-destructive"

/**
 * "Things that change each time": the workflow's inputs, in plain words. Each
 * one is a name, the kind of value it holds, its usual value, and whether a run
 * needs it. The "Name" is the input's label; the name steps read it by is set
 * once and never shown here. The model and its rules live in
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
  // The label changed; the machine name follows it until onLabelDone.
  onLabel: (id: number, label: string) => void
  // The person left the name field: a new input's machine name is fixed.
  onLabelDone: (id: number) => void
  onType: (id: number, type: InputType) => void
  onDefault: (id: number, text: string) => void
  onRequired: (id: number, required: boolean) => void
  onRemove: (id: number) => void
}> = (props) => {
  const t = useT()
  const headingId = createUniqueId()
  const [confirming, setConfirming] = createSignal<number | null>(null)
  const nameFields = new Map<number, HTMLInputElement>()
  let addButton: HTMLButtonElement | undefined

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
    switch (inputKind(i.type)) {
      case "number":
        return t(msg("Use a number here, like 10 or 2.5."))
      case "yesno":
        return t(msg("Pick yes or no."))
      case "list":
        return t(msg("Separate items with commas."))
      default:
        return ""
    }
  }

  return (
    <section aria-labelledby={headingId} class="flex flex-col gap-3">
      <div>
        <h4 id={headingId} class="text-sm font-medium">
          <T>Things that change each time</T>
        </h4>
        <p class="mt-0.5 text-xs text-muted-foreground">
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
        <ul class="flex flex-col gap-2" role="list">
          <For each={props.inputs}>
            {(input, index) => {
              const id = createUniqueId()
              const nameId = `${id}-name`
              const kindId = `${id}-kind`
              const usualId = `${id}-usual`
              const usualHintId = `${id}-usual-hint`
              const nameErrorId = `${id}-name-error`
              const requiredHintId = `${id}-required-hint`
              const kind = () => inputKind(input.type)
              const used = () => props.usedBy(input)
              const unnamed = () => problemFor(index(), "unnamed")
              const duplicate = () => problemFor(index(), "duplicate")
              const badDefault = () => problemFor(index(), "badDefault")
              const noUsual = () => !input.defaultText.trim()
              return (
                <li class="rounded-lg border border-border p-3">
                  <fieldset class="flex flex-col gap-3">
                    <legend class="sr-only">
                      {cardTitle(input, index() + 1)}
                    </legend>
                    <div class="grid gap-3 sm:grid-cols-[minmax(0,3fr)_minmax(0,2fr)_minmax(0,3fr)]">
                      <div class="flex min-w-0 flex-col gap-1">
                        <label for={nameId} class="text-xs font-medium">
                          <T>Name</T>
                        </label>
                        <Input
                          id={nameId}
                          ref={(el) => nameFields.set(input.id, el)}
                          value={input.label}
                          placeholder={t(msg("e.g. Topic"))}
                          class="min-h-11 md:min-h-9"
                          aria-invalid={
                            !!(duplicate() || (unnamed() && input.name === ""))
                          }
                          aria-describedby={
                            duplicate() ? nameErrorId : undefined
                          }
                          onInput={(e) =>
                            props.onLabel(input.id, e.currentTarget.value)
                          }
                          onBlur={() => props.onLabelDone(input.id)}
                        />
                        <Show when={duplicate()}>
                          <p id={nameErrorId} class="text-xs text-destructive">
                            <T>Another input already has this name.</T>
                          </p>
                        </Show>
                      </div>

                      <div class="flex min-w-0 flex-col gap-1">
                        <label for={kindId} class="text-xs font-medium">
                          <T>Kind</T>
                        </label>
                        <select
                          data-slot="input"
                          id={kindId}
                          class={fieldClass}
                          value={input.type}
                          disabled={kind() === "structured"}
                          onChange={(e) =>
                            props.onType(
                              input.id,
                              e.currentTarget.value as InputType
                            )
                          }
                        >
                          <For each={KIND_OPTIONS}>
                            {([value, label]) => (
                              <option
                                class="bg-background text-foreground"
                                value={value}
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

                      <div class="flex min-w-0 flex-col gap-1">
                        <label for={usualId} class="text-xs font-medium">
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
                                value={input.defaultText}
                                inputMode={
                                  kind() === "number" ? "decimal" : undefined
                                }
                                placeholder={
                                  kind() === "list"
                                    ? t(msg("e.g. design, research"))
                                    : t(msg("Optional"))
                                }
                                class="min-h-11 md:min-h-9"
                                aria-invalid={!!badDefault()}
                                aria-describedby={
                                  kind() === "list" || badDefault()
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
                              class={fieldClass}
                              value={input.defaultText.trim()}
                              aria-invalid={!!badDefault()}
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
                              class="text-xs"
                              classList={{
                                "text-destructive": !!badDefault(),
                                "text-muted-foreground": !badDefault(),
                              }}
                            >
                              {defaultMessage(input)}
                            </p>
                          </Show>
                        </Show>
                      </div>
                    </div>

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
                      <button
                        type="button"
                        class="flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-md px-2 text-sm text-muted-foreground hover:text-destructive focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 md:min-h-9"
                        aria-label={t(msg("Remove “{{name}}”"), {
                          name: displayName(input),
                        })}
                        onClick={() => remove(input)}
                      >
                        <Trash2 size={15} aria-hidden="true" />
                        <span class="sm:sr-only">
                          <T>Remove</T>
                        </span>
                      </button>
                    </div>

                    <Show when={input.required && noUsual()}>
                      <p
                        id={requiredHintId}
                        class="text-xs"
                        classList={{
                          "text-[var(--v2-warning,var(--foreground))]":
                            props.scheduled,
                          "text-muted-foreground": !props.scheduled,
                        }}
                      >
                        {props.scheduled
                          ? t(
                              msg(
                                "Scheduled runs can't ask for this, so they'll stop without a usual value."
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
                        class="flex flex-col gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm"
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
                        <div class="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            variant="destructive"
                            size="sm"
                            class="min-h-11 md:min-h-8"
                            onClick={() => remove(input)}
                          >
                            {t(msg("Remove “{{name}}”"), {
                              name: displayName(input),
                            })}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            class="min-h-11 md:min-h-8"
                            ref={(el: HTMLButtonElement) =>
                              queueMicrotask(() => el.focus())
                            }
                            onClick={() => {
                              setConfirming(null)
                              nameFields.get(input.id)?.focus()
                            }}
                          >
                            <T>Keep it</T>
                          </Button>
                        </div>
                      </div>
                    </Show>
                  </fieldset>
                </li>
              )
            }}
          </For>
        </ul>
      </Show>

      <button
        type="button"
        ref={(el) => (addButton = el)}
        class="flex min-h-11 items-center gap-1.5 self-start rounded-md text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 md:min-h-9"
        onClick={add}
      >
        <Plus size={15} aria-hidden="true" /> <T>Add an input</T>
      </button>
    </section>
  )
}
