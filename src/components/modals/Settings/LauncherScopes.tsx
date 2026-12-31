import { X } from "lucide-solid"
import { createSignal, For, Show } from "solid-js"
import type { LauncherPreferences } from "../../../../desktop/launcher/model"
import {
  acceleratorLabel,
  acceleratorOf,
  isAccelerator,
  SCOPE_COLORS,
  type ScopeColor,
  type ScopePatch,
  type ShownScope,
} from "../../../../desktop/launcher/scopes"
import {
  SettingsGroup,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { Button } from "@/components/ui/button"
import { ThemedSelect } from "@/components/ui/themed-select"
import { msg, useT } from "@/i18n"

const NONE = ""

/** Records the next keys pressed as a shortcut. */
function ShortcutButton(props: {
  name: string
  value: string | null
  disabled: boolean
  /** Whose shortcut these keys already are, if anyone's. */
  ownerOf: (shortcut: string) => string | undefined
  onChange: (shortcut: string | null) => void
}) {
  const t = useT()
  const [recording, setRecording] = createSignal(false)
  const [problem, setProblem] = createSignal("")
  const stop = () => {
    setRecording(false)
    setProblem("")
  }
  const press = (event: KeyboardEvent) => {
    if (!recording()) return
    if (event.key === "Tab") return stop()
    event.preventDefault()
    event.stopPropagation()
    if (event.key === "Escape") return stop()
    const shortcut = acceleratorOf(event)
    // Only modifiers so far.
    if (!shortcut) return
    if (!isAccelerator(shortcut)) {
      setProblem(t(msg("Add ⌥ or ⌃ to those keys.")))
      return
    }
    const owner = props.ownerOf(shortcut)
    if (owner) {
      setProblem(t(msg("{{name}} already uses that."), { name: owner }))
      return
    }
    stop()
    props.onChange(shortcut)
  }
  return (
    <div class="flex flex-col items-end gap-1">
      <div class="flex items-center gap-1">
        <Button
          variant="outline"
          class="min-w-28"
          disabled={props.disabled}
          aria-label={t(msg("Shortcut for {{name}}"), { name: props.name })}
          onClick={() => setRecording(true)}
          onKeyDown={press}
          onBlur={stop}
        >
          {recording()
            ? t(msg("Press keys…"))
            : props.value
              ? acceleratorLabel(props.value)
              : t(msg("Add shortcut"))}
        </Button>
        <Show when={props.value}>
          <Button
            variant="ghost"
            size="icon"
            disabled={props.disabled}
            aria-label={t(msg("Remove the shortcut for {{name}}"), {
              name: props.name,
            })}
            onClick={() => props.onChange(null)}
          >
            <X class="size-4" />
          </Button>
        </Show>
      </div>
      <span role="status" class="text-sm text-muted-foreground">
        {problem()}
      </span>
    </div>
  )
}

/** A shortcut and a color for each place the launcher can look. */
export function LauncherScopes(props: {
  now: LauncherPreferences
  saving: boolean
  onChange: (scope: ScopePatch) => void
}) {
  const t = useT()
  // Someone can be in dozens of Spaces, so those are added one by one.
  const [added, setAdded] = createSignal<string[]>([])
  const scopes = () => props.now.scopes ?? []
  const isListed = (scope: ShownScope) =>
    scope.kind !== "space" || !!scope.shortcut || added().includes(scope.id)
  const unlisted = () => scopes().filter((scope) => !isListed(scope))
  const colors = (): { value: ScopeColor; label: string }[] => {
    const names: Record<ScopeColor, string> = {
      teal: t(msg("Teal")),
      violet: t(msg("Violet")),
      amber: t(msg("Amber")),
      pink: t(msg("Pink")),
      green: t(msg("Green")),
      blue: t(msg("Blue")),
      orange: t(msg("Orange")),
    }
    return SCOPE_COLORS.map((value) => ({ value, label: names[value] }))
  }
  const ownerOf = (id: string) => (shortcut: string) =>
    shortcut === props.now.shortcut
      ? t(msg("Open the launcher"))
      : scopes().find((other) => other.id !== id && other.shortcut === shortcut)
          ?.name
  return (
    <Show when={scopes().length > 0}>
      <SettingsGroup title={t(msg("Open in one place"))}>
        <For
          each={scopes().filter(isListed)}
          keyed={(scope: ShownScope) => scope.id}
        >
          {(scope) => (
            <SettingsRow
              title={scope().name}
              description={
                scope().shortcut && !scope().shortcutActive
                  ? t(msg("Another app is using this shortcut."))
                  : scope().kind === "org"
                    ? t(msg("Every space in this organization"))
                    : scope().kind === "account"
                      ? t(msg("Every space in this account"))
                      : t(msg("Only this space"))
              }
              action={
                <div class="flex flex-wrap items-start justify-end gap-2">
                  <ThemedSelect
                    class="w-28"
                    aria-label={t(msg("Color for {{name}}"), {
                      name: scope().name,
                    })}
                    disabled={props.saving}
                    value={scope().color}
                    options={colors()}
                    onChange={(color) =>
                      props.onChange({ id: scope().id, color })
                    }
                  />
                  <ShortcutButton
                    name={scope().name}
                    value={scope().shortcut}
                    disabled={props.saving}
                    ownerOf={ownerOf(scope().id)}
                    onChange={(shortcut) =>
                      props.onChange({ id: scope().id, shortcut })
                    }
                  />
                </div>
              }
            />
          )}
        </For>
        <Show when={unlisted().length > 0}>
          <SettingsRow
            title={t(msg("Add a space"))}
            action={
              <ThemedSelect
                class="w-56"
                aria-label={t(msg("Add a space"))}
                placeholder={t(msg("Choose"))}
                value={NONE as string}
                options={unlisted().map(({ id, name }) => ({
                  value: id,
                  label: name,
                }))}
                onChange={(id) => setAdded((before) => [...before, id])}
              />
            }
          />
        </Show>
      </SettingsGroup>
    </Show>
  )
}
