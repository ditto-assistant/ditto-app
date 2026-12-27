import { queryData } from "@/lib/queryData"
import { createMemo } from "solid-js"
import { BrandIcon } from "@/components/shell/Brand"
import { useShellNavigation } from "@/components/shell/ShellNavigationContext"
import {
  identityDisplayName,
  identityInitials,
} from "@/components/shell/displayIdentity"
import { useAuth } from "@/hooks/useAuth"
import { useUser } from "@/hooks/useUser"
import { msg, useT } from "@/i18n"
import { userAvatarSrc } from "@/lib/userAvatar"

interface ProfileMenuProps {
  class?: string
  label?: string
}

/**
 * Narrow screens use one navigation drawer for destinations, chats and account
 * controls. Desktop keeps its persistent contextual sidebar.
 */
export default function ProfileMenu(props: ProfileMenuProps) {
  const navigation = useShellNavigation()
  const t = useT()

  return (
    <button
      type="button"
      class={`profile-menu-trigger ${props.class ?? ""}`}
      aria-label={props.label ?? t(msg("Open app menu"))}
      aria-haspopup="dialog"
      aria-controls="mobile-sidebar"
      aria-expanded={navigation.sidebarOpen() ? "true" : "false"}
      onClick={(event) => navigation.openSidebar(event.currentTarget)}
    >
      <BrandIcon name="sidebar" aria-hidden="true" />
    </button>
  )
}

export function useProfileIdentity() {
  const auth = useAuth()
  const { user } = auth
  const profile = useUser()

  // While Firebase auth or the user profile query is still loading on cold
  // boot, reuse the locally remembered identity for the active account so the
  // avatar photo and name paint on frame 0 instead of flashing "YA" initials.
  const remembered = createMemo(() => {
    const accounts = auth.accountSessions?.() ?? []
    const liveUid = user()?.uid
    if (liveUid) {
      return accounts.find((account) => account.uid === liveUid)
    }
    if (!auth.isLoading?.()) return undefined
    const activeID = auth.activeAccountID?.()
    if (!activeID) return undefined
    return accounts.find((account) => account.id === activeID)
  })

  // After an account switch the profile query still holds the last account's
  // data as a placeholder, which must not name or picture this one.
  const loading = () =>
    Boolean(auth.isLoading?.()) ||
    profile.isPending ||
    profile.isLoading ||
    profile.isPlaceholderData

  const name = createMemo(() => {
    if (loading()) {
      const saved = remembered()
      if (saved?.profile?.name) return saved.profile.name
      return identityDisplayName(
        {
          displayName: user()?.displayName ?? saved?.displayName,
          email: user()?.email ?? saved?.email,
        },
        "Your account"
      )
    }

    return identityDisplayName(
      {
        displayName: user()?.displayName,
        firstName: queryData(profile)?.firstName,
        lastName: queryData(profile)?.lastName,
        username: queryData(profile)?.handle || queryData(profile)?.username,
        email: queryData(profile)?.email || user()?.email,
      },
      "Your account"
    )
  })

  // The secondary line is the handle or nothing. It used to fall back to the
  // account email, which put every new (handle-less) user's address on
  // screen in the sidebar (DITTO-1795).
  const detail = createMemo(() => {
    if (loading()) {
      const savedHandle = remembered()?.profile?.handle
      return savedHandle ? `@${savedHandle.replace(/^@+/, "")}` : ""
    }
    const handle = queryData(profile)?.handle || queryData(profile)?.username
    return handle ? `@${handle.replace(/^@+/, "")}` : ""
  })

  const initials = createMemo(() => identityInitials(name(), "D"))

  // The uploaded Ditto avatar, else the sign-in provider's photo; undefined
  // leaves callers on the initials. Remembered photos fill only while auth or
  // profile is still loading so removing an avatar takes effect once settled.
  const avatarURL = createMemo(() => {
    const saved = remembered()
    const stillLoading = loading()
    return userAvatarSrc(
      (profile.isPlaceholderData ? undefined : queryData(profile)?.avatarURL) ??
        (stillLoading ? saved?.profile?.avatarURL : undefined),
      user()?.photoURL ?? (stillLoading ? saved?.photoURL : undefined)
    )
  })

  // Never show a remembered or placeholder balance during an account switch.
  const balance = createMemo(() =>
    user()?.uid &&
    !auth.isLoading?.() &&
    profile.isSuccess &&
    !profile.isPlaceholderData
      ? profile.data?.balance
      : undefined
  )

  return { avatarURL, balance, detail, initials, name }
}
