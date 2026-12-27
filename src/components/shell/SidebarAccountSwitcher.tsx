import { Check, Loader2, LogOut, UserPlus } from "lucide-solid"
import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import { endedSessionMessage } from "@/components/AccountIdentity"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuItemIndicator,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu"
import {
  identityDisplayName,
  identityInitials,
} from "@/components/shell/displayIdentity"
import { useAuth } from "@/hooks/useAuth"
import { useUser } from "@/hooks/useUser"
import { msg, T, useT } from "@/i18n"
import { AccountSessionEndedError } from "@/lib/accountSessionEnded"
import { notifyError } from "@/lib/errors"
import {
  type DittoAccountSession,
  rememberAccountProfile,
} from "@/lib/firebase"
import { queryData } from "@/lib/queryData"
import { deferSurfaceLeave } from "@/lib/surfaceLeaveGuard"
import { toast } from "@/lib/toast"
import { userAvatarSrc } from "@/lib/userAvatar"
import { showDemoHandoff } from "@/simulator/demoHandoff"

/** One signed-in account as the sidebar menu shows it. */
export interface SidebarAccountRow {
  id: string
  name: string
  /** "@handle", the address when it is needed to tell accounts apart, or "". */
  detail: string
  avatarURL: string | undefined
  initials: string
}

const handleLabel = (handle: string | null | undefined): string => {
  const value = handle?.trim().replace(/^@+/, "")
  return value ? `@${value}` : ""
}

/**
 * Builds the menu rows. The active account uses the live profile the sidebar
 * already shows; every other account uses what the registry recorded while it
 * was active, since its profile cannot be read without switching to it.
 *
 * The secondary line is the handle. Without one, the address is shown only
 * when more than one account is listed, where it is what tells them apart
 * (DITTO-1795: never put the address on screen for nothing).
 */
export function sidebarAccountRows(input: {
  accounts: DittoAccountSession[]
  activeAccountID: string
  active: { name: string; detail: string; avatarURL: string | undefined }
  fallbackName: string
}): SidebarAccountRow[] {
  const listed = input.accounts.length > 1
  return input.accounts.map((account) => {
    const isActive = account.id === input.activeAccountID
    const name = isActive
      ? input.active.name
      : account.profile?.name ||
        identityDisplayName(
          { displayName: account.displayName, email: account.email },
          input.fallbackName
        )
    const handle = isActive
      ? input.active.detail
      : handleLabel(account.profile?.handle)
    const email = account.email?.trim() ?? ""
    const detail = handle || (listed && email && email !== name ? email : "")
    return {
      id: account.id,
      name,
      detail,
      avatarURL: isActive
        ? input.active.avatarURL
        : userAvatarSrc(account.profile?.avatarURL, account.photoURL),
      initials: identityInitials(name, "D"),
    }
  })
}

/**
 * Keeps the registry's copy of the active account's profile identity current,
 * so it is still there to show once another account is active. Reads the
 * profile cache entry for the active uid only (`useUser` serves `data` from
 * `["user", uid]`), so one account's profile can never be written onto
 * another's entry.
 */
export function useRecordActiveAccountProfile() {
  const { user } = useAuth()
  const profile = useUser()
  createEffect(
    () => {
      const authUser = user()
      if (!authUser || profile.isPending || profile.isError) return undefined
      const data = queryData(profile)
      if (!data) return undefined
      const handle = (data.handle || data.username || "").replace(/^@+/, "")
      return {
        uid: authUser.uid,
        name:
          identityDisplayName(
            {
              displayName: authUser.displayName,
              firstName: data.firstName,
              lastName: data.lastName,
              username: handle,
              email: data.email || authUser.email,
            },
            ""
          ) || null,
        handle: handle || null,
        avatarURL: userAvatarSrc(data.avatarURL, authUser.photoURL) ?? null,
      }
    },
    (recorded) => {
      if (!recorded) return
      const { uid, ...identity } = recorded
      rememberAccountProfile(uid, identity)
    }
  )
}

function AccountRowAvatar(props: { row: SidebarAccountRow }) {
  const [failed, setFailed] = createSignal(false)
  createEffect(
    () => props.row.avatarURL,
    () => {
      setFailed(false)
    }
  )
  return (
    <span class="studio-avatar studio-account-row-avatar" aria-hidden="true">
      <Show
        when={props.row.avatarURL && !failed()}
        fallback={props.row.initials}
      >
        <img src={props.row.avatarURL} alt="" onError={() => setFailed(true)} />
      </Show>
    </span>
  )
}

/**
 * The signed-in accounts section of the sidebar account menu (DITTO-2482):
 * every account this device holds, the active one checked, and Add another
 * account. Switching goes through `useAuth().switchAccount`, the same path as
 * Settings ▸ Account, so a switch resets account-scoped state the same way
 * everywhere (query keys carry the uid; threads, drafts, sockets and the
 * active graph reset on `accountScopedStateVersion`).
 *
 * The menu stays open while a switch is in flight and closes when it lands,
 * so a slow token refresh shows progress on the row instead of a menu that
 * vanished with nothing changed.
 */
