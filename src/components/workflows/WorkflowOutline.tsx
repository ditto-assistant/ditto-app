import {
  CornerDownRight,
  Download,
  GitBranch,
  Repeat,
  Search,
  Send,
  Sparkles,
} from "lucide-solid"
import { type Component, createSignal, For, type JSX, Show } from "solid-js"
import { Dynamic } from "solid-js/web"
import type {
  OutlineBlock,
  OutlineKind,
  OutlinePart,
  PlanWords,
} from "@/api/recipes"
import { Textarea } from "@/components/ui/textarea"
import { msg, T, useT, Var } from "@/i18n"
import { cn } from "@/lib/utils"
import type { BlockResult } from "./outlineResults"
import {
  ActionRow,
  PrimaryAction,
  SecondaryAction,
  TextAction,
} from "./WorkflowActions"

/**
 * A workflow as an outline: one sentence per thing it does, in order. A repeat
 * or a condition holds the steps it applies to, indented under it, so "for
 * each" and "only if" read as nesting and there are no wires to follow.
 *
 * The parts of a sentence the person chose (where it reads from, the time
 * span, how many, where the result goes) are set apart as chips. The outline
 * comes from the server and is only shown here.
 *
 * With `onEdit`, a chip can be tapped to change that choice. Two kinds:
 * - a part that is plain words (what Ditto works out, when a watch tells you)
 *   opens on those words, and what is typed is used as typed;
 * - any other choice (a source, a time span, where the result goes) asks what
 *   it should be instead, in the person's own words, and Ditto makes that one
 *   change.
 * Either way the edit goes to the caller; nothing changes here until the
 * server sends back a new outline.
 */

/** A change made on the outline. */
export type OutlineEdit =
  | { words: PlanWords }
  | { change: string; about: string }

/**
 * The plain words a chip stands for, when it stands for words: the full
 * instruction behind a reasoning step, or a watch's condition. Undefined for a
 * choice that has to be described instead.
 */
function wordsOf(
  block: OutlineBlock,
  part: OutlinePart
): { field: keyof PlanWords; text: string } | undefined {
  if (block.step !== "reason") return undefined
  if (part.slot === "instruction" && block.detail.trim())
    return { field: "reason", text: block.detail.trim() }
  if (part.slot === "condition")
    return { field: "alertWhen", text: part.text.trim() }
  return undefined
}

const ICON: Record<
  OutlineKind,
  Component<{ size?: number; class?: string; "aria-hidden"?: "true" }>
> = {
  get: Download,
  think: Sparkles,
  agent: Search,
  decide: GitBranch,
  repeat: Repeat,
  when: CornerDownRight,
  do: Send,
}

/** The sentence of a block as plain text, for a label or a test. */
export const blockSentence = (block: OutlineBlock): string =>
  block.parts.map((p) => p.text).join("")

type EditProps = {
  onEdit?: (edit: OutlineEdit) => void
  busy?: boolean
  /** What a block came back with when the workflow was last tried. */
  resultFor?: (block: OutlineBlock) => BlockResult | undefined
  /** The results are a real run's, not a try's. */
  real?: boolean
}

const RESULT_TONE: Record<BlockResult["tone"], string> = {
  found: "text-muted-foreground",
  empty: "text-muted-foreground",
  held: "text-muted-foreground",
  done: "text-muted-foreground",
  waiting: "text-foreground",
  skipped: "text-muted-foreground",
  failed: "text-destructive",
}

