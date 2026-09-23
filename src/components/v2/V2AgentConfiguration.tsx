import { createMemo, For, type JSX, Show } from "solid-js"
import { z } from "zod"
import type { ChatAgent } from "@/api/chatAgents"
import { SessionSchema } from "@/api/sessions"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { T } from "@/i18n"
import { V2Icon } from "./V2Brand"

export function agentPurpose(agent: ChatAgent): string {
  const description = agent.metadata.description ?? agent.metadata.purpose
  return typeof description === "string" ? description.trim() : ""
}

const ContextSchema = z.object({
  thought_trains: z
    .array(
      z.object({
        id: z.number(),
        items: z
          .array(
            z.object({
              id: z.number(),
              item_type: z.string(),
              label: z.string(),
              content: z.string().nullable().optional(),
            })
          )
          .default([]),
      })
    )
    .default([]),
})

/** Read-only configuration, using the same session/context records as the editor. */
export default function V2AgentConfiguration(props: {
  agent: ChatAgent
  onEdit: () => void
  children?: JSX.Element
}) {
  const kg = useActiveGraphKgID()
  const { user } = useAuth()
  const threadId = () => props.agent.mainThreadId || props.agent.id
  const sessionQuery = useDittoQuery({
    queryKey: () => ["agent-detail-session", kg(), threadId()],
    url: (uid) =>
      `/api/v3/users/${encodeURIComponent(uid)}/sessions/${encodeURIComponent(threadId())}${kg() ? `?kg=${encodeURIComponent(kg()!)}` : ""}`,
    schema: SessionSchema,
    enabled: () => kg() !== undefined && !!threadId(),
    staleTime: 30_000,
  })
  const session = () => (sessionQuery.isPending ? undefined : sessionQuery.data)
  const metadata = () => session()?.metadata
  const purpose = () => {
    const description = metadata()?.description
    return typeof description === "string" && description.trim()
      ? description.trim()
      : agentPurpose(props.agent)
  }
  const shared = () =>
    typeof metadata()?.thought_train_owner_uid === "string" &&
    metadata()?.thought_train_owner_uid !== user()?.uid
  const trainId = () => metadata()?.thought_train_id
  const contexts = useDittoQuery({
    queryKey: () => ["agent-detail-context", kg(), trainId()],
    url: (uid) => `/api/v4/users/${encodeURIComponent(uid)}/thought-trains`,
    schema: ContextSchema,
    enabled: () => !!trainId() && !shared(),
    staleTime: 30_000,
  })
  const context = createMemo(() =>
    !trainId() || shared() || contexts.isPending
      ? []
      : (contexts.data?.thought_trains.find((train) => train.id === trainId())
          ?.items ?? [])
  )
  const knowledge = createMemo(() =>
    context().filter((item) => item.item_type !== "note")
  )
  const notes = createMemo(() =>
    context().filter((item) => item.item_type === "note")
  )
  const tools = () => metadata()?.allowed_tools ?? []
  const model = () => metadata()?.inference?.model

  return (
    <div class="v2-agent-configuration">
      <Show
        when={purpose()}
        fallback={
          <Show
            when={
              !sessionQuery.isPending &&
              !sessionQuery.isError &&
              props.agent.kind === "chat"
            }
          >
            <button
              type="button"
              class="v2-agent-add-purpose"
              onClick={props.onEdit}
            >
              <V2Icon name="edit" />
              <T>Add a purpose</T>
            </button>
          </Show>
        }
      >
        <p class="v2-agent-purpose">{purpose()}</p>
      </Show>
      {props.children}
      <Show when={sessionQuery.isPending}>
        <p class="v2-agent-detail-status" role="status">
          <T>Loading configuration…</T>
        </p>
      </Show>
      <Show when={sessionQuery.isError}>
        <button
          class="v2-agent-detail-retry"
          type="button"
          onClick={() => void sessionQuery.refetch()}
        >
          <T>Retry configuration</T>
        </button>
      </Show>
      <Show when={knowledge().length > 0 || shared()}>
        <section class="v2-agent-detail-section">
          <h3>
            <T>Knowledge</T>
          </h3>
          <Show when={shared()}>
            <p>
              <T>Shared context is managed by its owner.</T>
            </p>
          </Show>
          <For each={knowledge()}>
            {(item) => (
              <div class="v2-agent-knowledge-item">
                <V2Icon
                  name={item.item_type === "subject" ? "subject" : "graph"}
                />
                <span>{item.label}</span>
              </div>
            )}
          </For>
        </section>
      </Show>
      <Show when={notes().length > 0}>
        <details class="v2-agent-instructions">
          <summary>
            <T>Instructions and notes</T>
            <V2Icon name="down" />
          </summary>
          <For each={notes()}>
            {(item) => (
              <div>
                <strong>{item.label}</strong>
                <p>{item.content || item.label}</p>
              </div>
            )}
          </For>
        </details>
      </Show>
      <Show when={trainId() && !shared() && contexts.isError}>
        <button
          class="v2-agent-detail-retry"
          type="button"
          onClick={() => void contexts.refetch()}
        >
          <T>Retry saved context</T>
        </button>
      </Show>
      <Show when={tools().length > 0}>
        <section class="v2-agent-detail-section">
          <h3>
            <T>Tools</T>
          </h3>
          <div class="v2-agent-tool-chips">
            <For each={tools()}>
              {(tool) => <span title={tool}>{tool.replace(/_/g, " ")}</span>}
            </For>
          </div>
        </section>
      </Show>
      <Show when={model()}>
        <p class="v2-agent-model">
          <V2Icon name="models" />
          {model()}
        </p>
      </Show>
    </div>
  )
}
