import { Badge } from "../ui/badge"
import {
  SiOpenai,
  SiGoogle,
  SiAnthropic,
  SiX,
} from "@icons-pack/react-simple-icons"
import { triggerHaptic, HapticPattern } from "@/lib/haptics"
import { cn } from "@/lib/utils"
import { FilterValues } from "./useAllServices"
import {
  Library,
  Zap,
  Brain,
  Image as ImageIcon,
  Grid,
  Layers,
} from "lucide-react"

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
  const navItems = [
    {
      id: "all",
      label: "All Models",
      icon: <Library className="w-4 h-4" />,
      isActive:
        !activeFilters.speed &&
        !activeFilters.vendor &&
        !activeFilters.imageSupport &&
        !activeFilters.provider &&
        !activeFilters.dimensions,
      onClick: () =>
        setActiveFilters({
          speed: null,
          pricing: null,
          imageSupport: false,
          vendor: null,
          modelFamily: null,
          provider: null,
          dimensions: null,
          quality: null,
        }),
    },
    {
      id: "speed",
      label: "The Speedsters",
      icon: <Zap className="w-4 h-4" />,
      isActive:
        activeFilters.speed === "fast" || activeFilters.speed === "insane",
      onClick: () => toggleFilter("speed", "insane"),
    },
    {
      id: "intelligence",
      label: "The Einsteins",
      icon: <Brain className="w-4 h-4" />,
      isActive: activeFilters.pricing === "premium", // Using pricing/premium as a proxy for high-end for now, or could use specific filter logic
      // This is a bit tricky with current filter structure, let's just clear others and set a hypothetical "intelligence" filter if we had one,
      // but for now let's map it to 'premium' pricing + no speed filter?
      // Or maybe just clear filters and let the user browse?
      // Let's map it to a vendor filter for now as a placeholder or better yet, just reset to 'premium' pricing
      onClick: () => toggleFilter("pricing", "premium"),
    },
    {
      id: "images",
      label: "Visual Arts",
      icon: <ImageIcon className="w-4 h-4" />,
      isActive: activeFilters.imageSupport,
      onClick: () => toggleFilter("imageSupport", true),
    },
  ]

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
        {/* Main Library */}
        <div className="space-y-1">
          <h3 className="px-4 text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">
            Library
          </h3>
          {navItems.map((item) => (
            <button
              key={item.id}
              onClick={item.onClick}
              className={cn(
                "w-full flex items-center gap-3 px-4 py-2 text-sm font-medium transition-colors rounded-md",
                item.isActive
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:text-foreground hover:bg-accent/50"
              )}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </div>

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
          <button
            onClick={() =>
              setActiveFilters({
                ...activeFilters,
                modelFamily: null,
                vendor: null,
                provider: null,
                speed: null,
                pricing: null,
                imageSupport: false,
                dimensions: null,
                quality: null,
              })
            }
            className="w-full flex items-center gap-3 px-4 py-2 text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-accent/50 rounded-md transition-colors"
          >
            <Grid className="w-4 h-4" />
            All Models
          </button>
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

      <div className="w-px h-6 bg-border mx-1 flex-shrink-0" />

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
    </div>
  )
}

export default ModelFilters
