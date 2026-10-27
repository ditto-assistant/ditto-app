import { For, omit } from "solid-js"
import { Dynamic } from "@solidjs/web"
import { DittoGlyph, type DittoIconProps, DittoLogo } from "@/components/brand"
import {
  V2_HUGEICON_SOURCE,
  v2HugeiconPrimitives,
  type V2HugeiconSemanticName,
} from "@/components/v2/v2Hugeicons"
import {
  isV2ProvidedIconName,
  V2_PROVIDED_ICON_SOURCE,
  V2ProvidedGlyph,
} from "@/components/v2/V2ProvidedIcons"
import type { JSX } from "@solidjs/web"

export type V2IconName =
  | "account-settings"
  | "agents-settings"
  | "archived-settings"
  | "audio"
  | "back"
  | "bell"
  | "bot"
  | "bookmark"
  | "bolt"
  | "calendar"
  | "camera"
  | "card-stack-check"
  | "chat"
  | "chat-plus"
  | "chats"
  | "check"
  | "close"
  | "clock"
  | "collapse"
  | "code-mode"
  | "companies-settings"
  | "connections-settings"
  | "customize"
  | "danger-zone-settings"
  | "developer-settings"
  | "dev-settings"
  | "copy"
  | "doc"
  | "doc-plus"
  | "docs-folder"
  | "ditto-code-settings"
  | "down"
  | "edit"
  | "expand"
  | "external"
  | "eye"
  | "export-backup-settings"
  | "flag"
  | "file-doc"
  | "file-audio"
  | "file-code"
  | "file-css"
  | "file-csv"
  | "file-filter"
  | "file-html"
  | "file-image"
  | "file-md"
  | "file-pdf"
  | "file-ppt"
  | "file-rar"
  | "file-spreadsheet"
  | "file-text"
  | "file-unknown"
  | "file-video"
  | "file-xls"
  | "file-xml"
  | "file-zip"
  | "folder"
  | "friends-sort-ascending"
  | "friends-sort-descending"
  | "flask"
  | "forward"
  | "graph"
  | "grid"
  | "hash"
  | "home"
  | "image"
  | "import-settings"
  | "info"
  | "interface-settings"
  | "keyboard"
  | "knowledge-graph"
  | "link"
  | "live-mode"
  | "lock"
  | "memory-dropdown"
  | "memory-dropdown-graph"
  | "memory-dropdown-nested"
  | "memory-folder"
  | "memory-settings"
  | "mcp-settings"
  | "mic"
  | "minus"
  | "models"
  | "more"
  | "paperclip"
  | "pause"
  | "people"
  | "phone"
  | "pin"
  | "play"
  | "plug"
  | "plus"
  | "projects-folder"
  | "search"
  | "send"
  | "share"
  | "sidebar"
  | "sidebar-create"
  | "subject"
  | "sliders"
  | "reset"
  | "stop"
  | "thumb-down"
  | "thumb-up"
  | "tag"
  | "temporary-chat"
  | "trash"
  | "up"
  | "usage-settings"
  | "user"
  | "video"
  | "voice-settings"
  | "volume"
  | "workflow"

export interface V2IconProps extends DittoIconProps {
  name: V2IconName
}

function V2UtilityIcon(
  props: JSX.SvgSVGAttributes<SVGSVGElement> & { name: V2IconName }
): JSX.Element {
  const local = props
  const rest = omit(props, "name")
  const providedIcon = isV2ProvidedIconName(local.name) ? local.name : undefined
  const hugeicon = providedIcon
    ? undefined
    : (local.name as V2HugeiconSemanticName)

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linecap="round"
      stroke-linejoin="round"
      {...rest}
      data-v2-utility-icon={local.name}
      data-v2-icon-source={providedIcon ? "provided" : "hugeicons"}
      data-hugeicon-icon={hugeicon ? V2_HUGEICON_SOURCE[hugeicon] : undefined}
      data-v2-provided-icon={
        providedIcon ? V2_PROVIDED_ICON_SOURCE[providedIcon] : undefined
      }
    >
      {providedIcon ? (
        <V2ProvidedGlyph name={providedIcon} />
      ) : (
        // Rendered as real elements rather than an `innerHTML` string. The
        // icon data is a bundled constant, so the string form was never
        // actually reachable by untrusted input — but building DOM from
        // markup is a sink CodeQL flags, and letting Solid create the nodes
        // removes the pattern instead of arguing with it.
        <g>
          <For each={v2HugeiconPrimitives(hugeicon!)}>
            {(primitive) => (
              <Dynamic
                component={primitive.element}
                {...primitive.attributes}
              />
            )}
          </For>
        </g>
      )}
    </svg>
  )
}

export function V2Icon(props: V2IconProps): JSX.Element {
  const local = props
  const rest = omit(props, "name", "class", "label", "size")
  const size = local.size ?? 20
  const commonProps = {
    ...rest,
    "data-v2-icon": local.name,
    width: size,
    height: size,
    role: local.label ? "img" : undefined,
    "aria-label": local.label || undefined,
    "aria-hidden": local.label ? undefined : "true",
  } as const
  return (
    <V2UtilityIcon
      {...commonProps}
      class={`v2-icon ${local.class ?? ""}`}
      name={local.name}
    />
  )
}

export function V2Glyph(props: {
  class?: string
  face?: boolean
  size?: number
  thinking?: boolean
  label?: string
}): JSX.Element {
  return (
    <DittoGlyph
      class={`v2-glyph ${props.class ?? ""}`}
      face={props.face}
      size={props.size}
      thinking={props.thinking}
      wink={!props.thinking}
      label={props.label ?? ""}
    />
  )
}

/** Sculptural D from the kit app icon. The circular counter stays transparent. */
export function V2AppMark(props: {
  class?: string
  label?: string
  size?: number
}): JSX.Element {
  return (
    <svg
      class={`v2-app-mark ${props.class ?? ""}`}
      width={props.size ?? 36}
      height={props.size ?? 36}
      viewBox="0 0 1024 1024"
      role={props.label ? "img" : undefined}
      aria-label={props.label || undefined}
      aria-hidden={props.label ? undefined : "true"}
      data-v2-app-mark="sculptural-d"
    >
      <circle
        cx="512"
        cy="512"
        r="512"
        fill="var(--ditto-paper, var(--v2-ink))"
      />
      <g transform="translate(203.24865460092354 184.32) scale(7.502535928286919) translate(-11.861496430176308 -6.8)">
        <path
          data-original-d="true"
          fill="var(--ditto-paper-ink, var(--v2-canvas))"
          fill-rule="evenodd"
          d="M 12 26 C 10 10 30 4 50 8 C 80 14 96 30 94 54 C 92 78 70 96 46 94 C 24 92 14 80 14 62 Z M 78 52 A 22 22 0 1 0 34 52 A 22 22 0 1 0 78 52 Z"
        />
      </g>
    </svg>
  )
}

export function V2Wordmark(props: {
  class?: string
  label?: string
}): JSX.Element {
  return (
    <DittoLogo
      class={`v2-wordmark ${props.class ?? ""}`}
      wink
      label={props.label ?? ""}
    />
  )
}
