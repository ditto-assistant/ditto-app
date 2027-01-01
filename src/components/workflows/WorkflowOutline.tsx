import {
  Check,
  CornerDownRight,
  Download,
  GitBranch,
  Loader2,
  Repeat,
  Search,
  Send,
  Sparkles,
} from "lucide-solid"
import {
  type Component,
  createEffect,
  createSignal,
  For,
  onCleanup,
  Show,
  untrack,
} from "solid-js"
import { Dynamic } from "@solidjs/web"
import type {
  OutlineBlock,
  OutlineKind,
  OutlinePart,
  PlanWords,
} from "@/api/recipes"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { msg, T, useT, Var } from "@/i18n"
import { plainText } from "@/lib/plainText"
import { cn } from "@/lib/utils"
import type { BlockResult } from "./outlineResults"
import {
  ActionRow,
  PrimaryAction,
  SecondaryAction,
  TextAction,
} from "./WorkflowActions"
import type { JSX } from "@solidjs/web"
import { isComposingKey } from "@/lib/isComposingKey"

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

/** A change made on the outline, and the block it was made on. */
export type OutlineEdit = { block: string } & (
  | { words: PlanWords }
  | { change: string; about: string }
)

/** Words typed on the outline that "Change it" hasn't been pressed for. */
export interface UnsentEdit {
  text: string
  /** Puts the person back in the box they typed in. */
  focus: () => void
}
/** One reader for each block on the page; undefined when nothing is unsent. */
export type UnsentEdits = Set<() => UnsentEdit | undefined>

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

/**
 * What makes a block the same one after the outline is written again, so that
 * words being typed on it stay. Ids count positions ("do2"), and a change can
 * move a step, so a block goes by its sentence. The reasoning step is the one
 * of its kind, and its sentence changes with its instruction: it goes by id.
 */
const blockKey = (block: OutlineBlock): string =>
  block.step === "reason" ? block.id : `${block.kind}:${blockSentence(block)}`

