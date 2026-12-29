import { type Component, For, Show, useContext } from "solid-js"
import type { JSX } from "@solidjs/web"
import { AlertTriangle } from "@/components/shell/AppIcons"
import { DrawerDialogContext } from "@/components/ui/dialog"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { msg, T, useT } from "@/i18n"

/** In readGraphIds, stands for whatever central Space the install has. */
export const CENTRAL_SPACE = "central"

/** Whether channels read the central Space and no other. */
export function readsOnlyCentral(readGraphIds: readonly string[]): boolean {
  return (
    readGraphIds.length > 0 && readGraphIds.every((id) => id === CENTRAL_SPACE)
  )
}

/** The Spaces a read list names, with the central Space as itself. */
export function namedReadSpaces(
  readGraphIds: readonly string[],
  centralKgId: string
): string[] {
  const ids = readGraphIds.map((id) =>
    id === CENTRAL_SPACE ? centralKgId : id
  )
  return [...new Set(ids.filter(Boolean))]
}

/**
 * Check or uncheck one Space of a read list. An empty list reads every shared
 * Space, so a list that follows the central Space falls back to it instead.
 */
export function toggleReadSpace(
  readGraphIds: readonly string[],
  centralKgId: string,
  kgId: string,
  checked: boolean
): string[] {
  if (checked) return [...new Set([...readGraphIds, kgId])]
  const next = readGraphIds.filter(
    (id) => id !== kgId && !(id === CENTRAL_SPACE && kgId === centralKgId)
  )
  return next.length === 0 && readGraphIds.includes(CENTRAL_SPACE)
    ? [CENTRAL_SPACE]
    : next
}

export type SpaceOption = { kgID: string; label: string }

/** Chooses the install's central Space. */
export const CentralSpacePicker: Component<{
  installId: string
  value: string
  spaces: SpaceOption[]
  disabled: boolean
  onChange: (kgId: string) => void
}> = (props) => {
  const t = useT()
  return (
    <div class="space-y-1.5">
      <label for={`slack-graph-${props.installId}`} class="text-xs font-medium">
        <T>Central Space</T>
      </label>
      <select
        id={`slack-graph-${props.installId}`}
        value={props.value}
        onChange={(e) => props.onChange(e.currentTarget.value)}
        disabled={props.disabled}
        class="min-h-11 w-full rounded-md border border-border bg-transparent px-2 py-1.5 text-xs text-foreground disabled:opacity-50"
      >
        <option value="">{t(msg("Select a workspace…"))}</option>
        {/* Keep the current value visible even if it isn't in the writable
            list (e.g. a company graph not returned here) so opening settings
            never silently drops the target. */}
        <Show
          when={
            props.value && !props.spaces.some((s) => s.kgID === props.value)
          }
        >
          <option value={props.value}>{props.value}</option>
        </Show>
        <For each={props.spaces}>
          {(space) => <option value={space.kgID}>{space.label}</option>}
        </For>
      </select>
    </div>
  )
}

/**
 * What the Slack bot answers from in channels: the central Space, or every
 * shared Space the asking person has access to. Reading more is confirmed first.
 */
export const SlackReadScope: Component<{
  installId: string
  readGraphIds: string[]
  centralKgId: string
  spaces: SpaceOption[]
  /** False until the Spaces are known, so an empty list is not taken as none. */
  spacesLoaded: boolean
  disabled: boolean
  onReadChange: (readGraphIds: string[]) => void
  onCentralChange: (kgId: string) => void
  /** Limits the wide choice to some Spaces. */
  children?: JSX.Element
}> = (props) => {
  const t = useT()
  const { showConfirmationDialog } = useConfirmationDialog()
  // The confirmation lives outside this drawer and would open behind it.
  const drawer = useContext(DrawerDialogContext)
  const centralOnly = () => readsOnlyCentral(props.readGraphIds)
  const name = () => `slack-reads-${props.installId}`

  const widen = (event: MouseEvent) => {
    if (!centralOnly()) return
    // The choice changes once it is confirmed, not on the click.
    event.preventDefault()
    showConfirmationDialog({
      title: t(msg("Answer from other shared Spaces too?")),
      content: t(
        msg(
          "In channels, Ditto also answers from other shared Spaces the asking person has access to. Everyone in the channel can read what it quotes."
        )
      ),
      confirmLabel: t(msg("Use other Spaces too")),
      cancelLabel: t(msg("Cancel")),
      onConfirm: () => props.onReadChange([]),
      drawerPriority: drawer?.active() ?? false,
    })
  }

  return (
    <fieldset class="space-y-2" disabled={props.disabled}>
      <legend class="text-sm font-medium">
        <T>What Ditto reads in channels</T>
      </legend>
      <label class="flex min-h-11 cursor-pointer items-start gap-2 text-xs">
        <input
          type="radio"
          name={name()}
          class="mt-0.5 h-4 w-4 shrink-0"
          checked={centralOnly()}
          onChange={() => props.onReadChange([CENTRAL_SPACE])}
        />
        <span class="space-y-0.5">
          <span class="block font-medium">
            <T>Only the central Space</T>
          </span>
          <span class="block text-muted-foreground">
            <T>
              In channels, Ditto answers only from your team's central Space.
            </T>
          </span>
        </span>
      </label>
      <Show when={centralOnly()}>
        <div class="space-y-1.5 pl-6">
          <CentralSpacePicker
            installId={props.installId}
            value={props.centralKgId}
            spaces={props.spaces}
            disabled={props.disabled}
            onChange={props.onCentralChange}
          />
          <Show when={!props.centralKgId}>
            <p class="flex items-start gap-1.5 text-xs text-muted-foreground">
              <AlertTriangle class="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <Show
                when={!props.spacesLoaded || props.spaces.length > 0}
                fallback={
                  <T>
                    Create a Space your team shares, then choose it here. Until
                    then, Ditto can't use shared Spaces in channels.
                  </T>
                }
              >
                <T>
                  Choose a Space your team shares. Until then, Ditto can't use
                  shared Spaces in channels.
                </T>
              </Show>
            </p>
          </Show>
        </div>
      </Show>
      <label class="flex min-h-11 cursor-pointer items-start gap-2 text-xs">
        <input
          type="radio"
          name={name()}
          class="mt-0.5 h-4 w-4 shrink-0"
          checked={!centralOnly()}
          onClick={widen}
        />
        <span class="space-y-0.5">
          <span class="block font-medium">
            <T>Other shared Spaces too</T>
          </span>
          <span class="block text-muted-foreground">
            <T>
              In channels, Ditto also answers from other shared Spaces the
              asking person has access to. Everyone in the channel can read what
              it quotes.
            </T>
          </span>
        </span>
      </label>
      <Show when={!centralOnly()}>
        <div class="pl-6">{props.children}</div>
      </Show>
    </fieldset>
  )
}
