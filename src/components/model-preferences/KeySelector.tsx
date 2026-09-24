import { KeyRound } from "lucide-solid"
import { createMemo, For, Show } from "solid-js"
import type { KeyMode } from "@/api/modelPolicy"
import { Switch } from "@/components/ui/switch"
import {
  Popover,
  PopoverContent,
  PopoverPortal,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  useKeyStorageProviders,
  useUserKeyStorage,
} from "@/hooks/useKeyStorage"
import { msg, T, useT } from "@/i18n"
import { cn } from "@/lib/utils"

export function KeySelector(props: {
  value: { keyMode: KeyMode; keyProviders: string[] }
  onChange: (value: { keyMode: KeyMode; keyProviders: string[] }) => void
  disabled?: boolean
  class?: string
}) {
  const t = useT()
  const providers = useKeyStorageProviders()
  const keys = useUserKeyStorage()
  const rows = createMemo(() => {
    if (providers.isPending || keys.isPending) return []
    const configured = new Map(
      (keys.data?.keys ?? [])
        .filter((key) => key.configured && key.enabled)
        .map((key) => [key.provider, key])
    )
    return (providers.data?.providers ?? [])
      .filter(
        (provider) => provider.category === "llm" && configured.has(provider.id)
      )
      .sort((a, b) => a.displayName.localeCompare(b.displayName))
  })
  const enabled = (id: string) =>
    props.value.keyMode === "all" || props.value.keyProviders.includes(id)
  const setAll = (checked: boolean) =>
    props.onChange(
      checked
        ? { keyMode: "all", keyProviders: [] }
        : { keyMode: "custom", keyProviders: rows().map((row) => row.id) }
    )
  const toggle = (id: string, checked: boolean) => {
    const current =
      props.value.keyMode === "all"
        ? rows().map((row) => row.id)
        : props.value.keyProviders
    props.onChange({
      keyMode: "custom",
      keyProviders: checked
        ? Array.from(new Set([...current, id]))
        : current.filter((provider) => provider !== id),
    })
  }
  const count = () =>
    props.value.keyMode === "all"
      ? rows().length
      : props.value.keyProviders.filter((id) =>
          rows().some((row) => row.id === id)
        ).length

  return (
    <Popover placement="bottom-end">
      <PopoverTrigger
        class={cn(
          "inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-medium",
          props.value.keyMode === "custom" && "border-primary/50",
          props.class
        )}
        aria-label={t(msg("API keys"))}
        disabled={props.disabled}
      >
        <KeyRound class="size-3.5" aria-hidden="true" />
        {props.value.keyMode === "all"
          ? t(msg("All keys"))
          : t(msg("{{count}} keys"), { count: count() })}
      </PopoverTrigger>
      <PopoverPortal>
        <PopoverContent class="z-[70] w-72 max-w-[calc(100vw-1.5rem)] p-2">
          <p class="px-2 pb-2 text-xs text-muted-foreground">
            <T>Choose which of your saved keys this agent may use.</T>
          </p>
          <label class="flex min-h-10 items-center justify-between rounded-lg px-2 hover:bg-accent">
            <span class="text-sm font-medium">
              <T>All keys</T>
            </span>
            <Switch
              checked={props.value.keyMode === "all"}
              onChange={setAll}
              disabled={props.disabled}
              aria-label={t(msg("Use all configured keys"))}
            />
          </label>
          <Show
            when={rows().length > 0}
            fallback={
              <p class="px-2 py-3 text-xs text-muted-foreground">
                <T>No saved model keys yet.</T>
              </p>
            }
          >
            <div class="my-1 border-t" />
            <For each={rows()}>
              {(provider) => (
                <label class="flex min-h-10 items-center justify-between gap-2 rounded-lg px-2 hover:bg-accent">
                  <span class="truncate text-sm">{provider.displayName}</span>
                  <Switch
                    checked={enabled(provider.id)}
                    onChange={(checked) => toggle(provider.id, checked)}
                    disabled={props.disabled}
                    aria-label={t(msg("Use {{name}} key"), {
                      name: provider.displayName,
                    })}
                  />
                </label>
              )}
            </For>
          </Show>
        </PopoverContent>
      </PopoverPortal>
    </Popover>
  )
}
