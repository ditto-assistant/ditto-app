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
  const { user } = useAuth()
  const profile = useUser()

  const name = createMemo(() => {
    if (profile.isPending || profile.isLoading) {
      return identityDisplayName(
        { displayName: user()?.displayName, email: user()?.email },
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
    if (profile.isPending || profile.isLoading) return ""
    const handle = queryData(profile)?.handle || queryData(profile)?.username
    return handle ? `@${handle.replace(/^@+/, "")}` : ""
  })

  const initials = createMemo(() => identityInitials(name(), "D"))

  // The uploaded Ditto avatar, else the sign-in provider's photo; undefined
  // leaves callers on the initials.
  const avatarURL = createMemo(() =>
    userAvatarSrc(queryData(profile)?.avatarURL, user()?.photoURL)
  )

  return { avatarURL, detail, initials, name }
}
