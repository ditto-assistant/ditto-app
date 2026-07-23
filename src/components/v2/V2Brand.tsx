import type { Component, JSX } from "solid-js"
import {
  DittoGlyph,
  type DittoIconProps,
  DittoLogo,
  IconBack,
  IconBell,
  IconBolt,
  IconBookmark,
  IconCalendar,
  IconCamera,
  IconChat,
  IconCheck,
  IconDoc,
  IconDocPlus,
  IconFolder,
  IconForward,
  IconGraph,
  IconHome,
  IconImage,
  IconLock,
  IconMic,
  IconMore,
  IconPeople,
  IconPlus,
  IconSearch,
  IconSend,
  IconSliders,
  IconUser,
} from "@/components/brand"

export type V2IconName =
  | "back"
  | "bell"
  | "bookmark"
  | "bolt"
  | "calendar"
  | "camera"
  | "chat"
  | "check"
  | "doc"
  | "doc-plus"
  | "folder"
  | "forward"
  | "graph"
  | "home"
  | "image"
  | "lock"
  | "mic"
  | "more"
  | "people"
  | "plus"
  | "search"
  | "send"
  | "sliders"
  | "user"

const iconComponents: Record<V2IconName, Component<DittoIconProps>> = {
  back: IconBack,
  bell: IconBell,
  bookmark: IconBookmark,
  bolt: IconBolt,
  calendar: IconCalendar,
  camera: IconCamera,
  chat: IconChat,
  check: IconCheck,
  doc: IconDoc,
  "doc-plus": IconDocPlus,
  folder: IconFolder,
  forward: IconForward,
  graph: IconGraph,
  home: IconHome,
  image: IconImage,
  lock: IconLock,
  mic: IconMic,
  more: IconMore,
  people: IconPeople,
  plus: IconPlus,
  search: IconSearch,
  send: IconSend,
  sliders: IconSliders,
  user: IconUser,
}

export function V2Icon(props: {
  name: V2IconName
  class?: string
  label?: string
  size?: number
}): JSX.Element {
  const Icon = iconComponents[props.name]
  return (
    <Icon
      class={`v2-icon ${props.class ?? ""}`}
      data-v2-icon={props.name}
      label={props.label}
      size={props.size}
    />
  )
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
