import type { IconSvgObject } from "@hugeicons/core-free-icons/types"
import ArrowDown01Icon from "@hugeicons/core-free-icons/ArrowDown01Icon"
import ArrowRight01Icon from "@hugeicons/core-free-icons/ArrowRight01Icon"
import ArrowUp01Icon from "@hugeicons/core-free-icons/ArrowUp01Icon"
import Attachment01Icon from "@hugeicons/core-free-icons/Attachment01Icon"
import Bookmark02Icon from "@hugeicons/core-free-icons/Bookmark02Icon"
import Brain02Icon from "@hugeicons/core-free-icons/Brain02Icon"
import BubbleChatIcon from "@hugeicons/core-free-icons/BubbleChatIcon"
import Calendar03Icon from "@hugeicons/core-free-icons/Calendar03Icon"
import Call02Icon from "@hugeicons/core-free-icons/Call02Icon"
import Camera01Icon from "@hugeicons/core-free-icons/Camera01Icon"
import Cancel01Icon from "@hugeicons/core-free-icons/Cancel01Icon"
import Clock01Icon from "@hugeicons/core-free-icons/Clock01Icon"
import Copy01Icon from "@hugeicons/core-free-icons/Copy01Icon"
import DashboardSquare01Icon from "@hugeicons/core-free-icons/DashboardSquare01Icon"
import Delete02Icon from "@hugeicons/core-free-icons/Delete02Icon"
import Edit02Icon from "@hugeicons/core-free-icons/Edit02Icon"
import FileAddIcon from "@hugeicons/core-free-icons/FileAddIcon"
import Flag01Icon from "@hugeicons/core-free-icons/Flag01Icon"
import FlashIcon from "@hugeicons/core-free-icons/FlashIcon"
import FlaskConicalIcon from "@hugeicons/core-free-icons/FlaskConicalIcon"
import Folder01Icon from "@hugeicons/core-free-icons/Folder01Icon"
import HashIcon from "@hugeicons/core-free-icons/HashIcon"
import Home01Icon from "@hugeicons/core-free-icons/Home01Icon"
import Image02Icon from "@hugeicons/core-free-icons/Image02Icon"
import InformationCircleIcon from "@hugeicons/core-free-icons/InformationCircleIcon"
import Link02Icon from "@hugeicons/core-free-icons/Link02Icon"
import LockIcon from "@hugeicons/core-free-icons/LockIcon"
import Mic01Icon from "@hugeicons/core-free-icons/Mic01Icon"
import MinusSignIcon from "@hugeicons/core-free-icons/MinusSignIcon"
import MoreHorizontalIcon from "@hugeicons/core-free-icons/MoreHorizontalIcon"
import Notification03Icon from "@hugeicons/core-free-icons/Notification03Icon"
import PauseIcon from "@hugeicons/core-free-icons/PauseIcon"
import Pin02Icon from "@hugeicons/core-free-icons/Pin02Icon"
import PlayIcon from "@hugeicons/core-free-icons/PlayIcon"
import Plug01Icon from "@hugeicons/core-free-icons/Plug01Icon"
import PlusSignIcon from "@hugeicons/core-free-icons/PlusSignIcon"
import RefreshIcon from "@hugeicons/core-free-icons/RefreshIcon"
import Settings02Icon from "@hugeicons/core-free-icons/Settings02Icon"
import Share03Icon from "@hugeicons/core-free-icons/Share03Icon"
import SidebarLeftIcon from "@hugeicons/core-free-icons/SidebarLeftIcon"
import StopIcon from "@hugeicons/core-free-icons/StopIcon"
import Tag01Icon from "@hugeicons/core-free-icons/Tag01Icon"
import ThumbsDownIcon from "@hugeicons/core-free-icons/ThumbsDownIcon"
import ThumbsUpIcon from "@hugeicons/core-free-icons/ThumbsUpIcon"
import Tick02Icon from "@hugeicons/core-free-icons/Tick02Icon"
import User02Icon from "@hugeicons/core-free-icons/User02Icon"
import Video01Icon from "@hugeicons/core-free-icons/Video01Icon"
import ViewIcon from "@hugeicons/core-free-icons/ViewIcon"
import VolumeHighIcon from "@hugeicons/core-free-icons/VolumeHighIcon"
import type { V2IconName } from "@/components/v2/V2Brand"

/**
 * Official Hugeicons free Stroke Rounded glyphs. V2 keeps semantic names stable
 * while this module owns their mapping to the external icon family.
 */