type EditProps = {
  onEdit?: (edit: OutlineEdit) => void
  busy?: boolean
  /** The block a change is being made to right now. */
  pending?: string
  /** The block the last change was made to. */
  changed?: string
  /** What a block came back with when the workflow was last tried. */
  resultFor?: (block: OutlineBlock) => BlockResult | undefined
  /** Filled by the blocks, so the page can ask before it drops typed words. */
  unsent?: UnsentEdits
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
  // Where focus goes back to when the change is cancelled.
  let opener: HTMLElement | undefined
  // The words the box opened with, and the box itself.
  let openedWith = ""
  let box: HTMLElement | undefined
  let row: HTMLLIElement | undefined
  // The chip being changed, as the block has it now: a new outline brings new
  // parts.
  const current = (): OutlinePart | null => {
    const was = editing()
    if (!was) return null
    const same = props.block.parts.filter((p) => p.slot === was.slot)
    return same.find((p) => p.text === was.text) ?? same[0] ?? was
  }
  const readUnsent = (): UnsentEdit | undefined => {
    const text = draft().trim()
    if (!editing() || !text || text === openedWith) return undefined
    return { text, focus: () => box?.focus() }
  }
  const unsent = untrack(() => props.unsent)
  unsent?.add(readUnsent)
  onCleanup(() => unsent?.delete(readUnsent))
  // Another change wrote the outline again. Typed words stay; a box nobody
  // typed in would offer the old ones, so it closes.
  createEffect(
    () => props.block,
    () => {
      if (!readUnsent()) setEditing(null)
    },
    { defer: true }
  )
  const begin = (part: OutlinePart, from?: HTMLElement) => {
    opener = from
    openedWith = wordsOf(props.block, part)?.text ?? ""
    setDraft(openedWith)
    setEditing(part)
  }
  const close = () => {
    // The button that opened the box may be gone with the outline it was on.
    const back = opener?.isConnected
      ? opener
      : row?.querySelector<HTMLElement>("button[aria-expanded=true]")
    setEditing(null)
    back?.focus()
  }
  const toggle = (part: OutlinePart, from: HTMLElement) => {
    if (props.busy) return
    if (current() === part) close()
    else begin(part, from)
  }
  const submit = () => {
    const part = current()
    const typed = draft().trim()
    if (!part || !typed || props.busy || !props.onEdit) return
    const words = wordsOf(props.block, part)
    props.onEdit(
      words
        ? { block: props.block.id, words: { [words.field]: typed } }
        : {
            block: props.block.id,
            change: typed,
            about: `${blockSentence(props.block)} (the part "${part.text}")`,
          }
    )
    // The box goes, and focus with it: back to where the change was opened.
    // (A chip stays focusable while Ditto works; see aria-disabled below.)
    close()
  }
  // Escape puts the change away and nothing else: left to travel, it would
  // close the page this is on. Enter sends a one-line answer; in the longer
  // box Enter is a new line, and Cmd/Ctrl+Enter sends.
  const editKeys = (e: KeyboardEvent) => {
    if (isComposingKey(e)) return
    if (e.key === "Escape") {
      e.preventDefault()
      e.stopPropagation()
      close()
      return
    }
    if (e.key !== "Enter") return
    const long = e.target instanceof HTMLTextAreaElement
    if (long && !(e.metaKey || e.ctrlKey)) return
    // Enter on Change it or Cancel presses that button, as anywhere.
    if (e.target instanceof HTMLButtonElement) return
    // Never the page's own form: Enter in a field would create the workflow.
    e.preventDefault()
    e.stopPropagation()
    submit()
  }
  // The full instruction can be changed where it is read: "What Ditto is
  // told" then opens the same box the sentence does.
  const instruction = () =>
    props.onEdit
      ? props.block.parts.find(
          (p) => wordsOf(props.block, p)?.field === "reason"
        )
      : undefined
  const pending = () => props.pending === props.block.id
  const changed = () => !pending() && props.changed === props.block.id
  const result = () => props.resultFor?.(props.block)
  // The backend's words when it has some; otherwise the plain state.
  const resultText = (r: BlockResult) => {
    // A fact can be the first words of a markdown answer.
    // A result that is all code has no plain words: its start is shown.
    if (r.text) return plainText(r.text, 160) || r.text.trim().slice(0, 160)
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
    <li
      ref={(el: HTMLLIElement) => {
        row = el
      }}
      data-testid="workflow-outline-block"
      data-kind={props.block.kind}
    >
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
                        "relative min-h-0! min-w-0! cursor-pointer text-sm! underline decoration-dotted decoration-foreground/40 underline-offset-4 transition-colors after:absolute after:-inset-x-1 after:-inset-y-2.5 after:content-[''] hover:bg-primary/20 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-disabled:cursor-default aria-disabled:hover:bg-primary/10"
                      )}
                      data-slot={part.slot}
                      // Not `disabled`: focus comes back here after a change
                      // is sent, and a disabled button cannot hold it.
                      aria-disabled={props.busy ? "true" : undefined}
                      aria-expanded={current() === part ? "true" : "false"}
                      aria-label={t(msg("Change {{what}}"), {
                        what: part.text,
                      })}
                      onClick={(e) => toggle(part, e.currentTarget)}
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
                {/* A try's result says it is one, so it is not read as more of
                    the sentence. On a run's page the heading already does. */}
                <Show
                  when={props.real}
                  fallback={
                    <span class="font-medium">
                      <T>Last try:</T>{" "}
                    </span>
                  }
                >
                  <span class="sr-only">
                    <T>In this run:</T>{" "}
                  </span>
                </Show>
                {resultText(r())}
              </p>
            )}
          </Show>
          <Show when={pending()}>
            <p
              class="flex items-center gap-1.5 text-xs text-muted-foreground"
              role="status"
              data-testid="workflow-outline-pending"
            >
              <Loader2
                size={12}
                class="animate-spin motion-reduce:animate-none"
                aria-hidden="true"
              />
              <T>Changing this…</T>
            </p>
          </Show>
          <Show when={changed()}>
            <p
              class="flex items-center gap-1.5 text-xs text-foreground"
              role="status"
              data-testid="workflow-outline-changed"
            >
              <Check size={12} aria-hidden="true" />
              <T>Changed</T>
            </p>
          </Show>
          <Show when={current()}>
            {(part) => (
              // Not a form: this sits inside the page's own form.
              <div
                id={editId}
                role="group"
                class="mt-2 flex flex-col gap-2"
                data-testid="workflow-outline-edit"
                onKeyDown={editKeys}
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
                  <Show
                    when={wordsOf(props.block, part())}
                    fallback={
                      <Input
                        value={draft()}
                        onInput={(e) => setDraft(e.currentTarget.value)}
                        ref={(el: HTMLInputElement) => {
                          box = el
                          queueMicrotask(() => el.focus())
                        }}
                      />
                    }
                  >
                    <Textarea
                      rows={4}
                      value={draft()}
                      onInput={(e) => setDraft(e.currentTarget.value)}
                      ref={(el: HTMLTextAreaElement) => {
                        box = el
                        queueMicrotask(() => el.focus())
                      }}
                    />
                  </Show>
                </label>
                <ActionRow>
                  <PrimaryAction
                    type="button"
                    disabled={!draft().trim() || props.busy || !props.onEdit}
                    onClick={submit}
                  >
                    <T>Change it</T>
                  </PrimaryAction>
                  <SecondaryAction onClick={close}>
                    <T>Cancel</T>
                  </SecondaryAction>
                </ActionRow>
              </div>
            )}
          </Show>
          <Show when={detail() && !editing()}>
            <Show
              when={instruction()}
              fallback={
                <>
                  <TextAction
                    disclosure
                    open={open()}
                    aria-expanded={open() ? "true" : "false"}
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
                </>
              }
            >
              {(part) => (
                <TextAction
                  disclosure
                  open={false}
                  aria-expanded="false"
                  class="text-xs!"
                  disabled={props.busy}
                  onClick={(e) => begin(part(), e.currentTarget)}
                >
                  <T>What Ditto is told</T>
                </TextAction>
              )}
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
          pending={props.pending}
          changed={props.changed}
          resultFor={props.resultFor}
          unsent={props.unsent}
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
    <For each={props.blocks} keyed={blockKey}>
      {(block) => (
        <Block
          block={block()}
          onEdit={props.onEdit}
          busy={props.busy}
          pending={props.pending}
          changed={props.changed}
          resultFor={props.resultFor}
          unsent={props.unsent}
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
      pending={props.pending}
      changed={props.changed}
      resultFor={props.resultFor}
      unsent={props.unsent}
      real={props.real}
    />
  </div>
)
