import {
  Archive,
  Bot,
  FlaskConical,
  Import,
  Info,
  KeyRound,
  LayoutGrid,
  Luggage,
  MemoryStick,
  Palette,
  Skull,
  SlidersHorizontal,
  Terminal,
  UserCircle,
  Users,
  Volume2,
} from "lucide-solid"
import { JSX } from "solid-js"
import type { SettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { isDevAPIBaseSelectionEnabled } from "@/lib/apiBase"

export interface SettingsNavItem {
  id: SettingsSurfaceTab
  label: string
  pageTitle?: string
  icon: JSX.Element
  customClass?: "danger"
}

export const settingsNavItems = (): SettingsNavItem[] => [
  {
    id: "general",
    label: "Account",
    pageTitle: "Account Controls",
    icon: <UserCircle size={16} />,
  },
  {
    id: "preferences",
    label: "Preferences",
    icon: <Palette size={16} />,
  },
  {
    id: "friends",
    label: "Friends",
    icon: <Users size={16} />,
  },
  {
    id: "usage",
    label: "Usage",
    icon: <KeyRound size={16} />,
  },
  {
    id: "apps",
    label: "Apps",
    icon: <LayoutGrid size={16} />,
  },
  {
    id: "agents",
    label: "Agents",
    icon: <Bot size={16} />,
  },
  {
    id: "archived",
    label: "Archived",
    icon: <Archive size={16} />,
  },
  {
    id: "ditto-code",
    label: "Ditto Code",
    pageTitle: "Ditto Code",
    icon: <Terminal size={16} />,
  },
  {
    id: "models",
    label: "Models",
    icon: <SlidersHorizontal size={16} />,
  },
  {
    id: "memory",
    label: "Memory",
    icon: <MemoryStick size={16} />,
  },
  {
    id: "voice",
    label: "Voice",
    icon: <Volume2 size={16} />,
  },
  {
    id: "mcp",
    label: "MCP",
    icon: <KeyRound size={16} />,
  },
  {
    id: "import",
    label: "Import",
    icon: <Import size={16} />,
  },
  {
    id: "passport",
    label: "Passport",
    icon: <Luggage size={16} />,
  },
  ...(isDevAPIBaseSelectionEnabled()
    ? [
        {
          id: "dev" as const,
          label: "Dev",
          icon: <FlaskConical size={16} />,
        },
      ]
    : []),
  {
    id: "about",
    label: "About",
    pageTitle: "About Ditto",
    icon: <Info size={16} />,
  },
  {
    id: "danger",
    label: "Danger Zone",
    icon: <Skull size={16} />,
    customClass: "danger",
  },
]

export const settingsNavTitleForTab = (tab: SettingsSurfaceTab): string => {
  const item = settingsNavItems().find((navItem) => navItem.id === tab)
  return item?.pageTitle ?? item?.label ?? "Account Controls"
}
