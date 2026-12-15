import { type Accessor, createMemo, createSignal, For, Show } from "solid-js"
import type { ContentV2 } from "@/api/getMemories"
import type { BlockedSideEffect } from "@/api/LLM"
import {
  isAskUserQuestionTool,
  parseAskUserQuestionExchange,
  parseAskUserQuestions,
  summarizeAskUserQuestion,
} from "@/lib/askUserQuestion"
import { AskUserQuestionCard } from "./AskUserQuestionCard"
import {
  BlockedSideEffectsPill,
  formatBlockedSideEffectReason,
  parseBlockedSideEffectToolResult,
} from "./BlockedSideEffectsPill"
import { ExcludedToolsPill } from "./ExcludedToolsPill"
import { useT } from "@/i18n"
import MessagePartsRenderer from "./MessagePartsRenderer"
import {
  formatDeduplicatedResultDetail,
  parseDeduplicatedToolResult,
} from "./toolResultDedup"
import { TracePage, TraceText } from "./TraceNavigator"

type Entry = {
  index: number
  position: number
  part: ContentV2
  results: ContentV2[]
}

/** Tool calls and their results occupy one row, with only one detail mounted. */
export default function InferenceActivity(props: {
  parts: ContentV2[]
  streaming?: boolean
  streamingArgs?: Accessor<Map<string, string>>
  excludedToolGroups?: readonly string[]
  revokedTools?: readonly string[]
  blockedSideEffects?: readonly BlockedSideEffect[]
}) {
  const t = useT()
  const [selected, setSelected] = createSignal<number | null>(null)
  const [search, setSearch] = createSignal("")
  const entries = createMemo(() => {
    const calls = new Map<string, Entry>()
    const rows: Entry[] = []
    for (const [index, part] of props.parts.entries()) {
      const entry = { index, position: 0, part, results: [] as ContentV2[] }
      if (part.type === "tool_call" && part.toolCall)
        calls.set(part.toolCall.id, entry)
      rows.push(entry)
    }
    const paired = rows.filter((entry) => {
      const id = entry.part.toolCallResponse?.id
      const call = id && calls.get(id)
      if (call) {
        call.results.push(entry.part)
        return false
      }
      return true
    })
    paired.forEach((entry, index) => {
      entry.position = index + 1
    })
    return paired
  })
  const label = (entry: Entry) =>
    entry.part.toolCall?.name ||
    (entry.part.type === "text"
      ? "Agent"
      : entry.part.type.replaceAll("_", " "))
  // A question you answered is the one row worth reading as itself, not as
  // arguments and a sentence of prose.
  const askUserExchange = (entry: Entry) => {
    const call = entry.part.toolCall
    if (!call || !isAskUserQuestionTool(call.name)) return null
    if (!parseAskUserQuestions(call.args)) return null
    return parseAskUserQuestionExchange(
      call.args,
      entry.results[0]?.toolCallResponse?.output
    )
  }
  const dedupedEntryCache = new WeakMap<
    Entry,
    ReturnType<typeof parseDeduplicatedToolResult>
  >()
  const dedupedEntry = (entry: Entry) => {
    if (dedupedEntryCache.has(entry)) return dedupedEntryCache.get(entry)
    for (const result of entry.results) {
      const parsed = parseDeduplicatedToolResult(
        result.toolCallResponse?.output || result.content
      )
      if (parsed) {
        dedupedEntryCache.set(entry, parsed)
        return parsed
      }
    }
    dedupedEntryCache.set(entry, undefined)
    return undefined
  }
  const blockedSideEffectCache = new WeakMap<
    Entry,
    ReturnType<typeof parseBlockedSideEffectToolResult>
  >()
  const blockedSideEffectEntry = (entry: Entry) => {
    if (blockedSideEffectCache.has(entry))
      return blockedSideEffectCache.get(entry)
    for (const result of entry.results) {
      const parsed = parseBlockedSideEffectToolResult(
        result.toolCallResponse?.output || result.content
      )
      if (parsed) {
        blockedSideEffectCache.set(entry, parsed)
        return parsed
      }
    }
    blockedSideEffectCache.set(entry, undefined)
    return undefined
  }
  const filtered = createMemo(() => {
    const query = search().trim().toLowerCase()
    return query
      ? entries().filter((entry) =>
          `${label(entry)} ${entry.part.content.slice(0, 200)}`
            .toLowerCase()
            .includes(query)
        )
      : entries()
  })
  const active = createMemo(() =>
    entries().find((entry) => entry.index === selected())
  )
  return (
    <section aria-label="Agent activity browser" class="border-y border-border">
      <div class="flex flex-wrap items-center gap-3 py-2">
        <h3 class="text-sm font-medium">Activity ({entries().length})</h3>
        <Show
          when={
            (props.excludedToolGroups?.length ?? 0) > 0 ||
            (props.revokedTools?.length ?? 0) > 0
          }
        >
          <ExcludedToolsPill
            excludedToolGroups={props.excludedToolGroups}
            revokedTools={props.revokedTools}
          />
        </Show>
        <Show when={(props.blockedSideEffects?.length ?? 0) > 0}>
          <BlockedSideEffectsPill
            blockedSideEffects={props.blockedSideEffects}
          />
        </Show>
        <input
          aria-label="Filter activity"
          placeholder="Filter by tool or activity"
          value={search()}
          onInput={(event) => setSearch(event.currentTarget.value)}
          class="ml-auto min-h-10 min-w-0 rounded border border-border bg-background px-3 text-xs"
        />
      </div>
      <div class="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div>
          <TracePage items={filtered()} label="Activity">
            {(entry) => (
              <button
                type="button"
                data-testid="trace-activity-row"
                aria-pressed={selected() === entry.index ? "true" : "false"}
                onClick={() => setSelected(entry.index)}
                class="flex min-h-11 w-full items-center gap-2 border-b border-border/50 px-2 text-left text-xs hover:bg-muted aria-pressed:bg-muted focus-visible:outline focus-visible:outline-2"
              >
                <span class="w-7 shrink-0 text-muted-foreground">
                  {entry.position}
                </span>
                <span class="min-w-0 flex-1 truncate">
                  <strong class="font-medium whitespace-nowrap">
                    {label(entry)}
                  </strong>
                  <Show when={!entry.part.toolCall}>
                    <span class="ml-2 text-muted-foreground">
                      {entry.part.content.slice(0, 120)}
                    </span>
                  </Show>
                </span>
                <Show when={entry.part.toolCall}>
                  <span
                    class="min-w-0 max-w-[55%] truncate text-muted-foreground"
                    data-testid={
                      blockedSideEffectEntry(entry)
                        ? "trace-activity-blocked-badge"
                        : dedupedEntry(entry)
                          ? "trace-activity-dedup-badge"
                          : undefined
                    }
                  >
                    {askUserExchange(entry)
                      ? summarizeAskUserQuestion(askUserExchange(entry)!) ||
                        "Asked you"
                      : blockedSideEffectEntry(entry)
                        ? `Blocked (${formatBlockedSideEffectReason(blockedSideEffectEntry(entry)!.reason, t)})`
                        : dedupedEntry(entry)
                          ? "Reused earlier result"
                          : entry.results.length
                            ? "Result saved"
                            : props.streaming
                              ? "Pending"
                              : "No result"}
                  </span>
                </Show>
              </button>
            )}
          </TracePage>
          <Show when={!filtered().length}>
            <p class="py-4 text-xs text-muted-foreground">
              No matching activity.
            </p>
          </Show>
        </div>
        <div class="min-w-0 pb-3" aria-label="Activity details">
          <Show
            when={active()}
            fallback={
              <p class="py-4 text-sm text-muted-foreground">
                Select an activity to inspect its input and result.
              </p>
            }
          >
            {(entry) => (
              <>
                <h4 class="mb-3 text-sm font-medium">{label(entry())}</h4>
                <Show
                  when={entry().part.toolCall}
                  fallback={
                    <MessagePartsRenderer
                      parts={[entry().part]}
                      keyPrefix="trace-selected"
                    />
                  }
                >
                  <Show when={askUserExchange(entry())}>
                    {(exchange) => (
                      <AskUserQuestionCard exchange={exchange()} />
                    )}
                  </Show>
                  <Show when={!askUserExchange(entry())}>
                    <h5 class="my-2 text-xs text-muted-foreground">
                      Arguments
                    </h5>
                    <TraceText
                      value={
                        props
                          .streamingArgs?.()
                          ?.get(entry().part.toolCall!.id) ||
                        entry().part.toolCall!.rawArguments ||
                        entry().part.toolCall!.args
                      }
                    />
                    <h5 class="my-2 text-xs text-muted-foreground">Result</h5>
                    <For each={entry().results}>
                      {(result) => {
                        const blocked = () =>
                          parseBlockedSideEffectToolResult(
                            result.toolCallResponse?.output || result.content
                          )
                        const dedup = () =>
                          parseDeduplicatedToolResult(
                            result.toolCallResponse?.output || result.content
                          )
                        return (
                          <Show
                            when={result.type === "tool_result_image"}
                            fallback={
                              <Show
                                when={blocked()}
                                fallback={
                                  <Show
                                    when={dedup()}
                                    fallback={
                                      <TraceText
                                        value={
                                          result.toolCallResponse?.output ||
                                          result.content
                                        }
                                      />
                                    }
                                  >
                                    {(info) => (
                                      <div
                                        class="rounded border border-border/60 bg-muted/40 px-3 py-2 text-xs text-muted-foreground"
                                        data-testid="trace-activity-dedup-detail"
                                      >
                                        <div class="font-medium text-foreground">
                                          Reused earlier result
                                        </div>
                                        <Show
                                          when={formatDeduplicatedResultDetail(
                                            info()
                                          )}
                                        >
                                          {(detail) => (
                                            <div class="mt-0.5">{detail()}</div>
                                          )}
                                        </Show>
                                      </div>
                                    )}
                                  </Show>
                                }
                              >
                                {(info) => (
                                  <div
                                    class="rounded border border-border/60 bg-muted/40 px-3 py-2 text-xs text-muted-foreground"
                                    data-testid="trace-activity-blocked-detail"
                                  >
                                    <div class="font-medium text-foreground">
                                      Blocked unrequested action
                                      {info().toolName
                                        ? `: ${info().toolName}`
                                        : ""}{" "}
                                      (
                                      {formatBlockedSideEffectReason(
                                        info().reason,
                                        t
                                      )}
                                      )
                                    </div>
                                    <Show when={info().note}>
                                      {(note) => (
                                        <div class="mt-0.5">{note()}</div>
                                      )}
                                    </Show>
                                  </div>
                                )}
                              </Show>
                            }
                          >
                            <MessagePartsRenderer
                              parts={[result]}
                              keyPrefix="trace-result-image"
                            />
                          </Show>
                        )
                      }}
                    </For>
                    <Show when={!entry().results.length}>
                      <p class="text-xs text-muted-foreground">
                        {props.streaming
                          ? "Waiting for result…"
                          : "No result recorded."}
                      </p>
                    </Show>
                  </Show>
                </Show>
              </>
            )}
          </Show>
        </div>
      </div>
    </section>
  )
}
