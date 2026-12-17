import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  type Component,
  createSignal,
  For,
  latest,
  lazy,
  Match,
  onSettled,
  Show,
  snapshot,
  Switch,
} from "solid-js"
import { z } from "zod"
import {
  AgentSkillsSchema,
  agentSkillsUrl,
  availableSkills,
  saveAgentSkills,
  writeSkillFolder,
} from "@/api/agentSkills"
import { BookOpen } from "@/components/shell/AppIcons"
import {
  ActionRow,
  cardBox,
  cardTitle,
  helperText,
  PrimaryAction,
  SecondaryAction,
} from "@/components/workflows/WorkflowActions"
import { useOptionalComposeContext } from "@/contexts/ComposeContext"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT, Var } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import { notifyError } from "@/lib/errors"
import { latestQueryData } from "@/lib/queryData"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { cn } from "@/lib/utils"
import { WorkflowCard } from "./WorkflowCard"

const ManageSkills = lazy(() =>
  import("@/components/agents/AgentSkillsDialog").then((m) => ({
    default: m.AgentSkillsDialog,
  }))
)
const saved = z.object({
  kind: z.literal("skill_imported"),
  status: z.literal("created"),
  name: z.string().trim().min(1),
  source: z.string().trim().min(1),
  invocation: z.string().trim().min(1),
  limitations: z.array(z.string()).nullish(),
  kgId: z.string().min(1),
  agentId: z.string().min(1),
})

export const SkillImportSchema = z.discriminatedUnion("type", [
  saved.extend({
    type: z.literal("skill"),
    folderId: z.string().uuid().optional(),
    owner: z.string().optional(),
    revision: z.number().int().positive(),
  }),
  saved.extend({
    type: z.literal("workflow"),
    agentId: z.literal("main"),
    recipeId: z.string().min(1),
  }),
])

type Receipt = z.infer<typeof SkillImportSchema>

// Keep this exact match in sync with streamSkillImport's plain-text answer.
// If the server adds anything to it, the extra guidance must remain visible.
export function skillImportFallback(receipt: Receipt) {
  const answer =
    receipt.type === "workflow"
      ? `Workflow saved. To start it here, say “${receipt.invocation}”.`
      : `Skill saved. Type \`${receipt.invocation}\` followed by your input to try it here.`
  return receipt.limitations?.length
    ? answer + "\n\n" + receipt.limitations.join(" ")
    : answer
}

// Display remote provenance as text. A source isn't a trusted navigation
// target, and query parameters, fragments and credentials don't belong here.
function sourceLabel(source: string) {
  try {
    const url = new URL(source)
    if (url.protocol === "https:" || url.protocol === "http:")
      return url.host + url.pathname
  } catch {
    // A pasted skill or a file name.
  }
  return source
}

const ImportDetails: Component<{ receipt: Receipt }> = (props) => {
  const source = () => sourceLabel(props.receipt.source)
  const summary = () =>
    source()
      .split("/")
      .slice(0, source().startsWith("github.com/") ? 3 : 1)
      .join("/") || "…"
  return (
    <div class="mt-1 space-y-1 wrap-anywhere">
      <Show
        when={source() !== summary()}
        fallback={
          <div class={helperText}>
            <T>
              From <Var>{source()}</Var>
            </T>
          </div>
        }
      >
        <details class={helperText}>
          <summary class="cursor-pointer">
            <T>
              Source · <Var>{summary()}</Var>
            </T>
          </summary>
          <div class="select-text break-all">{source()}</div>
        </details>
      </Show>
      <For each={props.receipt.limitations ?? []}>
        {(line) => <div class="text-sm">{line}</div>}
      </For>
    </div>
  )
}

export const SkillImportCard: Component<{ receipt: Receipt }> = (props) => {
  const client = useQueryClient()
  const graph = useActiveGraphState()
  const { user } = useAuth()
  const receipt = props.receipt
  const inScope = () =>
    !!user() &&
    graph().ready &&
    graph().canWrite &&
    (graph().kgID || "user_memories_" + user()?.uid) === receipt.kgId &&
    (receipt.type === "skill" && receipt.folderId
      ? receipt.owner === user()?.uid
      : graph().kgID === "" && receipt.agentId === "main")
  if (receipt.type === "skill") {
    return <SavedSkill receipt={receipt} inScope={inScope} />
  }
  // The composer and workflow card share the recipes listing. A just-saved
  // item cannot be found in a list fetched before the import.
  onSettled(() => {
    if (inScope())
      void client.invalidateQueries({
        queryKey: ["recipes", "", user()?.uid],
      })
  })
  return (
    <Show
      when={inScope()}
      fallback={
        <div class={cn("my-2 wrap-anywhere", cardBox)}>
          <p class={helperText}>
            <T>Workflow saved</T>
          </p>
          <h3 class={cardTitle}>{receipt.name}</h3>
          <ImportDetails receipt={receipt} />
          <p class="mt-2 text-sm">{receipt.invocation}</p>
        </div>
      }
    >
      <WorkflowCard
        card={{
          kind: "workflow_card",
          recipeId: receipt.recipeId,
          name: receipt.name,
          state: "manual",
          kgId: "",
        }}
        applied="created"
        importDetails={<ImportDetails receipt={receipt} />}
        importInvocation={receipt.invocation}
      />
    </Show>
  )
}

