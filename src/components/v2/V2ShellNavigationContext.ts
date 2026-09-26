import { createContext, useContext } from "solid-js"

export interface V2ShellNavigation {
  openSidebar: (returnFocusTo?: HTMLElement) => void
  sidebarOpen: () => boolean
  /** Open the Spotlight-style quick search palette (⌘K). */
  openQuickSearch: () => void
  /**
   * Desktop only: whether the sidebar's context panel is showing. Pages that
   * normally rely on the panel for their navigation (Settings, Customize)
   * bring a compact picker of their own while it is folded. Absent = open.
   */
  desktopPanelOpen?: () => boolean
  contactContext?: () => { contactId: string; threadId: string } | null
  setContactContext?: (
    context: { contactId: string; threadId: string } | null
  ) => void
}

export const V2ShellNavigationContext = createContext<V2ShellNavigation>({
  openSidebar: () => undefined,
  sidebarOpen: () => false,
  openQuickSearch: () => undefined,
})

export function useV2ShellNavigation(): V2ShellNavigation {
  return useContext(V2ShellNavigationContext)
}
