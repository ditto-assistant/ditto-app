// Generated from the actual application asset inventory. Catalog only.
import { type Component, Errored, For, lazy, Loading, Show } from "solid-js"
import { Dynamic } from "@solidjs/web"
import { isProvidedIconName } from "@/components/shell/ProvidedIcons"
import type { IconSvgObject } from "@hugeicons/core-free-icons/types"
import {
  AlertCircle as L0,
  AlertTriangle as L1,
  ArrowLeftRight as L10,
  Home as L100,
  Image as L101,
  Inbox as L102,
  Info as L103,
  Italic as L104,
  Keyboard as L105,
  KeyRound as L106,
  Landmark as L107,
  Languages as L108,
  Laptop as L109,
  ArrowRight as L11,
  Layers as L110,
  LayoutGrid as L111,
  Lightbulb as L112,
  Link as L113,
  Link2 as L114,
  List as L115,
  ListChecks as L116,
  ListFilter as L117,
  ListOrdered as L118,
  Loader as L119,
  ArrowRightLeft as L12,
  Loader2 as L120,
  Lock as L121,
  LockKeyhole as L122,
  LogOut as L123,
  Mail as L124,
  MailCheck as L125,
  Maximize2 as L126,
  Megaphone as L127,
  MessageCircle as L128,
  MessageCircleQuestion as L129,
  ArrowUp as L13,
  MessageSquare as L130,
  MessageSquareDashed as L131,
  MessageSquareReply as L132,
  MessageSquareText as L133,
  MessageSquareWarning as L134,
  MessagesSquare as L135,
  Mic as L136,
  MicOff as L137,
  Microchip as L138,
  Minimize2 as L139,
  ArrowUpRight as L14,
  Minus as L140,
  Monitor as L141,
  Moon as L142,
  MoreHorizontal as L143,
  MousePointerClick as L144,
  Music as L145,
  Network as L146,
  NotebookPen as L147,
  Orbit as L148,
  Package as L149,
  AtSign as L15,
  Palette as L150,
  PanelRightClose as L151,
  PanelRightOpen as L152,
  PanelsTopLeft as L153,
  Paperclip as L154,
  Pause as L155,
  Pencil as L156,
  PencilLine as L157,
  PenLine as L158,
  Phone as L159,
  AudioLines as L16,
  PlaneTakeoff as L160,
  Play as L161,
  Plus as L162,
  Quote as L163,
  Radio as L164,
  Receipt as L165,
  Redo2 as L166,
  RefreshCw as L167,
  RemoveFormatting as L168,
  Rocket as L169,
  AudioWaveform as L17,
  RotateCcw as L170,
  RotateCw as L171,
  Search as L172,
  SearchX as L173,
  Send as L174,
  SendHorizonal as L175,
  Server as L176,
  Settings2 as L177,
  Shapes as L178,
  Share2 as L179,
  Award as L18,
  ShieldAlert as L180,
  ShieldCheck as L181,
  ShieldX as L182,
  ShoppingCart as L183,
  Slack as L184,
  SlidersHorizontal as L185,
  Sparkles as L186,
  SplitSquareHorizontal as L187,
  Square as L188,
  SquarePen as L189,
  BadgeDollarSign as L19,
  Star as L190,
  StopCircle as L191,
  Store as L192,
  Strikethrough as L193,
  Sun as L194,
  Table2 as L195,
  Tags as L196,
  Target as L197,
  Terminal as L198,
  TerminalSquare as L199,
  AlignCenter as L2,
  Ban as L20,
  Timer as L200,
  Trash as L201,
  Trash2 as L202,
  TrendingUp as L203,
  Type as L204,
  Underline as L205,
  Undo2 as L206,
  Unplug as L207,
  UploadCloud as L208,
  User as L209,
  BarChart3 as L21,
  UserCheck as L210,
  UserPlus as L211,
  UserRound as L212,
  Users as L213,
  UsersRound as L214,
  Video as L215,
  Volume2 as L216,
  Wand2 as L217,
  WifiOff as L218,
  Workflow as L219,
  Bell as L22,
  Wrench as L220,
  X as L221,
  XCircle as L222,
  Zap as L223,
  ZoomIn as L224,
  ZoomOut as L225,
  Bold as L23,
  Bolt as L24,
  BookmarkCheck as L25,
  BookOpen as L26,
  Bot as L27,
  Braces as L28,
  Brain as L29,
  AlignJustify as L3,
  BrainCircuit as L30,
  Briefcase as L31,
  BriefcaseBusiness as L32,
  Building2 as L33,
  CalendarClock as L34,
  CalendarDays as L35,
  CalendarRange as L36,
  Camera as L37,
  CameraOff as L38,
  ChartNoAxesColumnIncreasing as L39,
  AlignLeft as L4,
  Check as L40,
  CheckCheck as L41,
  CheckCircle as L42,
  CheckCircle2 as L43,
  ChevronDown as L44,
  ChevronLeft as L45,
  ChevronRight as L46,
  ChevronsUpDown as L47,
  Circle as L48,
  CircleDashed as L49,
  AlignRight as L5,
  CircleDot as L50,
  CircleSlash as L51,
  Clipboard as L52,
  ClipboardCopy as L53,
  ClipboardPaste as L54,
  Clock as L55,
  Clock3 as L56,
  Cloud as L57,
  Code2 as L58,
  Coffee as L59,
  Archive as L6,
  Coins as L60,
  Columns2 as L61,
  Compass as L62,
  Copy as L63,
  CornerDownLeft as L64,
  CornerDownRight as L65,
  Cpu as L66,
  Crown as L67,
  Database as L68,
  DoorOpen as L69,
  ArrowDown as L7,
  Download as L70,
  ExternalLink as L71,
  Eye as L72,
  EyeOff as L73,
  File as L74,
  FileArchive as L75,
  FileImage as L76,
  FilePlus2 as L77,
  Files as L78,
  FileText as L79,
  ArrowDownAZ as L8,
  FileWarning as L80,
  Folder as L81,
  FolderGit2 as L82,
  FolderInput as L83,
  FolderOpen as L84,
  FolderTree as L85,
  Gauge as L86,
  Gem as L87,
  GitBranch as L88,
  Github as L89,
  ArrowLeft as L9,
  GitMerge as L90,
  Globe as L91,
  GraduationCap as L92,
  Grid2X2 as L93,
  HardDrive as L94,
  Hash as L95,
  Headphones as L96,
  Heart as L97,
  HelpCircle as L98,
  History as L99,
} from "lucide-solid"
import H0 from "@hugeicons/core-free-icons/ArrowDown01Icon"
import H1 from "@hugeicons/core-free-icons/ArrowExpandDiagonal01Icon"
import H2 from "@hugeicons/core-free-icons/ArrowRight01Icon"
import H3 from "@hugeicons/core-free-icons/ArrowShrink02Icon"
import H4 from "@hugeicons/core-free-icons/ArrowUp01Icon"
import H5 from "@hugeicons/core-free-icons/Attachment01Icon"
import H6 from "@hugeicons/core-free-icons/Bookmark02Icon"
import H7 from "@hugeicons/core-free-icons/Brain02Icon"
import H8 from "@hugeicons/core-free-icons/BubbleChatIcon"
import H9 from "@hugeicons/core-free-icons/Calendar03Icon"
import H10 from "@hugeicons/core-free-icons/Call02Icon"
import H11 from "@hugeicons/core-free-icons/Camera01Icon"
import H12 from "@hugeicons/core-free-icons/Cancel01Icon"
import H13 from "@hugeicons/core-free-icons/Clock01Icon"
import H14 from "@hugeicons/core-free-icons/Copy01Icon"
import H15 from "@hugeicons/core-free-icons/CssFile02Icon"
import H16 from "@hugeicons/core-free-icons/Csv02Icon"
import H17 from "@hugeicons/core-free-icons/DashboardSquare01Icon"
import H18 from "@hugeicons/core-free-icons/Delete02Icon"
import H19 from "@hugeicons/core-free-icons/Doc02Icon"
import H20 from "@hugeicons/core-free-icons/Edit02Icon"
import H21 from "@hugeicons/core-free-icons/File01Icon"
import H22 from "@hugeicons/core-free-icons/FileAddIcon"
import H23 from "@hugeicons/core-free-icons/FileAudioIcon"
import H24 from "@hugeicons/core-free-icons/FileCodeIcon"
import H25 from "@hugeicons/core-free-icons/FileImageIcon"
import H26 from "@hugeicons/core-free-icons/FileSpreadsheetIcon"
import H27 from "@hugeicons/core-free-icons/FileUnknownIcon"
import H28 from "@hugeicons/core-free-icons/FileVideoIcon"
import H29 from "@hugeicons/core-free-icons/Flag01Icon"
import H30 from "@hugeicons/core-free-icons/FlashIcon"
import H31 from "@hugeicons/core-free-icons/FlaskConicalIcon"
import H32 from "@hugeicons/core-free-icons/Folder01Icon"
import H33 from "@hugeicons/core-free-icons/HashIcon"
import H34 from "@hugeicons/core-free-icons/Home01Icon"
import H35 from "@hugeicons/core-free-icons/HtmlFile02Icon"
import H36 from "@hugeicons/core-free-icons/Image02Icon"
import H37 from "@hugeicons/core-free-icons/InformationCircleIcon"
import H38 from "@hugeicons/core-free-icons/Link02Icon"
import H39 from "@hugeicons/core-free-icons/LockIcon"
import H40 from "@hugeicons/core-free-icons/Mic01Icon"
import H41 from "@hugeicons/core-free-icons/MinusSignIcon"
import H42 from "@hugeicons/core-free-icons/MoreHorizontalIcon"
import H43 from "@hugeicons/core-free-icons/Notification03Icon"
import H44 from "@hugeicons/core-free-icons/PauseIcon"
import H45 from "@hugeicons/core-free-icons/Pdf02Icon"
import H46 from "@hugeicons/core-free-icons/Pin02Icon"
import H47 from "@hugeicons/core-free-icons/PlayIcon"
import H48 from "@hugeicons/core-free-icons/Plug01Icon"
import H49 from "@hugeicons/core-free-icons/PlusSignIcon"
import H50 from "@hugeicons/core-free-icons/Ppt02Icon"
import H51 from "@hugeicons/core-free-icons/Rar02Icon"
import H52 from "@hugeicons/core-free-icons/RefreshIcon"
import H53 from "@hugeicons/core-free-icons/Settings02Icon"
import H54 from "@hugeicons/core-free-icons/Share03Icon"
import H55 from "@hugeicons/core-free-icons/SidebarLeftIcon"
import H56 from "@hugeicons/core-free-icons/StopIcon"
import H57 from "@hugeicons/core-free-icons/Tag01Icon"
import H58 from "@hugeicons/core-free-icons/ThumbsDownIcon"
import H59 from "@hugeicons/core-free-icons/ThumbsUpIcon"
import H60 from "@hugeicons/core-free-icons/Tick02Icon"
import H61 from "@hugeicons/core-free-icons/User02Icon"
import H62 from "@hugeicons/core-free-icons/Video01Icon"
import H63 from "@hugeicons/core-free-icons/ViewIcon"
import H64 from "@hugeicons/core-free-icons/VolumeHighIcon"
import H65 from "@hugeicons/core-free-icons/Xls02Icon"
import H66 from "@hugeicons/core-free-icons/Xml02Icon"
import H67 from "@hugeicons/core-free-icons/Zip02Icon"
import type { JSX } from "@solidjs/web"

