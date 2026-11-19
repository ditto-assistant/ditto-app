import type { AccountExport } from "@/api/accountExports"

/** "p•••@example.com", matching how the backend masks the recipient. */
export function maskEmail(address: string | null | undefined): string {
  const at = address?.lastIndexOf("@") ?? -1
  if (!address || at <= 0) return ""
  return address.slice(0, 1) + "•••" + address.slice(at)
}

/** What the card shows for the newest export. */
export type FullExportView =
  | "none"
  | "preparing"
  | "sending"
  | "sent"
  | "expired"
  | "failed"

export function fullExportView(
  latest: AccountExport | undefined
): FullExportView {
  if (!latest) return "none"
  switch (latest.status) {
    case "requested":
    case "building":
      return "preparing"
    case "ready":
      return latest.emailedAt ? "sent" : "sending"
    case "expired":
      return "expired"
    case "failed":
      return "failed"
  }
}
