import {
  Braces,
  ChevronDown,
  ChevronRight,
  Cpu,
  Paperclip,
  ShieldCheck,
  Wrench,
} from "lucide-solid"
import { type Component, createResource, createSignal, Show } from "solid-js"
import { getInferenceTraceContent } from "@/api/inferenceEndpoints"
import { msg, T, useT, Var } from "@/i18n"
import {
  type InferenceContext,
  type InferenceKind,
  kindLabel,
} from "@/lib/inferenceTrace"
import { cn } from "@/lib/utils"

function kindTone(kind: InferenceKind): string {
  switch (kind) {
    case "title":
    case "structured_output":
      return "text-violet-600 dark:text-violet-400"
    case "auto_review":
      return "text-amber-600 dark:text-amber-400"
    case "tool_round":
      return "text-sky-600 dark:text-sky-400"
    default:
      return "text-muted-foreground"
  }
}

const KindIcon: Component<{ kind: InferenceKind; class?: string }> = (
  props
) => (
  <Show
    when={props.kind === "title" || props.kind === "structured_output"}
    fallback={
      <Show
        when={props.kind === "auto_review"}
        fallback={
          <Show
            when={props.kind === "tool_round"}
            fallback={<Cpu size={14} class={props.class} />}
          >
            <Wrench size={14} class={props.class} />
          </Show>
        }
      >
        <ShieldCheck size={14} class={props.class} />
      </Show>
    }
  >
    <Braces size={14} class={props.class} />
  </Show>
)

/**
 * Header band for a message recorded through an inference endpoint: what kind
 * of request it was (chat turn, harness title prompt, auto-mode review,
 * structured output), which model the harness asked for and which one Ditto
 * ran, and — because Ditto owns the inference — the exact system prompt that
 * was sent, expandable on demand from the stored trace.
 */
const InferenceTurnHeader: Component<{
  context: InferenceContext
  /** Show the system-prompt disclosure (user rows only). */
  showSystemPrompt?: boolean
}> = (props) => {
  const t = useT()
  const [open, setOpen] = createSignal(false)
  const [content] = createResource(
    () => (open() && props.context.traceId ? props.context.traceId : null),
    async (traceId) => {
      const result = await getInferenceTraceContent(traceId)
      if (result.err || !result.ok) throw result.err ?? new Error("trace")
      return result.ok
    }
  )
  const modelLine = () => {
    const requested = props.context.requestedModel
    const ran = props.context.model
    if (requested && ran && requested !== ran) return `${requested} → ${ran}`
    return ran || requested
  }

  return (
    <div
      class="px-3 pt-2.5 sm:px-4 -mb-1 space-y-1.5"
      data-testid="inference-turn-header"
      data-kind={props.context.kind}
    >
      <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <span
          class={cn(
            "inline-flex items-center gap-1 font-medium",
            kindTone(props.context.kind)
          )}
        >
          <KindIcon kind={props.context.kind} class="shrink-0" />
          {t(msg(kindLabel(props.context.kind)))}
        </span>
        <Show when={modelLine()}>
          <code class="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
            {modelLine()}
          </code>
        </Show>
        <Show when={props.context.provider}>
          <span class="text-muted-foreground">
            {props.context.provider}
            {props.context.api ? ` · ${props.context.api}` : ""}
          </span>
        </Show>
        <Show when={props.showSystemPrompt && props.context.traceId}>
          <button
            type="button"
            class="ml-auto inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
            aria-expanded={open()}
            onClick={() => setOpen(!open())}
          >
            <Show
              when={open()}
              fallback={<ChevronRight size={12} class="shrink-0" />}
            >
              <ChevronDown size={12} class="shrink-0" />
            </Show>
            <T>System prompt</T>
          </button>
        </Show>
      </div>
      <Show
        when={props.showSystemPrompt && props.context.compactedToolResults > 0}
      >
        <p
          class="inline-flex items-center gap-1 text-xs text-muted-foreground"
          data-testid="inference-compacted"
        >
          <Wrench size={12} class="shrink-0" />
          <T>
            Earlier tool results compacted:{" "}
            <Var>{props.context.compactedToolResults}</Var>
          </T>
        </p>
      </Show>
      <Show
        when={props.showSystemPrompt && props.context.omittedAttachments > 0}
      >
        <p
          class="inline-flex items-center gap-1 text-xs text-amber-600 dark:text-amber-400"
          data-testid="inference-omitted-attachments"
        >
          <Paperclip size={12} class="shrink-0" />
          <T>
            Attachments not saved: <Var>{props.context.omittedAttachments}</Var>
            . Turn on Save attachments for this endpoint to see them here.
          </T>
        </p>
      </Show>
      <Show when={open()}>
        <div class="rounded-md border border-border/60 bg-background/60">
          <Show
            when={!content.loading}
            fallback={
              <p class="px-3 py-2 text-xs text-muted-foreground">
                <T>Loading system prompt…</T>
              </p>
            }
          >
            <Show
              when={!content.error}
              fallback={
                <p class="px-3 py-2 text-xs text-destructive">
                  <T>Could not load this trace.</T>
                </p>
              }
            >
              <Show
                when={content()?.systemPrompt}
                fallback={
                  <p class="px-3 py-2 text-xs text-muted-foreground">
                    <T>This request carried no system prompt.</T>
                  </p>
                }
              >
                {(text) => (
                  <pre class="max-h-96 overflow-auto whitespace-pre-wrap break-words px-3 py-2 font-mono text-[11px] leading-relaxed text-foreground/90">
                    {text()}
                  </pre>
                )}
              </Show>
            </Show>
          </Show>
        </div>
      </Show>
    </div>
  )
}

export default InferenceTurnHeader
