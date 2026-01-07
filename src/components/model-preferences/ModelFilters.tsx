import {
  SiAnthropic,
  SiGoogle,
  SiOpenai,
  SiX,
} from "@icons-pack/react-simple-icons"
import { Layers } from "lucide-solid"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { cn } from "@/lib/utils"
import { Badge } from "../ui/badge"
import { FilterValues } from "./useAllServices"

interface ModelFiltersProps {
  activeFilters: FilterValues
  setActiveFilters: (filters: FilterValues) => void
  filterType: "prompt" | "image"
  groupedModels: Record<string, unknown>
  orientation?: "vertical" | "horizontal"
}

export const ModelFilters = ({
  activeFilters,
  setActiveFilters,
  filterType,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  groupedModels,
  orientation = "vertical",
}: ModelFiltersProps) => {
  // Toggle filter values
  const toggleFilter = (
    filterKey: keyof FilterValues,
    value: string | boolean | null
  ) => {
    triggerHaptic(HapticPattern.Light)

    // Handle boolean toggles (like imageSupport)
    if (typeof value === "boolean") {
      setActiveFilters({
        ...activeFilters,
        [filterKey]: !activeFilters[filterKey as keyof FilterValues], // toggle boolean
      })
      return
    }

    // Handle string toggles
    setActiveFilters({
      ...activeFilters,
      [filterKey]:
        activeFilters[filterKey as keyof FilterValues] === value ? null : value,
    })
  }

  // Define navigation items ("Playlists")
  const navItems: Array<{
    id: string
    label: string
    icon: React.ReactNode
    isActive: boolean
    onClick: () => void
  }> = []

  const providers = [
    { id: "openai", label: "OpenAI", icon: <SiOpenai className="w-4 h-4" /> },
    {
      id: "anthropic",
      label: "Anthropic",
      icon: <SiAnthropic className="w-4 h-4" />,
    },
    { id: "google", label: "Google", icon: <SiGoogle className="w-4 h-4" /> },
    { id: "xai", label: "xAI", icon: <SiX className="w-4 h-4" /> },
  ]

  if (orientation === "vertical") {
    return (
      <div className="flex flex-col gap-6 py-4 pr-2 h-full">
        {/* Providers */}
        <div className="space-y-1">
          <h3 className="px-4 text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">
            Providers
          </h3>
          {providers.map((provider) => (
            <button
              key={provider.id}
              onClick={() =>
                toggleFilter(
                  filterType === "image" ? "provider" : "vendor",
                  provider.id
                )
              }
              className={cn(
                "w-full flex items-center gap-3 px-4 py-2 text-sm font-medium transition-colors rounded-md",
                activeFilters.vendor === provider.id ||
                  activeFilters.provider === provider.id
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:text-foreground hover:bg-accent/50"
              )}
            >
              {provider.icon}
              {provider.label}
            </button>
          ))}
        </div>

        {/* Collections / Other */}
        <div className="space-y-1 mt-auto">
          <h3 className="px-4 text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">
            Collections
          </h3>
          <button className="w-full flex items-center gap-3 px-4 py-2 text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-accent/50 rounded-md transition-colors opacity-50 cursor-not-allowed">
            <Layers className="w-4 h-4" />
            My Favorites
          </button>
        </div>
      </div>
    )
  }

  // Horizontal Layout (Mobile)
  return (
    <div className="flex items-center gap-2 overflow-x-auto no-scrollbar px-4 py-2 pb-4 mask-linear-x">
      {providers.map((provider) => (
        <Badge
          key={provider.id}
          variant={
            activeFilters.vendor === provider.id ||
            activeFilters.provider === provider.id
              ? "default"
              : "outline"
          }
          className={cn(
            "flex items-center gap-2 h-9 px-4 whitespace-nowrap cursor-pointer",
            !(
              activeFilters.vendor === provider.id ||
              activeFilters.provider === provider.id
            ) && "bg-transparent hover:bg-muted font-normal"
          )}
          onClick={() =>
            toggleFilter(
              filterType === "image" ? "provider" : "vendor",
              provider.id
            )
          }
        >
          {provider.icon}
          {provider.label}
        </Badge>
      ))}

      {navItems.length > 0 && (
        <>
          <div className="w-px h-6 bg-border mx-1 shrink-0" />

          {navItems.map((item) => (
            <Badge
              key={item.id}
              variant={item.isActive ? "default" : "secondary"}
              className={cn(
                "flex items-center gap-2 h-9 px-4 whitespace-nowrap transition-all cursor-pointer",
                !item.isActive &&
                  "bg-muted hover:bg-muted/80 font-normal text-muted-foreground"
              )}
              onClick={item.onClick}
            >
              {item.icon}
              {item.label}
            </Badge>
          ))}
        </>
      )}
    </div>
  )
}

export default ModelFilters
