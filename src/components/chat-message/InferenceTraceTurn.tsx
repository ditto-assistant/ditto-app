import {
  type Accessor,
  createMemo,
  createSignal,
  For,
  Loading,
  Show,
} from "solid-js"
import type { ContentV2 } from "@/api/getMemories"
import { getInferenceTraceContent } from "@/api/inferenceEndpoints"
import { T } from "@/i18n"
import { useInferenceTraces } from "@/hooks/useInferenceEndpoints"
import { type InferenceContext, kindLabel } from "@/lib/inferenceTrace"
import MessagePartsRenderer from "./MessagePartsRenderer"
import { messageTokenUsage } from "@/lib/messageTokenUsage"
import InferenceActivity from "./InferenceActivity"
import { TraceDisclosure, TracePage, TraceText } from "./TraceNavigator"
import type { FeedSummary } from "@/api/conversationFeed"
import {
  FeedExpandedSide,
  FeedInferenceActivity,
  keptIndices,
} from "./FeedLazy"

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

/** A recorded human turn and its agent activity, never an alternating chat. */
export default function InferenceTraceTurn(props: {
  context: InferenceContext
  input: ContentV2[]
  output: ContentV2[]
  streaming?: boolean
  streamingArgs?: Accessor<Map<string, string>>
  /** The saved pair, for a bounded-feed turn's lazy reads. */
  pairId?: string
  /**
   * The turn came from the bounded v5 feed (DITTO-2802): `output` holds only
   * the answer and cards, and the activity is summarized here.
   */
  feed?: FeedSummary
}) {
  const internal = () => !["chat", "tool_round"].includes(props.context.kind)
  const address = createMemo(() =>
    props.feed && props.pairId
      ? {
          pairId: props.pairId,
          graph: props.feed.graph,
          session: props.feed.session,
          revision: props.feed.revision,
        }
      : undefined
  )
  const feedFor = (side: "input" | "output", details = true) => {
    const at = address()
    return at && props.feed
      ? { address: at, summary: props.feed, side, details }
      : undefined
  }
  const renderExpanded = (side: "input" | "output") => (parts: ContentV2[]) => (
    <MessagePartsRenderer
      parts={parts}
      keyPrefix={`trace-${side}-expanded`}
      feed={(() => {
        const at = address()
        return at && props.feed
          ? { address: at, summary: props.feed, side, earlier: true }
          : undefined
      })()}
    />
  )
  const renderDetail = (parts: ContentV2[]) => (
    <MessagePartsRenderer parts={parts} keyPrefix="trace-feed-detail" />
  )
  const [expanded, setExpanded] = createSignal(false)
  const [inspect, setInspect] = createSignal(false)
  const [selectedTrace, setSelectedTrace] = createSignal("")
  const [revision, setRevision] = createSignal(0)
  // A feed turn's summary counts the calls it did not send; without one,
  // count the calls it did.
  const tools = () =>
    props.feed?.activity?.toolCallCount ??
    props.output.filter((p) => p.type === "tool_call").length
  const answerStart = createMemo(() => {
    let index = props.output.length
    while (index > 0 && props.output[index - 1].type === "text") index--
    return index
  })
  return (
    <section
      class="w-full py-5 text-foreground"
      data-testid="inference-trace-turn"
      aria-label="Inference trace"
    >
      <header class="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border/60 pb-3 text-xs text-muted-foreground">
        <span class="font-medium text-foreground">
          {internal() ? kindLabel(props.context.kind) : "Agent activity"}
        </span>
        <span>{props.context.model || props.context.requestedModel}</span>
        <Show when={tools() > 0}>
          <span>{tools()} tool calls</span>
        </Show>
        <Show when={props.streaming}>
          <span role="status">
            <T>Streaming</T>
          </span>
        </Show>
        <Show when={internal()}>
          <button
            type="button"
            class="min-h-9 underline underline-offset-4"
            aria-expanded={expanded() ? "true" : "false"}
            onClick={() => setExpanded(!expanded())}
          >
            {expanded() ? "Hide harness request" : "Show harness request"}
          </button>
        </Show>
        <Show
          when={props.context.traceId}
          fallback={
            <span>
              <Show
                when={props.streaming}
                fallback={<T>Raw trace not recorded</T>}
              >
                <T>Trace available after saving</T>
              </Show>
            </span>
          }
        >
          <button
            type="button"
            class="ml-auto min-h-9 underline underline-offset-4 focus-visible:outline focus-visible:outline-2"
            aria-expanded={inspect() ? "true" : "false"}
            onClick={() => setInspect(!inspect())}
          >
            <T>System prompt & trace</T>
          </button>
        </Show>
      </header>
      <Show when={internal() && expanded() && address()}>
        {(at) => (
          <div class="space-y-3 py-4 text-sm leading-relaxed">
            <h3 class="text-xs font-medium text-muted-foreground">
              Harness input
            </h3>
            <FeedExpandedSide
              address={at()}
              side="input"
              renderParts={renderExpanded("input")}
            />
            <FeedExpandedSide
              address={at()}
              side="output"
              renderParts={renderExpanded("output")}
            />
          </div>
        )}
      </Show>
      <Show when={(!internal() || expanded()) && !(internal() && address())}>
        <Show
          when={
            props.input.length > 0 &&
            !(props.streaming && props.context.kind === "tool_round")
          }
        >
          <div class="py-4">
            <h3 class="mb-2 text-xs font-medium text-muted-foreground">
              {internal() ? "Harness input" : "Your prompt"}
            </h3>
            <div class="max-w-[75ch] text-sm leading-relaxed">
              <MessagePartsRenderer
                parts={props.input}
                keyPrefix="trace-input"
                feed={feedFor("input")}
              />
            </div>
          </div>
        </Show>
        <div
          class="space-y-3 py-3 text-sm leading-relaxed"
          data-testid="inference-agent-activity"
        >
          <Show
            when={tools() > 10}
            fallback={
              <MessagePartsRenderer
                parts={props.output}
                keyPrefix="trace-output"
                isMessageStreaming={props.streaming}
                streamingArgs={props.streamingArgs}
                feed={feedFor("output")}
              />
            }
          >
            <Show
              when={address() && props.feed?.activity}
              fallback={
                <>
                  <InferenceActivity
                    parts={props.output.slice(0, answerStart())}
                    streaming={props.streaming}
                    streamingArgs={props.streamingArgs}
                    excludedToolGroups={
                      messageTokenUsage(props.output)?.excludedToolGroups
                    }
                    revokedTools={messageTokenUsage(props.output)?.revokedTools}
                    blockedSideEffects={
                      messageTokenUsage(props.output)?.blockedSideEffects
                    }
                  />
                  <MessagePartsRenderer
                    parts={props.output.slice(answerStart())}
                    keyPrefix="trace-answer"
                    isMessageStreaming={props.streaming}
                  />
                </>
              }
            >
              {(activity) => (
                <>
                  <FeedInferenceActivity
                    address={address()!}
                    summary={activity()}
                    skip={keptIndices(props.output)}
                    toolLabel={(name) => name}
                    renderParts={renderDetail}
                  />
                  <MessagePartsRenderer
                    parts={props.output}
                    keyPrefix="trace-answer"
                    feed={feedFor("output", false)}
                  />
                </>
              )}
            </Show>
          </Show>
        </div>
      </Show>
      <Show when={props.context.omittedAttachments > 0}>
        <p class="text-xs text-muted-foreground">
          Attachments not saved: {props.context.omittedAttachments}
        </p>
      </Show>
      <Show when={props.context.compactedToolResults > 0}>
        <p class="text-xs text-muted-foreground">
          Earlier tool results compacted: {props.context.compactedToolResults}
        </p>
      </Show>
      <Show when={inspect()}>
        <InferenceTraceInspector
          context={props.context}
          selectedTrace={selectedTrace()}
          onSelectTrace={setSelectedTrace}
          revision={revision()}
          onRetry={() => setRevision((value) => value + 1)}
        />
      </Show>
    </section>
  )
}

