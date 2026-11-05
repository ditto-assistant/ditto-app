import { useLocation, useNavigate } from "@solidjs/router"
import { ChevronDown, Loader2, UserPlus } from "lucide-solid"

import { createMemo, createSignal, For, Show } from "solid-js"
import {
  AccountAvatar,
  accountDetail,
  type AccountIdentity,
  accountLabel,
} from "@/components/AccountIdentity"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { AccountSessionEndedError } from "@/lib/accountSessionEnded"
import type { DittoAccountSession } from "@/lib/firebase"
import { msg, T, useT } from "@/i18n"
import { cn } from "@/lib/utils"
import type { JSX } from "@solidjs/web"

/** Copy for a saved account whose session ended before it could be used. */
function endedSessionMessage(
  t: ReturnType<typeof useT>,
  account: DittoAccountSession
): string {
  return t(msg("{{account}} was signed out on this device. Sign in again."), {
    account: account.email ?? t(accountLabel(account)),
  })
}

/** Returns to the current page after an added account signs in. */
function loginRedirectFor(returnPath: string): string {
  return `/login?redirect=${encodeURIComponent(returnPath)}`
}

/** One saved account as a full-width row. */
function SavedAccountButton(props: {
  account: DittoAccountSession
  disabled?: boolean
  pending?: boolean
  onSelect: () => void
}): JSX.Element {
  const t = useT()
  return (
    <button
      type="button"
      class="flex min-h-11 w-full items-center gap-3 rounded-md px-2 py-2 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
      disabled={props.disabled}
      onClick={() => props.onSelect()}
      aria-label={t(msg("Use {{name}}"), {
        name: t(accountLabel(props.account)),
      })}
    >
      <AccountAvatar account={props.account} class="h-9 w-9" />
      <span class="min-w-0 flex-1">
        <span class="block truncate text-sm font-medium text-foreground">
          {t(accountLabel(props.account))}
        </span>
        <Show when={accountDetail(props.account)}>
          {(detail) => (
            <span class="block truncate text-xs text-muted-foreground">
              {detail()}
            </span>
          )}
        </Show>
      </span>
      <Show
        when={props.pending}
        fallback={<span class="h-4 w-4" aria-hidden="true" />}
      >
        <Loader2 class="h-4 w-4 animate-spin text-muted-foreground" />
      </Show>
    </button>
  )
}

/**
 * "Connecting as <account>" with a Switch account menu: every other account
 * signed in on this device, plus Add account. Standalone screens that act on
 * behalf of the signed-in user (OAuth consent, CLI device login, invites,
 * claims) render this so the user can see — and change — which Ditto account
 * the action lands in before confirming it.
 *
 * Adding an account opens a fresh session slot and sends the user to /login,
 * which returns here (full path, query and hash) once the new account signs in.
 */
export function ActingAccountChooser(props: {
  /** Prefix for element ids; must be unique on the page. */
  id: string
  /** Caption above the account name, e.g. <T>Connecting as</T>. */
  heading: JSX.Element
  /** The page is mid-action (submitting, redirecting); freeze the controls. */
  disabled?: boolean
  /** Runs before a switch starts, e.g. to clear a result for the old account. */
  onBeforeSwitch?: () => void
  /** Runs after the active account changed. */
  onSwitched?: () => void
  /** Mirrors "a switch or add is in flight" for pages that gate their action. */
  onPendingChange?: (pending: boolean) => void
  class?: string
}): JSX.Element {
  const t = useT()
  const navigate = useNavigate()
  const location = useLocation()
  const { user, accountSessions, activeAccountID, addAccount, switchAccount } =
    useAuth()
  const [open, setOpen] = createSignal(false)
  const [switchingAccountID, setSwitchingAccountID] = createSignal<
    string | null
  >(null)
  const [addingAccount, setAddingAccount] = createSignal(false)
  const [error, setError] = createSignal("")

  const activeAccount = createMemo<AccountIdentity | undefined>(() => {
    const authUser = user()
    if (authUser) {
      return {
        uid: authUser.uid,
        email: authUser.email,
        displayName: authUser.displayName,
        photoURL: authUser.photoURL,
      }
    }
    return accountSessions().find((account) => account.id === activeAccountID())
  })
  const otherAccounts = createMemo(() =>
    accountSessions().filter((account) => account.id !== activeAccountID())
  )
  const pending = () => switchingAccountID() !== null || addingAccount()
  const controlsDisabled = () => pending() || !!props.disabled

  const notifyPending = (value: boolean) => props.onPendingChange?.(value)

  const changeAccount = async (accountID: string) => {
    if (controlsDisabled()) return
    setError("")
    setSwitchingAccountID(accountID)
    notifyPending(true)
    props.onBeforeSwitch?.()
    try {
      await switchAccount(accountID)
      setOpen(false)
      props.onSwitched?.()
    } catch (err) {
      console.error(`Unable to switch accounts (${props.id}):`, err)
      setError(
        err instanceof AccountSessionEndedError
          ? endedSessionMessage(t, err.account)
          : t(msg("Couldn't switch accounts. Please try again."))
      )
    } finally {
      setSwitchingAccountID(null)
      notifyPending(false)
    }
  }

  const addAnotherAccount = async () => {
    if (controlsDisabled()) return
    const returnPath = `${location.pathname}${location.search}${location.hash}`
    setError("")
    setAddingAccount(true)
    notifyPending(true)
    try {
      await addAccount()
      navigate(loginRedirectFor(returnPath))
    } catch (err) {
      console.error(`Unable to add an account (${props.id}):`, err)
      setError(t(msg("Couldn't start sign-in. Please try again.")))
      setAddingAccount(false)
      notifyPending(false)
    }
  }

  return (
    <Show when={activeAccount()}>
      {(account) => (
        <section
          class={cn("border-y border-border py-3", props.class)}
          aria-labelledby={`${props.id}-account-heading`}
          data-testid="acting-account-chooser"
        >
          <div class="flex items-center gap-3">
            <AccountAvatar account={account()} class="h-10 w-10" />
            <div class="min-w-0 flex-1 text-left">
              <p
                id={`${props.id}-account-heading`}
                class="text-xs font-medium text-muted-foreground"
              >
                {props.heading}
              </p>
              <p class="truncate text-sm font-medium text-foreground">
                {t(accountLabel(account()))}
              </p>
              <Show when={accountDetail(account())}>
                {(detail) => (
                  <p class="truncate text-xs text-muted-foreground">
                    {detail()}
                  </p>
                )}
              </Show>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              class="min-h-11 shrink-0"
              aria-expanded={open() ? "true" : "false"}
              aria-controls={`${props.id}-account-chooser`}
              disabled={controlsDisabled()}
              onClick={() => setOpen((isOpen) => !isOpen)}
            >
              <T>Switch account</T>
              <ChevronDown
                class={cn(
                  "h-4 w-4 transition-transform duration-200",
                  open() && "rotate-180"
                )}
              />
            </Button>
          </div>

          <Show when={open()}>
            <div
              id={`${props.id}-account-chooser`}
              class="mt-3 space-y-2 border-t border-border pt-3"
            >
              <Show when={otherAccounts().length > 0}>
                <p class="px-2 text-left text-xs font-medium text-muted-foreground">
                  <T>Signed in accounts</T>
                </p>
                <div class="space-y-1">
                  <For each={otherAccounts()}>
                    {(savedAccount) => (
                      <SavedAccountButton
                        account={savedAccount}
                        disabled={controlsDisabled()}
                        pending={switchingAccountID() === savedAccount.id}
                        onSelect={() => void changeAccount(savedAccount.id)}
                      />
                    )}
                  </For>
                </div>
              </Show>

              <Button
                type="button"
                variant="outline"
                class="min-h-11 w-full"
                disabled={controlsDisabled()}
                onClick={() => void addAnotherAccount()}
              >
                <Show
                  when={addingAccount()}
                  fallback={<UserPlus class="h-4 w-4" />}
                >
                  <Loader2 class="h-4 w-4 animate-spin" />
                </Show>
                <T>Add account</T>
              </Button>
            </div>
          </Show>

          <Show when={error()}>
            <p role="alert" class="mt-3 text-left text-sm text-destructive">
              {error()}
            </p>
          </Show>
        </section>
      )}
    </Show>
  )
}

