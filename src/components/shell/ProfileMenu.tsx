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
      return user()?.displayName || user()?.email || "Your account"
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

  const detail = createMemo(() => {
    if (profile.isPending || profile.isLoading) return user()?.email || ""
    const handle = queryData(profile)?.handle || queryData(profile)?.username
    return handle
      ? `@${handle.replace(/^@+/, "")}`
      : queryData(profile)?.email || user()?.email || ""
  })

  const initials = createMemo(() => identityInitials(name(), "D"))

  return { detail, initials, name }
}
