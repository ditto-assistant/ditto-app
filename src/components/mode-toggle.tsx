import { Moon, Sun, Monitor } from "lucide-solid"
import { useTheme } from "@/components/theme-provider"
import { track } from "@/lib/analytics"

export function ModeToggle() {
  const { theme, setTheme } = useTheme()

  const handleClick = (newTheme: "light" | "dark" | "system") => {
    console.log("[ModeToggle] clicked:", newTheme)
    track("settings", { action: "update", context: "theme" })
    setTheme(newTheme)
    console.log(
      "[ModeToggle] setTheme called, localStorage now:",
      localStorage.getItem("ditto-ui-theme")
    )
    console.log(
      "[ModeToggle] html classes:",
      document.documentElement.className
    )
  }

  return (
    <div class="flex items-center gap-1 rounded-lg border border-border p-1 bg-card">
      <button
        type="button"
        onClick={() => handleClick("light")}
        class={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${
          theme() === "light"
            ? "bg-primary text-primary-foreground"
            : "text-muted-foreground hover:text-foreground hover:bg-muted"
        }`}
        aria-pressed={theme() === "light"}
      >
        <Sun class="h-3.5 w-3.5" />
        Light
      </button>
      <button
        type="button"
        onClick={() => handleClick("dark")}
        class={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${
          theme() === "dark"
            ? "bg-primary text-primary-foreground"
            : "text-muted-foreground hover:text-foreground hover:bg-muted"
        }`}
        aria-pressed={theme() === "dark"}
      >
        <Moon class="h-3.5 w-3.5" />
        Dark
      </button>
      <button
        type="button"
        onClick={() => handleClick("system")}
        class={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${
          theme() === "system"
            ? "bg-primary text-primary-foreground"
            : "text-muted-foreground hover:text-foreground hover:bg-muted"
        }`}
        aria-pressed={theme() === "system"}
      >
        <Monitor class="h-3.5 w-3.5" />
        System
      </button>
    </div>
  )
}
