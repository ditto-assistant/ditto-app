import { type JSX, splitProps } from "solid-js"
import { DittoGlyph, type DittoIconProps, DittoLogo } from "@/components/brand"
import {
  type KitchenNavigationIcon,
  V2KitchenMicIcon,
  V2KitchenNavigationIcon,
  V2KitchenPlusIcon,
} from "@/components/v2/V2KitchenIcons"

export type V2IconName =
  | "audio"
  | "back"
  | "bell"
  | "bot"
  | "bookmark"
  | "bolt"
  | "calendar"
  | "camera"
  | "chat"
  | "check"
  | "close"
  | "clock"
  | "copy"
  | "doc"
  | "doc-plus"
  | "down"
  | "edit"
  | "eye"
  | "flag"
  | "folder"
  | "flask"
  | "forward"
  | "graph"
  | "grid"
  | "hash"
  | "home"
  | "image"
  | "info"
  | "link"
  | "lock"
  | "mic"
  | "minus"
  | "more"
  | "paperclip"
  | "pause"
  | "people"
  | "phone"
  | "pin"
  | "play"
  | "plug"
  | "plus"
  | "search"
  | "send"
  | "share"
  | "sidebar"
  | "sliders"
  | "reset"
  | "stop"
  | "thumb-down"
  | "thumb-up"
  | "tag"
  | "trash"
  | "up"
  | "user"
  | "video"
  | "volume"

const kitchenNavigationIcons: Partial<
  Record<V2IconName, KitchenNavigationIcon>
> = {
  chat: "chats",
  doc: "files",
  people: "friends",
  search: "search",
}

export interface V2IconProps extends DittoIconProps {
  name: V2IconName
}

