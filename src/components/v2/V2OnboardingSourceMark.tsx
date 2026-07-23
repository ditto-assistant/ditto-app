import type { JSX } from "solid-js"

export type V2OnboardingSource =
  | "telegram"
  | "slack"
  | "messages"
  | "gmail"
  | "drive"
  | "dropbox"
  | "github"
  | "docs"
  | "sheets"
  | "files"
  | "google"
  | "claude"
  | "openclaw"
  | "mcp"
  | "more"

export const V2_ONBOARDING_SOURCE_LABELS: Record<V2OnboardingSource, string> = {
  telegram: "Telegram",
  slack: "Slack",
  messages: "Messages",
  gmail: "Gmail",
  drive: "Google Drive",
  dropbox: "Dropbox",
  github: "GitHub",
  docs: "Google Docs",
  sheets: "Google Sheets",
  files: "Local Files",
  google: "Google",
  claude: "Claude Code",
  openclaw: "OpenClaw",
  mcp: "MCP clients",
  more: "More supported connections",
}

export default function V2OnboardingSourceMark(props: {
  source: V2OnboardingSource
  class?: string
  style?: JSX.CSSProperties | string
}): JSX.Element {
  const label = () => V2_ONBOARDING_SOURCE_LABELS[props.source]

  return (
    <span
      class={`v2-onboarding-source-logo ${props.class ?? ""}`}
      role="img"
      aria-label={label()}
      title={label()}
      style={props.style}
    >
      {sourceArtwork(props.source)}
    </span>
  )
}

