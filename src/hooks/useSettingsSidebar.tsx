import {
  Accessor,
  createContext,
  createSignal,
  JSX,
  Setter,
  useContext,
} from "solid-js"

interface SettingsSidebarContextType {
  // Sidebar open/close state
  leftSidebarOpen: Accessor<boolean>
  setLeftSidebarOpen: Setter<boolean>

  // Sidebar width for resizing
  leftSidebarWidth: Accessor<number>
  setLeftSidebarWidth: Setter<number>
}

const SettingsSidebarContext = createContext<
  SettingsSidebarContextType | undefined
>(undefined)

export function SettingsSidebarProvider(props: { children: JSX.Element }) {
  // Sidebar open state - default closed
  const [leftSidebarOpen, setLeftSidebarOpen] = createSignal(false)

  // Sidebar width for resizing - default 400px
  const [leftSidebarWidth, setLeftSidebarWidth] = createSignal(400)

  return (
    <SettingsSidebarContext.Provider
      value={{
        leftSidebarOpen,
        setLeftSidebarOpen,
        leftSidebarWidth,
        setLeftSidebarWidth,
      }}
    >
      {props.children}
    </SettingsSidebarContext.Provider>
  )
}

export function useSettingsSidebar() {
  const context = useContext(SettingsSidebarContext)
  if (context === undefined) {
    throw new Error(
      "useSettingsSidebar must be used within a SettingsSidebarProvider"
    )
  }
  return context
}
