import { createContext, useContext } from "solid-js"

export interface V2ShellNavigation {
  openSidebar: () => void
  sidebarOpen: () => boolean
}

export const V2ShellNavigationContext = createContext<V2ShellNavigation>({
  openSidebar: () => undefined,
  sidebarOpen: () => false,
})

export function useV2ShellNavigation(): V2ShellNavigation {
  return useContext(V2ShellNavigationContext)
}
