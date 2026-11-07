import { type Accessor, createMemo } from "solid-js"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { mainSurface } from "@/hooks/useHomeScreen"
import { useThreads } from "@/hooks/useThreads"
import { useShellNavigation } from "./ShellNavigationContext"
import type { ChatContact } from "./chatContacts"
import { buildSidebarHierarchy } from "./sidebarHierarchy"

/** Resolve the current chat's contact consistently across both shell layouts. */
export function useActiveChatContact(): Accessor<ChatContact | undefined> {
  const { activeThreadId, sessions, sidebarAgents } = useThreads()
  const activeKgID = useActiveGraphKgID()
  const navigation = useShellNavigation()

  return createMemo(() => {
    if (mainSurface() !== "chat") return undefined
    const id = activeThreadId() ?? "main"
    const hierarchy = buildSidebarHierarchy(
      sessions(),
      [],
      undefined,
      sidebarAgents(),
      activeKgID()
    )
    const contacts = [
      hierarchy.main,
      ...hierarchy.agentGroups,
      ...hierarchy.connectionGroups,
    ]
    const context = navigation.contactContext?.()
    if (context?.threadId === id) {
      const selected = contacts.find(
        (contact) => contact.id === context.contactId
      )
      if (selected) return selected
    }
    return contacts.find(
      (contact) =>
        contact.mainThreadId === id ||
        contact.conversations.some((thread) => (thread.id ?? "main") === id)
    )
  })
}
