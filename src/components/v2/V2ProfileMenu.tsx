import { createMemo } from "solid-js"
import { useV2ShellNavigation } from "@/components/v2/V2ShellNavigationContext"
import { v2DisplayName, v2Initials } from "@/components/v2/v2DisplayIdentity"
import { useAuth } from "@/hooks/useAuth"
import { useUser } from "@/hooks/useUser"

interface V2ProfileMenuProps {
  class?: string
  label?: string
}

/**
 * The profile circle is the single entry point into the V2 navigation drawer.
 * Account actions live inside that drawer so the trigger never opens a competing
 * popover with a second copy of Profile, Settings, usage, and sign-out controls.
 */
export default function V2ProfileMenu(props: V2ProfileMenuProps) {
  const navigation = useV2ShellNavigation()
  const identity = useV2ProfileIdentity()

  return (
    <button
      type="button"
      class={`v2-profile-menu-trigger ${props.class ?? ""}`}
      aria-label={props.label ?? "Open sidebar"}
      aria-haspopup="dialog"
      onClick={navigation.openSidebar}
    >
      {identity.initials()}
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
