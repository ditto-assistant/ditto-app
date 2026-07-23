import { type JSX, mergeProps, splitProps } from "solid-js"
import { cn } from "@/lib/utils"
import "./brand.css"

/**
 * Ditto icon set, drawn from the wordmark's DNA: flat butt-cut strokes,
 * sharp miter joins, arcs borrowed from the D bowl, and the signature
 * square "ditto dot" wherever an icon needs a dot (doors, tails, heads,
 * knobs, keyholes). Strictly monochrome via currentColor. 24-unit grid,
 * 2.5-unit stroke.
 */

export interface DittoIconProps extends JSX.SvgSVGAttributes<SVGSVGElement> {
  /** Rendered width/height in px. */
  size?: number
  /** Accessible name; omit when a neighboring label names the control. */
  label?: string
}

const IconBase = (props: DittoIconProps & { children: JSX.Element }) => {
  const merged = mergeProps({ size: 20 }, props)
  const [local, rest] = splitProps(merged, [
    "size",
    "label",
    "class",
    "children",
  ])
  return (
    <svg
      viewBox="0 0 24 24"
      width={local.size}
      height={local.size}
      class={cn("ditto-icon", local.class)}
      role={local.label ? "img" : undefined}
      aria-label={local.label || undefined}
      aria-hidden={local.label ? undefined : true}
      {...rest}
    >
      {local.children}
    </svg>
  )
}

export const IconPlus = (props: DittoIconProps) => (
  <IconBase {...props}>
    <path d="M12 4.75 V19.25 M4.75 12 H19.25" />
  </IconBase>
)

export const IconSend = (props: DittoIconProps) => (
  <IconBase {...props}>
    <path d="M12 19.25 V5.6 M6.4 11.2 L12 5.6 L17.6 11.2" />
  </IconBase>
)

export const IconBack = (props: DittoIconProps) => (
  <IconBase {...props}>
    <path d="M15 5 L8 12 L15 19" />
  </IconBase>
)

export const IconForward = (props: DittoIconProps) => (
  <IconBase {...props}>
    <path d="M9 5 L16 12 L9 19" />
  </IconBase>
)

export const IconCheck = (props: DittoIconProps) => (
  <IconBase {...props}>
    <path d="M4.75 12.5 L9.75 17.5 L19.25 6.5" />
  </IconBase>
)

/** Three ditto dots. */
export const IconMore = (props: DittoIconProps) => (
  <IconBase {...props}>
    <rect class="di-dot" x="3.5" y="9.75" width="4.5" height="4.5" />
    <rect class="di-dot" x="9.75" y="9.75" width="4.5" height="4.5" />
    <rect class="di-dot" x="16" y="9.75" width="4.5" height="4.5" />
  </IconBase>
)

/** Square-dot door. */
export const IconHome = (props: DittoIconProps) => (
  <IconBase {...props}>
    <path d="M4.5 10.5 L12 4.4 L19.5 10.5" />
    <path d="M6.4 9.4 V19.4 H17.6 V9.4" />
    <rect class="di-dot" x="9.75" y="14.9" width="4.5" height="4.5" />
  </IconBase>
)

/** Sharp message square with an integrated tail; the ditto colon sits
    inside as a typing hint. */
export const IconChat = (props: DittoIconProps) => (
  <IconBase {...props}>
    <path d="M4.5 4.75 H19.5 V16.75 H10 L4.5 20.75 Z" />
    <rect class="di-dot" x="7.2" y="8.95" width="3.6" height="3.6" />
    <rect class="di-dot" x="13.2" y="8.95" width="3.6" height="3.6" />
  </IconBase>
)

/** Square head, bowl shoulders. */
export const IconUser = (props: DittoIconProps) => (
  <IconBase {...props}>
    <rect class="di-dot" x="9.75" y="4.4" width="4.5" height="4.5" />
    <path d="M4.9 19.5 A 7.1 7.1 0 0 1 19.1 19.5" />
  </IconBase>
)

