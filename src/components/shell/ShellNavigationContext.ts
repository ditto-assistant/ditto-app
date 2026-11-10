import { createContext, useContext } from "solid-js"

export interface ShellNavigation {
  openSidebar: (returnFocusTo?: HTMLElement) => void
  sidebarOpen: () => boolean
  /** Open the Spotlight-style quick search palette (⌘K). */
  openQuickSearch: () => void
  contactContext?: () => { contactId: string; threadId: string } | null
  setContactContext?: (
    context: { contactId: string; threadId: string } | null
  ) => void
}

export const ShellNavigationContext = createContext<ShellNavigation>({
  openSidebar: () => undefined,
  sidebarOpen: () => false,
  openQuickSearch: () => undefined,
})

export function useShellNavigation(): ShellNavigation {
  return useContext(ShellNavigationContext)
}
