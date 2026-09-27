export type V2DisplayIdentity = {
  displayName?: string | null
  firstName?: string | null
  lastName?: string | null
  username?: string | null
  email?: string | null
}

function normalized(value: string | null | undefined): string {
  return value?.trim() ?? ""
}

export function v2DisplayName(
  identity: V2DisplayIdentity | null | undefined,
  fallback = "Ditto"
): string {
  const displayName = normalized(identity?.displayName)
  if (displayName) return displayName

  const profileName = [identity?.firstName, identity?.lastName]
    .map(normalized)
    .filter(Boolean)
    .join(" ")
  if (profileName) return profileName

  const username = normalized(identity?.username).replace(/^@+/, "")
  if (username) return username

  const email = normalized(identity?.email)
  const localPart = email.split("@")[0]?.trim()
  return localPart || fallback
}

export function v2Initials(
  identity: V2DisplayIdentity | string | null | undefined,
  fallback = "D"
): string {
  const label =
    typeof identity === "string"
      ? normalized(identity)
      : v2DisplayName(identity, fallback)
  const parts = label.split(/\s+/).map(normalized).filter(Boolean).slice(0, 2)
  const initials = parts.map((part) => part[0]?.toUpperCase()).join("")
  return initials || fallback.slice(0, 2).toUpperCase()
}
