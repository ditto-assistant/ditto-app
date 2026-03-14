import { Component, JSX } from "solid-js"

interface IconProps {
  class?: string
  size?: number
}

export const GmailIcon: Component<IconProps> = (props) => {
  const s = () => props.size ?? 24
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 48 48"
      width={s()}
      height={s()}
      class={props.class}
    >
      <path
        fill="#4caf50"
        d="M45,16.2l-5,2.75l-5,4.75L35,40h7c1.657,0,3-1.343,3-3V16.2z"
      />
      <path
        fill="#1e88e5"
        d="M3,16.2l3.614,1.71L13,23.7V40H6c-1.657,0-3-1.343-3-3V16.2z"
      />
      <polygon
        fill="#e53935"
        points="35,11.2 24,19.45 13,11.2 12,17 13,23.7 24,31.95 35,23.7 36,17"
      />
      <path
        fill="#c62828"
        d="M3,12.298V16.2l10,7.5V11.2L9.876,8.859C9.132,8.301,8.228,8,7.298,8h0C4.924,8,3,9.924,3,12.298z"
      />
      <path
        fill="#fbc02d"
        d="M45,12.298V16.2l-10,7.5V11.2l3.124-2.341C38.868,8.301,39.772,8,40.702,8h0 C43.076,8,45,9.924,45,12.298z"
      />
    </svg>
  )
}

export const CalendarIcon: Component<IconProps> = (props) => {
  const s = () => props.size ?? 24
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 48 48"
      width={s()}
      height={s()}
      class={props.class}
    >
      <rect width="36" height="36" x="6" y="6" fill="#1e88e5" rx="4" ry="4" />
      <path
        fill="#fff"
        d="M24 16a1 1 0 0 0-1 1v6.59l-4.71 4.7a1 1 0 1 0 1.42 1.42L24.41 25H31a1 1 0 0 0 0-2h-6v-6a1 1 0 0 0-1-1z"
      />
      <rect width="36" height="4" x="6" y="6" fill="#1565c0" rx="4" ry="0" />
      <circle cx="16" cy="6" r="2" fill="#fff" />
      <circle cx="32" cy="6" r="2" fill="#fff" />
    </svg>
  )
}

export const DocsIcon: Component<IconProps> = (props) => {
  const s = () => props.size ?? 24
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 48 48"
      width={s()}
      height={s()}
      class={props.class}
    >
      <path
        fill="#2196f3"
        d="M37,45H11c-1.657,0-3-1.343-3-3V6c0-1.657,1.343-3,3-3h19l10,10v29C40,43.657,38.657,45,37,45z"
      />
      <path fill="#bbdefb" d="M40,13H30V3L40,13z" />
      <path fill="#1565c0" d="M30 13L40 13 30 3z" />
      <path
        fill="#e3f2fd"
        d="M15 23H33V25H15zM15 27H33V29H15zM15 31H33V33H15zM15 35H25V37H15z"
      />
    </svg>
  )
}

export const SheetsIcon: Component<IconProps> = (props) => {
  const s = () => props.size ?? 24
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 48 48"
      width={s()}
      height={s()}
      class={props.class}
    >
      <path
        fill="#43a047"
        d="M37,45H11c-1.657,0-3-1.343-3-3V6c0-1.657,1.343-3,3-3h19l10,10v29C40,43.657,38.657,45,37,45z"
      />
      <path fill="#c8e6c9" d="M40,13H30V3L40,13z" />
      <path fill="#2e7d32" d="M30 13L40 13 30 3z" />
      <path
        fill="#e8f5e9"
        d="M31,23H17c-1.1,0-2,0.9-2,2v12c0,1.1,0.9,2,2,2h14c1.1,0,2-0.9,2-2V25C33,23.9,32.1,23,31,23z M23,37h-6v-4h6V37z M23,31h-6v-4h6V31z M31,37h-6v-4h6V37z M31,31h-6v-4h6V31z"
      />
    </svg>
  )
}

export const DriveIcon: Component<IconProps> = (props) => {
  const s = () => props.size ?? 24
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 48 48"
      width={s()}
      height={s()}
      class={props.class}
    >
      <path
        fill="#ffc107"
        d="M43.611,20.083H42V20H24v8h11.303c-1.649,4.657-6.08,8-11.303,8c-6.627,0-12-5.373-12-12 c0-6.627,5.373-12,12-12c3.059,0,5.842,1.154,7.961,3.039l5.657-5.657C34.046,6.053,29.268,4,24,4C12.955,4,4,12.955,4,24 c0,11.045,8.955,20,20,20c11.045,0,20-8.955,20-20C44,22.659,43.862,21.35,43.611,20.083z"
      />
      <path
        fill="#1e88e5"
        d="M17.07,14.73L7.12,28.04c1.81,5.17,5.85,9.27,10.98,11.2L28.17,26.17L17.07,14.73z"
      />
      <path
        fill="#4caf50"
        d="M24,4c-4.66,0-8.93,1.68-12.24,4.47L17.07,14.73L28.17,26.17l10.1-13.27C35.16,7.45,29.94,4,24,4z"
      />
      <path
        fill="#fbc02d"
        d="M38.27,12.9L28.17,26.17l-10.07,13.07c1.85,0.55,3.81,0.85,5.84,0.85c8.35,0,15.43-5.12,18.39-12.39 L38.27,12.9z"
      />
    </svg>
  )
}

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
