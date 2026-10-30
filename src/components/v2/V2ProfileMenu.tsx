import { queryData } from "@/lib/queryData"
import { createMemo } from "solid-js"
import { V2Icon } from "@/components/v2/V2Brand"
import { useV2ShellNavigation } from "@/components/v2/V2ShellNavigationContext"
import { v2DisplayName, v2Initials } from "@/components/v2/v2DisplayIdentity"
import { useAuth } from "@/hooks/useAuth"
import { useUser } from "@/hooks/useUser"
import { msg, useT } from "@/i18n"

interface V2ProfileMenuProps {
  class?: string
  label?: string
}

/**
 * Narrow screens use one navigation drawer for destinations, chats and account
 * controls. Desktop keeps its persistent contextual sidebar.
 */
export default function V2ProfileMenu(props: V2ProfileMenuProps) {
  const navigation = useV2ShellNavigation()
  const t = useT()

  return (
    <button
      type="button"
      class={`v2-profile-menu-trigger ${props.class ?? ""}`}
      aria-label={props.label ?? t(msg("Open app menu"))}
      aria-haspopup="dialog"
      aria-controls="v2-mobile-sidebar"
      aria-expanded={navigation.sidebarOpen() ? "true" : "false"}
      onClick={(event) => navigation.openSidebar(event.currentTarget)}
    >
      <V2Icon name="sidebar" aria-hidden="true" />
    </button>
  )
}

export function useV2ProfileIdentity() {
  const { user } = useAuth()
  const profile = useUser()

  const name = createMemo(() => {
    if (profile.isPending || profile.isLoading) {
      return user()?.displayName || user()?.email || "Your account"
    }

    return v2DisplayName(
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

  const initials = createMemo(() => v2Initials(name(), "D"))

  return { detail, initials, name }
}
