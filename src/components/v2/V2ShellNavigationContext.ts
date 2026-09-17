import { createContext, useContext } from "solid-js"

export interface V2ShellNavigation {
  openSidebar: () => void
  sidebarOpen: () => boolean
  /** Open the Spotlight-style quick search palette (⌘K). */
  openQuickSearch: () => void
  /** Mobile chat headers open contact details without reopening navigation. */
  openContactDetails?: (contactId: string) => void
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