export interface AssetIconProps {
  source: string
  size?: number
  /** A V2 semantic name, provided-glyph name, or connector provider. */
  variant?: string
}
interface RenderProps {
  size?: number
  variant?: string
}
type CatalogIcon = Component<RenderProps>
type ModuleLoader = () => Promise<Record<string, unknown>>

function Hugeicon(props: RenderProps & { nodes: IconSvgObject }): JSX.Element {
  return (
    <svg
      width={props.size ?? 40}
      height={props.size ?? 40}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <For each={props.nodes}>
        {([element, attributes]) => (
          <Dynamic
            component={element}
            {...Object.fromEntries(
              Object.entries(attributes)
                .filter(([name]) => name !== "key")
                .map(([name, value]) => [
                  name.replace(
                    /[A-Z]/g,
                    (letter) => `-${letter.toLowerCase()}`
                  ),
                  String(value),
                ])
            )}
          />
        )}
      </For>
    </svg>
  )
}

function componentProps(
  name: string,
  props: RenderProps
): Record<string, unknown> {
  const size = props.size ?? 40
  switch (name) {
    case "AppIcon":
      return { alt: "App" }
    case "AgentIconBadge":
      return {
        streaming: true,
        compact: true,
        queuedCount: 2,
        children: <span>AI</span>,
      }
    case "FileStarIcon":
      return { filled: props.variant === "filled" }
    case "ResponseActionIcon":
      return { name: props.variant ?? "copy" }
    case "BrandIcon":
      return { size, name: props.variant ?? "chat" }
    case "ProvidedGlyph":
      return { name: props.variant ?? "doc" }
    case "ConnectorLogo":
      return { size, provider: props.variant ?? "slack" }
    case "DittoLogo":
      return { size: size <= 28 ? "sm" : size <= 40 ? "md" : "lg" }
    case "DittoAvatar":
      return { size, name: "Sam Rivera" }
    case "DittoStepDots":
      return { count: 4, active: 1 }
    case "DittoSwipeStamp":
      return {
        side: "right",
        label: "Keep",
        style: { position: "relative", inset: "auto" },
      }
    case "DittoSwitch":
      return { checked: true, onChange: () => {}, label: "Enabled" }
    case "DittoWorkspacePill":
      return {
        value: "work",
        onChange: () => {},
        options: [
          { value: "personal", label: "Life" },
          { value: "work", label: "Work" },
        ],
      }
    case "LiveModeFace":
      return { state: "idle", amplitude: 0 }
    case "BrandWaveBanner":
      return { variant: "banner", animated: false, showReplay: false }
    case "LiveFaceWordmarkMorph":
      return { height: size, animated: false }
    case "DittoWaveWordmark":
      return { height: size, animateIn: false }
    default:
      return { size }
  }
}

function customIcon(
  loader: ModuleLoader,
  exportPath: string,
  name: string
): CatalogIcon {
  return lazy(async () => {
    const module = await loader()
    let exported: unknown = module
    for (const part of exportPath.split(".")) {
      exported = (exported as Record<string, unknown>)[part]
    }
    if (typeof exported !== "function")
      throw new Error(`Catalog icon export unavailable: ${exportPath}`)
    const Icon = exported as Component<Record<string, unknown>>
    return {
      default: (props: RenderProps) => (
        <Show
          when={name === "ProvidedGlyph"}
          fallback={
            <Show
              when={name === "BrandWaveBanner"}
              fallback={
                <Show
                  when={name === "LiveModeFace"}
                  fallback={<Icon {...componentProps(name, props)} />}
                >
                  <div
                    style={{
                      width: `${props.size ?? 40}px`,
                      height: `${props.size ?? 40}px`,
                      overflow: "hidden",
                    }}
                  >
                    <Icon {...componentProps(name, props)} />
                  </div>
                </Show>
              }
            >
              <div
                style={{
                  width: "200px",
                  "max-width": "100%",
                  overflow: "hidden",
                  "border-radius": "8px",
                }}
              >
                <Icon {...componentProps(name, props)} />
              </div>
            </Show>
          }
        >
          <Show
            when={isProvidedIconName(props.variant ?? "doc")}
            fallback={<span class="catalog-asset-error">Unavailable</span>}
          >
            <svg
              viewBox="0 0 24 24"
              width={props.size ?? 40}
              height={props.size ?? 40}
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <Icon {...componentProps(name, props)} />
            </svg>
          </Show>
        </Show>
      ),
    }
  })
}

