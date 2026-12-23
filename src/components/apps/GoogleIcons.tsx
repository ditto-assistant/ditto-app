import gmailSvg from "@/components/apps/google-icons/gmail.svg?raw"
import googleCalendarSvg from "@/components/apps/google-icons/google-calendar.svg?raw"
import googleDocsSvg from "@/components/apps/google-icons/google-docs.svg?raw"
import googleDriveSvg from "@/components/apps/google-icons/google-drive.svg?raw"
import googleSheetsSvg from "@/components/apps/google-icons/google-sheets.svg?raw"
import { Component, omit } from "solid-js"
import { msg, useT } from "@/i18n"
import type { JSX } from "@solidjs/web"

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
    const t = useT()
    const rest = omit(props as IconSpanProps, "class", "size")

    return (
      <span
        innerHTML={svgContent}
        class={`${props.class || ""} inline-flex items-center justify-center align-middle [&>svg]:h-full [&>svg]:w-full`}
        style={{
          width: `${props.size ?? 24}px`,
          height: `${props.size ?? 24}px`,
        }}
        role="img"
        aria-label={t(msg("{{name}} logo"), { name })}
        {...rest}
      />
    )
  }
}

const GmailIcon = createGoogleIcon(gmailSvg, "Gmail")

const CalendarIcon = createGoogleIcon(googleCalendarSvg, "Google Calendar")

const DocsIcon = createGoogleIcon(googleDocsSvg, "Google Docs")

const SheetsIcon = createGoogleIcon(googleSheetsSvg, "Google Sheets")

const DriveIcon = createGoogleIcon(googleDriveSvg, "Google Drive")

/** Map of app ID to icon component */
export const GOOGLE_APP_ICONS: Record<string, Component<IconProps>> = {
  gmail: GmailIcon,
  calendar: CalendarIcon,
  docs: DocsIcon,
  sheets: SheetsIcon,
  drive: DriveIcon,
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
}

export const GOOGLE_APPS: AppInfo[] = [
  {
    id: "gmail",
    name: "Gmail",
    toolCount: 1,
    description: msg("Send emails on your behalf"),
    settingsKey: "gmailEnabled",
  },
  {
    id: "calendar",
    name: "Calendar",
    toolCount: 5,
    description: msg("List, create, update and search calendar events"),
    settingsKey: "calendarEnabled",
  },
  {
    id: "docs",
    name: "Docs",
    toolCount: 4,
    description: msg("Create, read, update and search Google Docs"),
    settingsKey: "docsEnabled",
  },
  {
    id: "sheets",
    name: "Sheets",
    toolCount: 4,
    description: msg("Create, read, update and search spreadsheets"),
    settingsKey: "sheetsEnabled",
  },
  {
    id: "drive",
    name: "Drive",
    toolCount: 4,
    description: msg("List, search, upload and download files"),
    settingsKey: "driveEnabled",
  },
]