/** Two square-head persons side by side, each with their own shoulders
    (a single shared arc reads as an upside-down Ditto face). */
export const IconPeople = (props: DittoIconProps) => (
  <IconBase {...props}>
    <rect class="di-dot" x="5" y="6.4" width="4.2" height="4.2" />
    <path d="M3 18.8 A 4.1 4.1 0 0 1 11.2 18.8" />
    <rect class="di-dot" x="14.8" y="6.4" width="4.2" height="4.2" />
    <path d="M12.8 18.8 A 4.1 4.1 0 0 1 21 18.8" />
  </IconBase>
)

export const IconSearch = (props: DittoIconProps) => (
  <IconBase {...props}>
    <circle cx="10.8" cy="10.8" r="6.1" />
    <path d="M15.3 15.3 L19.6 19.6" />
  </IconBase>
)

export const IconMic = (props: DittoIconProps) => (
  <IconBase {...props}>
    <rect x="9" y="4.5" width="6" height="9" />
    <path d="M5.9 12.4 A 6.1 6.1 0 0 0 18.1 12.4 M12 18.5 V21.5" />
  </IconBase>
)

export const IconCamera = (props: DittoIconProps) => (
  <IconBase {...props}>
    <path d="M4.5 8.1 H8.2 L9.9 5.6 H14.1 L15.8 8.1 H19.5 V18.4 H4.5 Z" />
    <circle cx="12" cy="13" r="3.4" />
  </IconBase>
)

export const IconImage = (props: DittoIconProps) => (
  <IconBase {...props}>
    <rect x="4.5" y="5.2" width="15" height="13.6" />
    <rect class="di-dot" x="7.4" y="8" width="3.4" height="3.4" />
    <path d="M6.4 17 L10.6 12.8 L13.4 15.3 L15.6 13.1 L17.6 15.1" />
  </IconBase>
)

export const IconBolt = (props: DittoIconProps) => (
  <IconBase {...props}>
    <path d="M13.4 3.9 L6.4 13.4 H11.4 L10.6 20.1 L17.6 10.6 H12.6 Z" />
  </IconBase>
)

export const IconCopy = (props: DittoIconProps) => (
  <IconBase {...props}>
    <rect x="8.2" y="7.8" width="10.6" height="11" />
    <path d="M15.8 7.8 V5.2 H5.2 V16.2 H8.2" />
  </IconBase>
)

export const IconThumbUp = (props: DittoIconProps) => (
  <IconBase {...props}>
    <path d="M8.1 19 H5.2 V10.4 H8.1 M8.1 18.4 L11.2 19.4 H17.5 L19.2 10.4 H13.8 L14.5 5.2 L12.5 4.6 L8.1 10.6 Z" />
  </IconBase>
)

export const IconThumbDown = (props: DittoIconProps) => (
  <IconBase {...props}>
    <path d="M8.1 5 H5.2 V13.6 H8.1 M8.1 5.6 L11.2 4.6 H17.5 L19.2 13.6 H13.8 L14.5 18.8 L12.5 19.4 L8.1 13.4 Z" />
  </IconBase>
)

export const IconFlag = (props: DittoIconProps) => (
  <IconBase {...props}>
    <path d="M6.2 20 V4.6 H17.8 L15.2 8.8 L17.8 13 H6.2" />
  </IconBase>
)

export const IconEdit = (props: DittoIconProps) => (
  <IconBase {...props}>
    <path d="M5.2 18.8 L6.2 14.2 L15.8 4.6 L19.4 8.2 L9.8 17.8 Z M13.8 6.6 L17.4 10.2" />
  </IconBase>
)

export const IconVolume = (props: DittoIconProps) => (
  <IconBase {...props}>
    <path d="M5 10 H8.4 L12.8 6.4 V17.6 L8.4 14 H5 Z M16 9 A4.3 4.3 0 0 1 16 15 M18.6 6.8 A7.3 7.3 0 0 1 18.6 17.2" />
  </IconBase>
)