/**
 * The accounts already signed in on this device, offered on the login page.
 * Reached mid "Add account" (the new session slot is empty) or after signing
 * out of one of several accounts: picking a row switches to it and the login
 * page's own redirect effect carries on to the original destination. A row
 * whose session already ended is handed to `onSessionEnded` so the sign-in
 * form can take over for that account.
 */
export function SignedInAccountsList(props: {
  disabled?: boolean
  onSessionEnded?: (account: DittoAccountSession) => void
}): JSX.Element {
  const t = useT()
  const location = useLocation()
  const { user, accountSessions, activeAccountID, switchAccount, signOutAll } =
    useAuth()
  const [switchingAccountID, setSwitchingAccountID] = createSignal<
    string | null
  >(null)
  const [error, setError] = createSignal("")

  const accounts = createMemo(() =>
    user()
      ? []
      : accountSessions().filter((account) => account.id !== activeAccountID())
  )

  const continueAs = async (accountID: string) => {
    if (switchingAccountID() !== null || props.disabled) return
    setError("")
    setSwitchingAccountID(accountID)
    try {
      await switchAccount(accountID)
    } catch (err) {
      console.error("Unable to switch accounts from login:", err)
      if (err instanceof AccountSessionEndedError) {
        setError(endedSessionMessage(t, err.account))
        props.onSessionEnded?.(err.account)
      } else {
        setError(t(msg("Couldn't switch accounts. Please try again.")))
      }
    } finally {
      setSwitchingAccountID(null)
    }
  }

  return (
    <Show when={accounts().length > 0}>
      <section
        class="space-y-2"
        aria-labelledby="login-signed-in-accounts-heading"
        data-testid="login-signed-in-accounts"
      >
        <p
          id="login-signed-in-accounts-heading"
          class="px-2 text-xs font-medium text-muted-foreground"
        >
          <T>Continue with a signed-in account</T>
        </p>
        <div class="space-y-1">
          <For each={accounts()}>
            {(account) => (
              <SavedAccountButton
                account={account}
                disabled={switchingAccountID() !== null || props.disabled}
                pending={switchingAccountID() === account.id}
                onSelect={() => void continueAs(account.id)}
              />
            )}
          </For>
        </div>
        <div class="flex gap-4 px-2 text-sm">
          {/* Keep the login method and return destination. */}
          <a href={`/login${location.search}`} class="text-primary">
            <T>Add account</T>
          </a>
          <button
            type="button"
            class="text-destructive"
            disabled={switchingAccountID() !== null || props.disabled}
            onClick={() => void signOutAll().catch(() => {})}
          >
            <T>Sign out of all accounts</T>
          </button>
        </div>
        <Show when={error()}>
          <p role="alert" class="px-2 text-sm text-destructive">
            {error()}
          </p>
        </Show>
        <div class="flex items-center gap-3 pt-2 text-xs text-muted-foreground">
          <span class="h-px flex-1 bg-border" />
          <T>or sign in to another account</T>
          <span class="h-px flex-1 bg-border" />
        </div>
      </section>
    </Show>
  )
}
