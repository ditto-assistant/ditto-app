import { createMemo } from "solid-js"
import { V2Icon } from "@/components/v2/V2Brand"
import { useV2ShellNavigation } from "@/components/v2/V2ShellNavigationContext"
import { v2DisplayName, v2Initials } from "@/components/v2/v2DisplayIdentity"
import { useAuth } from "@/hooks/useAuth"
import { useUser } from "@/hooks/useUser"

interface V2ProfileMenuProps {
  class?: string
  label?: string
}

/**
 * The sidebar glyph opens the shared V2 navigation on narrow screens. Desktop
 * keeps that same sidebar body visible, so there is no separate rail or
 * profile-menu interaction model to learn.
 */
export default function V2ProfileMenu(props: V2ProfileMenuProps) {
  const navigation = useV2ShellNavigation()

  return (
    <button
      type="button"
      class={`v2-profile-menu-trigger ${props.class ?? ""}`}
      aria-label={props.label ?? "Open sidebar"}
      aria-haspopup="dialog"
      aria-controls="v2-mobile-sidebar"
      aria-expanded={navigation.sidebarOpen()}
      onClick={navigation.openSidebar}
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
        firstName: profile.data?.firstName,
        lastName: profile.data?.lastName,
        username: profile.data?.handle || profile.data?.username,
        email: profile.data?.email || user()?.email,
      },
      "Your account"
    )
  })

  const detail = createMemo(() => {
    if (profile.isPending || profile.isLoading) return user()?.email || ""
    const handle = profile.data?.handle || profile.data?.username
    return handle
      ? `@${handle.replace(/^@+/, "")}`
      : profile.data?.email || user()?.email || ""
  })

  const initials = createMemo(() => v2Initials(name(), "D"))

  return { detail, initials, name }
}
