import { createEffect, createSignal, on, onCleanup, Show } from "solid-js"
import { toast } from "sonner-solid"
import { FLAG_AGENT_TELEPHONY } from "@/api/features"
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
import { useFeature } from "@/hooks/useFeatures"
import { ModalId, useModal } from "@/hooks/useModal"
import { useThreads } from "@/hooks/useThreads"
import { AgentPhoneDialog } from "@/components/agents/AgentPhoneDialog"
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
  const [phoneOpen, setPhoneOpen] = createSignal(false)
  const telephony = useFeature(FLAG_AGENT_TELEPHONY)
  let request: AbortController | undefined

  const cancel = () => {
    request?.abort()
    request = undefined
    setLoading(false)
  }
  createEffect(on([() => user()?.uid, kg], cancel, { defer: true }))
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
        <DropdownMenuItem disabled={loading()} onClick={() => void configure()}>
          <V2Icon name="sliders" aria-hidden="true" />
          <Show when={loading()} fallback={<T>Configure</T>}>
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
        <Show when={telephony()}>
          <DropdownMenuItem
            onSelect={() => setPhoneOpen(true)}
            data-testid="agent-phone-menu-item"
          >
            <V2Icon name="phone" aria-hidden="true" />
            <T>Phone…</T>
          </DropdownMenuItem>
        </Show>
      </DropdownMenuContent>
      <Show when={projectsOpen()}>
        <AgentProjectsDialog
          agentId={props.agentId}
          agentName={props.agentName}
          onClose={() => setProjectsOpen(false)}
        />
      </Show>
      <Show when={phoneOpen()}>
        <AgentPhoneDialog
          agentId={props.agentId}
          agentName={props.agentName}
          onClose={() => setPhoneOpen(false)}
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
