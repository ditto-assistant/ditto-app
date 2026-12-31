import { createEffect, onCleanup, untrack } from "solid-js"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { mainSurface } from "@/hooks/useHomeScreen"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import { msg, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { destinationForSurface } from "@/lib/shell"
import {
  activeGraphIsStudent,
  clearStudentPrivateThreadCache,
  ensureStudentPrivateThread,
  findStudentPrivateSessionForAgent,
  invalidateStudentPrivateThreadQueries,
  pickStudentTargetAgent,
  shouldRedirectStudentThread,
  studentThreadSelectionPending,
  tryUseQueryClient,
} from "@/lib/studentPrivateThread"

/**
 * Keeps a Space student on their own private per-member thread.
 *
 * - Redirects away from the builder-only Code surface.
 * - Whenever a student lands on a Space root (`activeThreadId === null` /
 *   `main`) or on an agent's shared main thread (`/chat/<agentId>?graph=...`),
 *   reuses or creates their private thread and opens it so shared history is
 *   never shown and sending/drafts/suggestions always target the private thread.
 */
export function useStudentSpaceThreadRedirect(): void {
  const t = useT()
  const auth = useAuth()
  const activeGraph = useActiveGraphState()
  const threads = useThreads()
  const surfaces = useSurfaceCoordinator()
  const queryClient = tryUseQueryClient()

  createEffect(
    () => auth.user()?.uid,
    () => {
      clearStudentPrivateThreadCache()
    }
  )

  let redirectSeq = 0
  let reportedFor: string | undefined
  onCleanup(() => {
    redirectSeq++
  })

  createEffect(
    () => ({
      graph: activeGraph(),
      surface: mainSurface(),
      activeThreadId: threads.activeThreadId(),
      agents: threads.sidebarAgents(),
      sessions: threads.sessions(),
      uid: auth.user()?.uid,
      selecting: studentThreadSelectionPending(
        activeGraph().kgID,
        threads.activeThreadId()
      ),
    }),
    ({ graph, surface, activeThreadId, agents, sessions, uid, selecting }) => {
      const seq = ++redirectSeq
      // Only consecutive attempts at the same redirect share an error notice.
      // Leaving this target and coming back starts a new visit.
      const previousReport = reportedFor
      reportedFor = undefined
      if (!uid || !graph.ready || !graph.kgID || !activeGraphIsStudent(graph)) {
        return
      }
      if (destinationForSurface(surface) === "code") {
        untrack(() => surfaces.openPrimary("chats"))
        return
      }
      if (selecting || (surface !== "chat" && surface !== "new-chat")) {
        return
      }
      if (
        !shouldRedirectStudentThread(
          activeThreadId,
          agents,
          sessions,
          graph.kgID
        )
      ) {
        return
      }
      const targetAgent = pickStudentTargetAgent(activeThreadId, agents)
      if (!targetAgent) return

      const existing = findStudentPrivateSessionForAgent(
        targetAgent.id,
        sessions,
        graph.kgID
      )
      if (existing) {
        if (activeThreadId !== existing.id) {
          untrack(() => {
            threads.registerThreadMetadata(existing, [targetAgent])
            surfaces.openThread(existing.id)
          })
        }
        return
      }

      const kgID = graph.kgID
      const expectedThread = activeThreadId
      const target = JSON.stringify([uid, kgID, expectedThread, targetAgent.id])
      if (previousReport === target) reportedFor = target
      void ensureStudentPrivateThread(kgID, targetAgent.id).then((res) => {
        if (seq !== redirectSeq || untrack(auth.user)?.uid !== uid) return
        const currentGraph = untrack(activeGraph)
        const currentThread = untrack(threads.activeThreadId)
        if (
          studentThreadSelectionPending(kgID, expectedThread) ||
          !currentGraph.ready ||
          currentGraph.kgID !== kgID ||
          !activeGraphIsStudent(currentGraph) ||
          currentThread !== expectedThread ||
          // The student moved on (e.g. to the course home) while the private
          // thread was being created; do not pull them back into chat.
          !["chat", "new-chat"].includes(untrack(mainSurface))
        ) {
          return
        }
        if (!res.ok) {
          if (reportedFor === target) return
          reportedFor = target
          notifyError(res.err, t, {
            operation: t(msg("Couldn't open this chat")),
            where: "Chat",
            background: true,
          })
          return
        }
        reportedFor = undefined
        threads.registerThreadMetadata(res.ok, [targetAgent])
        invalidateStudentPrivateThreadQueries(queryClient, targetAgent.id)
        surfaces.openThread(res.ok.id)
      })
    }
  )
}