function sourceArtwork(source: V2OnboardingSource): JSX.Element {
  switch (source) {
    case "telegram":
      return (
        <svg viewBox="0 0 48 48" aria-hidden="true">
          <circle cx="24" cy="24" r="23" fill="#229ed9" />
          <path
            fill="#fff"
            d="M11 23.6 35.8 14c1.2-.4 2.2.3 1.8 2.1l-4.2 20c-.3 1.4-1.2 1.8-2.4 1.1l-6.4-4.7-3.1 3c-.3.3-.6.6-1.3.6l.5-6.5 11.8-10.7c.5-.5-.1-.7-.8-.3L17.1 27.8l-6.3-2c-1.4-.4-1.4-1.4.2-2.2Z"
          />
        </svg>
      )
    case "slack":
      return (
        <svg viewBox="0 0 48 48" aria-hidden="true">
          <path
            d="M18.4 5.5a5 5 0 0 1 5 5v5h-5a5 5 0 1 1 0-10Z"
            fill="#36c5f0"
          />
          <path d="M15.5 18.4v5h-5a5 5 0 1 1 5-5Z" fill="#36c5f0" />
          <path
            d="M42.5 18.4a5 5 0 0 1-5 5h-5v-5a5 5 0 1 1 10 0Z"
            fill="#2eb67d"
          />
          <path d="M29.6 15.5h-5v-5a5 5 0 1 1 5 5Z" fill="#2eb67d" />
          <path
            d="M29.6 42.5a5 5 0 0 1-5-5v-5h5a5 5 0 1 1 0 10Z"
            fill="#ecb22e"
          />
          <path d="M32.5 29.6v-5h5a5 5 0 1 1-5 5Z" fill="#ecb22e" />
          <path
            d="M5.5 29.6a5 5 0 0 1 5-5h5v5a5 5 0 1 1-10 0Z"
            fill="#e01e5a"
          />
          <path d="M18.4 32.5h5v5a5 5 0 1 1-5-5Z" fill="#e01e5a" />
        </svg>
      )
    case "messages":
      return (
        <svg viewBox="0 0 48 48" aria-hidden="true">
          <rect x="2" y="2" width="44" height="44" rx="12" fill="#22c55e" />
          <path
            fill="#fff"
            d="M24 11c-8.3 0-15 5.5-15 12.3 0 3.9 2.2 7.4 5.6 9.7-.4 1.9-1.4 3.8-2.9 5 .3.2.6.2.9.2 2.5-.4 4.9-1.4 6.8-2.9 1.5.4 3 .6 4.6.6 8.3 0 15-5.5 15-12.6S32.3 11 24 11Z"
          />
        </svg>
      )
    case "gmail":
      return (
        <svg viewBox="0 0 48 48" aria-hidden="true">
          <path fill="#4285f4" d="M4 13v28h8V19.4Z" />
          <path fill="#34a853" d="M36 19.4V41h8V13Z" />
          <path fill="#fbbc04" d="M36 7v12.4L44 13v-3c0-3.5-4-5.5-6.8-3.4Z" />
          <path fill="#ea4335" d="M12 19.4V7l12 9 12-9v12.4l-12 9Z" />
          <path
            fill="#c5221f"
            d="M4 10v3l8 6.4V7L9.2 4.9C6.4 2.8 4 6.5 4 10Z"
          />
        </svg>
      )
    case "drive":
      return (
        <svg viewBox="0 0 48 48" aria-hidden="true">
          <path d="M18 5h12l13 22H31Z" fill="#ffc107" />
          <path d="M18 5 5 28l6 10 13-22Z" fill="#0f9d58" />
          <path d="M11 38h26l6-11H18Z" fill="#4285f4" />
        </svg>
      )
    case "dropbox":
      return (
        <svg viewBox="0 0 48 48" aria-hidden="true">
          <g fill="#0061ff">
            <path d="m14 7 10 7-10 7-10-7Z" />
            <path d="m34 7 10 7-10 7-10-7Z" />
            <path d="m14 23 10 7-10 7-10-7Z" />
            <path d="m34 23 10 7-10 7-10-7Z" />
            <path d="m24 32 10 7-10 6-10-6Z" />
          </g>
        </svg>
      )
    case "github":
      return (
        <svg viewBox="0 0 48 48" aria-hidden="true">
          <circle cx="24" cy="24" r="23" fill="#111" />
          <path
            fill="#fff"
            d="M24 10a14 14 0 0 0-4.4 27.3c.7.1 1-.3 1-.7v-2.5c-4 .9-4.9-1.7-4.9-1.7-.7-1.7-1.6-2.1-1.6-2.1-1.3-.9.1-.9.1-.9 1.5.1 2.2 1.5 2.2 1.5 1.3 2.2 3.4 1.6 4.3 1.2.1-.9.5-1.6.9-2-3.2-.4-6.6-1.6-6.6-7a5.5 5.5 0 0 1 1.5-3.8c-.2-.4-.7-1.9.1-3.8 0 0 1.2-.4 3.9 1.5a13.5 13.5 0 0 1 7 0c2.7-1.9 3.9-1.5 3.9-1.5.8 1.9.3 3.4.1 3.8A5.5 5.5 0 0 1 33 23c0 5.4-3.4 6.6-6.6 7 .5.5 1 1.4 1 2.8v4.1c0 .4.3.8 1 .7A14 14 0 0 0 24 10Z"
          />
        </svg>
      )
    case "docs":
      return (
        <svg viewBox="0 0 48 48" aria-hidden="true">
          <path d="M11 3h18l9 9v33H11Z" fill="#4285f4" />
          <path d="M29 3v10h9" fill="#aecbfa" />
          <path
            d="M17 23h15M17 29h15M17 35h11"
            stroke="#fff"
            stroke-width="3"
            stroke-linecap="round"
          />
        </svg>
      )
    case "sheets":
      return (
        <svg viewBox="0 0 48 48" aria-hidden="true">
          <path d="M11 3h18l9 9v33H11Z" fill="#0f9d58" />
          <path d="M29 3v10h9" fill="#87ceac" />
          <path
            d="M17 22h15v14H17Z"
            fill="none"
            stroke="#fff"
            stroke-width="2.5"
          />
          <path d="M24.5 22v14M17 29h15" stroke="#fff" stroke-width="2" />
        </svg>
      )
    case "files":
      return (
        <svg viewBox="0 0 48 48" aria-hidden="true">
          <path
            d="M5 14a5 5 0 0 1 5-5h11l5 6h12a5 5 0 0 1 5 5v18a5 5 0 0 1-5 5H10a5 5 0 0 1-5-5Z"
            fill="#737373"
          />
        </svg>
      )
    case "google":
      return (
        <svg viewBox="0 0 48 48" aria-hidden="true">
          <path
            fill="#ffc107"
            d="M43.6 20H42V20H24v8h11.3A12 12 0 0 1 13 31l-6.6 5.1A20 20 0 1 0 44 24c0-1.4-.1-2.7-.4-4Z"
          />
          <path
            fill="#ff3d00"
            d="m6.4 11.9 6.6 4.9A12 12 0 0 1 24 10c3 0 5.7 1.1 7.8 3l5.7-5.7A20 20 0 0 0 6.4 11.9Z"
          />
          <path
            fill="#4caf50"
            d="M24 44c5.2 0 9.9-2 13.5-5.1l-6.2-5.2A12 12 0 0 1 13 31l-6.6 5.1A20 20 0 0 0 24 44Z"
          />
          <path
            fill="#1976d2"
            d="M43.6 20H24v8h11.3a12 12 0 0 1-4 5.7l6.2 5.2C41.4 35.3 44 30 44 24c0-1.4-.1-2.7-.4-4Z"
          />
        </svg>
      )
    case "claude":
      return (
        <svg viewBox="0 0 48 48" aria-hidden="true">
          <rect x="2" y="2" width="44" height="44" rx="11" fill="#f0eadf" />
          <path
            fill="#c96442"
            d="M26.2 8h-4.4l-1.1 9.4-8.1-5.1-2.2 3.8 7.6 4.2-7.6 4.2 2.2 3.8 8.1-5.1 1.1 9.4h4.4l1.1-9.4 8.1 5.1 2.2-3.8-7.6-4.2 7.6-4.2-2.2-3.8-8.1 5.1Z"
          />
        </svg>
      )
    case "openclaw":
      return (
        <svg viewBox="0 0 48 48" aria-hidden="true">
          <path
            d="M24 6c-12 0-18 10-18 18 0 8 6 16 12 18v4h4v-4s2 .8 4 0v4h4v-4c6-2 12-10 12-18S36 6 24 6Z"
            fill="#ef4444"
          />
          <path
            d="M8 20c-6-2-8 2-6 6s6 2 8-2c1-3 0-4-2-4Zm32 0c6-2 8 2 6 6s-6 2-8-2c-1-3 0-4 2-4Z"
            fill="#b91c1c"
          />
          <circle cx="18" cy="18" r="3" fill="#050810" />
          <circle cx="30" cy="18" r="3" fill="#050810" />
          <circle cx="19" cy="17" r="1" fill="#2dd4bf" />
          <circle cx="31" cy="17" r="1" fill="#2dd4bf" />
        </svg>
      )
    case "mcp":
      return (
        <svg viewBox="0 0 48 48" aria-hidden="true">
          <path
            d="M15 13h18M15 35h18M14 14l20 20M34 14 14 34"
            fill="none"
            stroke="currentColor"
            stroke-width="4"
            stroke-linecap="round"
          />
          <circle
            cx="12"
            cy="12"
            r="6"
            fill="var(--v2-surface)"
            stroke="currentColor"
            stroke-width="3"
          />
          <circle
            cx="36"
            cy="12"
            r="6"
            fill="var(--v2-surface)"
            stroke="currentColor"
            stroke-width="3"
          />
          <circle
            cx="12"
            cy="36"
            r="6"
            fill="var(--v2-surface)"
            stroke="currentColor"
            stroke-width="3"
          />
          <circle
            cx="36"
            cy="36"
            r="6"
            fill="var(--v2-surface)"
            stroke="currentColor"
            stroke-width="3"
          />
        </svg>
      )
    case "more":
      return <span aria-hidden="true">+</span>
  }
}