class StaleSkillImportError extends Error {
  readonly code = "conflict"
}

const SavedSkill: Component<{
  receipt: Extract<Receipt, { type: "skill" }>
  inScope: () => boolean
}> = (props) => {
  const t = useT()
  const client = useQueryClient()
  const { user, isCurrentPrincipal, accountScopedStateVersion } = useAuth()
  const receipt = props.receipt
  const agent = receipt.agentId
  const kg = receipt.kgId === "user_memories_" + user()?.uid ? "" : receipt.kgId
  const catalog = useDittoQuery({
    queryKey: ["agentSkills", agent, kg],
    url: agentSkillsUrl(agent, kg),
    schema: AgentSkillsSchema,
    enabled: props.inScope,
    retry: false,
    staleTime: 0,
  })
  // The slash picker reads skills through the current thread. Several
  // threads can belong to the same agent.
  const refreshThreads = () =>
    client.invalidateQueries({
      queryKey: ["threadSkills"],
      predicate: ({ queryKey }) =>
        queryKey[2] === kg && queryKey[3] === user()?.uid,
    })
  onSettled(() => {
    if (props.inScope()) void refreshThreads()
  })

  const view = () => {
    if (!props.inScope() || !catalog.isSuccess) return
    const data = latestQueryData(catalog)
    if (!data || data.scope.agentId !== agent) return
    // Legacy Personal Main uses an empty storage alias too. Check the
    // owner as well as the concrete id on this chat's receipt.
    if (!kg && data.scope.userId !== user()?.uid) return
    if (
      kg
        ? data.scope.kgId !== kg
        : data.scope.kgId && data.scope.kgId !== receipt.kgId
    )
      return
    return data
  }
  const removed = () => {
    const data = view()
    if (receipt.folderId)
      return !!data && !data.folders?.some((f) => f.id === receipt.folderId)
    return (
      data &&
      data.revision > receipt.revision &&
      !data.skills.some((skill) => skill.name === receipt.name)
    )
  }
  const canUndo = () => {
    const data = view()
    if (receipt.folderId)
      return (
        !catalog.isFetching &&
        data?.folders?.some(
          (f) =>
            f.id === receipt.folderId &&
            f.owner === user()?.uid &&
            f.home === receipt.kgId &&
            f.revision === receipt.revision &&
            !f.targets?.length
        )
      )
    return (
      data &&
      !catalog.isFetching &&
      data.revision === receipt.revision &&
      data.skills.some((skill) => skill.name === receipt.name)
    )
  }

  // A pending refetch can keep the old account on screen during a switch.
  // Recheck both the latest scope and Firebase before writing or notifying.
  const stillInScope = () =>
    latest(() => props.inScope() && isCurrentPrincipal())
  const [manage, setManage] = createSignal(false)
  const [undone, setUndone] = createSignal(false)
  const undo = useMutation(() => ({
    mutationFn: async () => {
      const principal = user()
      const current = view()
      if (!principal || !current || !canUndo() || !stillInScope())
        throw new StaleSkillImportError("Skill catalog changed before undo")
      // PUT is revision-checked by the server, including changes between
      // this read and the write. Never retry an undo on a newer catalog.
      if (receipt.folderId) {
        await writeSkillFolder(kg, principal, {
          action: "delete",
          id: receipt.folderId,
          revision: receipt.revision,
        })
        return
      }
      const next = snapshot(current)
      await saveAgentSkills(
        agent,
        "",
        {
          ...next,
          skills: next.skills.filter((skill) => skill.name !== receipt.name),
        },
        principal
      )
    },
    onSuccess: () => {
      if (!stillInScope()) return
      setUndone(true)
      void client.invalidateQueries({
        queryKey: ["agentSkills", agent, kg, user()?.uid],
      })
      void refreshThreads()
    },
    onError: (error) => {
      if (!stillInScope()) return
      // A read started before this conflict may still return the old revision.
      void catalog.refetch()
      notifyError(error, t, {
        operation:
          error instanceof StaleSkillImportError
            ? t(msg("Couldn't verify the saved version of this skill"))
            : t(msg("Couldn't undo the skill import")),
        where: "Chat › import a skill",
      })
    },
  }))
  const compose = useOptionalComposeContext()
  const canUse = () => {
    const data = view()
    if (
      !compose ||
      compose.appliedAccountScope() !==
        `${accountScopedStateVersion()}:${user()?.uid}` ||
      compose.editingMessage() ||
      !data ||
      catalog.isFetching ||
      undo.isPending
    )
      return false
    const skill = receipt.folderId
      ? data.folders?.find((folder) => folder.id === receipt.folderId)?.skill
      : data.skills.find((item) => item.name === receipt.name)
    return (
      skill?.enabled &&
      availableSkills(data).find((item) => item.name === receipt.name) ===
        skill &&
      receipt.invocation === "/" + skill.name
    )
  }
  const useInChat = () => {
    if (!compose || !stillInScope() || !latest(canUse)) return
    const draft = latest(compose.message)
    const command = receipt.invocation
    if (draft === command) compose.setMessage(command + " ")
    else if (draft.split(/\s/, 1)[0] !== command)
      compose.setMessage(command + " " + draft)
    compose.focusMainInput()
  }
  const [copied, setCopied] = createSignal<boolean>()
  return (
    <div class={cn("my-2 flex items-start gap-3 wrap-anywhere", cardBox)}>
      <BookOpen
        size={18}
        class="mt-0.5 shrink-0 text-muted-foreground"
        aria-hidden="true"
      />
      <div class="min-w-0 flex-1">
        <div class={helperText} role="status">
          <Show when={undone() || removed()} fallback={<T>Skill saved</T>}>
            <T>Skill removed</T>
          </Show>
        </div>
        <h3 class={cardTitle}>{receipt.name}</h3>
        <Show when={receipt.folderId}>
          <p class={helperText}>
            <T>Available to every agent in this space</T>
          </p>
        </Show>
        <ImportDetails receipt={receipt} />
        <Show when={!undone() && !removed()}>
          <ActionRow class="mt-3" aria-live="polite">
            <Show
              when={compose && props.inScope()}
              fallback={
                <>
                  <div class="text-sm">
                    <T>Try it here</T>{" "}
                    <code class="select-all rounded bg-muted px-1.5 py-0.5">
                      {receipt.invocation}
                    </code>
                  </div>

                  <PrimaryAction
                    onClick={async () =>
                      setCopied(await copyTextToClipboard(receipt.invocation))
                    }
                  >
                    <Show when={copied()} fallback={<T>Copy command</T>}>
                      <T>Copied</T>
                    </Show>
                  </PrimaryAction>
                </>
              }
            >
              <Switch
                fallback={
                  <span class={helperText}>
                    <T>This skill is unavailable in this chat.</T>
                  </span>
                }
              >
                <Match when={undo.isPending}>
                  <span class={helperText}>
                    <T>Removing skill…</T>
                  </span>
                </Match>
                <Match when={catalog.isFetching}>
                  <span class={helperText}>
                    <T>Checking skill…</T>
                  </span>
                </Match>
                <Match when={catalog.isError}>
                  <span class={helperText}>
                    <T>Couldn’t check this skill.</T>
                  </span>
                  <SecondaryAction
                    onClick={() => {
                      if (stillInScope()) void catalog.refetch()
                    }}
                  >
                    <T>Try again</T>
                  </SecondaryAction>
                </Match>
                <Match when={compose?.editingMessage()}>
                  <span class={helperText}>
                    <T>Finish editing to use this skill.</T>
                  </span>
                </Match>
                <Match when={canUse()}>
                  <PrimaryAction onClick={useInChat}>
                    <T>Use in chat</T>
                  </PrimaryAction>
                </Match>
              </Switch>
            </Show>
            <Show when={receipt.folderId && props.inScope()}>
              <SecondaryAction onClick={() => setManage(true)}>
                <T>Manage sharing</T>
              </SecondaryAction>
              <Show when={manage()}>
                <ManageSkills
                  agentId={agent}
                  onClose={() => setManage(false)}
                />
              </Show>
            </Show>
            <Show when={canUndo()}>
              <SecondaryAction
                disabled={undo.isPending}
                onClick={() => void undo.mutate().catch(() => {})}
              >
                <Show when={undo.isPending} fallback={<T>Undo import</T>}>
                  <T>Undoing…</T>
                </Show>
              </SecondaryAction>
            </Show>
            <Show when={copied() === false}>
              <p class={helperText}>
                <T>Select the command above to copy it.</T>
              </p>
            </Show>
          </ActionRow>
        </Show>
      </div>
    </div>
  )
}
