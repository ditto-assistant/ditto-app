import {
  Accessor,
  createContext,
  createEffect,
  createSignal,
  JSX,
  Setter,
  useContext,
} from "solid-js"

interface SettingsSidebarContextType {
  // Sidebar open/close state
  leftSidebarOpen: Accessor<boolean>
  setLeftSidebarOpen: Setter<boolean>

  // Desktop compact mode keeps navigation persistent without taking full width
  leftSidebarCompact: Accessor<boolean>
  setLeftSidebarCompact: Setter<boolean>

  // Sidebar width for resizing
  leftSidebarWidth: Accessor<number>
  setLeftSidebarWidth: Setter<number>

  // Narrow-screen expanded sidebar overlay state
  mobileDrawerOpen: Accessor<boolean>
  setMobileDrawerOpen: Setter<boolean>
}

const SettingsSidebarContext = createContext<
  SettingsSidebarContextType | undefined
>(undefined)

export function SettingsSidebarProvider(props: { children: JSX.Element }) {
  // Sidebar open state - default open on desktop, drawer state remains separate.
  const [leftSidebarOpen, setLeftSidebarOpen] = createSignal(true)

  const [leftSidebarCompact, setLeftSidebarCompact] = createSignal(
    localStorage.getItem("ditto:left-sidebar-compact") === "true"
  )

  createEffect(() => {
    localStorage.setItem(
      "ditto:left-sidebar-compact",
      leftSidebarCompact() ? "true" : "false"
    )
  })

  // Sidebar width for resizing - default 400px
  const [leftSidebarWidth, setLeftSidebarWidth] = createSignal(400)

  // Narrow-screen expanded sidebar overlay state - default closed
  const [mobileDrawerOpen, setMobileDrawerOpen] = createSignal(false)

  return (
    <SettingsSidebarContext.Provider
      value={{
        leftSidebarOpen,
        setLeftSidebarOpen,
        leftSidebarCompact,
        setLeftSidebarCompact,
        leftSidebarWidth,
        setLeftSidebarWidth,
        mobileDrawerOpen,
        setMobileDrawerOpen,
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
