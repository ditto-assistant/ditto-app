import gmailSvg from "@/components/apps/google-icons/gmail.svg?raw"
import googleCalendarSvg from "@/components/apps/google-icons/google-calendar.svg?raw"
import googleDocsSvg from "@/components/apps/google-icons/google-docs.svg?raw"
import googleDriveSvg from "@/components/apps/google-icons/google-drive.svg?raw"
import googleSheetsSvg from "@/components/apps/google-icons/google-sheets.svg?raw"
import { Component, type JSX, splitProps } from "solid-js"

interface IconProps {
  class?: string
  size?: number
}

type IconSpanProps = IconProps & JSX.HTMLAttributes<HTMLSpanElement>

function createGoogleIcon(
  svgContent: string,
  name: string
): Component<IconProps> {
  return (props) => {
    const [local, rest] = splitProps(props as IconSpanProps, ["class", "size"])

    return (
      <span
        innerHTML={svgContent}
        class={`${local.class || ""} inline-flex items-center justify-center align-middle [&>svg]:h-full [&>svg]:w-full`}
        style={{
          width: `${local.size ?? 24}px`,
          height: `${local.size ?? 24}px`,
        }}
        role="img"
        aria-label={`${name} logo`}
        {...rest}
      />
    )
  }
}

export const GmailIcon = createGoogleIcon(gmailSvg, "Gmail")

export const CalendarIcon = createGoogleIcon(
  googleCalendarSvg,
  "Google Calendar"
)

export const DocsIcon = createGoogleIcon(googleDocsSvg, "Google Docs")

export const SheetsIcon = createGoogleIcon(googleSheetsSvg, "Google Sheets")

export const DriveIcon = createGoogleIcon(googleDriveSvg, "Google Drive")

export const GoogleHomeIcon: Component<IconProps> = (props) => {
  const s = () => props.size ?? 24
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 48 48"
      width={s()}
      height={s()}
      class={props.class}
    >
      <path fill="#ffc107" d="M24 4L6 20h4v20h28V20h4L24 4z" />
      <path fill="#ff9800" d="M24 4L6 20h4v20h12V28h4v12h12V20h4L24 4z" />
      <path fill="#fff" d="M24 28a4 4 0 1 0 0-8 4 4 0 0 0 0 8z" />
      <circle cx="24" cy="24" r="2" fill="#4caf50" />
    </svg>
  )
}

/** Map of app ID to icon component */
export const GOOGLE_APP_ICONS: Record<string, Component<IconProps>> = {
  gmail: GmailIcon,
  calendar: CalendarIcon,
  docs: DocsIcon,
  sheets: SheetsIcon,
  drive: DriveIcon,
  home: GoogleHomeIcon,
}

/** App metadata for display */
export interface AppInfo {
  id: string
  name: string
  toolCount: number
  description: string
  settingsKey: keyof GoogleAppToggles
}

export interface GoogleAppToggles {
  gmailEnabled: boolean
  calendarEnabled: boolean
  docsEnabled: boolean
  sheetsEnabled: boolean
  driveEnabled: boolean
  homeEnabled: boolean
}

export const GOOGLE_APPS: AppInfo[] = [
  {
    id: "gmail",
    name: "Gmail",
    toolCount: 5,
    description: "Search, read, send emails and manage drafts",
    settingsKey: "gmailEnabled",
  },
  {
    id: "calendar",
    name: "Calendar",
    toolCount: 5,
    description: "List, create, update and search calendar events",
    settingsKey: "calendarEnabled",
  },
  {
    id: "docs",
    name: "Docs",
    toolCount: 4,
    description: "Create, read, update and search Google Docs",
    settingsKey: "docsEnabled",
  },
  {
    id: "sheets",
    name: "Sheets",
    toolCount: 4,
    description: "Create, read, update and search spreadsheets",
    settingsKey: "sheetsEnabled",
  },
  {
    id: "drive",
    name: "Drive",
    toolCount: 4,
    description: "List, search, upload and download files",
    settingsKey: "driveEnabled",
  },
  {
    id: "home",
    name: "Google Home",
    toolCount: 7,
    description: "Control smart home devices and query state",
    settingsKey: "homeEnabled",
  },
]
