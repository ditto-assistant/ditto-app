import { Keyboard, Moon, Palette, Sun, Type } from "lucide-solid"
import { Component, For, JSX } from "solid-js"
import { EnterKeyBehavior } from "@/api/getUser"
import { useTheme } from "@/components/theme-provider"
import { Card, CardContent } from "@/components/ui/card"
import { useEnterKeyBehavior } from "@/hooks/useEnterKeyBehavior"
import { useFontSize } from "@/hooks/useFontSize"
import { cn } from "@/lib/utils"

type FontSize = "small" | "medium" | "large"
type Theme = "light" | "dark" | "system"

interface Choice<T extends string> {
  value: T
  label: string
  description?: string
  icon?: Component<{ class?: string }>
}

function SettingsSection(props: {
  title: string
  description: string
  icon: Component<{ class?: string }>
  children: JSX.Element
}) {
  const Icon = props.icon
  return (
    <div class="border-b px-5 py-5 last:border-b-0">
      <div class="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(320px,0.75fr)] lg:items-start">
        <div class="flex gap-3">
          <span class="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
            <Icon class="h-4 w-4" />
          </span>
          <div>
            <h3 class="text-sm font-semibold text-foreground">{props.title}</h3>
            <p class="mt-1 max-w-prose text-sm text-muted-foreground">
              {props.description}
            </p>
          </div>
        </div>
        {props.children}
      </div>
    </div>
  )
}

function SegmentedChoices<T extends string>(props: {
  value: T
  choices: Choice<T>[]
  onChange: (value: T) => void
  disabled?: boolean
  ariaLabel: string
}) {
  return (
    <div
      class="grid gap-1 rounded-lg border bg-background/60 p-1 sm:grid-cols-[repeat(var(--choice-count),minmax(0,1fr))]"
      style={{ "--choice-count": String(props.choices.length) }}
      role="radiogroup"
      aria-label={props.ariaLabel}
    >
      <For each={props.choices}>
        {(choice) => {
          const Icon = choice.icon
          const isSelected = () => props.value === choice.value
          return (
            <button
              type="button"
              role="radio"
              aria-checked={isSelected()}
              disabled={props.disabled}
              class={cn(
                "flex min-h-10 items-center justify-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
                isSelected()
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              )}
              onClick={() => props.onChange(choice.value)}
              title={choice.description}
            >
              {Icon && <Icon class="h-4 w-4" />}
              <span>{choice.label}</span>
            </button>
          )
        }}
      </For>
    </div>
  )
}

const themeChoices: Choice<Theme>[] = [
  { value: "system", label: "System", icon: Palette },
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
]

const fontSizeChoices: Choice<FontSize>[] = [
  { value: "small", label: "Small" },
  { value: "medium", label: "Medium" },
  { value: "large", label: "Large" },
]

const enterKeyChoices: Choice<EnterKeyBehavior>[] = [
  {
    value: "send",
    label: "Enter sends",
    description: "Use Shift+Enter for a new line.",
  },
  {
    value: "newline",
    label: "Enter starts a line",
    description: "Use the send button or keyboard shortcut to submit.",
  },
]

const PreferencesTabContent: Component = () => {
  const theme = useTheme()
  const fontSize = useFontSize()
  const enterKey = useEnterKeyBehavior()

  return (
    <div class="mx-auto flex w-full max-w-5xl flex-col gap-4 p-4 md:p-6">
      <Card class="overflow-hidden rounded-lg border bg-card/80 py-0 shadow-sm">
        <CardContent class="px-0">
          <SettingsSection
            title="Appearance"
            description="Choose whether Ditto follows your system or uses a fixed theme."
            icon={Palette}
          >
            <SegmentedChoices
              value={theme.theme()}
              choices={themeChoices}
              onChange={theme.setTheme}
              ariaLabel="Theme"
            />
          </SettingsSection>

          <SettingsSection
            title="Chat font size"
            description="Adjust conversation text without changing the rest of the app."
            icon={Type}
          >
            <SegmentedChoices
              value={fontSize.fontSize()}
              choices={fontSizeChoices}
              onChange={fontSize.setFontSize}
              ariaLabel="Chat font size"
            />
          </SettingsSection>

          <SettingsSection
            title="Enter key behavior"
            description="Pick the composer behavior that matches your keyboard habits."
            icon={Keyboard}
          >
            <SegmentedChoices
              value={enterKey.enterKeyBehavior()}
              choices={enterKeyChoices}
              onChange={enterKey.setEnterKeyBehavior}
              disabled={enterKey.isPending}
              ariaLabel="Enter key behavior"
            />
          </SettingsSection>
        </CardContent>
      </Card>
    </div>
  )
}

export default PreferencesTabContent
