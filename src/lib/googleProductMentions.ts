import type { ComposioApp } from "@/api/composio"
import { msg, type TranslateFn } from "@/i18n"
import { appMentionToken } from "@/lib/contextMentions"

/** The toolkit behind one Google sign-in for every product. Its provider name
 * ("Google Super") is never shown; people see "Google" or the product. */
export const GOOGLE_SUPER_SLUG = "googlesuper"

/** The older Google connection's switches (`GET /google/status`). */
export interface OlderGoogleConnection {
  isConnected: boolean
  gmailEnabled: boolean
  calendarEnabled: boolean
  docsEnabled: boolean
  sheetsEnabled: boolean
  driveEnabled: boolean
}

interface GoogleProduct {
  slug: string
  name: string
  detail: string
  iconUrl?: string
  /** The older connection's switch for this product, where it has one. */
  olderSwitch?: Exclude<keyof OlderGoogleConnection, "isConnected">
}

/**
 * The Google products a person can mention on their own. The backend finds each
 * one's tools in whichever connection has them (its `googleProducts` list).
 */
export const GOOGLE_PRODUCTS: readonly GoogleProduct[] = [
  {
    slug: "gmail",
    name: "Gmail",
    detail: msg("Email in your Google account"),
    iconUrl: "/google-services/gmail.svg",
    olderSwitch: "gmailEnabled",
  },
  {
    slug: "googlecalendar",
    name: "Google Calendar",
    detail: msg("Events and free time"),
    iconUrl: "/google-services/calendar.svg",
    olderSwitch: "calendarEnabled",
  },
  {
    slug: "googledrive",
    name: "Google Drive",
    detail: msg("Files and folders"),
    iconUrl: "/google-services/drive.svg",
    olderSwitch: "driveEnabled",
  },
  {
    slug: "googledocs",
    name: "Google Docs",
    detail: msg("Documents"),
    iconUrl: "/google-services/docs.svg",
    olderSwitch: "docsEnabled",
  },
  {
    slug: "googlesheets",
    name: "Google Sheets",
    detail: msg("Spreadsheets"),
    iconUrl: "/google-services/sheets.svg",
    olderSwitch: "sheetsEnabled",
  },
  {
    slug: "googleslides",
    name: "Google Slides",
    detail: msg("Presentations"),
    iconUrl: "/google-services/slides.svg",
  },
  {
    slug: "googlemeet",
    name: "Google Meet",
    detail: msg("Meetings and recordings"),
    iconUrl: "/google-services/meet.svg",
  },
  { slug: "googletasks", name: "Google Tasks", detail: msg("To-do lists") },
]

const PRODUCT_SLUGS: ReadonlySet<string> = new Set(
  GOOGLE_PRODUCTS.map((product) => product.slug)
)

/**
 * Whether an app's own row is replaced by the product rows: a product, or the
 * one Google sign-in, which people know by its products and not by a name.
 */
export const isGoogleMentionSlug = (slug: string): boolean =>
  slug === GOOGLE_SUPER_SLUG || PRODUCT_SLUGS.has(slug)

/**
 * One @ mention per Google product the person can reach, however it is
 * connected: on its own, through the one Google sign-in, or through the older
 * Google connection. Someone with all three still sees Gmail once.
 */
export function googleProductMentionOptions(
  connectedApps: readonly ComposioApp[],
  older: OlderGoogleConnection | undefined,
  t: TranslateFn
) {
  const connected = new Map(connectedApps.map((app) => [app.slug, app]))
  const oneSignIn = connected.has(GOOGLE_SUPER_SLUG)
  return GOOGLE_PRODUCTS.filter(
    ({ slug, olderSwitch }) =>
      oneSignIn ||
      connected.has(slug) ||
      (!!older?.isConnected && !!olderSwitch && older[olderSwitch])
  ).map((product) => {
    const token = appMentionToken(product.slug)
    const iconUrl = product.iconUrl ?? connected.get(product.slug)?.iconUrl
    return {
      key: `app:${product.slug}`,
      kind: "app" as const,
      label: product.name,
      detail: t(product.detail),
      token,
      iconUrl,
      iconKind: iconUrl ? undefined : ("google" as const),
      contextMention: { type: "app" as const, id: product.slug, token },
    }
  })
}
