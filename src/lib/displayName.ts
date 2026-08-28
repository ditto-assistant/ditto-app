/**
 * Split a provider display name ("Ada Lovelace King") into first and last name.
 *
 * The last name is everything after the first token, not the second one. The
 * signup path used `split(" ")[1]`, which silently truncated every name with
 * more than two parts, while Settings used the full remainder — so the name a
 * Google account arrived with did not survive a round trip through its own app.
 */
function nameParts(displayName: string | null | undefined): string[] {
  return (displayName ?? "").trim().split(/\s+/).filter(Boolean)
}

export function firstNameFromDisplayName(
  displayName: string | null | undefined
): string {
  return nameParts(displayName)[0] ?? ""
}

export function lastNameFromDisplayName(
  displayName: string | null | undefined
): string {
  return nameParts(displayName).slice(1).join(" ")
}
