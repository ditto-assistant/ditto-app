import { createContext, useContext } from "solid-js"

export interface V2ShellNavigation {
  openSidebar: (returnFocusTo?: HTMLElement) => void
  sidebarOpen: () => boolean
  /** Open the Spotlight-style quick search palette (⌘K). */
  openQuickSearch: () => void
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
