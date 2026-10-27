import { createEffect, createSignal, on, onCleanup, Show } from "solid-js"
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
import V2AgentLocationDialog from "@/components/v2/V2AgentLocationDialog"
import V2ExternalSaveDestinationsDialog from "@/components/v2/V2ExternalSaveDestinationsDialog"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, T, useT } from "@/i18n"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { isCanonicalSpaceMainSession } from "@/lib/mainAgentIdentity"
import { deferSurfaceLeave } from "@/lib/surfaceLeaveGuard"

/** Actions for one agent, shared by the desktop and mobile Chats sidebar. */
export default function V2AgentRowMenu(props: {
  agentId: string
  agentName: string
  mainThreadId?: string
  onNavigate?: () => void
  showNewAgent?: boolean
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
  const [locationOpen, setLocationOpen] = createSignal(false)
  const [destinationsOpen, setDestinationsOpen] = createSignal(false)
  let request: AbortController | undefined

  const cancel = () => {
    request?.abort()
    request = undefined
    setLoading(false)
  }
  createEffect(on([() => user()?.uid, kg], cancel, { defer: true }))
  onCleanup(cancel)

  const openConnectionSetup = () => {
    if (!destinationsOpen() || deferSurfaceLeave(openConnectionSetup)) return
    setDestinationsOpen(false)
    surfaces.openSettings("mcp")
    props.onNavigate?.()
  }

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
        throw new Error("The agent configuration could not be loaded")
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
        aria-label={t(msg("Agent actions for {{name}}"), {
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
        <DropdownMenuItem disabled={loading()} onClick={() => void configure()}>
          <V2Icon name="sliders" aria-hidden="true" />
          <Show when={loading()} fallback={<T>Configure</T>}>
            <T>Opening…</T>
          </Show>
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => setLocationOpen(true)}
          data-testid="agent-location-menu-item"
        >
          <V2Icon name="graph" aria-hidden="true" />
          <T>Space &amp; location…</T>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setDestinationsOpen(true)}>
          <V2Icon name="link" aria-hidden="true" />
          <T>Save destinations…</T>
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => setProjectsOpen(true)}
          data-testid="agent-projects-menu-item"
        >
          <V2Icon name="folder" aria-hidden="true" />
          <T>Code projects…</T>
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => setSkillsOpen(true)}
          data-testid="agent-skills-menu-item"
        >
          <V2Icon name="sliders" aria-hidden="true" />
          <T>Skills…</T>
        </DropdownMenuItem>
        <Show when={props.showNewAgent}>
          <DropdownMenuItem
            onSelect={() => {
              threads.setEditingSession(null)
              modal.createOpenHandler(ModalId.newThread, undefined, "agent")()
              props.onNavigate?.()
            }}
          >
            <V2Icon name="plus" aria-hidden="true" />
            <T>New agent</T>
          </DropdownMenuItem>
        </Show>
      </DropdownMenuContent>
      <Show when={locationOpen()}>
        <V2AgentLocationDialog
          agentId={props.agentId}
          agentName={props.agentName}
          onClose={() => setLocationOpen(false)}
          onNavigate={props.onNavigate}
        />
      </Show>
      <Show when={projectsOpen()}>
        <AgentProjectsDialog
          agentId={props.agentId}
          agentName={props.agentName}
          onClose={() => setProjectsOpen(false)}
        />
      </Show>
      <Show when={destinationsOpen()}>
        <V2ExternalSaveDestinationsDialog
          agentId={props.agentId}
          agentName={props.agentName}
          onClose={() => setDestinationsOpen(false)}
          onOpenSetup={openConnectionSetup}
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
