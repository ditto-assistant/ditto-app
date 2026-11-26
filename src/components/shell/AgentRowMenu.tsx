import { type QueryClient, useQueryClient } from "@tanstack/solid-query"
import { ArrowRightLeft } from "lucide-solid"
import {
  type Accessor,
  createEffect,
  createSignal,
  For,
  getOwner,
  onCleanup,
  runWithOwner,
  Show,
} from "solid-js"
import { toast } from "@/lib/toast"
import type { ChatAgent } from "@/api/chatAgents"
import { SessionSchema } from "@/api/sessions"
import {
  canMoveChatAgent,
  canWriteAgentSourceSpace,
} from "@/components/agents/agentMoveMerge"
import { openCustomizeAgentModal } from "@/components/agents/customizeAgentModalState"
import { openMoveAgentModal } from "@/components/agents/moveAgentModalState"
import { isMainThread } from "@/components/threads/agentFolders"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { BrandIcon } from "@/components/shell/Brand"
import { useActiveGraphKgID, useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { ModalId, useModal } from "@/hooks/useModal"
import { useThreads } from "@/hooks/useThreads"
import { AgentProjectsDialog } from "@/components/agents/AgentProjectsDialog"
import { AgentSkillsDialog } from "@/components/agents/AgentSkillsDialog"
import {
  type SurfaceCoordinator,
  useSurfaceCoordinator,
} from "@/hooks/useSurfaceCoordinator"
import { msg, T, useT } from "@/i18n"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { isCanonicalSpaceMainSession } from "@/lib/mainAgentIdentity"

/** Actions for one Ditto, shared by the desktop and mobile Chats sidebar. */
export default function AgentRowMenu(props: {
  agent?: ChatAgent
  agentId: string
  agentName: string
  mainThreadId?: string
  onNavigate?: () => void
  /**
   * Offer "New Thread". Off once threads are folded into the main chat
   * (`fold_threads`, DITTO-2110): an agent then has one chat.
   */
  newThread?: boolean
  /** Offer "All chats": the agent's history in the pane. */
  onShowHistory?: () => void
  /** Offer "Archive agent" (never for Ditto, the main agent). */
  onArchive?: () => void
  /** Called after the agent is moved to another Space. */
  onMoved?: () => void
  sections?: { id: string; name: string }[]
  sectionId?: string
  onNewSection?: () => void
  onMoveSection?: (id: string | null) => void
}) {
  const t = useT()
  const { user } = useAuth()
  const threads = useThreads()
  const modal = useModal()
  const [hasOpened, setHasOpened] = createSignal(false)
  const [loading, setLoading] = createSignal(false)
  // The dialog owns the projects queries: a row menu per agent must not.
  const [projectsOpen, setProjectsOpen] = createSignal(false)
  const [skillsOpen, setSkillsOpen] = createSignal(false)
  let request: AbortController | undefined

  const cancel = () => {
    request?.abort()
    request = undefined
    setLoading(false)
  }
  onCleanup(cancel)

  // The workspace and surface hooks each build their own active-graph
  // queries and memos. The agent pane renders one menu per agent, so on a
  // large account building them per row dominated the pane's first render
  // (DITTO-1753). Only a menu someone opens needs them: build them then,
  // under this row's owner, so they are disposed with it.
  const owner = getOwner()
  let scope: {
    kg: Accessor<string | undefined>
    canWrite: Accessor<boolean>
    queryClient: QueryClient | undefined
    surfaces: SurfaceCoordinator
  }
  let scoped = false
  const actions = () => {
    if (scoped) return scope
    scoped = true
    scope = runWithOwner(owner, () => {
      const kg = useActiveGraphKgID()
      const graphState =
        typeof useActiveGraphState === "function"
          ? useActiveGraphState()
          : undefined
      const canWrite = () => (graphState ? graphState().canWrite : true)
      let queryClient: QueryClient | undefined
      try {
        queryClient = useQueryClient()
      } catch {
        queryClient = undefined
      }
      createEffect(
        () => [user()?.uid, kg()],
        (_, previous) => {
          if (previous !== undefined) cancel()
        }
      )
      return { kg, canWrite, queryClient, surfaces: useSurfaceCoordinator() }
    })
    return scope
  }

  const configure = async (): Promise<void> => {
    if (loading()) return
    const principal = user()
    const graph = actions().kg()
    const agentId = props.agentId
    const threadId = props.mainThreadId || agentId
    if (!principal || graph === undefined || !threadId) return

    const controller = new AbortController()
    request = controller
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (graph) params.set("kg", graph)
      const session = await fetchDittoAPIOrThrow(
        `/api/v3/users/${encodeURIComponent(principal.uid)}/sessions/${encodeURIComponent(threadId)}${params.size ? `?${params}` : ""}`,
        SessionSchema,
        { signal: controller.signal, user: principal }
      )
      if (controller.signal.aborted || request !== controller) return

      const resolvedMainAlias =
        threadId === "main" &&
        agentId === "main" &&
        isCanonicalSpaceMainSession(session, graph)
      if (
        (session.id !== threadId && !resolvedMainAlias) ||
        (graph &&
          threadId === `main:${graph}` &&
          !isCanonicalSpaceMainSession(session, graph)) ||
        !isMainThread(session) ||
        (session.agentId && session.agentId !== agentId && !resolvedMainAlias)
      ) {
        throw new Error("The Ditto configuration could not be loaded")
      }

      threads.registerThreadMetadata(session)
      const name = props.agentName.trim()
      threads.setEditingSession(name ? { ...session, title: name } : session)
      modal.createOpenHandler(ModalId.newThread, undefined, "agent")()
    } catch {
      if (!controller.signal.aborted) {
        toast.error(
          t(msg("Could not load this agent’s configuration. Please try again."))
        )
      }
    } finally {
      if (request === controller) {
        request = undefined
        setLoading(false)
      }
    }
  }

  return (
    <DropdownMenu
      modal={false}
      onOpenChange={(open: boolean) => {
        if (open) {
          actions()
          setHasOpened(true)
        }
      }}
    >
      <DropdownMenuTrigger
        as="button"
        type="button"
        class="agent-row-menu"
        aria-label={t(msg("Ditto actions for {{name}}"), {
          name: props.agentName,
        })}
        onClick={(event: MouseEvent) => event.stopPropagation()}
      >
        <BrandIcon name="more" />
      </DropdownMenuTrigger>
      <DropdownMenuContent class="floating-menu portal-scope">
        <Show when={props.newThread !== false}>
          <DropdownMenuItem
            onSelect={() => {
              actions().surfaces.openNewChat({
                agentId: props.agentId,
                agentName: props.agentName,
              })
              props.onNavigate?.()
            }}
          >
            <BrandIcon name="chat-plus" aria-hidden="true" />
            <T>New Thread</T>
          </DropdownMenuItem>
        </Show>
        <Show when={props.onShowHistory}>
          {(show) => (
            <DropdownMenuItem onSelect={() => show()()}>
              <BrandIcon name="clock" aria-hidden="true" />
              <T>All chats</T>
            </DropdownMenuItem>
          )}
        </Show>
        <Show when={props.onNewSection}>
          {(create) => (
            <DropdownMenuItem onSelect={() => create()()}>
              <BrandIcon name="folder" aria-hidden="true" />
              <T>Move to new section</T>
            </DropdownMenuItem>
          )}
        </Show>
        <For each={props.onMoveSection ? (props.sections ?? []) : []}>
          {(section) => (
            <Show when={section.id !== props.sectionId}>
              <DropdownMenuItem
                onSelect={() => props.onMoveSection?.(section.id)}
              >
                <BrandIcon name="folder" aria-hidden="true" />
                {t(msg("Move to {{name}}"), { name: section.name })}
              </DropdownMenuItem>
            </Show>
          )}
        </For>
        <Show when={props.sectionId && props.onMoveSection}>
          <DropdownMenuItem onSelect={() => props.onMoveSection?.(null)}>
            <BrandIcon name="folder" aria-hidden="true" />
            <T>Move to unassigned</T>
          </DropdownMenuItem>
        </Show>
        {/* onSelect, not onClick: the menu selects on pointer up and closes,
            so a click event never reaches the item with a real mouse. */}
        <Show when={props.agent}>
          {(currentAgent) => {
            const isPixel = () =>
              !(
                typeof currentAgent().metadata.logoKey === "string" &&
                (currentAgent().metadata.logoKey as string).length > 0
              )
            return (
              <>
                <Show when={isPixel()}>
                  <DropdownMenuItem
                    onSelect={() =>
                      openCustomizeAgentModal(currentAgent(), {
                        focusField: "avatar",
                      })
                    }
                    data-testid="agent-customize-menu-item"
                  >
                    <BrandIcon name="customize" aria-hidden="true" />
                    <T>Customize appearance</T>
                  </DropdownMenuItem>
                </Show>
                <DropdownMenuItem
                  onSelect={() =>
                    openCustomizeAgentModal(currentAgent(), {
                      focusField: "name",
                    })
                  }
                  data-testid="agent-rename-menu-item"
                >
                  <BrandIcon name="edit" aria-hidden="true" />
                  <T>Rename</T>
                </DropdownMenuItem>
              </>
            )
          }}
        </Show>
        <DropdownMenuItem
          disabled={loading()}
          onSelect={() => void configure()}
        >
          <BrandIcon name="sliders" aria-hidden="true" />
          <Show when={loading()} fallback={<T>Edit agent</T>}>
            <T>Opening…</T>
          </Show>
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => setProjectsOpen(true)}
          data-testid="agent-projects-menu-item"
        >
          <BrandIcon name="folder" aria-hidden="true" />
          <T>Projects…</T>
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => setSkillsOpen(true)}
          data-testid="agent-skills-menu-item"
        >
          <BrandIcon name="sliders" aria-hidden="true" />
          <T>Skills…</T>
        </DropdownMenuItem>
        <Show
          when={
            hasOpened() &&
            props.agent &&
            canMoveChatAgent(props.agent) &&
            canWriteAgentSourceSpace(
              props.agent.kgId,
              actions().kg(),
              actions().canWrite(),
              actions().queryClient,
              user()?.uid
            )
              ? props.agent
              : undefined
          }
        >
          {(movableAgent) => (
            <DropdownMenuItem
              onSelect={() => {
                const candidate = movableAgent()
                if (
                  !canWriteAgentSourceSpace(
                    candidate.kgId,
                    actions().kg(),
                    actions().canWrite(),
                    actions().queryClient,
                    user()?.uid
                  )
                ) {
                  toast.error(
                    t(msg("You no longer have permission to move this agent."))
                  )
                  return
                }
                openMoveAgentModal(
                  candidate,
                  candidate.kgId ?? actions().kg() ?? "",
                  { onMoved: props.onMoved }
                )
              }}
              data-testid="agent-move-space-menu-item"
            >
              <ArrowRightLeft class="h-4 w-4" aria-hidden="true" />
              <T>Move to another Space…</T>
            </DropdownMenuItem>
          )}
        </Show>
        <Show when={props.onArchive}>
          {(archive) => (
            <DropdownMenuItem
              class="agent-row-menu__danger"
              onSelect={() => archive()()}
            >
              <BrandIcon name="trash" aria-hidden="true" />
              <T>Archive agent</T>
            </DropdownMenuItem>
          )}
        </Show>
      </DropdownMenuContent>
      <Show when={projectsOpen()}>
        <AgentProjectsDialog
          agentId={props.agentId}
          agentName={props.agentName}
          onClose={() => setProjectsOpen(false)}
        />
      </Show>
      <Show when={skillsOpen()}>
        <AgentSkillsDialog
          agentId={props.agentId}
          agentName={props.agentName}
          onClose={() => setSkillsOpen(false)}
        />
      </Show>
    </DropdownMenu>
  )
}
