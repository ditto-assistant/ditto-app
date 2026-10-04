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
import type { OutlineBlock, OutlineKind } from "@/api/recipes"
import { T } from "@/i18n"
import { cn } from "@/lib/utils"
import { TextAction } from "./WorkflowActions"

/**
 * A workflow as an outline: one sentence per thing it does, in order. A repeat
 * or a condition holds the steps it applies to, indented under it, so "for
 * each" and "only if" read as nesting and there are no wires to follow.
 *
 * The parts of a sentence the person chose (where it reads from, the time
 * span, how many, where the result goes) are set apart as chips. The outline
 * comes from the server and is only shown here; it is never edited in place.
 */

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

const Block: Component<{ block: OutlineBlock }> = (props) => {
  const [open, setOpen] = createSignal(false)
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
                  <span
                    class="rounded-md bg-primary/10 box-decoration-clone px-1.5 py-0.5 font-medium text-foreground"
                    data-slot={part.slot}
                  >
                    {part.text}
                  </span>
                </Show>
              )}
            </For>
          </p>
          <Show when={detail()}>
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
        />
      </Show>
    </li>
  )
}

const Blocks: Component<{ blocks: OutlineBlock[]; class?: string }> = (
  props
) => (
  <ol class={cn("flex list-none flex-col gap-2", props.class)}>
    <For each={props.blocks}>{(block) => <Block block={block} />}</For>
  </ol>
)

export const WorkflowOutline: Component<
  { blocks: OutlineBlock[] } & Pick<
    JSX.HTMLAttributes<HTMLDivElement>,
    "class" | "aria-labelledby"
  >
> = (props) => (
  <div
    class={props.class}
    aria-labelledby={props["aria-labelledby"]}
    data-testid="workflow-outline"
  >
    <Blocks blocks={props.blocks} />
  </div>
)