const hugeiconDataByName = {
  ArrowDown01Icon,
  ArrowRight01Icon,
  ArrowUp01Icon,
  Attachment01Icon,
  Bookmark02Icon,
  Brain02Icon,
  BubbleChatIcon,
  Calendar03Icon,
  Call02Icon,
  Camera01Icon,
  Cancel01Icon,
  Clock01Icon,
  Copy01Icon,
  DashboardSquare01Icon,
  Delete02Icon,
  Edit02Icon,
  FileAddIcon,
  Flag01Icon,
  FlashIcon,
  FlaskConicalIcon,
  Folder01Icon,
  HashIcon,
  Home01Icon,
  Image02Icon,
  InformationCircleIcon,
  Link02Icon,
  LockIcon,
  Mic01Icon,
  MinusSignIcon,
  MoreHorizontalIcon,
  Notification03Icon,
  PauseIcon,
  Pin02Icon,
  PlayIcon,
  Plug01Icon,
  PlusSignIcon,
  RefreshIcon,
  Settings02Icon,
  Share03Icon,
  SidebarLeftIcon,
  StopIcon,
  Tag01Icon,
  ThumbsDownIcon,
  ThumbsUpIcon,
  Tick02Icon,
  User02Icon,
  Video01Icon,
  ViewIcon,
  VolumeHighIcon,
} as const satisfies Record<string, IconSvgObject>

export type V2HugeiconName = keyof typeof hugeiconDataByName
export type V2HugeiconSemanticName = Exclude<
  V2IconName,
  | "account-settings"
  | "agents-settings"
  | "archived-settings"
  | "back"
  | "card-stack-check"
  | "chat-plus"
  | "chats"
  | "code-mode"
  | "companies-settings"
  | "connections-settings"
  | "danger-zone-settings"
  | "developer-settings"
  | "dev-settings"
  | "ditto-code-settings"
  | "doc"
  | "docs-folder"
  | "export-backup-settings"
  | "file-filter"
  | "file-doc"
  | "file-html"
  | "file-md"
  | "graph"
  | "import-settings"
  | "interface-settings"
  | "keyboard"
  | "knowledge-graph"
  | "live-mode"
  | "memory-dropdown"
  | "memory-dropdown-graph"
  | "memory-dropdown-nested"
  | "memory-folder"
  | "memory-settings"
  | "mcp-settings"
  | "models"
  | "people"
  | "projects-folder"
  | "search"
  | "send"
  | "sidebar-create"
  | "subject"
  | "usage-settings"
  | "voice-settings"
  | "workflow"
>

export const V2_HUGEICON_SOURCE = {
  audio: "VolumeHighIcon",
  bell: "Notification03Icon",
  bot: "Brain02Icon",
  bookmark: "Bookmark02Icon",
  bolt: "FlashIcon",
  calendar: "Calendar03Icon",
  camera: "Camera01Icon",
  chat: "BubbleChatIcon",
  check: "Tick02Icon",
  close: "Cancel01Icon",
  clock: "Clock01Icon",
  copy: "Copy01Icon",
  "doc-plus": "FileAddIcon",
  down: "ArrowDown01Icon",
  edit: "Edit02Icon",
  eye: "ViewIcon",
  flag: "Flag01Icon",
  folder: "Folder01Icon",
  flask: "FlaskConicalIcon",
  forward: "ArrowRight01Icon",
  grid: "DashboardSquare01Icon",
  hash: "HashIcon",
  home: "Home01Icon",
  image: "Image02Icon",
  info: "InformationCircleIcon",
  link: "Link02Icon",
  lock: "LockIcon",
  mic: "Mic01Icon",
  minus: "MinusSignIcon",
  more: "MoreHorizontalIcon",
  paperclip: "Attachment01Icon",
  pause: "PauseIcon",
  phone: "Call02Icon",
  pin: "Pin02Icon",
  play: "PlayIcon",
  plug: "Plug01Icon",
  plus: "PlusSignIcon",
  reset: "RefreshIcon",
  share: "Share03Icon",
  sidebar: "SidebarLeftIcon",
  sliders: "Settings02Icon",
  stop: "StopIcon",
  "thumb-down": "ThumbsDownIcon",
  "thumb-up": "ThumbsUpIcon",
  tag: "Tag01Icon",
  trash: "Delete02Icon",
  up: "ArrowUp01Icon",
  user: "User02Icon",
  video: "Video01Icon",
  volume: "VolumeHighIcon",
} satisfies Record<V2HugeiconSemanticName, V2HugeiconName>

const svgAttributeName = (name: string): string =>
  name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)

const escapeSvgAttribute = (value: string | number): string =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")

const iconMarkup = (icon: IconSvgObject): string =>
  icon
    .map(([element, attributes]) => {
      const serialized = Object.entries(attributes)
        .filter(([name]) => name !== "key")
        .map(
          ([name, value]) =>
            `${svgAttributeName(name)}="${escapeSvgAttribute(value)}"`
        )
        .join(" ")
      return `<${element} ${serialized} />`
    })
    .join("")

const hugeiconMarkupByName = Object.fromEntries(
  Object.entries(hugeiconDataByName).map(([name, icon]) => [
    name,
    iconMarkup(icon),
  ])
) as Record<V2HugeiconName, string>

export function v2HugeiconMarkup(name: V2HugeiconSemanticName): string {
  return hugeiconMarkupByName[V2_HUGEICON_SOURCE[name]]
}