const module0 = () => import("@/components/LiveModeFace")
const module1 = () => import("@/components/apps/AppIcon")
const module2 = () => import("@/components/apps/GoogleIcons")
const module3 = () => import("@/components/brand/BrandWaveBanner")
const module4 = () => import("@/components/brand/DittoAvatar")
const module5 = () => import("@/components/brand/DittoGestureCoach")
const module6 = () => import("@/components/brand/DittoGlyph")
const module7 = () => import("@/components/brand/DittoLoader")
const module8 = () => import("@/components/brand/DittoLogo")
const module9 = () => import("@/components/brand/DittoStepDots")
const module10 = () => import("@/components/brand/DittoSweepGlyph")
const module11 = () => import("@/components/brand/DittoSwipeStamp")
const module12 = () => import("@/components/brand/DittoSwitch")
const module13 = () => import("@/components/brand/DittoThinking")
const module14 = () => import("@/components/brand/DittoWaveMark")
const module15 = () => import("@/components/brand/DittoWorkspacePill")
const module16 = () => import("@/components/brand/LiveFaceWordmarkMorph")
const module17 = () => import("@/components/brand/icons")
const module18 = () => import("@/components/connectors/ConnectorLogo")
const module19 = () => import("@/components/threads/ThreadItem")
const module20 = () => import("@/components/shell/AppIcons")
const module21 = () => import("@/components/shell/Brand")
const module22 = () => import("@/components/files/FileDirectoryControls")
const module23 = () => import("@/components/shell/ProvidedIcons")
const module24 = () => import("@/components/shell/ResponseActions")
const module25 = () => import("@/lib/brand-icons")
const icons: Record<string, CatalogIcon> = {
  "node_modules/lucide-solid/dist/esm/icons/circle-alert.js": (props) => (
    <L0 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/triangle-alert.js": (props) => (
    <L1 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/text-align-center.js": (props) => (
    <L2 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/text-align-justify.js": (props) => (
    <L3 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/text-align-start.js": (props) => (
    <L4 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/text-align-end.js": (props) => (
    <L5 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/archive.js": (props) => (
    <L6 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/arrow-down.js": (props) => (
    <L7 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/arrow-down-a-z.js": (props) => (
    <L8 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/arrow-left.js": (props) => (
    <L9 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/arrow-left-right.js": (props) => (
    <L10 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/arrow-right.js": (props) => (
    <L11 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/arrow-right-left.js": (props) => (
    <L12 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/arrow-up.js": (props) => (
    <L13 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/arrow-up-right.js": (props) => (
    <L14 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/at-sign.js": (props) => (
    <L15 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/audio-lines.js": (props) => (
    <L16 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/audio-waveform.js": (props) => (
    <L17 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/award.js": (props) => (
    <L18 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/badge-dollar-sign.js": (props) => (
    <L19 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/ban.js": (props) => (
    <L20 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/chart-column.js": (props) => (
    <L21 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/bell.js": (props) => (
    <L22 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/bold.js": (props) => (
    <L23 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/bolt.js": (props) => (
    <L24 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/bookmark-check.js": (props) => (
    <L25 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/book-open.js": (props) => (
    <L26 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/bot.js": (props) => (
    <L27 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/braces.js": (props) => (
    <L28 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/brain.js": (props) => (
    <L29 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/brain-circuit.js": (props) => (
    <L30 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/briefcase.js": (props) => (
    <L31 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/briefcase-business.js": (props) => (
    <L32 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/building-2.js": (props) => (
    <L33 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/calendar-clock.js": (props) => (
    <L34 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/calendar-days.js": (props) => (
    <L35 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/calendar-range.js": (props) => (
    <L36 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/camera.js": (props) => (
    <L37 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/camera-off.js": (props) => (
    <L38 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/chart-no-axes-column-increasing.js":
    (props) => <L39 size={props.size ?? 40} aria-hidden="true" />,
  "node_modules/lucide-solid/dist/esm/icons/check.js": (props) => (
    <L40 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/check-check.js": (props) => (
    <L41 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/circle-check-big.js": (props) => (
    <L42 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/circle-check.js": (props) => (
    <L43 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/chevron-down.js": (props) => (
    <L44 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/chevron-left.js": (props) => (
    <L45 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/chevron-right.js": (props) => (
    <L46 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/chevrons-up-down.js": (props) => (
    <L47 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/circle.js": (props) => (
    <L48 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/circle-dashed.js": (props) => (
    <L49 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/circle-dot.js": (props) => (
    <L50 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/circle-slash.js": (props) => (
    <L51 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/clipboard.js": (props) => (
    <L52 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/clipboard-copy.js": (props) => (
    <L53 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/clipboard-paste.js": (props) => (
    <L54 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/clock.js": (props) => (
    <L55 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/clock-3.js": (props) => (
    <L56 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/cloud.js": (props) => (
    <L57 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/code-xml.js": (props) => (
    <L58 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/coffee.js": (props) => (
    <L59 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/coins.js": (props) => (
    <L60 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/columns-2.js": (props) => (
    <L61 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/compass.js": (props) => (
    <L62 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/copy.js": (props) => (
    <L63 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/corner-down-left.js": (props) => (
    <L64 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/corner-down-right.js": (props) => (
    <L65 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/cpu.js": (props) => (
    <L66 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/crown.js": (props) => (
    <L67 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/database.js": (props) => (
    <L68 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/door-open.js": (props) => (
    <L69 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/download.js": (props) => (
    <L70 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/external-link.js": (props) => (
    <L71 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/eye.js": (props) => (
    <L72 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/eye-off.js": (props) => (
    <L73 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/file.js": (props) => (
    <L74 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/file-archive.js": (props) => (
    <L75 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/file-image.js": (props) => (
    <L76 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/file-plus-corner.js": (props) => (
    <L77 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/files.js": (props) => (
    <L78 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/file-text.js": (props) => (
    <L79 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/file-exclamation-point.js": (
    props
  ) => <L80 size={props.size ?? 40} aria-hidden="true" />,
  "node_modules/lucide-solid/dist/esm/icons/folder.js": (props) => (
    <L81 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/folder-git-2.js": (props) => (
    <L82 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/folder-input.js": (props) => (
    <L83 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/folder-open.js": (props) => (
    <L84 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/folder-tree.js": (props) => (
    <L85 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/gauge.js": (props) => (
    <L86 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/gem.js": (props) => (
    <L87 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/git-branch.js": (props) => (
    <L88 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/github.js": (props) => (
    <L89 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/git-merge.js": (props) => (
    <L90 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/globe.js": (props) => (
    <L91 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/graduation-cap.js": (props) => (
    <L92 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/grid-2x2.js": (props) => (
    <L93 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/hard-drive.js": (props) => (
    <L94 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/hash.js": (props) => (
    <L95 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/headphones.js": (props) => (
    <L96 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/heart.js": (props) => (
    <L97 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/circle-question-mark.js": (
    props
  ) => <L98 size={props.size ?? 40} aria-hidden="true" />,
  "node_modules/lucide-solid/dist/esm/icons/history.js": (props) => (
    <L99 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/house.js": (props) => (
    <L100 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/image.js": (props) => (
    <L101 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/inbox.js": (props) => (
    <L102 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/info.js": (props) => (
    <L103 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/italic.js": (props) => (
    <L104 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/keyboard.js": (props) => (
    <L105 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/key-round.js": (props) => (
    <L106 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/landmark.js": (props) => (
    <L107 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/languages.js": (props) => (
    <L108 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/laptop.js": (props) => (
    <L109 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/layers.js": (props) => (
    <L110 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/layout-grid.js": (props) => (
    <L111 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/lightbulb.js": (props) => (
    <L112 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/link.js": (props) => (
    <L113 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/link-2.js": (props) => (
    <L114 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/list.js": (props) => (
    <L115 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/list-checks.js": (props) => (
    <L116 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/list-filter.js": (props) => (
    <L117 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/list-ordered.js": (props) => (
    <L118 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/loader.js": (props) => (
    <L119 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/loader-circle.js": (props) => (
    <L120 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/lock.js": (props) => (
    <L121 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/lock-keyhole.js": (props) => (
    <L122 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/log-out.js": (props) => (
    <L123 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/mail.js": (props) => (
    <L124 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/mail-check.js": (props) => (
    <L125 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/maximize-2.js": (props) => (
    <L126 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/megaphone.js": (props) => (
    <L127 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/message-circle.js": (props) => (
    <L128 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/message-circle-question-mark.js": (
    props
  ) => <L129 size={props.size ?? 40} aria-hidden="true" />,
  "node_modules/lucide-solid/dist/esm/icons/message-square.js": (props) => (
    <L130 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/message-square-dashed.js": (
    props
  ) => <L131 size={props.size ?? 40} aria-hidden="true" />,
  "node_modules/lucide-solid/dist/esm/icons/message-square-reply.js": (
    props
  ) => <L132 size={props.size ?? 40} aria-hidden="true" />,
  "node_modules/lucide-solid/dist/esm/icons/message-square-text.js": (
    props
  ) => <L133 size={props.size ?? 40} aria-hidden="true" />,
  "node_modules/lucide-solid/dist/esm/icons/message-square-warning.js": (
    props
  ) => <L134 size={props.size ?? 40} aria-hidden="true" />,
  "node_modules/lucide-solid/dist/esm/icons/messages-square.js": (props) => (
    <L135 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/mic.js": (props) => (
    <L136 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/mic-off.js": (props) => (
    <L137 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/microchip.js": (props) => (
    <L138 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/minimize-2.js": (props) => (
    <L139 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/minus.js": (props) => (
    <L140 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/monitor.js": (props) => (
    <L141 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/moon.js": (props) => (
    <L142 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/ellipsis.js": (props) => (
    <L143 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/mouse-pointer-click.js": (
    props
  ) => <L144 size={props.size ?? 40} aria-hidden="true" />,
  "node_modules/lucide-solid/dist/esm/icons/music.js": (props) => (
    <L145 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/network.js": (props) => (
    <L146 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/notebook-pen.js": (props) => (
    <L147 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/orbit.js": (props) => (
    <L148 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/package.js": (props) => (
    <L149 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/palette.js": (props) => (
    <L150 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/panel-right-close.js": (props) => (
    <L151 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/panel-right-open.js": (props) => (
    <L152 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/panels-top-left.js": (props) => (
    <L153 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/paperclip.js": (props) => (
    <L154 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/pause.js": (props) => (
    <L155 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/pencil.js": (props) => (
    <L156 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/pencil-line.js": (props) => (
    <L157 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/pen-line.js": (props) => (
    <L158 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/phone.js": (props) => (
    <L159 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/plane-takeoff.js": (props) => (
    <L160 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/play.js": (props) => (
    <L161 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/plus.js": (props) => (
    <L162 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/quote.js": (props) => (
    <L163 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/radio.js": (props) => (
    <L164 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/receipt.js": (props) => (
    <L165 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/redo-2.js": (props) => (
    <L166 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/refresh-cw.js": (props) => (
    <L167 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/remove-formatting.js": (props) => (
    <L168 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/rocket.js": (props) => (
    <L169 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/rotate-ccw.js": (props) => (
    <L170 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/rotate-cw.js": (props) => (
    <L171 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/search.js": (props) => (
    <L172 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/search-x.js": (props) => (
    <L173 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/send.js": (props) => (
    <L174 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/send-horizontal.js": (props) => (
    <L175 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/server.js": (props) => (
    <L176 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/settings-2.js": (props) => (
    <L177 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/shapes.js": (props) => (
    <L178 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/share-2.js": (props) => (
    <L179 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/shield-alert.js": (props) => (
    <L180 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/shield-check.js": (props) => (
    <L181 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/shield-x.js": (props) => (
    <L182 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/shopping-cart.js": (props) => (
    <L183 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/slack.js": (props) => (
    <L184 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/sliders-horizontal.js": (props) => (
    <L185 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/sparkles.js": (props) => (
    <L186 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/square-split-horizontal.js": (
    props
  ) => <L187 size={props.size ?? 40} aria-hidden="true" />,
  "node_modules/lucide-solid/dist/esm/icons/square.js": (props) => (
    <L188 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/square-pen.js": (props) => (
    <L189 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/star.js": (props) => (
    <L190 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/circle-stop.js": (props) => (
    <L191 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/store.js": (props) => (
    <L192 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/strikethrough.js": (props) => (
    <L193 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/sun.js": (props) => (
    <L194 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/table-2.js": (props) => (
    <L195 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/tags.js": (props) => (
    <L196 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/target.js": (props) => (
    <L197 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/terminal.js": (props) => (
    <L198 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/square-terminal.js": (props) => (
    <L199 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/timer.js": (props) => (
    <L200 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/trash.js": (props) => (
    <L201 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/trash-2.js": (props) => (
    <L202 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/trending-up.js": (props) => (
    <L203 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/type.js": (props) => (
    <L204 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/underline.js": (props) => (
    <L205 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/undo-2.js": (props) => (
    <L206 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/unplug.js": (props) => (
    <L207 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/cloud-upload.js": (props) => (
    <L208 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/user.js": (props) => (
    <L209 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/user-check.js": (props) => (
    <L210 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/user-plus.js": (props) => (
    <L211 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/user-round.js": (props) => (
    <L212 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/users.js": (props) => (
    <L213 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/users-round.js": (props) => (
    <L214 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/video.js": (props) => (
    <L215 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/volume-2.js": (props) => (
    <L216 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/wand-sparkles.js": (props) => (
    <L217 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/wifi-off.js": (props) => (
    <L218 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/workflow.js": (props) => (
    <L219 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/wrench.js": (props) => (
    <L220 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/x.js": (props) => (
    <L221 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/circle-x.js": (props) => (
    <L222 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/zap.js": (props) => (
    <L223 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/zoom-in.js": (props) => (
    <L224 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/lucide-solid/dist/esm/icons/zoom-out.js": (props) => (
    <L225 size={props.size ?? 40} aria-hidden="true" />
  ),
  "node_modules/@hugeicons/core-free-icons/dist/esm/ArrowDown01Icon.js": (
    props
  ) => <Hugeicon nodes={H0} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/ArrowExpandDiagonal01Icon.js":
    (props) => <Hugeicon nodes={H1} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/ArrowRight01Icon.js": (
    props
  ) => <Hugeicon nodes={H2} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/ArrowShrink02Icon.js": (
    props
  ) => <Hugeicon nodes={H3} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/ArrowUp01Icon.js": (
    props
  ) => <Hugeicon nodes={H4} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/Attachment01Icon.js": (
    props
  ) => <Hugeicon nodes={H5} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/Bookmark02Icon.js": (
    props
  ) => <Hugeicon nodes={H6} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/Brain02Icon.js": (
    props
  ) => <Hugeicon nodes={H7} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/BubbleChatIcon.js": (
    props
  ) => <Hugeicon nodes={H8} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/Calendar03Icon.js": (
    props
  ) => <Hugeicon nodes={H9} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/Call02Icon.js": (props) => (
    <Hugeicon nodes={H10} size={props.size} />
  ),
  "node_modules/@hugeicons/core-free-icons/dist/esm/Camera01Icon.js": (
    props
  ) => <Hugeicon nodes={H11} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/Cancel01Icon.js": (
    props
  ) => <Hugeicon nodes={H12} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/Clock01Icon.js": (
    props
  ) => <Hugeicon nodes={H13} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/Copy01Icon.js": (props) => (
    <Hugeicon nodes={H14} size={props.size} />
  ),
  "node_modules/@hugeicons/core-free-icons/dist/esm/CssFile02Icon.js": (
    props
  ) => <Hugeicon nodes={H15} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/Csv02Icon.js": (props) => (
    <Hugeicon nodes={H16} size={props.size} />
  ),
  "node_modules/@hugeicons/core-free-icons/dist/esm/DashboardSquare01Icon.js": (
    props
  ) => <Hugeicon nodes={H17} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/Delete02Icon.js": (
    props
  ) => <Hugeicon nodes={H18} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/Doc02Icon.js": (props) => (
    <Hugeicon nodes={H19} size={props.size} />
  ),
  "node_modules/@hugeicons/core-free-icons/dist/esm/Edit02Icon.js": (props) => (
    <Hugeicon nodes={H20} size={props.size} />
  ),
  "node_modules/@hugeicons/core-free-icons/dist/esm/File01Icon.js": (props) => (
    <Hugeicon nodes={H21} size={props.size} />
  ),
  "node_modules/@hugeicons/core-free-icons/dist/esm/FileAddIcon.js": (
    props
  ) => <Hugeicon nodes={H22} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/FileAudioIcon.js": (
    props
  ) => <Hugeicon nodes={H23} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/FileCodeIcon.js": (
    props
  ) => <Hugeicon nodes={H24} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/FileImageIcon.js": (
    props
  ) => <Hugeicon nodes={H25} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/FileSpreadsheetIcon.js": (
    props
  ) => <Hugeicon nodes={H26} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/FileUnknownIcon.js": (
    props
  ) => <Hugeicon nodes={H27} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/FileVideoIcon.js": (
    props
  ) => <Hugeicon nodes={H28} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/Flag01Icon.js": (props) => (
    <Hugeicon nodes={H29} size={props.size} />
  ),
  "node_modules/@hugeicons/core-free-icons/dist/esm/FlashIcon.js": (props) => (
    <Hugeicon nodes={H30} size={props.size} />
  ),
  "node_modules/@hugeicons/core-free-icons/dist/esm/FlaskConicalIcon.js": (
    props
  ) => <Hugeicon nodes={H31} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/Folder01Icon.js": (
    props
  ) => <Hugeicon nodes={H32} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/HashIcon.js": (props) => (
    <Hugeicon nodes={H33} size={props.size} />
  ),
  "node_modules/@hugeicons/core-free-icons/dist/esm/Home01Icon.js": (props) => (
    <Hugeicon nodes={H34} size={props.size} />
  ),
  "node_modules/@hugeicons/core-free-icons/dist/esm/HtmlFile02Icon.js": (
    props
  ) => <Hugeicon nodes={H35} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/Image02Icon.js": (
    props
  ) => <Hugeicon nodes={H36} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/InformationCircleIcon.js": (
    props
  ) => <Hugeicon nodes={H37} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/Link02Icon.js": (props) => (
    <Hugeicon nodes={H38} size={props.size} />
  ),
  "node_modules/@hugeicons/core-free-icons/dist/esm/LockIcon.js": (props) => (
    <Hugeicon nodes={H39} size={props.size} />
  ),
  "node_modules/@hugeicons/core-free-icons/dist/esm/Mic01Icon.js": (props) => (
    <Hugeicon nodes={H40} size={props.size} />
  ),
  "node_modules/@hugeicons/core-free-icons/dist/esm/MinusSignIcon.js": (
    props
  ) => <Hugeicon nodes={H41} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/MoreHorizontalIcon.js": (
    props
  ) => <Hugeicon nodes={H42} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/Notification03Icon.js": (
    props
  ) => <Hugeicon nodes={H43} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/PauseIcon.js": (props) => (
    <Hugeicon nodes={H44} size={props.size} />
  ),
  "node_modules/@hugeicons/core-free-icons/dist/esm/Pdf02Icon.js": (props) => (
    <Hugeicon nodes={H45} size={props.size} />
  ),
  "node_modules/@hugeicons/core-free-icons/dist/esm/Pin02Icon.js": (props) => (
    <Hugeicon nodes={H46} size={props.size} />
  ),
  "node_modules/@hugeicons/core-free-icons/dist/esm/PlayIcon.js": (props) => (
    <Hugeicon nodes={H47} size={props.size} />
  ),
  "node_modules/@hugeicons/core-free-icons/dist/esm/Plug01Icon.js": (props) => (
    <Hugeicon nodes={H48} size={props.size} />
  ),
  "node_modules/@hugeicons/core-free-icons/dist/esm/PlusSignIcon.js": (
    props
  ) => <Hugeicon nodes={H49} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/Ppt02Icon.js": (props) => (
    <Hugeicon nodes={H50} size={props.size} />
  ),
  "node_modules/@hugeicons/core-free-icons/dist/esm/Rar02Icon.js": (props) => (
    <Hugeicon nodes={H51} size={props.size} />
  ),
  "node_modules/@hugeicons/core-free-icons/dist/esm/RefreshIcon.js": (
    props
  ) => <Hugeicon nodes={H52} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/Settings02Icon.js": (
    props
  ) => <Hugeicon nodes={H53} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/Share03Icon.js": (
    props
  ) => <Hugeicon nodes={H54} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/SidebarLeftIcon.js": (
    props
  ) => <Hugeicon nodes={H55} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/StopIcon.js": (props) => (
    <Hugeicon nodes={H56} size={props.size} />
  ),
  "node_modules/@hugeicons/core-free-icons/dist/esm/Tag01Icon.js": (props) => (
    <Hugeicon nodes={H57} size={props.size} />
  ),
  "node_modules/@hugeicons/core-free-icons/dist/esm/ThumbsDownIcon.js": (
    props
  ) => <Hugeicon nodes={H58} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/ThumbsUpIcon.js": (
    props
  ) => <Hugeicon nodes={H59} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/Tick02Icon.js": (props) => (
    <Hugeicon nodes={H60} size={props.size} />
  ),
  "node_modules/@hugeicons/core-free-icons/dist/esm/User02Icon.js": (props) => (
    <Hugeicon nodes={H61} size={props.size} />
  ),
  "node_modules/@hugeicons/core-free-icons/dist/esm/Video01Icon.js": (
    props
  ) => <Hugeicon nodes={H62} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/ViewIcon.js": (props) => (
    <Hugeicon nodes={H63} size={props.size} />
  ),
  "node_modules/@hugeicons/core-free-icons/dist/esm/VolumeHighIcon.js": (
    props
  ) => <Hugeicon nodes={H64} size={props.size} />,
  "node_modules/@hugeicons/core-free-icons/dist/esm/Xls02Icon.js": (props) => (
    <Hugeicon nodes={H65} size={props.size} />
  ),
  "node_modules/@hugeicons/core-free-icons/dist/esm/Xml02Icon.js": (props) => (
    <Hugeicon nodes={H66} size={props.size} />
  ),
  "node_modules/@hugeicons/core-free-icons/dist/esm/Zip02Icon.js": (props) => (
    <Hugeicon nodes={H67} size={props.size} />
  ),
  "src/components/threads/ThreadItem.tsx#AgentIconBadge": customIcon(
    module19,
    "AgentIconBadge",
    "AgentIconBadge"
  ),
  "src/components/apps/AppIcon.tsx#AppIcon": customIcon(
    module1,
    "default",
    "AppIcon"
  ),
  "src/components/brand/BrandWaveBanner.tsx#BrandWaveBanner": customIcon(
    module3,
    "default",
    "BrandWaveBanner"
  ),
  "src/components/brand/DittoAvatar.tsx#DittoAvatar": customIcon(
    module4,
    "default",
    "DittoAvatar"
  ),
  "src/components/brand/DittoGestureCoach.tsx#DittoGestureCoach": customIcon(
    module5,
    "default",
    "DittoGestureCoach"
  ),
  "src/components/brand/DittoGlyph.tsx#DittoGlyph": customIcon(
    module6,
    "default",
    "DittoGlyph"
  ),
  "src/components/brand/DittoLoader.tsx#DittoLoader": customIcon(
    module7,
    "default",
    "DittoLoader"
  ),
  "src/components/brand/DittoLogo.tsx#DittoLogo": customIcon(
    module8,
    "default",
    "DittoLogo"
  ),
  "src/components/brand/DittoStepDots.tsx#DittoStepDots": customIcon(
    module9,
    "default",
    "DittoStepDots"
  ),
  "src/components/brand/DittoSweepGlyph.tsx#DittoSweepGlyph": customIcon(
    module10,
    "default",
    "DittoSweepGlyph"
  ),
  "src/components/brand/DittoSwipeStamp.tsx#DittoSwipeStamp": customIcon(
    module11,
    "default",
    "DittoSwipeStamp"
  ),
  "src/components/brand/DittoSwitch.tsx#DittoSwitch": customIcon(
    module12,
    "default",
    "DittoSwitch"
  ),
  "src/components/brand/DittoThinking.tsx#DittoThinking": customIcon(
    module13,
    "default",
    "DittoThinking"
  ),
  "src/components/brand/DittoWaveMark.tsx#DittoWaveGlyph": customIcon(
    module14,
    "DittoWaveGlyph",
    "DittoWaveGlyph"
  ),
  "src/components/brand/DittoWaveMark.tsx#DittoWaveWordmark": customIcon(
    module14,
    "DittoWaveWordmark",
    "DittoWaveWordmark"
  ),
  "src/components/brand/DittoWorkspacePill.tsx#DittoWorkspacePill": customIcon(
    module15,
    "default",
    "DittoWorkspacePill"
  ),
  "src/components/brand/icons.tsx#IconAudio": customIcon(
    module17,
    "IconAudio",
    "IconAudio"
  ),
  "src/components/brand/icons.tsx#IconBack": customIcon(
    module17,
    "IconBack",
    "IconBack"
  ),
  "src/components/brand/icons.tsx#IconBell": customIcon(
    module17,
    "IconBell",
    "IconBell"
  ),
  "src/components/brand/icons.tsx#IconBolt": customIcon(
    module17,
    "IconBolt",
    "IconBolt"
  ),
  "src/components/brand/icons.tsx#IconBookmark": customIcon(
    module17,
    "IconBookmark",
    "IconBookmark"
  ),
  "src/components/brand/icons.tsx#IconCalendar": customIcon(
    module17,
    "IconCalendar",
    "IconCalendar"
  ),
  "src/components/brand/icons.tsx#IconCamera": customIcon(
    module17,
    "IconCamera",
    "IconCamera"
  ),
  "src/components/brand/icons.tsx#IconChat": customIcon(
    module17,
    "IconChat",
    "IconChat"
  ),
  "src/components/brand/icons.tsx#IconCheck": customIcon(
    module17,
    "IconCheck",
    "IconCheck"
  ),
  "src/components/brand/icons.tsx#IconClose": customIcon(
    module17,
    "IconClose",
    "IconClose"
  ),
  "src/components/brand/icons.tsx#IconCopy": customIcon(
    module17,
    "IconCopy",
    "IconCopy"
  ),
  "src/components/brand/icons.tsx#IconDoc": customIcon(
    module17,
    "IconDoc",
    "IconDoc"
  ),
  "src/components/brand/icons.tsx#IconDocPlus": customIcon(
    module17,
    "IconDocPlus",
    "IconDocPlus"
  ),
  "src/components/brand/icons.tsx#IconDown": customIcon(
    module17,
    "IconDown",
    "IconDown"
  ),
  "src/components/brand/icons.tsx#IconEdit": customIcon(
    module17,
    "IconEdit",
    "IconEdit"
  ),
  "src/components/brand/icons.tsx#IconEye": customIcon(
    module17,
    "IconEye",
    "IconEye"
  ),
  "src/components/brand/icons.tsx#IconFlag": customIcon(
    module17,
    "IconFlag",
    "IconFlag"
  ),
  "src/components/brand/icons.tsx#IconFlask": customIcon(
    module17,
    "IconFlask",
    "IconFlask"
  ),
  "src/components/brand/icons.tsx#IconFolder": customIcon(
    module17,
    "IconFolder",
    "IconFolder"
  ),
  "src/components/brand/icons.tsx#IconForward": customIcon(
    module17,
    "IconForward",
    "IconForward"
  ),
  "src/components/brand/icons.tsx#IconGraph": customIcon(
    module17,
    "IconGraph",
    "IconGraph"
  ),
  "src/components/brand/icons.tsx#IconGrid": customIcon(
    module17,
    "IconGrid",
    "IconGrid"
  ),
  "src/components/brand/icons.tsx#IconHash": customIcon(
    module17,
    "IconHash",
    "IconHash"
  ),
  "src/components/brand/icons.tsx#IconHome": customIcon(
    module17,
    "IconHome",
    "IconHome"
  ),
  "src/components/brand/icons.tsx#IconImage": customIcon(
    module17,
    "IconImage",
    "IconImage"
  ),
  "src/components/brand/icons.tsx#IconInfo": customIcon(
    module17,
    "IconInfo",
    "IconInfo"
  ),
  "src/components/brand/icons.tsx#IconLink": customIcon(
    module17,
    "IconLink",
    "IconLink"
  ),
  "src/components/brand/icons.tsx#IconLock": customIcon(
    module17,
    "IconLock",
    "IconLock"
  ),
  "src/components/brand/icons.tsx#IconMic": customIcon(
    module17,
    "IconMic",
    "IconMic"
  ),
  "src/components/brand/icons.tsx#IconMinus": customIcon(
    module17,
    "IconMinus",
    "IconMinus"
  ),
  "src/components/brand/icons.tsx#IconMore": customIcon(
    module17,
    "IconMore",
    "IconMore"
  ),
  "src/components/brand/icons.tsx#IconPaperclip": customIcon(
    module17,
    "IconPaperclip",
    "IconPaperclip"
  ),
  "src/components/brand/icons.tsx#IconPause": customIcon(
    module17,
    "IconPause",
    "IconPause"
  ),
  "src/components/brand/icons.tsx#IconPeople": customIcon(
    module17,
    "IconPeople",
    "IconPeople"
  ),
  "src/components/brand/icons.tsx#IconPhone": customIcon(
    module17,
    "IconPhone",
    "IconPhone"
  ),
  "src/components/brand/icons.tsx#IconPlay": customIcon(
    module17,
    "IconPlay",
    "IconPlay"
  ),
  "src/components/brand/icons.tsx#IconPlus": customIcon(
    module17,
    "IconPlus",
    "IconPlus"
  ),
  "src/components/brand/icons.tsx#IconReset": customIcon(
    module17,
    "IconReset",
    "IconReset"
  ),
  "src/components/brand/icons.tsx#IconSearch": customIcon(
    module17,
    "IconSearch",
    "IconSearch"
  ),
  "src/components/brand/icons.tsx#IconSend": customIcon(
    module17,
    "IconSend",
    "IconSend"
  ),
  "src/components/brand/icons.tsx#IconShare": customIcon(
    module17,
    "IconShare",
    "IconShare"
  ),
  "src/components/brand/icons.tsx#IconSliders": customIcon(
    module17,
    "IconSliders",
    "IconSliders"
  ),
  "src/components/brand/icons.tsx#IconStop": customIcon(
    module17,
    "IconStop",
    "IconStop"
  ),
  "src/components/brand/icons.tsx#IconThumbDown": customIcon(
    module17,
    "IconThumbDown",
    "IconThumbDown"
  ),
  "src/components/brand/icons.tsx#IconThumbUp": customIcon(
    module17,
    "IconThumbUp",
    "IconThumbUp"
  ),
  "src/components/brand/icons.tsx#IconTrash": customIcon(
    module17,
    "IconTrash",
    "IconTrash"
  ),
  "src/components/brand/icons.tsx#IconUp": customIcon(
    module17,
    "IconUp",
    "IconUp"
  ),
  "src/components/brand/icons.tsx#IconUser": customIcon(
    module17,
    "IconUser",
    "IconUser"
  ),
  "src/components/brand/icons.tsx#IconVideo": customIcon(
    module17,
    "IconVideo",
    "IconVideo"
  ),
  "src/components/brand/icons.tsx#IconVolume": customIcon(
    module17,
    "IconVolume",
    "IconVolume"
  ),
  "src/components/brand/LiveFaceWordmarkMorph.tsx#LiveFaceWordmarkMorph":
    customIcon(module16, "LiveFaceWordmarkMorph", "LiveFaceWordmarkMorph"),
  "src/components/LiveModeFace.tsx#LiveModeFace": customIcon(
    module0,
    "default",
    "LiveModeFace"
  ),
  "src/components/brand/LiveFaceWordmarkMorph.tsx#LiveModeFaceMark": customIcon(
    module16,
    "LiveModeFaceMark",
    "LiveModeFaceMark"
  ),
  "src/components/shell/Brand.tsx#AppMark": customIcon(
    module21,
    "AppMark",
    "AppMark"
  ),
  "src/components/files/FileDirectoryControls.tsx#FileStarIcon": customIcon(
    module22,
    "FileStarIcon",
    "FileStarIcon"
  ),
  "src/components/shell/Brand.tsx#Glyph": customIcon(
    module21,
    "Glyph",
    "Glyph"
  ),
  "src/components/shell/Brand.tsx#BrandIcon": customIcon(
    module21,
    "BrandIcon",
    "BrandIcon"
  ),
  "src/components/shell/ProvidedIcons.tsx#ProvidedGlyph": customIcon(
    module23,
    "ProvidedGlyph",
    "ProvidedGlyph"
  ),
  "src/components/shell/ResponseActions.tsx#ResponseActionIcon": customIcon(
    module24,
    "ResponseActionIcon",
    "ResponseActionIcon"
  ),
  "src/components/shell/Brand.tsx#Wordmark": customIcon(
    module21,
    "Wordmark",
    "Wordmark"
  ),
  "src/components/apps/GoogleIcons.tsx#GOOGLE_APP_ICONS.calendar": customIcon(
    module2,
    "GOOGLE_APP_ICONS.calendar",
    "GOOGLE_APP_ICONS.calendar"
  ),
  "src/components/connectors/ConnectorLogo.tsx#ConnectorLogo": customIcon(
    module18,
    "default",
    "ConnectorLogo"
  ),
  "src/components/apps/GoogleIcons.tsx#GOOGLE_APP_ICONS.docs": customIcon(
    module2,
    "GOOGLE_APP_ICONS.docs",
    "GOOGLE_APP_ICONS.docs"
  ),
  "src/components/apps/GoogleIcons.tsx#GOOGLE_APP_ICONS.drive": customIcon(
    module2,
    "GOOGLE_APP_ICONS.drive",
    "GOOGLE_APP_ICONS.drive"
  ),
  "src/components/apps/GoogleIcons.tsx#GOOGLE_APP_ICONS.gmail": customIcon(
    module2,
    "GOOGLE_APP_ICONS.gmail",
    "GOOGLE_APP_ICONS.gmail"
  ),
  "src/components/apps/GoogleIcons.tsx#GOOGLE_APP_ICONS.sheets": customIcon(
    module2,
    "GOOGLE_APP_ICONS.sheets",
    "GOOGLE_APP_ICONS.sheets"
  ),
  "src/lib/brand-icons.tsx#SiAnthropic": customIcon(
    module25,
    "SiAnthropic",
    "SiAnthropic"
  ),
  "src/lib/brand-icons.tsx#SiApple": customIcon(module25, "SiApple", "SiApple"),
  "src/lib/brand-icons.tsx#SiBytedance": customIcon(
    module25,
    "SiBytedance",
    "SiBytedance"
  ),
  "src/lib/brand-icons.tsx#SiChutes": customIcon(
    module25,
    "SiChutes",
    "SiChutes"
  ),
  "src/lib/brand-icons.tsx#SiClaude": customIcon(
    module25,
    "SiClaude",
    "SiClaude"
  ),
  "src/lib/brand-icons.tsx#SiCursor": customIcon(
    module25,
    "SiCursor",
    "SiCursor"
  ),
  "src/lib/brand-icons.tsx#SiDeepseek": customIcon(
    module25,
    "SiDeepseek",
    "SiDeepseek"
  ),
  "src/lib/brand-icons.tsx#SiEngy": customIcon(module25, "SiEngy", "SiEngy"),
  "src/lib/brand-icons.tsx#SiGemini": customIcon(
    module25,
    "SiGemini",
    "SiGemini"
  ),
  "src/lib/brand-icons.tsx#SiGithub": customIcon(
    module25,
    "SiGithub",
    "SiGithub"
  ),
  "src/lib/brand-icons.tsx#SiGM": customIcon(module25, "SiGM", "SiGM"),
  "src/lib/brand-icons.tsx#SiGoogle": customIcon(
    module25,
    "SiGoogle",
    "SiGoogle"
  ),
  "src/lib/brand-icons.tsx#SiGoogleColor": customIcon(
    module25,
    "SiGoogleColor",
    "SiGoogleColor"
  ),
  "src/lib/brand-icons.tsx#SiGrok": customIcon(module25, "SiGrok", "SiGrok"),
  "src/lib/brand-icons.tsx#SiInception": customIcon(
    module25,
    "SiInception",
    "SiInception"
  ),
  "src/lib/brand-icons.tsx#SiKimi": customIcon(module25, "SiKimi", "SiKimi"),
  "src/lib/brand-icons.tsx#SiMistral": customIcon(
    module25,
    "SiMistral",
    "SiMistral"
  ),
  "src/lib/brand-icons.tsx#SiMoonshot": customIcon(
    module25,
    "SiMoonshot",
    "SiMoonshot"
  ),
  "src/lib/brand-icons.tsx#SiNvidia": customIcon(
    module25,
    "SiNvidia",
    "SiNvidia"
  ),
  "src/lib/brand-icons.tsx#SiOpenai": customIcon(
    module25,
    "SiOpenai",
    "SiOpenai"
  ),
  "src/lib/brand-icons.tsx#SiOpencode": customIcon(
    module25,
    "SiOpencode",
    "SiOpencode"
  ),
  "src/lib/brand-icons.tsx#SiOpenrouter": customIcon(
    module25,
    "SiOpenrouter",
    "SiOpenrouter"
  ),
  "src/lib/brand-icons.tsx#SiQwen": customIcon(module25, "SiQwen", "SiQwen"),
  "src/lib/brand-icons.tsx#SiSlackColor": customIcon(
    module25,
    "SiSlackColor",
    "SiSlackColor"
  ),
  "src/lib/brand-icons.tsx#SiTwitter": customIcon(
    module25,
    "SiTwitter",
    "SiTwitter"
  ),
  "src/lib/brand-icons.tsx#SiX": customIcon(module25, "SiX", "SiX"),
  "src/lib/brand-icons.tsx#SiZhipu": customIcon(module25, "SiZhipu", "SiZhipu"),
  "src/components/shell/AppIcons.tsx#AccountSettings": customIcon(
    module20,
    "AccountSettings",
    "AccountSettings"
  ),
  "src/components/shell/AppIcons.tsx#AgentsSettings": customIcon(
    module20,
    "AgentsSettings",
    "AgentsSettings"
  ),
  "src/components/shell/AppIcons.tsx#AlertCircle": customIcon(
    module20,
    "AlertCircle",
    "AlertCircle"
  ),
  "src/components/shell/AppIcons.tsx#AlertTriangle": customIcon(
    module20,
    "AlertTriangle",
    "AlertTriangle"
  ),
  "src/components/shell/AppIcons.tsx#Archive": customIcon(
    module20,
    "Archive",
    "Archive"
  ),
  "src/components/shell/AppIcons.tsx#ArchivedSettings": customIcon(
    module20,
    "ArchivedSettings",
    "ArchivedSettings"
  ),
  "src/components/shell/AppIcons.tsx#ArchiveRestore": customIcon(
    module20,
    "ArchiveRestore",
    "ArchiveRestore"
  ),
  "src/components/shell/AppIcons.tsx#ArrowDown": customIcon(
    module20,
    "ArrowDown",
    "ArrowDown"
  ),
  "src/components/shell/AppIcons.tsx#ArrowLeft": customIcon(
    module20,
    "ArrowLeft",
    "ArrowLeft"
  ),
  "src/components/shell/AppIcons.tsx#ArrowLeftRight": customIcon(
    module20,
    "ArrowLeftRight",
    "ArrowLeftRight"
  ),
  "src/components/shell/AppIcons.tsx#ArrowRight": customIcon(
    module20,
    "ArrowRight",
    "ArrowRight"
  ),
  "src/components/shell/AppIcons.tsx#ArrowRightLeft": customIcon(
    module20,
    "ArrowRightLeft",
    "ArrowRightLeft"
  ),
  "src/components/shell/AppIcons.tsx#ArrowUp": customIcon(
    module20,
    "ArrowUp",
    "ArrowUp"
  ),
  "src/components/shell/AppIcons.tsx#ArrowUpDown": customIcon(
    module20,
    "ArrowUpDown",
    "ArrowUpDown"
  ),
  "src/components/shell/AppIcons.tsx#AtSign": customIcon(
    module20,
    "AtSign",
    "AtSign"
  ),
  "src/components/shell/AppIcons.tsx#AudioLines": customIcon(
    module20,
    "AudioLines",
    "AudioLines"
  ),
  "src/components/shell/AppIcons.tsx#Bell": customIcon(
    module20,
    "Bell",
    "Bell"
  ),
  "src/components/shell/AppIcons.tsx#Bookmark": customIcon(
    module20,
    "Bookmark",
    "Bookmark"
  ),
  "src/components/shell/AppIcons.tsx#BookmarkCheck": customIcon(
    module20,
    "BookmarkCheck",
    "BookmarkCheck"
  ),
  "src/components/shell/AppIcons.tsx#BookOpen": customIcon(
    module20,
    "BookOpen",
    "BookOpen"
  ),
  "src/components/shell/AppIcons.tsx#Bot": customIcon(module20, "Bot", "Bot"),
  "src/components/shell/AppIcons.tsx#Brain": customIcon(
    module20,
    "Brain",
    "Brain"
  ),
  "src/components/shell/AppIcons.tsx#BrainCircuit": customIcon(
    module20,
    "BrainCircuit",
    "BrainCircuit"
  ),
  "src/components/shell/AppIcons.tsx#Briefcase": customIcon(
    module20,
    "Briefcase",
    "Briefcase"
  ),
  "src/components/shell/AppIcons.tsx#Building2": customIcon(
    module20,
    "Building2",
    "Building2"
  ),
  "src/components/shell/AppIcons.tsx#CalendarClock": customIcon(
    module20,
    "CalendarClock",
    "CalendarClock"
  ),
  "src/components/shell/AppIcons.tsx#Camera": customIcon(
    module20,
    "Camera",
    "Camera"
  ),
  "src/components/shell/AppIcons.tsx#Check": customIcon(
    module20,
    "Check",
    "Check"
  ),
  "src/components/shell/AppIcons.tsx#CheckCircle2": customIcon(
    module20,
    "CheckCircle2",
    "CheckCircle2"
  ),
  "src/components/shell/AppIcons.tsx#ChefHat": customIcon(
    module20,
    "ChefHat",
    "ChefHat"
  ),
  "src/components/shell/AppIcons.tsx#ChevronDown": customIcon(
    module20,
    "ChevronDown",
    "ChevronDown"
  ),
  "src/components/shell/AppIcons.tsx#ChevronLeft": customIcon(
    module20,
    "ChevronLeft",
    "ChevronLeft"
  ),
  "src/components/shell/AppIcons.tsx#ChevronRight": customIcon(
    module20,
    "ChevronRight",
    "ChevronRight"
  ),
  "src/components/shell/AppIcons.tsx#ChevronUp": customIcon(
    module20,
    "ChevronUp",
    "ChevronUp"
  ),
  "src/components/shell/AppIcons.tsx#Clapperboard": customIcon(
    module20,
    "Clapperboard",
    "Clapperboard"
  ),
  "src/components/shell/AppIcons.tsx#ClipboardCopy": customIcon(
    module20,
    "ClipboardCopy",
    "ClipboardCopy"
  ),
  "src/components/shell/AppIcons.tsx#Clock": customIcon(
    module20,
    "Clock",
    "Clock"
  ),
  "src/components/shell/AppIcons.tsx#Code2": customIcon(
    module20,
    "Code2",
    "Code2"
  ),
  "src/components/shell/AppIcons.tsx#Coins": customIcon(
    module20,
    "Coins",
    "Coins"
  ),
  "src/components/shell/AppIcons.tsx#CompaniesSettings": customIcon(
    module20,
    "CompaniesSettings",
    "CompaniesSettings"
  ),
  "src/components/shell/AppIcons.tsx#Compass": customIcon(
    module20,
    "Compass",
    "Compass"
  ),
  "src/components/shell/AppIcons.tsx#ConnectionsSettings": customIcon(
    module20,
    "ConnectionsSettings",
    "ConnectionsSettings"
  ),
  "src/components/shell/AppIcons.tsx#Copy": customIcon(
    module20,
    "Copy",
    "Copy"
  ),
  "src/components/shell/AppIcons.tsx#CornerDownRight": customIcon(
    module20,
    "CornerDownRight",
    "CornerDownRight"
  ),
  "src/components/shell/AppIcons.tsx#CreditCard": customIcon(
    module20,
    "CreditCard",
    "CreditCard"
  ),
  "src/components/shell/AppIcons.tsx#DangerZoneSettings": customIcon(
    module20,
    "DangerZoneSettings",
    "DangerZoneSettings"
  ),
  "src/components/shell/AppIcons.tsx#Database": customIcon(
    module20,
    "Database",
    "Database"
  ),
  "src/components/shell/AppIcons.tsx#DeveloperSettings": customIcon(
    module20,
    "DeveloperSettings",
    "DeveloperSettings"
  ),
  "src/components/shell/AppIcons.tsx#DevSettings": customIcon(
    module20,
    "DevSettings",
    "DevSettings"
  ),
  "src/components/shell/AppIcons.tsx#DittoCodeSettings": customIcon(
    module20,
    "DittoCodeSettings",
    "DittoCodeSettings"
  ),
  "src/components/shell/AppIcons.tsx#Download": customIcon(
    module20,
    "Download",
    "Download"
  ),
  "src/components/shell/AppIcons.tsx#Edit3": customIcon(
    module20,
    "Edit3",
    "Edit3"
  ),
  "src/components/shell/AppIcons.tsx#EllipsisVertical": customIcon(
    module20,
    "EllipsisVertical",
    "EllipsisVertical"
  ),
  "src/components/shell/AppIcons.tsx#ExportBackupSettings": customIcon(
    module20,
    "ExportBackupSettings",
    "ExportBackupSettings"
  ),
  "src/components/shell/AppIcons.tsx#ExternalLink": customIcon(
    module20,
    "ExternalLink",
    "ExternalLink"
  ),
  "src/components/shell/AppIcons.tsx#Eye": customIcon(module20, "Eye", "Eye"),
  "src/components/shell/AppIcons.tsx#File": customIcon(
    module20,
    "File",
    "File"
  ),
  "src/components/shell/AppIcons.tsx#FileAudio": customIcon(
    module20,
    "FileAudio",
    "FileAudio"
  ),
  "src/components/shell/AppIcons.tsx#FileImage": customIcon(
    module20,
    "FileImage",
    "FileImage"
  ),
  "src/components/shell/AppIcons.tsx#FileJson": customIcon(
    module20,
    "FileJson",
    "FileJson"
  ),
  "src/components/shell/AppIcons.tsx#FilePlus": customIcon(
    module20,
    "FilePlus",
    "FilePlus"
  ),
  "src/components/shell/AppIcons.tsx#FileText": customIcon(
    module20,
    "FileText",
    "FileText"
  ),
  "src/components/shell/AppIcons.tsx#Flag": customIcon(
    module20,
    "Flag",
    "Flag"
  ),
  "src/components/shell/AppIcons.tsx#FlaskConical": customIcon(
    module20,
    "FlaskConical",
    "FlaskConical"
  ),
  "src/components/shell/AppIcons.tsx#FolderGit2": customIcon(
    module20,
    "FolderGit2",
    "FolderGit2"
  ),
  "src/components/shell/AppIcons.tsx#FolderOpen": customIcon(
    module20,
    "FolderOpen",
    "FolderOpen"
  ),
  "src/components/shell/AppIcons.tsx#GitBranch": customIcon(
    module20,
    "GitBranch",
    "GitBranch"
  ),
  "src/components/shell/AppIcons.tsx#Github": customIcon(
    module20,
    "Github",
    "Github"
  ),
  "src/components/shell/AppIcons.tsx#Globe": customIcon(
    module20,
    "Globe",
    "Globe"
  ),
  "src/components/shell/AppIcons.tsx#GripVertical": customIcon(
    module20,
    "GripVertical",
    "GripVertical"
  ),
  "src/components/shell/AppIcons.tsx#Handshake": customIcon(
    module20,
    "Handshake",
    "Handshake"
  ),
  "src/components/shell/AppIcons.tsx#HardDrive": customIcon(
    module20,
    "HardDrive",
    "HardDrive"
  ),
  "src/components/shell/AppIcons.tsx#Hash": customIcon(
    module20,
    "Hash",
    "Hash"
  ),
  "src/components/shell/AppIcons.tsx#Home": customIcon(
    module20,
    "Home",
    "Home"
  ),
  "src/components/shell/AppIcons.tsx#Image": customIcon(
    module20,
    "Image",
    "Image"
  ),
  "src/components/shell/AppIcons.tsx#Import": customIcon(
    module20,
    "Import",
    "Import"
  ),
  "src/components/shell/AppIcons.tsx#ImportSettings": customIcon(
    module20,
    "ImportSettings",
    "ImportSettings"
  ),
  "src/components/shell/AppIcons.tsx#Info": customIcon(
    module20,
    "Info",
    "Info"
  ),
  "src/components/shell/AppIcons.tsx#InterfaceSettings": customIcon(
    module20,
    "InterfaceSettings",
    "InterfaceSettings"
  ),
  "src/components/shell/AppIcons.tsx#Key": customIcon(module20, "Key", "Key"),
  "src/components/shell/AppIcons.tsx#Keyboard": customIcon(
    module20,
    "Keyboard",
    "Keyboard"
  ),
  "src/components/shell/AppIcons.tsx#KeyRound": customIcon(
    module20,
    "KeyRound",
    "KeyRound"
  ),
  "src/components/shell/AppIcons.tsx#Languages": customIcon(
    module20,
    "Languages",
    "Languages"
  ),
  "src/components/shell/AppIcons.tsx#Layers": customIcon(
    module20,
    "Layers",
    "Layers"
  ),
  "src/components/shell/AppIcons.tsx#LayoutGrid": customIcon(
    module20,
    "LayoutGrid",
    "LayoutGrid"
  ),
  "src/components/shell/AppIcons.tsx#Lightbulb": customIcon(
    module20,
    "Lightbulb",
    "Lightbulb"
  ),
  "src/components/shell/AppIcons.tsx#Link": customIcon(
    module20,
    "Link",
    "Link"
  ),
  "src/components/shell/AppIcons.tsx#Link2": customIcon(
    module20,
    "Link2",
    "Link2"
  ),
  "src/components/shell/AppIcons.tsx#ListFilter": customIcon(
    module20,
    "ListFilter",
    "ListFilter"
  ),
  "src/components/shell/AppIcons.tsx#ListTree": customIcon(
    module20,
    "ListTree",
    "ListTree"
  ),
  "src/components/shell/AppIcons.tsx#Loader2": customIcon(
    module20,
    "Loader2",
    "Loader2"
  ),
  "src/components/shell/AppIcons.tsx#LoaderCircle": customIcon(
    module20,
    "LoaderCircle",
    "LoaderCircle"
  ),
  "src/components/shell/AppIcons.tsx#Lock": customIcon(
    module20,
    "Lock",
    "Lock"
  ),
  "src/components/shell/AppIcons.tsx#LogOut": customIcon(
    module20,
    "LogOut",
    "LogOut"
  ),
  "src/components/shell/AppIcons.tsx#Luggage": customIcon(
    module20,
    "Luggage",
    "Luggage"
  ),
  "src/components/shell/AppIcons.tsx#Mail": customIcon(
    module20,
    "Mail",
    "Mail"
  ),
  "src/components/shell/AppIcons.tsx#McpSettings": customIcon(
    module20,
    "McpSettings",
    "McpSettings"
  ),
  "src/components/shell/AppIcons.tsx#Megaphone": customIcon(
    module20,
    "Megaphone",
    "Megaphone"
  ),
  "src/components/shell/AppIcons.tsx#MemorySettings": customIcon(
    module20,
    "MemorySettings",
    "MemorySettings"
  ),
  "src/components/shell/AppIcons.tsx#MemoryStick": customIcon(
    module20,
    "MemoryStick",
    "MemoryStick"
  ),
  "src/components/shell/AppIcons.tsx#Menu": customIcon(
    module20,
    "Menu",
    "Menu"
  ),
  "src/components/shell/AppIcons.tsx#MessageCircleQuestion": customIcon(
    module20,
    "MessageCircleQuestion",
    "MessageCircleQuestion"
  ),
  "src/components/shell/AppIcons.tsx#MessageSquare": customIcon(
    module20,
    "MessageSquare",
    "MessageSquare"
  ),
  "src/components/shell/AppIcons.tsx#Mic": customIcon(module20, "Mic", "Mic"),
  "src/components/shell/AppIcons.tsx#Minus": customIcon(
    module20,
    "Minus",
    "Minus"
  ),
  "src/components/shell/AppIcons.tsx#Models": customIcon(
    module20,
    "Models",
    "Models"
  ),
  "src/components/shell/AppIcons.tsx#MoreHorizontal": customIcon(
    module20,
    "MoreHorizontal",
    "MoreHorizontal"
  ),
  "src/components/shell/AppIcons.tsx#Navigation": customIcon(
    module20,
    "Navigation",
    "Navigation"
  ),
  "src/components/shell/AppIcons.tsx#Network": customIcon(
    module20,
    "Network",
    "Network"
  ),
  "src/components/shell/AppIcons.tsx#Palette": customIcon(
    module20,
    "Palette",
    "Palette"
  ),
  "src/components/shell/AppIcons.tsx#PanelLeftClose": customIcon(
    module20,
    "PanelLeftClose",
    "PanelLeftClose"
  ),
  "src/components/shell/AppIcons.tsx#PanelLeftOpen": customIcon(
    module20,
    "PanelLeftOpen",
    "PanelLeftOpen"
  ),
  "src/components/shell/AppIcons.tsx#Paperclip": customIcon(
    module20,
    "Paperclip",
    "Paperclip"
  ),
  "src/components/shell/AppIcons.tsx#Pause": customIcon(
    module20,
    "Pause",
    "Pause"
  ),
  "src/components/shell/AppIcons.tsx#Pencil": customIcon(
    module20,
    "Pencil",
    "Pencil"
  ),
  "src/components/shell/AppIcons.tsx#PencilLine": customIcon(
    module20,
    "PencilLine",
    "PencilLine"
  ),
  "src/components/shell/AppIcons.tsx#PhoneCall": customIcon(
    module20,
    "PhoneCall",
    "PhoneCall"
  ),
  "src/components/shell/AppIcons.tsx#Pin": customIcon(module20, "Pin", "Pin"),
  "src/components/shell/AppIcons.tsx#Play": customIcon(
    module20,
    "Play",
    "Play"
  ),
  "src/components/shell/AppIcons.tsx#Plug": customIcon(
    module20,
    "Plug",
    "Plug"
  ),
  "src/components/shell/AppIcons.tsx#Plug2": customIcon(
    module20,
    "Plug2",
    "Plug2"
  ),
  "src/components/shell/AppIcons.tsx#Plus": customIcon(
    module20,
    "Plus",
    "Plus"
  ),
  "src/components/shell/AppIcons.tsx#RefreshCw": customIcon(
    module20,
    "RefreshCw",
    "RefreshCw"
  ),
  "src/components/shell/AppIcons.tsx#Repeat": customIcon(
    module20,
    "Repeat",
    "Repeat"
  ),
  "src/components/shell/AppIcons.tsx#Reply": customIcon(
    module20,
    "Reply",
    "Reply"
  ),
  "src/components/shell/AppIcons.tsx#Rocket": customIcon(
    module20,
    "Rocket",
    "Rocket"
  ),
  "src/components/shell/AppIcons.tsx#RotateCcw": customIcon(
    module20,
    "RotateCcw",
    "RotateCcw"
  ),
  "src/components/shell/AppIcons.tsx#Save": customIcon(
    module20,
    "Save",
    "Save"
  ),
  "src/components/shell/AppIcons.tsx#Search": customIcon(
    module20,
    "Search",
    "Search"
  ),
  "src/components/shell/AppIcons.tsx#Send": customIcon(
    module20,
    "Send",
    "Send"
  ),
  "src/components/shell/AppIcons.tsx#SendHorizonal": customIcon(
    module20,
    "SendHorizonal",
    "SendHorizonal"
  ),
  "src/components/shell/AppIcons.tsx#Server": customIcon(
    module20,
    "Server",
    "Server"
  ),
  "src/components/shell/AppIcons.tsx#ServerCog": customIcon(
    module20,
    "ServerCog",
    "ServerCog"
  ),
  "src/components/shell/AppIcons.tsx#Settings": customIcon(
    module20,
    "Settings",
    "Settings"
  ),
  "src/components/shell/AppIcons.tsx#Settings2": customIcon(
    module20,
    "Settings2",
    "Settings2"
  ),
  "src/components/shell/AppIcons.tsx#Share2": customIcon(
    module20,
    "Share2",
    "Share2"
  ),
  "src/components/shell/AppIcons.tsx#Shield": customIcon(
    module20,
    "Shield",
    "Shield"
  ),
  "src/components/shell/AppIcons.tsx#ShieldCheck": customIcon(
    module20,
    "ShieldCheck",
    "ShieldCheck"
  ),
  "src/components/shell/AppIcons.tsx#Skull": customIcon(
    module20,
    "Skull",
    "Skull"
  ),
  "src/components/shell/AppIcons.tsx#Slack": customIcon(
    module20,
    "Slack",
    "Slack"
  ),
  "src/components/shell/AppIcons.tsx#SlidersHorizontal": customIcon(
    module20,
    "SlidersHorizontal",
    "SlidersHorizontal"
  ),
  "src/components/shell/AppIcons.tsx#SmilePlus": customIcon(
    module20,
    "SmilePlus",
    "SmilePlus"
  ),
  "src/components/shell/AppIcons.tsx#Sparkles": customIcon(
    module20,
    "Sparkles",
    "Sparkles"
  ),
  "src/components/shell/AppIcons.tsx#Square": customIcon(
    module20,
    "Square",
    "Square"
  ),
  "src/components/shell/AppIcons.tsx#SquarePen": customIcon(
    module20,
    "SquarePen",
    "SquarePen"
  ),
  "src/components/shell/AppIcons.tsx#Star": customIcon(
    module20,
    "Star",
    "Star"
  ),
  "src/components/shell/AppIcons.tsx#Sun": customIcon(module20, "Sun", "Sun"),
  "src/components/shell/AppIcons.tsx#Tag": customIcon(module20, "Tag", "Tag"),
  "src/components/shell/AppIcons.tsx#Target": customIcon(
    module20,
    "Target",
    "Target"
  ),
  "src/components/shell/AppIcons.tsx#Terminal": customIcon(
    module20,
    "Terminal",
    "Terminal"
  ),
  "src/components/shell/AppIcons.tsx#ThumbsDown": customIcon(
    module20,
    "ThumbsDown",
    "ThumbsDown"
  ),
  "src/components/shell/AppIcons.tsx#ThumbsUp": customIcon(
    module20,
    "ThumbsUp",
    "ThumbsUp"
  ),
  "src/components/shell/AppIcons.tsx#Trash": customIcon(
    module20,
    "Trash",
    "Trash"
  ),
  "src/components/shell/AppIcons.tsx#Trash2": customIcon(
    module20,
    "Trash2",
    "Trash2"
  ),
  "src/components/shell/AppIcons.tsx#Type": customIcon(
    module20,
    "Type",
    "Type"
  ),
  "src/components/shell/AppIcons.tsx#Unlink": customIcon(
    module20,
    "Unlink",
    "Unlink"
  ),
  "src/components/shell/AppIcons.tsx#Upload": customIcon(
    module20,
    "Upload",
    "Upload"
  ),
  "src/components/shell/AppIcons.tsx#UploadCloud": customIcon(
    module20,
    "UploadCloud",
    "UploadCloud"
  ),
  "src/components/shell/AppIcons.tsx#UsageSettings": customIcon(
    module20,
    "UsageSettings",
    "UsageSettings"
  ),
  "src/components/shell/AppIcons.tsx#User": customIcon(
    module20,
    "User",
    "User"
  ),
  "src/components/shell/AppIcons.tsx#UserCircle": customIcon(
    module20,
    "UserCircle",
    "UserCircle"
  ),
  "src/components/shell/AppIcons.tsx#UserPlus": customIcon(
    module20,
    "UserPlus",
    "UserPlus"
  ),
  "src/components/shell/AppIcons.tsx#UserRoundMinus": customIcon(
    module20,
    "UserRoundMinus",
    "UserRoundMinus"
  ),
  "src/components/shell/AppIcons.tsx#UserRoundPlus": customIcon(
    module20,
    "UserRoundPlus",
    "UserRoundPlus"
  ),
  "src/components/shell/AppIcons.tsx#Users": customIcon(
    module20,
    "Users",
    "Users"
  ),
  "src/components/shell/AppIcons.tsx#VoiceSettings": customIcon(
    module20,
    "VoiceSettings",
    "VoiceSettings"
  ),
  "src/components/shell/AppIcons.tsx#Volume2": customIcon(
    module20,
    "Volume2",
    "Volume2"
  ),
  "src/components/shell/AppIcons.tsx#Waypoints": customIcon(
    module20,
    "Waypoints",
    "Waypoints"
  ),
  "src/components/shell/AppIcons.tsx#Wifi": customIcon(
    module20,
    "Wifi",
    "Wifi"
  ),
  "src/components/shell/AppIcons.tsx#Workflow": customIcon(
    module20,
    "Workflow",
    "Workflow"
  ),
  "src/components/shell/AppIcons.tsx#Wrench": customIcon(
    module20,
    "Wrench",
    "Wrench"
  ),
}

/** Render the app's actual artwork; unknown or broken exports are labelled explicitly. */
export default function AssetIcon(props: AssetIconProps): JSX.Element {
  const Icon = () => icons[props.source]
  return (
    <Errored
      fallback={<span class="catalog-asset-error">Preview unavailable</span>}
    >
      <Loading
        fallback={
          <span class="catalog-asset-loading" aria-label="Loading icon" />
        }
      >
        <Show
          when={Icon()}
          fallback={<span class="catalog-asset-error">No icon export</span>}
        >
          {(Component) => (
            <Dynamic
              component={Component()}
              size={props.size}
              variant={props.variant}
            />
          )}
        </Show>
      </Loading>
    </Errored>
  )
}
