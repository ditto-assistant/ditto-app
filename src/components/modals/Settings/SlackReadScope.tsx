import { type Component, For, Show, useContext } from "solid-js"
import type { JSX } from "@solidjs/web"
import { AlertTriangle } from "@/components/shell/AppIcons"
import { DrawerDialogContext } from "@/components/ui/dialog"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { msg, T, useT } from "@/i18n"

/** In readGraphIds, stands for whatever central Space the install has. */
export const CENTRAL_SPACE = "central"

/**
 * Whether channels read the central Space and no other. A list can also name
 * that Space by its id.
 */
export function readsOnlyCentral(
  readGraphIds: readonly string[],
  centralKgId: string
): boolean {
  return (
    readGraphIds.length > 0 &&
    readGraphIds.every(
      (id) => id === CENTRAL_SPACE || (!!id && id === centralKgId)
    )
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

/**
 * Asks before channels read every shared Space, then runs onConfirm. The
 * question lives outside the settings drawer and would open behind it.
 */
export function useConfirmWideReads(): (onConfirm: () => void) => void {
  const t = useT()
  const { showConfirmationDialog } = useConfirmationDialog()
  const drawer = useContext(DrawerDialogContext)
  return (onConfirm) =>
    showConfirmationDialog({
      title: t(msg("Answer from other shared Spaces too?")),
      content: t(
        msg(
          "In channels, Ditto also answers from other shared Spaces the asking person has access to. Everyone in the channel can read what it quotes."
        )
      ),
      confirmLabel: t(msg("Use other Spaces too")),
      cancelLabel: t(msg("Cancel")),
      onConfirm,
      drawerPriority: drawer?.active() ?? false,
    })
}

export type SpaceOption = { kgID: string; label: string }

/** Chooses the install's central Space. */
export const CentralSpacePicker: Component<{
  installId: string
  value: string
  spaces: SpaceOption[]
  /** Names a chosen Space that is not among the ones to choose from. */
  valueLabel?: string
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
        {/* A chosen Space can be replaced, not taken away. */}
        <option value="" selected={!props.value} disabled={!!props.value}>
          {t(msg("Select a workspace…"))}
        </option>
        {/* Keep the current value visible even if it isn't in the writable
            list (e.g. a company graph not returned here) so opening settings
            never silently drops the target. */}
        <Show
          when={
            props.value && !props.spaces.some((s) => s.kgID === props.value)
          }
        >
          <option value={props.value} selected>
            {props.valueLabel || props.value}
          </option>
        </Show>
        {/* Selected on the option: the select's own value is not applied again
            when the list loads after it. */}
        <For each={props.spaces} keyed={(space) => space.kgID}>
          {(space) => (
            <option
              value={space().kgID}
              selected={space().kgID === props.value}
            >
              {space().label}
            </option>
          )}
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
  /** The choice shown: the central Space alone, or other Spaces too. */
  centralOnly: boolean
  centralKgId: string
  spaces: SpaceOption[]
  centralLabel?: string
  /** The chosen central Space is archived, deleted or no longer shared. */
  centralUnavailable: boolean
  /** False until the Spaces are known, so an empty list is not taken as none. */
  spacesLoaded: boolean
  disabled: boolean
  onReadChange: (readGraphIds: string[]) => void
  onCentralChange: (kgId: string) => void
  /** Limits the wide choice to some Spaces. */
  children?: JSX.Element
}> = (props) => {
  const t = useT()
  const confirmWideReads = useConfirmWideReads()
  const name = () => `slack-reads-${props.installId}`
  let centralRadio: HTMLInputElement | undefined

  // Pointer, arrow keys and assistive tools all arrive as a change. The choice
  // shown stays the saved one until the person confirms.
  const widen = (event: Event & { currentTarget: HTMLInputElement }) => {
    if (!props.centralOnly) return
    event.currentTarget.checked = false
    if (centralRadio) centralRadio.checked = true
    confirmWideReads(() => props.onReadChange([]))
  }

  return (
    <fieldset class="min-w-0 space-y-2" disabled={props.disabled}>
      <legend class="text-sm font-medium">
        <T>What Ditto reads in channels</T>
      </legend>
      <label class="flex min-h-11 cursor-pointer items-start gap-2 text-xs">
        <input
          type="radio"
          name={name()}
          class="mt-0.5 h-4 w-4 shrink-0"
          checked={props.centralOnly}
          ref={(el) => (centralRadio = el)}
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
      <Show when={props.centralOnly}>
        <div class="space-y-1.5 pl-6">
          <CentralSpacePicker
            installId={props.installId}
            value={props.centralKgId}
            spaces={props.spaces}
            valueLabel={
              props.centralUnavailable
                ? t(msg("Unavailable Space"))
                : props.centralLabel
            }
            disabled={props.disabled}
            onChange={props.onCentralChange}
          />
          <Show when={props.centralUnavailable}>
            <p
              class="flex items-start gap-1.5 text-xs text-destructive"
              role="alert"
            >
              <AlertTriangle class="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <T>
                The central Space isn't available anymore, so Ditto can't use it
                in channels. Choose another Space.
              </T>
            </p>
          </Show>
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
          checked={!props.centralOnly}
          onChange={widen}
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
      <Show when={!props.centralOnly}>
        <div class="pl-6">{props.children}</div>
      </Show>
    </fieldset>
  )
}