function V2UtilityIcon(
  props: JSX.SvgSVGAttributes<SVGSVGElement> & { name: V2IconName }
): JSX.Element {
  const [local, rest] = splitProps(props, ["name"])

  const body = (): JSX.Element => {
    switch (local.name) {
      case "back":
        return <path d="m14.5 5-7 7 7 7" />
      case "forward":
        return <path d="m9.5 5 7 7-7 7" />
      case "up":
        return <path d="m5 14.5 7-7 7 7" />
      case "down":
        return <path d="m5 9.5 7 7 7-7" />
      case "send":
        return (
          <>
            <path d="M12 19V5" />
            <path d="m6.5 10.5 5.5-5.5 5.5 5.5" />
          </>
        )
      case "sidebar":
        return (
          <>
            <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
            <path d="M9.5 4.5v15M5.8 8h1.4M5.8 12h1.4M5.8 16h1.4" />
          </>
        )
      case "audio":
        return (
          <>
            <path d="M5 9v6M9.5 6.5v11M14.5 4.5v15M19 8v8" />
          </>
        )
      case "bell":
        return (
          <>
            <path d="M6.5 10.5a5.5 5.5 0 0 1 11 0c0 4 1.5 5.2 2.2 6H4.3c.7-.8 2.2-2 2.2-6Z" />
            <path d="M9.7 19a2.5 2.5 0 0 0 4.6 0" />
          </>
        )
      case "bookmark":
        return <path d="M7 4.5h10v15l-5-3.2L7 19.5Z" />
      case "bot":
        return (
          <>
            <rect x="4.5" y="7" width="15" height="11" rx="4" />
            <path d="M12 7V4.5M8.5 12h.01M15.5 12h.01M9 15h6" />
          </>
        )
      case "bolt":
        return <path d="m13.5 2.8-7 10h5l-1 8.4 7-10h-5Z" />
      case "calendar":
        return (
          <>
            <rect x="3.5" y="5.5" width="17" height="15" rx="3" />
            <path d="M7.5 3.5v4M16.5 3.5v4M3.5 10h17" />
          </>
        )
      case "camera":
        return (
          <>
            <path d="M8 6.5 9.5 4h5L16 6.5h2.5a2 2 0 0 1 2 2v8.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V8.5a2 2 0 0 1 2-2Z" />
            <circle cx="12" cy="12.7" r="3.4" />
          </>
        )
      case "check":
        return <path d="m5 12.5 4.2 4.2L19 7" />
      case "close":
        return <path d="M6 6l12 12M18 6 6 18" />
      case "clock":
        return (
          <>
            <circle cx="12" cy="12" r="8.5" />
            <path d="M12 7.5V12l3.2 2" />
          </>
        )
      case "copy":
        return (
          <>
            <rect x="8" y="8" width="11" height="11" rx="2" />
            <path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" />
          </>
        )
      case "doc-plus":
        return (
          <>
            <path d="M6 3.5h8l4 4V20.5H6Z" />
            <path d="M14 3.5v4h4M12 11v6M9 14h6" />
          </>
        )
      case "edit":
        return (
          <>
            <path d="m4.5 19.5.8-4 10.8-10.8a2 2 0 0 1 2.8 2.8L8.1 18.3Z" />
            <path d="m14.5 6.3 3.2 3.2" />
          </>
        )
      case "eye":
        return (
          <>
            <path d="M2.8 12s3.2-5.5 9.2-5.5 9.2 5.5 9.2 5.5-3.2 5.5-9.2 5.5S2.8 12 2.8 12Z" />
            <circle cx="12" cy="12" r="2.5" />
          </>
        )
      case "flag":
        return (
          <>
            <path d="M5 21V4" />
            <path d="M5 5h10l-1.5 3L15 11H5" />
          </>
        )
      case "folder":
        return <path d="M3 6.5h7l2 2h9v10H3Z" />
      case "flask":
        return (
          <>
            <path d="M9 3h6M10 3v6l-5 8.2A2.5 2.5 0 0 0 7.1 21h9.8a2.5 2.5 0 0 0 2.1-3.8L14 9V3" />
            <path d="M7.5 15h9" />
          </>
        )
      case "graph":
        return (
          <>
            <circle cx="5" cy="12" r="2.2" />
            <circle cx="17.5" cy="6" r="2.2" />
            <circle cx="18" cy="18" r="2.2" />
            <path d="m7 11 8.4-4M7 13l8.8 4" />
          </>
        )
      case "grid":
        return (
          <>
            <rect x="4" y="4" width="6" height="6" rx="1" />
            <rect x="14" y="4" width="6" height="6" rx="1" />
            <rect x="4" y="14" width="6" height="6" rx="1" />
            <rect x="14" y="14" width="6" height="6" rx="1" />
          </>
        )
      case "hash":
        return <path d="M9 3 7 21M17 3l-2 18M4 9h17M3 15h17" />
      case "home":
        return (
          <>
            <path d="m3.5 11 8.5-7 8.5 7" />
            <path d="M5.5 9.5V20h13V9.5M9.5 20v-6h5v6" />
          </>
        )
      case "image":
        return (
          <>
            <rect x="3.5" y="4.5" width="17" height="15" rx="3" />
            <circle cx="9" cy="9.5" r="1.5" />
            <path d="m5.5 17 4.2-4.2 3.2 3.1 2.5-2.5 3.1 3.1" />
          </>
        )
      case "info":
        return (
          <>
            <circle cx="12" cy="12" r="9" />
            <path d="M12 10v6M12 7h.01" />
          </>
        )
      case "link":
        return (
          <>
            <path d="m10 13.5 4-4" />
            <path d="M8 16.5 6.5 18A3.2 3.2 0 0 1 2 13.5L6 9.5A3.2 3.2 0 0 1 10.5 9" />
            <path d="m16 7.5 1.5-1.5A3.2 3.2 0 0 1 22 10.5l-4 4a3.2 3.2 0 0 1-4.5.5" />
          </>
        )
      case "lock":
        return (
          <>
            <rect x="5" y="10" width="14" height="11" rx="3" />
            <path d="M8.5 10V7.5a3.5 3.5 0 0 1 7 0V10M12 14v3" />
          </>
        )
      case "minus":
        return <path d="M5 12h14" />
      case "more":
        return (
          <>
            <circle cx="5" cy="12" r="1" fill="currentColor" stroke="none" />
            <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
            <circle cx="19" cy="12" r="1" fill="currentColor" stroke="none" />
          </>
        )
      case "paperclip":
        return (
          <path d="m9 12.5 5.5-5.5a3 3 0 0 1 4.2 4.2l-7.5 7.5a5 5 0 0 1-7.1-7.1l7-7" />
        )
      case "pause":
        return (
          <>
            <path d="M8 5v14M16 5v14" />
          </>
        )
      case "phone":
        return (
          <path d="M7.2 3.8 10 8.5l-2.2 2.2a14.4 14.4 0 0 0 5.5 5.5l2.2-2.2 4.7 2.8-.8 3.1c-.2.8-1 1.3-1.8 1.2C9.8 20.2 3.8 14.2 2.9 6.4c-.1-.8.4-1.6 1.2-1.8Z" />
        )
      case "pin":
        return (
          <>
            <path d="m8 3 8 8-2 2 3 4-1 1-4-3-2 2-8-8Z" />
            <path d="m9 15-5 5" />
          </>
        )
      case "play":
        return <path d="m8 5 11 7-11 7Z" />
      case "plug":
        return (
          <>
            <path d="M8 3v5M16 3v5M6 8h12v2a6 6 0 0 1-12 0ZM12 16v5" />
          </>
        )
      case "reset":
        return (
          <>
            <path d="M4.5 9A8 8 0 1 1 5 16" />
            <path d="M4.5 4.5V9H9" />
          </>
        )
      case "share":
        return (
          <>
            <circle cx="18" cy="5" r="2.5" />
            <circle cx="6" cy="12" r="2.5" />
            <circle cx="18" cy="19" r="2.5" />
            <path d="m8.2 10.8 7.6-4.6M8.2 13.2l7.6 4.6" />
          </>
        )
      case "sidebar":
        return (
          <>
            <rect x="3" y="4" width="18" height="16" rx="3" />
            <path d="M8.5 4v16" />
          </>
        )
      case "sliders":
        return (
          <>
            <path d="M4 6h8M16 6h4M4 12h3M11 12h9M4 18h10M18 18h2" />
            <rect x="12" y="4" width="4" height="4" rx="1" />
            <rect x="7" y="10" width="4" height="4" rx="1" />
            <rect x="14" y="16" width="4" height="4" rx="1" />
          </>
        )
      case "stop":
        return <rect x="6" y="6" width="12" height="12" rx="2" />
      case "thumb-up":
      case "thumb-down":
        return (
          <g
            transform={
              local.name === "thumb-down" ? "rotate(180 12 12)" : undefined
            }
          >
            <path d="M8.5 10 12 3.5c.9 0 1.7.7 1.7 1.7V9H19a2 2 0 0 1 2 2l-1.1 7a2.5 2.5 0 0 1-2.5 2H8.5ZM4 10h4.5v10H4Z" />
          </g>
        )
      case "tag":
        return (
          <>
            <path d="M3.5 12V4.5H11L20 13.5 13.5 20Z" />
            <circle cx="8" cy="8" r="1.2" />
          </>
        )
      case "trash":
        return (
          <>
            <path d="M4 7h16M9 3.5h6L16 7M7 7l1 14h8l1-14M10 11v6M14 11v6" />
          </>
        )
      case "user":
        return (
          <>
            <circle cx="12" cy="8" r="4" />
            <path d="M4.5 21a7.5 7.5 0 0 1 15 0" />
          </>
        )
      case "video":
        return (
          <>
            <rect x="3" y="6" width="13" height="12" rx="3" />
            <path d="m16 10 5-3v10l-5-3" />
          </>
        )
      case "volume":
        return (
          <>
            <path d="M4 10h4l5-4v12l-5-4H4Z" />
            <path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11" />
          </>
        )
      default:
        return <circle cx="12" cy="12" r="8" />
    }
  }

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.75"
      stroke-linecap="round"
      stroke-linejoin="round"
      {...rest}
      data-v2-utility-icon={local.name}
    >
      {body()}
    </svg>
  )
}