const Block: Component<{ block: OutlineBlock } & EditProps> = (props) => {
  const t = useT()
  const [open, setOpen] = createSignal(false)
  // The chip being changed, and what has been typed for it.
  const [editing, setEditing] = createSignal<OutlinePart | null>(null)
  const [draft, setDraft] = createSignal("")
  const editId = `wf-outline-edit-${props.block.id}`
  const begin = (part: OutlinePart) => {
    setDraft(wordsOf(props.block, part)?.text ?? "")
    setEditing(part)
  }
  const submit = () => {
    const part = editing()
    const typed = draft().trim()
    if (!part || !typed || props.busy) return
    const words = wordsOf(props.block, part)
    props.onEdit?.(
      words
        ? { words: { [words.field]: typed } }
        : {
            change: typed,
            about: `${blockSentence(props.block)} (the part "${part.text}")`,
          }
    )
    setEditing(null)
  }
  const result = () => props.resultFor?.(props.block)
  // The backend's words when it has some; otherwise the plain state.
  const resultText = (r: BlockResult) => {
    if (r.text) return r.text
    switch (r.tone) {
      case "held":
        return t(msg("Held back in a try"))
      case "done":
        return t(msg("Done"))
      case "waiting":
        return t(msg("Waiting for your OK"))
      case "skipped":
        return t(msg("Skipped"))
      case "failed":
        return t(msg("Didn't work"))
      default:
        return ""
    }
  }
  // An instruction the sentence already says in full adds nothing.
  const detail = () => {
    const d = props.block.detail.trim()
    return d && d !== blockSentence(props.block).trim() ? d : ""
  }
  return (
    <li data-testid="workflow-outline-block" data-kind={props.block.kind}>
      <div class="flex items-start gap-2.5 rounded-lg border border-border bg-background px-3 py-2 text-sm">
        <Dynamic
          component={ICON[props.block.kind]}
          size={16}
          class="mt-0.5 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
        <div class="min-w-0 flex-1">
          <p class="leading-6 text-pretty">
            <For each={props.block.parts}>
              {(part) => (
                <Show when={part.slot} fallback={part.text}>
                  <Show
                    when={props.onEdit}
                    fallback={
                      <span class={CHIP} data-slot={part.slot}>
                        {part.text}
                      </span>
                    }
                  >
                    <button
                      type="button"
                      class={cn(
                        CHIP,
                        // The chip stays the size of its words; the hit area is
                        // an overlay tall enough for a thumb.
                        "relative min-h-0! min-w-0! cursor-pointer text-sm! transition-colors after:absolute after:-inset-x-1 after:-inset-y-2.5 after:content-[''] hover:bg-primary/20 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-default disabled:hover:bg-primary/10"
                      )}
                      data-slot={part.slot}
                      disabled={props.busy}
                      aria-expanded={editing() === part}
                      aria-controls={editId}
                      aria-label={t(msg("Change {{what}}"), {
                        what: part.text,
                      })}
                      onClick={() =>
                        editing() === part ? setEditing(null) : begin(part)
                      }
                    >
                      {part.text}
                    </button>
                  </Show>
                </Show>
              )}
            </For>
          </p>
          <Show when={result()}>
            {(r) => (
              <p
                class={cn("text-xs text-pretty", RESULT_TONE[r().tone])}
                data-testid="workflow-outline-result"
                data-tone={r().tone}
              >
                <span class="sr-only">
                  <Show when={props.real} fallback={<T>In the last try:</T>}>
                    <T>In this run:</T>
                  </Show>{" "}
                </span>
                {resultText(r())}
              </p>
            )}
          </Show>
          <Show when={editing()}>
            {(part) => (
              <form
                id={editId}
                class="mt-2 flex flex-col gap-2"
                data-testid="workflow-outline-edit"
                onSubmit={(e) => {
                  e.preventDefault()
                  submit()
                }}
              >
                <label class="flex flex-col gap-1 text-xs text-muted-foreground">
                  <Show
                    when={wordsOf(props.block, part())}
                    fallback={
                      <T>
                        What should "<Var>{part().text}</Var>" be instead?
                      </T>
                    }
                  >
                    <T>Ditto does exactly what this says</T>
                  </Show>
                  <Textarea
                    rows={wordsOf(props.block, part()) ? 4 : 2}
                    value={draft()}
                    onInput={(e) => setDraft(e.currentTarget.value)}
                    ref={(el) => queueMicrotask(() => el.focus())}
                  />
                </label>
                <ActionRow>
                  <PrimaryAction
                    type="submit"
                    disabled={!draft().trim() || props.busy}
                  >
                    <T>Change it</T>
                  </PrimaryAction>
                  <SecondaryAction onClick={() => setEditing(null)}>
                    <T>Cancel</T>
                  </SecondaryAction>
                </ActionRow>
              </form>
            )}
          </Show>
          <Show when={detail() && !editing()}>
            <TextAction
              disclosure
              open={open()}
              aria-expanded={open()}
              class="text-xs!"
              onClick={() => setOpen((v) => !v)}
            >
              <T>What Ditto is told</T>
            </TextAction>
            <Show when={open()}>
              <p class="mt-1 text-xs whitespace-pre-wrap text-muted-foreground">
                {detail()}
              </p>
            </Show>
          </Show>
        </div>
      </div>
      <Show when={props.block.children.length > 0}>
        <Blocks
          blocks={props.block.children}
          class="mt-2 ml-4 border-l border-border pl-3"
          onEdit={props.onEdit}
          busy={props.busy}
          resultFor={props.resultFor}
          real={props.real}
        />
      </Show>
    </li>
  )
}

const CHIP =
  "rounded-md bg-primary/10 box-decoration-clone px-1.5 py-0.5 font-medium text-foreground"

const Blocks: Component<
  { blocks: OutlineBlock[]; class?: string } & EditProps
> = (props) => (
  <ol class={cn("flex list-none flex-col gap-2", props.class)}>
    <For each={props.blocks}>
      {(block) => (
        <Block
          block={block}
          onEdit={props.onEdit}
          busy={props.busy}
          resultFor={props.resultFor}
          real={props.real}
        />
      )}
    </For>
  </ol>
)

export const WorkflowOutline: Component<
  { blocks: OutlineBlock[] } & EditProps &
    Pick<JSX.HTMLAttributes<HTMLDivElement>, "class" | "aria-labelledby">
> = (props) => (
  <div
    class={props.class}
    aria-labelledby={props["aria-labelledby"]}
    data-testid="workflow-outline"
  >
    <Blocks
      blocks={props.blocks}
      onEdit={props.onEdit}
      busy={props.busy}
      resultFor={props.resultFor}
      real={props.real}
    />
  </div>
)
