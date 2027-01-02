import { removesListItem } from "@/lib/doubleClick"
import { type Component, createMemo, createUniqueId, For, Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import type { NodeControl } from "@/api/recipes"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { inputLabel } from "@/components/workflows/workflowInputs"
import { msg, T, useT } from "@/i18n"
import { ContextKeyPicker } from "./ContextKeyPicker"
import { isUnknownContextKey } from "./conditionText"
import {
  callWorkflow,
  canBeCalled,
  subWorkflowInputSource,
  withSubWorkflowInput,
} from "./subWorkflowInputs"
import { knownWorkflow, type WorkflowDirectory } from "./workflowDirectory"

const Note: Component<{ children: JSX.Element }> = (props) => (
  <p class="break-words text-xs leading-snug text-amber-700 dark:text-amber-400">
    {props.children}
  </p>
)

/**
 * A Sub-workflow step's own fields: which workflow it calls, and where each of
 * that workflow's inputs gets its value.
 */
export const SubWorkflowFields: Component<{
  control: NodeControl | null
  directory: WorkflowDirectory
  // The workflow being edited, which can't call itself.
  ownRecipeId?: string
  // Keys this step can read, offered for each input.
  priorKeys: string[]
  // Every key in the workflow, for telling a mistyped one.
  contextKeys: string[]
  selectClass: string
  optionClass: string
  onChange: (c: NodeControl) => void
}> = (props) => {
  const t = useT()
  const id = createUniqueId()
  const recipeId = () => props.control?.recipeId?.trim() ?? ""
  const found = createMemo(() => props.directory.find(recipeId()))
  const workflow = () => knownWorkflow(found())
  const choices = createMemo(() =>
    (props.directory.list() ?? [])
      .filter((w) => canBeCalled(w) && w.id !== props.ownRecipeId)
      .sort((a, b) => a.name.localeCompare(b.name))
  )
  const nameOf = (w: { name: string }) =>
    w.name.trim() || t(msg("Untitled workflow"))
  // Two workflows with one name are told apart by when they were made.
  const choiceLabel = (w: { name: string; createdAt: string }) =>
    choices().filter((c) => nameOf(c) === nameOf(w)).length > 1
      ? `${nameOf(w)} (${new Date(w.createdAt).toLocaleString()})`
      : nameOf(w)
  const currentLabel = () => {
    if (found() === "missing") return t(msg("Workflow not found"))
    const w = workflow()
    return w
      ? nameOf(w)
      : found() === "failed" || props.directory.failed()
        ? t(msg("The workflow chosen before"))
        : t(msg("Loading…"))
  }
  const problem = (): string | null => {
    if (found() === "missing")
      return t(
        msg(
          "The workflow this step calls can't be found, so the run will stop here. Choose another one."
        )
      )
    const w = workflow()
    if (!w || canBeCalled(w)) return null
    const name = nameOf(w)
    if (w.archivedAt)
      return t(
        msg(
          "“{{name}}” is archived, so the run will stop here. Restore it or choose another one."
        ),
        { name }
      )
    if (w.runsInChat)
      return t(
        msg(
          "“{{name}}” runs as a chat, so a step can't call it. Choose another one."
        ),
        { name }
      )
    return t(
      msg(
        "“{{name}}” is still a draft, so the run will stop here. Finish it or choose another one."
      ),
      { name }
    )
  }

  const resultKeys = createMemo(() =>
    props.priorKeys.filter((k) => !k.includes("."))
  )
  const params = createMemo(
    () => new Map((workflow()?.inputSchema ?? []).map((p) => [p.name, p]))
  )
  // The workflow's inputs, then whatever else was passed to it by hand, so
  // nothing saved is hidden.
  const names = createMemo(() => [
    ...new Set([
      ...params().keys(),
      ...Object.keys(props.control?.inputMap ?? {}),
    ]),
  ])
  const source = (name: string) =>
    subWorkflowInputSource(props.control, name, resultKeys())
  const setSource = (name: string, value: string) =>
    props.onChange({
      ...props.control,
      inputMap: withSubWorkflowInput(
        props.control,
        names(),
        name,
        value,
        resultKeys()
      ),
    })
  const removeInput = (name: string) => {
    const map = { ...props.control?.inputMap }
    delete map[name]
    props.onChange({
      ...props.control,
      inputMap: Object.keys(map).length > 0 ? map : undefined,
    })
  }

  return (
    <div class="flex flex-col gap-3 rounded-md border border-border bg-muted/20 p-2">
      <div class="flex min-w-0 flex-col gap-1">
        <Label for={id}>{t(msg("Workflow to call"))}</Label>
        <select
          id={id}
          class={`${props.selectClass} w-full min-w-0`}
          aria-describedby={`${id}-note`}
          onChange={(e) => {
            const next = choices().find((w) => w.id === e.currentTarget.value)
            if (next && next.id !== recipeId())
              props.onChange(callWorkflow(props.control, next))
          }}
        >
          <Show when={!recipeId()}>
            <option class={props.optionClass} value="" selected disabled>
              {props.directory.list() || props.directory.failed()
                ? t(msg("Choose a workflow"))
                : t(msg("Loading…"))}
            </option>
          </Show>
          <Show
            when={recipeId() && !choices().some((w) => w.id === recipeId())}
          >
            <option class={props.optionClass} value={recipeId()} selected>
              {currentLabel()}
            </option>
          </Show>
          <For each={choices()} keyed={(w) => w.id}>
            {(w) => (
              <option
                class={props.optionClass}
                value={w().id}
                selected={w().id === recipeId()}
              >
                {choiceLabel(w())}
              </option>
            )}
          </For>
        </select>
        <div id={`${id}-note`} role="status" class="flex flex-col gap-1">
          <Show when={props.directory.failed()}>
            <div class="flex flex-wrap items-center gap-2">
              <Note>{t(msg("Couldn't load your workflows."))}</Note>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => props.directory.retry()}
              >
                <T>Retry</T>
              </Button>
            </div>
          </Show>
          <Show when={props.directory.list() && choices().length === 0}>
            <p class="text-xs text-muted-foreground">
              {t(
                msg(
                  "There is no other workflow here to call yet. Create one first, then choose it here."
                )
              )}
            </p>
          </Show>
          <Show when={problem()}>{(text) => <Note>{text()}</Note>}</Show>
        </div>
      </div>

      <Show when={names().length > 0}>
        <fieldset class="flex min-w-0 flex-col gap-2">
          <legend class="text-sm font-medium">{t(msg("What it gets"))}</legend>
          <p class="text-xs text-muted-foreground">
            {t(
              msg(
                "For each input, pick one of this workflow's inputs or an earlier step's result."
              )
            )}
          </p>
          <For each={names()}>
            {(name) => {
              const param = () => params().get(name)
              const fieldId = createUniqueId()
              const label = () => inputLabel(param() ?? { name })
              const unknown = () => {
                const key = source(name).trim()
                return (
                  isUnknownContextKey(key, props.contextKeys) &&
                  !props.contextKeys.some((k) =>
                    k.toLowerCase().startsWith(key.toLowerCase())
                  )
                )
              }
              // Only a workflow that lists its inputs ignores the others.
              const unused = () => !param() && params().size > 0
              return (
                <div class="flex min-w-0 flex-col gap-1">
                  <Label for={fieldId} class="break-words">
                    {label()}
                    <Show when={param()?.required}>
                      <span class="font-normal text-muted-foreground">
                        {" "}
                        {t(msg("(required)"))}
                      </span>
                    </Show>
                  </Label>
                  <ContextKeyPicker
                    id={fieldId}
                    value={source(name)}
                    keys={props.priorKeys}
                    placeholder={props.priorKeys[0]}
                    onChange={(v) => setSource(name, v)}
                  />
                  <Show when={param()?.description}>
                    {(text) => (
                      <span class="break-words text-xs text-muted-foreground">
                        {text()}
                      </span>
                    )}
                  </Show>
                  <div role="status">
                    <Show when={unknown()}>
                      <Note>
                        {t(
                          msg(
                            "No step or input here is called “{{key}}”, so this gets no value. Pick one from the list."
                          ),
                          { key: source(name).trim() }
                        )}
                      </Note>
                    </Show>
                  </div>
                  <Show when={unused()}>
                    <div class="flex flex-wrap items-center gap-2">
                      <Note>
                        {t(msg("The workflow it calls has no such input."))}
                      </Note>
                      <Button
                        ref={removesListItem}
                        type="button"
                        size="sm"
                        variant="outline"
                        aria-label={t(msg("Remove {{name}}"), {
                          name: label(),
                        })}
                        onClick={() => removeInput(name)}
                      >
                        <T>Remove</T>
                      </Button>
                    </div>
                  </Show>
                </div>
              )
            }}
          </For>
        </fieldset>
      </Show>
    </div>
  )
}