export function SidebarAccountSwitcher(props: {
  active: { name: string; detail: string; avatarURL: string | undefined }
  children?: JSX.Element
  onClose: () => void
  /** Leaves out the list while it would only repeat the active account. */
  hideOnlyAccount?: boolean
  onNavigate?: () => void
}) {
  const t = useT()
  const {
    user,
    accountSessions,
    activeAccountID,
    switchAccount,
    addAccount,
    signOut,
    signOutAll,
  } = useAuth()
  const [switchingAccountID, setSwitchingAccountID] = createSignal<
    string | null
  >(null)
  const [addingAccount, setAddingAccount] = createSignal(false)
  const pending = () => switchingAccountID() !== null || addingAccount()

  // The active account can be signed in before it reaches the registry (the
  // auth listener writes it a moment later); list it anyway.
  const accounts = createMemo<DittoAccountSession[]>(() => {
    const saved = accountSessions()
    const activeID = activeAccountID()
    if (saved.some((account) => account.id === activeID)) return saved
    const authUser = user()
    if (!authUser) return saved
    return [
      {
        id: activeID,
        uid: authUser.uid,
        email: authUser.email,
        displayName: authUser.displayName,
        photoURL: authUser.photoURL,
        lastActiveAt: Date.now(),
      },
      ...saved.filter((account) => account.uid !== authUser.uid),
    ]
  })

  const rows = createMemo(() =>
    sidebarAccountRows({
      accounts: accounts(),
      activeAccountID: activeAccountID(),
      active: props.active,
      fallbackName: t(msg("Ditto account")),
    })
  )

  const finish = () => {
    props.onClose()
    props.onNavigate?.()
  }

  const addAnotherAccount = async (): Promise<void> => {
    if (pending()) return
    // The demo has one account and no sign-in page.
    if (import.meta.env.VITE_SIMULATOR) {
      finish()
      showDemoHandoff()
      return
    }
    if (deferSurfaceLeave(() => void addAnotherAccount())) return
    setAddingAccount(true)
    try {
      const returnPath = `${window.location.pathname}${window.location.search}${window.location.hash}`
      await addAccount()
      window.location.assign(
        `/login?redirect=${encodeURIComponent(returnPath)}`
      )
    } catch (error) {
      setAddingAccount(false)
      notifyError(error, t, {
        operation: t(msg("Couldn't start sign-in")),
        where: "sidebar account menu",
        onRetry: () => void addAnotherAccount(),
      })
    }
  }

  const changeAccount = async (accountID: string): Promise<void> => {
    if (pending() || accountID === activeAccountID()) return
    if (deferSurfaceLeave(() => void changeAccount(accountID))) return
    const target = rows().find((row) => row.id === accountID)
    setSwitchingAccountID(accountID)
    try {
      await switchAccount(accountID)
      finish()
      if (target) {
        toast.success(
          t(msg("Switched to {{account}}"), { account: target.name })
        )
      }
    } catch (error) {
      // The switch did not land: leave the menu (and the phone drawer) open
      // so the person can retry or pick another account in place.
      if (error instanceof AccountSessionEndedError) {
        // Expired-session recovery: the entry stays listed (the network may
        // be why it could not be restored), and signing in again replaces it.
        toast.error(endedSessionMessage(t, error.account), {
          action: {
            label: t(msg("Sign in again")),
            onClick: () => void addAnotherAccount(),
          },
        })
      } else {
        notifyError(error, t, {
          operation: t(msg("Couldn't switch accounts")),
          where: "sidebar account menu",
          onRetry: () => void changeAccount(accountID),
        })
      }
    } finally {
      setSwitchingAccountID(null)
    }
  }

  return (
    <DropdownMenuGroup class="studio-account-switcher">
      <Show when={!props.hideOnlyAccount || rows().length > 1}>
        <DropdownMenuRadioGroup
          value={activeAccountID()}
          onChange={(accountID: unknown) => {
            if (typeof accountID === "string") void changeAccount(accountID)
          }}
        >
          <For each={rows()} keyed={(row) => row.id}>
            {(row) => (
              <DropdownMenuRadioItem
                value={row().id}
                indicator="none"
                closeOnSelect={false}
                disabled={pending()}
                class="studio-account-row"
                aria-label={
                  row().id === activeAccountID()
                    ? t(msg("{{account}}, current account"), {
                        account: row().name,
                      })
                    : t(msg("Switch to {{account}}"), {
                        account: row().detail
                          ? `${row().name}, ${row().detail}`
                          : row().name,
                      })
                }
                aria-busy={
                  switchingAccountID() === row().id ? "true" : undefined
                }
                data-account-id={row().id}
              >
                <AccountRowAvatar row={row()} />
                <span class="studio-account-copy">
                  <strong>{row().name}</strong>
                  <Show when={row().detail}>
                    <small>{row().detail}</small>
                  </Show>
                </span>
                <Show
                  when={switchingAccountID() === row().id}
                  fallback={
                    <DropdownMenuItemIndicator class="studio-account-row-check">
                      <Check size={16} aria-hidden="true" />
                    </DropdownMenuItemIndicator>
                  }
                >
                  <Loader2
                    size={16}
                    class="studio-account-row-check animate-spin"
                    aria-hidden="true"
                  />
                </Show>
              </DropdownMenuRadioItem>
            )}
          </For>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
      </Show>
      {props.children}
      <DropdownMenuItem
        closeOnSelect={false}
        disabled={pending()}
        aria-busy={addingAccount() ? "true" : undefined}
        onSelect={() => void addAnotherAccount()}
      >
        <Show
          when={addingAccount()}
          fallback={<UserPlus size={16} aria-hidden="true" />}
        >
          <Loader2 size={16} class="animate-spin" aria-hidden="true" />
        </Show>
        <Show when={addingAccount()} fallback={<T>Add another account</T>}>
          <T>Opening sign-in…</T>
        </Show>
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => void signOut().catch(() => {})}>
        <LogOut size={16} aria-hidden="true" />
        <T>Log out</T>
      </DropdownMenuItem>
      <Show when={rows().length > 1}>
        <DropdownMenuItem onSelect={() => void signOutAll().catch(() => {})}>
          <LogOut size={16} aria-hidden="true" />
          <T>Sign out of all accounts</T>
        </DropdownMenuItem>
      </Show>
    </DropdownMenuGroup>
  )
}