export function V2Icon(props: V2IconProps): JSX.Element {
  const [local, rest] = splitProps(props, ["name", "class", "label", "size"])
  const className = `v2-icon ${local.class ?? ""}`
  const size = local.size ?? 20
  const commonProps = {
    ...rest,
    class: className,
    "data-v2-icon": local.name,
    width: size,
    height: size,
    role: local.label ? "img" : undefined,
    "aria-label": local.label || undefined,
    "aria-hidden": local.label ? undefined : true,
  } as const
  const kitchenNavigationIcon = kitchenNavigationIcons[local.name]

  if (kitchenNavigationIcon) {
    return (
      <V2KitchenNavigationIcon {...commonProps} name={kitchenNavigationIcon} />
    )
  }

  if (local.name === "plus") return <V2KitchenPlusIcon {...commonProps} />
  if (local.name === "mic") return <V2KitchenMicIcon {...commonProps} />

  return <V2UtilityIcon {...commonProps} name={local.name} />
}

export function V2Glyph(props: {
  class?: string
  thinking?: boolean
  label?: string
}): JSX.Element {
  return (
    <DittoGlyph
      class={`v2-glyph ${props.class ?? ""}`}
      thinking={props.thinking}
      wink={!props.thinking}
      label={props.label ?? ""}
    />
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
