import { createContext, useContext } from "solid-js"

export interface V2ShellNavigation {
  openSidebar: () => void
}

export const V2ShellNavigationContext = createContext<V2ShellNavigation>({
  openSidebar: () => undefined,
})

export function useV2ShellNavigation(): V2ShellNavigation {
  return useContext(V2ShellNavigationContext)
}
