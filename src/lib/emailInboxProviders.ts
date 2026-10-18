export type EmailInboxProviderId = "gmail" | "outlook" | "yahoo" | "icloud"

export interface EmailInboxLink {
  id: EmailInboxProviderId
  /** Brand name; not translated. */
  name: string
  url: string
}

const CONSUMER_DOMAINS: Record<string, EmailInboxProviderId> = {
  "gmail.com": "gmail",
  "googlemail.com": "gmail",
  "outlook.com": "outlook",
  "hotmail.com": "outlook",
  "live.com": "outlook",
  "msn.com": "outlook",
  "yahoo.com": "yahoo",
  "ymail.com": "yahoo",
  "rocketmail.com": "yahoo",
  "icloud.com": "icloud",
  "me.com": "icloud",
  "mac.com": "icloud",
}

const PROVIDER_ORDER: EmailInboxProviderId[] = [
  "gmail",
  "outlook",
  "yahoo",
  "icloud",
]

function emailDomain(email: string): string {
  const at = email.lastIndexOf("@")
  return at < 0
    ? ""
    : email
        .slice(at + 1)
        .trim()
        .toLowerCase()
}

/** Country-code TLD, optionally behind co./com. (fr, co.uk, com.au). */
const REGIONAL_SUFFIX = /^(?:(?:co|com)\.)?[a-z]{2}$/

/** Matches regional variants such as hotmail.co.uk or yahoo.co.jp. */
function consumerProviderFor(domain: string): EmailInboxProviderId | null {
  if (Object.hasOwn(CONSUMER_DOMAINS, domain)) return CONSUMER_DOMAINS[domain]
  const dot = domain.indexOf(".")
  if (dot < 0 || !REGIONAL_SUFFIX.test(domain.slice(dot + 1))) return null
  const label = domain.slice(0, dot)
  if (label === "hotmail" || label === "outlook" || label === "live") {
    return "outlook"
  }
  if (label === "yahoo") return "yahoo"
  return null
}

function inboxLink(
  id: EmailInboxProviderId,
  email: string,
  consumer: boolean
): EmailInboxLink {
  switch (id) {
    case "gmail":
      // authuser picks the matching signed-in Google account, which matters
      // for Workspace users who are also signed in to a personal account.
      return {
        id,
        name: "Gmail",
        url: `https://mail.google.com/mail/u/?authuser=${encodeURIComponent(email)}`,
      }
    case "outlook":
      return {
        id,
        name: "Outlook",
        url: consumer
          ? "https://outlook.live.com/mail/"
          : "https://outlook.office.com/mail/",
      }
    case "yahoo":
      return { id, name: "Yahoo Mail", url: "https://mail.yahoo.com/" }
    case "icloud":
      return { id, name: "iCloud Mail", url: "https://www.icloud.com/mail/" }
  }
}

/**
 * Web inboxes to offer after signup. A recognised consumer domain gets just
 * its own provider; anything else (custom and work domains, which are usually
 * Google Workspace or Microsoft 365) gets every provider, most likely first.
 */
export function emailInboxLinks(email: string): EmailInboxLink[] {
  const trimmed = email.trim()
  const known = consumerProviderFor(emailDomain(trimmed))
  if (known) return [inboxLink(known, trimmed, true)]
  return PROVIDER_ORDER.map((id) => inboxLink(id, trimmed, false))
}