/**
 * The open inspector of one turn. A component of its own so that only an open
 * inspector observes the session's traces: a long inference chat has a turn per
 * request, and each used to keep a disabled query observer while closed. The
 * selection and retry count live in the turn, so they survive closing it.
 */
function InferenceTraceInspector(props: {
  context: InferenceContext
  selectedTrace: string
  onSelectTrace: (id: string) => void
  revision: number
  onRetry: () => void
}) {
  const session = useInferenceTraces(() => props.context.sessionId)
  const requests = createMemo(() =>
    session.isPending || (session.isError && !session.isRefetchError)
      ? []
      : [...(session.data?.traces || [])].sort(
          (a, b) =>
            new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
        )
  )
  const content = createMemo(() => {
    void props.revision
    const id = props.selectedTrace || props.context.traceId
    return id ? getInferenceTraceContent(id) : undefined
  })
  const document = createMemo(() => object(content()?.ok?.trace))
  const request = () => object(document().request)
  const messages = () =>
    Array.isArray(request().messages) ? (request().messages as unknown[]) : []
  return (
    <aside
      class="mt-3 border-t border-border py-4"
      aria-label="Request inspector"
    >
      <TraceDisclosure label={`Session requests (${requests().length})`}>
        <p class="my-2 text-xs text-muted-foreground">
          Inspect each model call, including tool rounds and harness requests.
          Up to 500 recent requests.
        </p>
        <Show when={session.isError}>
          <p role="alert">
            Could not load session requests.{" "}
            <button
              type="button"
              class="underline"
              onClick={() => session.refetch()}
            >
              Retry
            </button>
          </p>
        </Show>
        <div>
          <TracePage items={requests()} label="Session requests">
            {(trace, index) => (
              <button
                type="button"
                class="flex min-h-10 w-full items-center gap-3 px-2 text-left text-xs hover:bg-muted aria-pressed:bg-muted"
                aria-pressed={
                  (props.selectedTrace || props.context.traceId) === trace.id
                    ? "true"
                    : "false"
                }
                onClick={() => props.onSelectTrace(trace.id)}
              >
                <span>{index + 1}.</span>
                <span>
                  {new Date(trace.createdAt).toLocaleTimeString()} ·{" "}
                  {trace.model}
                </span>
                <span class="ml-auto">
                  {trace.promptTokens.toLocaleString()} in /{" "}
                  {trace.completionTokens.toLocaleString()} out
                </span>
              </button>
            )}
          </TracePage>
        </div>
      </TraceDisclosure>
      <Loading
        fallback={
          <p role="status">
            <T>Loading trace…</T>
          </p>
        }
      >
        <Show
          when={!content()?.err}
          fallback={
            <p role="alert">
              Could not load this trace.{" "}
              <button
                type="button"
                class="underline"
                onClick={() => props.onRetry()}
              >
                Retry
              </button>
            </p>
          }
        >
          <h3 class="mb-2 text-sm font-medium">
            <T>System prompt</T>
          </h3>
          <pre class="max-h-80 overflow-auto whitespace-pre-wrap break-words bg-muted/40 p-3 text-xs leading-relaxed">
            {content()?.ok?.systemPrompt ||
              (content()?.ok?.systemPromptAvailable === false
                ? "The saved system prompt is unavailable."
                : "This request carried no system prompt.")}
          </pre>
          <h3 class="mb-2 mt-5 text-sm font-medium">
            <T>Request transcript</T>
          </h3>
          <p class="mb-3 text-xs text-muted-foreground">
            <T>
              The context sent with this request. Earlier activity here is
              replayed model context, not new conversation turns.
            </T>
          </p>
          <div class="divide-y divide-border">
            <TracePage items={messages()} label="Transcript">
              {(raw, index) => {
                const message = () => object(raw)
                const role = () => String(message().role || "context")
                return (
                  <div>
                    <TraceDisclosure
                      label={`${index + 1}. ${role() === "tool" ? "Tool result" : role() === "assistant" ? "Agent" : role() === "user" ? "Input / harness context" : "Instructions"}`}
                    >
                      <TraceText value={message()} />
                    </TraceDisclosure>
                  </div>
                )
              }}
            </TracePage>
          </div>
          <For each={["response", "toolCalls", "usage", "timing", "memory"]}>
            {(key) => (
              <TraceDisclosure
                label={
                  {
                    response: "Response",
                    toolCalls: "Server tools",
                    usage: "Token usage & cost",
                    timing: "Timing",
                    memory: "Memory context",
                  }[key] || key
                }
              >
                <TraceText value={document()[key]} />
              </TraceDisclosure>
            )}
          </For>
        </Show>
      </Loading>
    </aside>
  )
}
