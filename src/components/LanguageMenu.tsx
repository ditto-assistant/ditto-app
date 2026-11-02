import { Check, Languages } from "lucide-solid"
import { For, Show } from "solid-js"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { localeEndonym, msg, useAppLocale, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"

type LanguageMenuProps = {
  /** Extra classes for the trigger button. */
  class?: string
  /** Show the active language's name next to the globe icon. */
  showLabel?: boolean
  /** Kobalte popper placement, e.g. "top-end" for a bottom-anchored trigger. */
  placement?: "bottom-start" | "bottom-end" | "top-start" | "top-end"
  /** Where this instance lives, for analytics. */
  context: string
}

/**
 * App-wide display language switcher, available from the app chrome so users
 * can fix a wrong language without first navigating a UI they can't read —
 * including on the login screen, where Settings is unreachable.
 *
 * Locale codes come from the translation manifest and each option is labeled
 * with its own endonym, so the list stays readable in any active locale.
 */
export function LanguageMenu(props: LanguageMenuProps) {
  const t = useT()
  const { locale, setLocale, availableLocales } = useAppLocale()

  const selectLocale = (code: string) => {
    if (code === locale()) return
    track("language", {
      action: "change",
      locale: code,
      context: props.context,
    })
    setLocale(code)
  }

  return (
    <DropdownMenu placement={props.placement}>
      <DropdownMenuTrigger
        class={cn(
          "flex h-10 shrink-0 items-center justify-center gap-2 rounded-md text-muted-foreground transition-colors",
          "hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          props.showLabel ? "px-3 text-sm font-medium" : "w-10",
          props.class
        )}
        aria-label={t(msg("Change language"))}
        title={t(msg("Change language"))}
      >
        <Languages class="h-4 w-4 shrink-0" />
        <Show when={props.showLabel}>
          <span class="min-w-0 truncate">{localeEndonym(locale())}</span>
        </Show>
      </DropdownMenuTrigger>
      <DropdownMenuContent class="w-52">
        <For each={availableLocales()}>
          {(code) => (
            <DropdownMenuItem
              onSelect={() => selectLocale(code)}
              class="flex cursor-pointer items-center justify-between gap-2"
              aria-current={code === locale() ? "true" : undefined}
            >
              <span class="min-w-0 truncate" lang={code}>
                {localeEndonym(code)}
              </span>
              <Check
                class={cn(
                  "h-4 w-4 shrink-0 text-primary",
                  code === locale() ? "opacity-100" : "opacity-0"
                )}
              />
            </DropdownMenuItem>
          )}
        </For>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export default LanguageMenu
