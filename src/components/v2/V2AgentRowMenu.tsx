import { createEffect, createSignal, For, onCleanup, Show } from "solid-js"
import { toast } from "@/lib/toast"
import { SessionSchema } from "@/api/sessions"
import { isMainThread } from "@/components/threads/agentFolders"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { V2Icon } from "@/components/v2/V2Brand"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { ModalId, useModal } from "@/hooks/useModal"
import { useThreads } from "@/hooks/useThreads"
import { AgentProjectsDialog } from "@/components/agents/AgentProjectsDialog"
import { AgentSkillsDialog } from "@/components/agents/AgentSkillsDialog"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, T, useT } from "@/i18n"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { isCanonicalSpaceMainSession } from "@/lib/mainAgentIdentity"

/** Actions for one Ditto, shared by the desktop and mobile Chats sidebar. */
export default function V2AgentRowMenu(props: {
  agentId: string
  agentName: string
  mainThreadId?: string
  onNavigate?: () => void
  /** Offer "All chats": the agent's history in the pane. */
  onShowHistory?: () => void
  /** Offer "Archive agent" (never for Ditto, the main agent). */
  onArchive?: () => void
  sections?: { id: string; name: string }[]
  sectionId?: string
  onNewSection?: () => void
  onMoveSection?: (id: string | null) => void
}) {
  const t = useT()
  const { user } = useAuth()
  const kg = useActiveGraphKgID()
  const threads = useThreads()
  const modal = useModal()
  const surfaces = useSurfaceCoordinator()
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
  createEffect(
    () => [user()?.uid, kg()],
    (_, previous) => {
      if (previous !== undefined) cancel()
    }
  )
  onCleanup(cancel)

  const configure = async (): Promise<void> => {
    if (loading()) return
    const principal = user()
    const graph = kg()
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
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        as="button"
        type="button"
        class="v2-agent-row-menu"
        aria-label={t(msg("Ditto actions for {{name}}"), {
          name: props.agentName,
        })}
        onClick={(event: MouseEvent) => event.stopPropagation()}
      >
        <V2Icon name="more" />
      </DropdownMenuTrigger>
      <DropdownMenuContent class="v2-floating-menu v2-portal-scope">
        <DropdownMenuItem
          onSelect={() => {
            surfaces.openNewChat({
              agentId: props.agentId,
              agentName: props.agentName,
            })
            props.onNavigate?.()
          }}
        >
          <V2Icon name="chat-plus" aria-hidden="true" />
          <T>New Thread</T>
        </DropdownMenuItem>
        <Show when={props.onShowHistory}>
          {(show) => (
            <DropdownMenuItem onSelect={() => show()()}>
              <V2Icon name="clock" aria-hidden="true" />
              <T>All chats</T>
            </DropdownMenuItem>
          )}
        </Show>
        <Show when={props.onNewSection}>
          {(create) => (
            <DropdownMenuItem onSelect={() => create()()}>
              <V2Icon name="folder" aria-hidden="true" />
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
                <V2Icon name="folder" aria-hidden="true" />
                {t(msg("Move to {{name}}"), { name: section.name })}
              </DropdownMenuItem>
            </Show>
          )}
        </For>
        <Show when={props.sectionId && props.onMoveSection}>
          <DropdownMenuItem onSelect={() => props.onMoveSection?.(null)}>
            <V2Icon name="folder" aria-hidden="true" />
            <T>Move to unassigned</T>
          </DropdownMenuItem>
        </Show>
        {/* onSelect, not onClick: the menu selects on pointer up and closes,
            so a click event never reaches the item with a real mouse. */}
        <DropdownMenuItem
          disabled={loading()}
          onSelect={() => void configure()}
        >
          <V2Icon name="edit" aria-hidden="true" />
          <Show when={loading()} fallback={<T>Edit agent</T>}>
            <T>Opening…</T>
          </Show>
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => setProjectsOpen(true)}
          data-testid="agent-projects-menu-item"
        >
          <V2Icon name="folder" aria-hidden="true" />
          <T>Projects…</T>
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => setSkillsOpen(true)}
          data-testid="agent-skills-menu-item"
        >
          <V2Icon name="sliders" aria-hidden="true" />
          <T>Skills…</T>
        </DropdownMenuItem>
        <Show when={props.onArchive}>
          {(archive) => (
            <DropdownMenuItem
              class="v2-agent-row-menu__danger"
              onSelect={() => archive()()}
            >
              <V2Icon name="trash" aria-hidden="true" />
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
