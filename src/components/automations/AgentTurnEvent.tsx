import { type Component, createSignal, For, Show } from "solid-js"
import { msg, T, useT, Var } from "@/i18n"

// An "agent_turn" event: one model call, emitted by a run so the
// timeline shows what the model was given (input context) and what it produced
// (output text + the tool calls it chose, with per-call token usage), not just
// the resulting tool executions.
interface AgentTurnInputMsg {
  role?: string
  name?: string
  toolCallId?: string
  content?: string
  truncated?: boolean
}
interface AgentTurnPayload {
  turn?: number
  input?: AgentTurnInputMsg[]
  text?: string
  toolCalls?: { name?: string; arguments?: string }[]
  inputTokens?: number
  outputTokens?: number
  finishReason?: string
}

// A short, color-neutral label per input role so the transcript reads clearly.
const ROLE_LABEL: Record<string, string> = {
  system: msg("System"),
  user: msg("Goal"),
  assistant: msg("Assistant"),
  tool: msg("Tool result"),
}

export const AgentTurnEvent: Component<{
  createdAt: string
  payload: unknown
}> = (props) => {
  const t = useT()
  const p = (): AgentTurnPayload =>
    (props.payload as AgentTurnPayload | undefined) ?? {}
  const tools = () => p().toolCalls ?? []
  const input = () => p().input ?? []
  const [showInput, setShowInput] = createSignal(false)
  return (
    <li class="rounded-md border border-border bg-muted/30 p-2 text-xs">
      <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <span class="shrink-0 tabular-nums text-muted-foreground">
          {new Date(props.createdAt).toLocaleTimeString()}
        </span>
        <span class="font-medium">
          <T>Model call</T>
        </span>
        <Show when={typeof p().turn === "number"}>
          <span class="text-muted-foreground">
            <T>
              turn <Var>{p().turn! + 1}</Var>
            </T>
          </span>
        </Show>
        <span class="text-muted-foreground">
          <T>
            <Var>{(p().inputTokens ?? 0).toLocaleString()}</Var> in ·{" "}
            <Var>{(p().outputTokens ?? 0).toLocaleString()}</Var> out
          </T>
        </span>
        <Show when={p().finishReason}>
          <span class="rounded bg-muted px-1 text-[10px] text-muted-foreground">
            {p().finishReason}
          </span>
        </Show>
      </div>

      {/* Input context the model was given before this call (collapsed by
          default so the timeline stays scannable). */}
      <Show when={input().length > 0}>
        <button
          type="button"
          class="mt-1 text-[11px] font-medium text-primary underline hover:decoration-2"
          onClick={() => setShowInput((v) => !v)}
        >
          {showInput() ? (
            <T>
              Hide input context (<Var>{input().length}</Var>)
            </T>
          ) : (
            <T>
              Show input context (<Var>{input().length}</Var>)
            </T>
          )}
        </button>
        <Show when={showInput()}>
          <div class="mt-1 flex flex-col gap-1 rounded border border-border bg-background/60 p-1.5">
            <For each={input()}>
              {(m) => (
                <div>
                  <span class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                    {ROLE_LABEL[m.role ?? ""]
                      ? t(ROLE_LABEL[m.role ?? ""])
                      : m.role}
                    <Show when={m.name}>
                      {" · "}
                      <span class="font-mono normal-case">{m.name}</span>
                    </Show>
                  </span>
                  <p class="whitespace-pre-wrap wrap-break-word text-foreground/90">
                    {m.content}
                    <Show when={m.truncated}>
                      <span class="text-muted-foreground">
                        {" "}
                        <T>…(truncated)</T>
                      </span>
                    </Show>
                  </p>
                </div>
              )}
            </For>
          </div>
        </Show>
      </Show>

      <Show when={p().text}>
        <p class="mt-1 whitespace-pre-wrap wrap-break-word text-foreground">
          {p().text}
        </p>
      </Show>
      <Show when={tools().length > 0}>
        <ul class="mt-1 flex flex-col gap-0.5">
          <For each={tools()}>
            {(t) => (
              <li class="font-mono text-muted-foreground">
                <span class="text-foreground">→ {t.name}</span>
                <Show when={t.arguments && t.arguments !== "{}"}>
                  <span class="break-all"> {t.arguments}</span>
                </Show>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </li>
  )
}