export const IconTrash = (props: DittoIconProps) => (
  <IconBase {...props}>
    <path d="M5.2 7.2 H18.8 M8 7.2 V4.8 H16 V7.2 M7 7.2 L8 19.2 H16 L17 7.2 M10.2 10 V16.4 M13.8 10 V16.4" />
  </IconBase>
)

export const IconFolder = (props: DittoIconProps) => (
  <IconBase {...props}>
    <path d="M4.5 6.6 H9.9 L11.9 9 H19.5 V18.4 H4.5 Z" />
  </IconBase>
)

export const IconDoc = (props: DittoIconProps) => (
  <IconBase {...props}>
    <path d="M6.6 4.6 H14.2 L17.4 7.8 V19.4 H6.6 Z" />
    <path d="M14.2 4.6 V7.8 H17.4" />
  </IconBase>
)

export const IconDocPlus = (props: DittoIconProps) => (
  <IconBase {...props}>
    <path d="M5.6 3.8 H13 L18.4 9.2 V20.2 H5.6 Z" />
    <path d="M13 3.8 V9.2 H18.4" />
    <path d="M8.4 15.5 H15.6 M12 12.2 V18.8" />
  </IconBase>
)

/** Three square Ditto nodes joined as one knowledge graph. */
export const IconGraph = (props: DittoIconProps) => (
  <IconBase {...props}>
    <rect class="di-dot" x="9.75" y="3.3" width="4.5" height="4.5" />
    <rect class="di-dot" x="3.5" y="16.2" width="4.5" height="4.5" />
    <rect class="di-dot" x="16" y="16.2" width="4.5" height="4.5" />
    <path d="M10.7 7.8 L7 16.2 M13.3 7.8 L17 16.2 M8 18.45 H16" />
  </IconBase>
)

export const IconBookmark = (props: DittoIconProps) => (
  <IconBase {...props}>
    <path d="M6.6 4.6 H17.4 V19.4 L12 14.9 L6.6 19.4 Z" />
  </IconBase>
)

/** Square-dot clapper. */
export const IconBell = (props: DittoIconProps) => (
  <IconBase {...props}>
    <path d="M6.1 16.4 V11.2 A 5.9 5.9 0 0 1 17.9 11.2 V16.4 M4.9 16.4 H19.1" />
    <rect class="di-dot" x="9.9" y="18.6" width="4.2" height="3.4" />
  </IconBase>
)

/** Square-dot keyhole. */
export const IconLock = (props: DittoIconProps) => (
  <IconBase {...props}>
    <rect x="4.9" y="11" width="14.2" height="8.4" />
    <path d="M8.4 11 V8.6 A 3.6 3.6 0 0 1 15.6 8.6 V11" />
    <rect class="di-dot" x="10.1" y="13.6" width="3.8" height="3.8" />
  </IconBase>
)

/** Sliders with square-dot knobs — settings without the gear cliché. */
export const IconSliders = (props: DittoIconProps) => (
  <IconBase {...props}>
    <path d="M4.4 6.4 H19.6 M4.4 12 H19.6 M4.4 17.6 H19.6" />
    <rect class="di-dot" x="6.4" y="4.15" width="4.5" height="4.5" />
    <rect class="di-dot" x="13" y="9.75" width="4.5" height="4.5" />
    <rect class="di-dot" x="8" y="15.35" width="4.5" height="4.5" />
  </IconBase>
)

/** Square-dot event marker. */
export const IconCalendar = (props: DittoIconProps) => (
  <IconBase {...props}>
    <rect x="4.6" y="6.4" width="14.8" height="13" />
    <path d="M8.4 4.2 V8.6 M15.6 4.2 V8.6" />
    <rect class="di-dot" x="7.9" y="12.4" width="4.2" height="4.2" />
  </IconBase>
)
