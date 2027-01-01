import { useQueryClient } from "@tanstack/solid-query"
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  Match,
  Show,
  Switch,
} from "solid-js"
import {
  AgentModelSchema,
  agentModelUrl,
  saveAgentModel,
} from "@/api/agentModel"
import {
  knowledgeGraphLabel,
  MAIN_KG_ALIAS,
} from "@/api/accessibleKnowledgeGraphs"
import { canMoveChatAgent } from "@/components/agents/agentMoveMerge"
import MoveAgentDialog from "@/components/agents/MoveAgentDialog"
import { flexiblePlanRestricts, hasOwnModelKey } from "@/api/billingResources"
import { AutoModelControl } from "@/components/model-preferences/AutoModelControl"
import { ModelPicker } from "@/components/model-preferences/ModelPicker"
import { Button } from "@/components/ui/button"
import { useAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import { AGENT_MODEL_QUERY_KEY } from "@/hooks/useAgentModel"
import { useAuth } from "@/hooks/useAuth"
import { CHAT_AGENTS_QUERY_KEY, useChatAgents } from "@/hooks/useChatAgents"
import { requestSettings } from "@/hooks/useHomeScreen"
import { useSavedKeys, useUserKeyStorage } from "@/hooks/useKeyStorage"
import { useModelPreferences } from "@/hooks/useModelPreferences"
import { useModelsSync } from "@/hooks/useModelsSync"
import { useResourceBilling } from "@/hooks/useResourceBilling"
import { msg, T, useT, Var } from "@/i18n"
import {
  autoLevelOf,
  autoModelId,
  autoModelLabel,
  isAutoModel,
} from "@/lib/autoModel"
import { isComposingKey } from "@/lib/isComposingKey"
import { queryData } from "@/lib/queryData"
import { scheduleRestoreFocusIfDropped } from "@/lib/restoreFocusIfDropped"
import { isTEEModel, isTEEModelId } from "@/lib/tee"
import { useDittoQuery } from "@/lib/useDittoQuery"

function preventRepeatedEnter(event: KeyboardEvent) {
  if (event.key === "Enter" && event.repeat && !isComposingKey(event))
    event.preventDefault()
}

/**
 * The model and space an agent runs in, in the Edit agent screen
 * (DITTO-2130). Both come from the backend's own resolution
 * (`GET /api/v5/chat-threads/{id}/model`), so what this shows is what the
 * agent's next turn runs on: the account's model unless the agent has one
 * of its own. A changed model waits for the editor's Save changes, like its
 * other fields (`onPendingChange`); the space changes only by moving the agent.
 */
export const AgentModelField: Component<{
  /** The agent's main thread. */
  threadId: string
  /** The graph the editor is scoped to ("" = main memory). */
  kgId: string
  /** Closes the editor hosting this field, then opens a Settings page. */
  leave?: (open: () => void) => void
  /**
   * Called with what saves the changed model while one waits to be saved, and
   * with null once none does. The save rejects when it fails.
   */
  onPendingChange?: (save: (() => Promise<void>) | null) => void
  /** Called after the agent moves to another Space. */
  onMoved?: () => void
}> = (props) => {
  const t = useT()
  const auth = useAuth()
  const queryClient = useQueryClient()
  const modelPrefs = useModelPreferences()
  const teeOnly = () => modelPrefs.preferences?.teeOnly === true
  const models = useModelsSync()
  const graphs = useAccessibleKnowledgeGraphs()
  const agents = useChatAgents()
  // The model list and the backend's check both go by the person's own plan and
  // keys, whichever space the agent lives in.
  const billing = useResourceBilling()
  const keyQuery = useUserKeyStorage()
  const savedKeys = useSavedKeys()
  // Free, Flex and Plus pick Auto, or a model their own provider keys run.
  const pickAccess = createMemo(() => {
    const plan = billing.snapshot()
    if (!plan) return billing.query.isError ? "unknown" : "checking"
    if (!flexiblePlanRestricts(plan, "manualModels")) return "all"
    const keys = savedKeys()
    if (!keys) return keyQuery.isError ? "unknown" : "checking"
    return hasOwnModelKey(keys) ? "own_keys" : "locked"
  })
  // This list holds OpenRouter's catalog, which some keys run nothing from.
  const ownKeysRunNothingHere = () =>
    pickAccess() === "own_keys" &&
    !teeOnly() &&
    !models.isLoading() &&
    !models.isError() &&
    models.allModels().length === 0
  const [picking, setPicking] = createSignal(false)
  const [moving, setMoving] = createSignal(false)

  let retryButton: HTMLButtonElement | undefined
  let changeButton: HTMLButtonElement | undefined
  const closePicker = () => {
    setPicking(false)
    // Selecting or resetting can remove the focused control.
    scheduleRestoreFocusIfDropped(() => changeButton)
  }

  const isAllowedInTee = (id: string) => {
    const trimmed = id.trim()
    if (!trimmed || isAutoModel(trimmed)) return true
    const matched = models.allModels().find((m) => m.name === trimmed)
    return matched ? isTEEModel(matched) : isTEEModelId(trimmed)
  }

  const queryKey = () => [AGENT_MODEL_QUERY_KEY, props.threadId, props.kgId]
  const query = useDittoQuery({
    queryKey,
    url: () => agentModelUrl(props.threadId, props.kgId),
    schema: AgentModelSchema,
    enabled: () => !!props.threadId,
    retry: false,
    staleTime: 0,
  })
  const saved = () => queryData(query)
  // The model picked here but not saved yet ("" = the account's), and the
  // agent it was picked for.
  const [draft, setDraft] = createSignal<{
    threadId: string
    kgId: string
    model: string
  } | null>(null)
  const pendingModel = createMemo(() => {
    const picked = draft()
    const current = saved()
    if (
      !picked ||
      !current ||
      picked.threadId !== props.threadId ||
      picked.kgId !== props.kgId ||
      picked.model === current.agentModel
    )
      return undefined
    return picked.model
  })
  /** What the agent will run on once the picked model is saved. */
  const view = createMemo(() => {
    const current = saved()
    const model = pendingModel()
    if (!current || model === undefined) return current
    return {
      ...current,
      model: model || current.accountModel,
      agentModel: model,
      source: model ? ("agent" as const) : ("account" as const),
      agentModelUnavailable: false,
    }
  })

  const modelLabel = (id: string) =>
    autoModelLabel(id, t) ||
    models.allModels().find((m) => m.name === id)?.displayName ||
    id

  const savePending = async () => {
    const user = auth.user()
    const current = saved()
    const model = pendingModel()
    if (model === undefined) return
    if (!user || !current) throw new Error("Agent model has not loaded")
    const key = [...queryKey(), user.uid]
    // A Main with no stored agent yet has agentId ""; the backend resolves
    // its thread id ("main" / "main:<kg>") and creates the agent.
    const next = await saveAgentModel(
      current.agentId || props.threadId,
      props.kgId,
      model,
      user
    )
    // Cached under the account that saved it, not whoever is signed in now.
    queryClient.setQueryData(key, next)
    setDraft(null)
    void queryClient.invalidateQueries({ queryKey: [AGENT_MODEL_QUERY_KEY] })
    void queryClient.invalidateQueries({ queryKey: [CHAT_AGENTS_QUERY_KEY] })
  }
  createEffect(
    () => pendingModel() !== undefined,
    (pending) => {
      props.onPendingChange?.(pending ? savePending : null)
    }
  )
  const choose = (model: string) => {
    if (teeOnly() && !isAllowedInTee(model)) return
    setDraft({ threadId: props.threadId, kgId: props.kgId, model })
    closePicker()
  }

  const spaceLabel = createMemo(() => {
    const kgId = view()?.kgId ?? props.kgId
    const graph = (queryData(graphs)?.knowledgeGraphs ?? []).find((g) =>
      kgId ? g.kgID === kgId : g.isMain || g.alias === MAIN_KG_ALIAS
    )
    if (graph) return knowledgeGraphLabel(graph)
    return kgId ? kgId : t(msg("Personal Space"))
  })
  const chatAgent = createMemo(() => {
    const id = view()?.agentId
    if (!id) return undefined
    const found = queryData(agents)?.agents.find((a) => a.id === id)
    return canMoveChatAgent(found) ? found : undefined
  })

  return (
    <section class="space-y-3" aria-labelledby="thread-editor-runtime-heading">
      <h3 id="thread-editor-runtime-heading" class="text-base font-semibold">
        <T>Model &amp; space</T>
      </h3>
      <Show
        when={view()}
        fallback={
          <Show
            when={query.isError}
            fallback={
              <p class="text-sm text-muted-foreground" role="status">
                <T>Loading this agent's model…</T>
              </p>
            }
          >
            <div
              role="alert"
              class="flex items-center gap-3 text-sm text-destructive"
            >
              <T>Couldn't load this agent's model.</T>
              <Button
                type="button"
                variant="outline"
                size="sm"
                ref={(button) => {
                  retryButton = button
                }}
                onKeyDown={preventRepeatedEnter}
                onClick={async (event) => {
                  const keyboard = event.detail === 0
                  await query.refetch()
                  // Loading unmounts Retry. Its replacement depends on the result.
                  if (keyboard) {
                    scheduleRestoreFocusIfDropped(() =>
                      retryButton?.isConnected ? retryButton : changeButton
                    )
                  }
                }}
              >
                <T>Retry</T>
              </Button>
            </div>
          </Show>
        }
      >
        {(current) => (
          <>
            <div
              class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3"
              data-testid="agent-model-row"
            >
              <div class="min-w-0 space-y-0.5">
                <div class="text-sm font-medium">
                  <T>Model</T>
                </div>
                <div
                  class="truncate text-sm"
                  data-testid="agent-model-effective"
                >
                  {modelLabel(current().model)}
                </div>
                <div
                  class="text-xs text-muted-foreground"
                  data-testid="agent-model-source"
                >
                  <Show
                    when={current().source === "agent"}
                    fallback={<T>Account default</T>}
                  >
                    <T>
                      Set for this agent. Account default:{" "}
                      <Var name="model">
                        {modelLabel(current().accountModel)}
                      </Var>
                    </T>
                  </Show>
                </div>
                <Show
                  when={
                    teeOnly() &&
                    !!current().agentModel &&
                    !isAllowedInTee(current().agentModel)
                  }
                >
                  <p role="status" class="text-xs text-muted-foreground">
                    <T>
                      This agent is set to{" "}
                      <Var name="model">{modelLabel(current().agentModel)}</Var>
                      , which cannot run while TEE-only mode is enabled. Switch
                      to a TEE model or use your account default.
                    </T>
                  </p>
                </Show>
                <Show when={current().agentModelUnavailable}>
                  <p role="status" class="text-xs text-muted-foreground">
                    <T>
                      This agent is set to{" "}
                      <Var name="model">{modelLabel(current().agentModel)}</Var>
                      , which your plan can't use, so it runs on your account
                      default.
                    </T>
                  </p>
                </Show>
              </div>
              <div class="flex shrink-0 gap-2">
                <Show when={current().agentModel}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    // Its padding has no visible edge, so line the text up
                    // with the lines above when the buttons wrap below them.
                    class="-ml-3"
                    onClick={() => choose("")}
                  >
                    <T>Use account default</T>
                  </Button>
                </Show>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  ref={(button) => {
                    changeButton = button
                  }}
                  aria-expanded={picking() ? "true" : "false"}
                  onKeyDown={preventRepeatedEnter}
                  onClick={() => setPicking((open) => !open)}
                >
                  {picking() ? <T>Done</T> : <T>Change</T>}
                </Button>
              </div>
            </div>
            <Show when={picking()}>
              <div class="space-y-3">
                <AutoModelControl
                  // What the agent runs on, its own choice or the account's, so
                  // the switch agrees with the row above.
                  level={autoLevelOf(current().model)}
                  offByPickingModel
                  lockedToAuto={pickAccess() === "locked"}
                  teeOnly={teeOnly()}
                  onChange={(level) => {
                    if (level) choose(autoModelId(level))
                  }}
                  description={t(
                    msg("Ditto picks the model for each message to this agent")
                  )}
                />
                <Switch>
                  <Match when={pickAccess() === "checking"}>
                    <p class="text-sm text-muted-foreground" role="status">
                      <T>Checking model access…</T>
                    </p>
                  </Match>
                  <Match when={pickAccess() === "unknown"}>
                    <div class="space-y-2">
                      <p class="text-sm" role="status">
                        <T>Could not check model access. Please try again.</T>
                      </p>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={async () => {
                          await Promise.all([
                            billing.query.isError && billing.query.refetch(),
                            keyQuery.isError && keyQuery.refetch(),
                          ])
                          // An answer replaces this button.
                          scheduleRestoreFocusIfDropped(() => changeButton)
                        }}
                      >
                        <T>Retry</T>
                      </Button>
                    </div>
                  </Match>
                  <Match
                    when={pickAccess() === "locked" || ownKeysRunNothingHere()}
                  >
                    <div class="space-y-2" data-testid="agent-model-plan-limit">
                      <p class="text-sm">
                        <Show
                          when={pickAccess() === "locked"}
                          fallback={
                            <T>
                              Your provider keys don't run any model in this
                              list. Use Auto, or upgrade to Pro to pick any
                              model.
                            </T>
                          }
                        >
                          <T>
                            Your plan uses Auto to choose the model. Add your
                            own provider key to pick its models, or upgrade to
                            Pro to pick any model.
                          </T>
                        </Show>
                      </p>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          const open = () => requestSettings("usage")
                          if (props.leave) props.leave(open)
                          else open()
                        }}
                      >
                        <T>Compare plans</T>
                      </Button>
                    </div>
                  </Match>
                  <Match when={true}>
                    <ModelPicker
                      value={
                        autoLevelOf(current().agentModel) ||
                        (teeOnly() && !isAllowedInTee(current().agentModel))
                          ? ""
                          : current().agentModel
                      }
                      // Without a model of its own the agent runs on the account's.
                      savedValue={current().model}
                      teeOnly={teeOnly()}
                      onSelect={choose}
                      hideSelectedSummary
                      defaultLabel={t(msg("Account default ({{model}})"), {
                        model: modelLabel(current().accountModel),
                      })}
                    />
                  </Match>
                </Switch>
              </div>
            </Show>
            <div
              class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3"
              data-testid="agent-space-row"
            >
              <div class="min-w-0 space-y-0.5">
                <div class="text-sm font-medium">
                  <T>Space</T>
                </div>
                <div class="truncate text-sm" data-testid="agent-space-name">
                  {spaceLabel()}
                </div>
                <div class="text-xs text-muted-foreground">
                  <T>
                    An agent lives in one space. Moving it takes its chats
                    along.
                  </T>
                </div>
              </div>
              <Show when={chatAgent()}>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setMoving(true)}
                >
                  <T>Move…</T>
                </Button>
              </Show>
            </div>
            <Show when={moving() && chatAgent()}>
              {(agent) => (
                <MoveAgentDialog
                  drawerPriority
                  agent={agent()}
                  currentKgID={current().kgId}
                  open
                  onMoved={() => props.onMoved?.()}
                  onOpenChange={(open) => {
                    setMoving(open)
                    if (!open)
                      void queryClient.invalidateQueries({
                        queryKey: [AGENT_MODEL_QUERY_KEY],
                      })
                  }}
                />
              )}
            </Show>
          </>
        )}
      </Show>
    </section>
  )
}

export default AgentModelField
