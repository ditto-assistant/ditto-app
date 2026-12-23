import { Show } from "solid-js"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { msg, type useT } from "@/i18n"
import type { DittoAccountSession } from "@/lib/firebase"
import { userAvatarSrc } from "@/lib/userAvatar"
import type { JSX } from "@solidjs/web"

/** The identity fields standalone screens need to show "who am I acting as". */
export type AccountIdentity = Pick<
  DittoAccountSession,
  "uid" | "email" | "displayName" | "photoURL"
>

/** Display name, else email, else a translatable placeholder (wrap with t()). */
export const accountLabel = (account: AccountIdentity): string =>
  account.displayName?.trim() || account.email?.trim() || msg("Ditto account")

export const accountInitial = (account: AccountIdentity): string =>
  accountLabel(account).charAt(0).toUpperCase() || "D"

/** Secondary line (email or uid) when it adds something beyond the label. */
export const accountDetail = (account: AccountIdentity): string => {
  const detail = account.email?.trim() || account.uid
  return detail === accountLabel(account) ? "" : detail
}

/** Copy for a saved account whose session ended before it could be used. */
export function endedSessionMessage(
  t: ReturnType<typeof useT>,
  account: AccountIdentity
): string {
  return t(msg("{{account}} was signed out on this device. Sign in again."), {
    account:
      account.email?.trim() ||
      t(account.displayName?.trim() || msg("Ditto account")),
  })
}

/** Avatar with an initial fallback, shared by the account choosers on
 * standalone screens (company invite, CLI device page). */
export function AccountAvatar(props: {
  account: AccountIdentity
  class?: string
}): JSX.Element {
  return (
    <Avatar class={props.class}>
      <Show when={userAvatarSrc(props.account.photoURL)}>
        {(photoURL) => (
          <AvatarImage src={photoURL()} alt="" class="object-cover" />
        )}
      </Show>
      <AvatarFallback class="text-xs font-semibold text-muted-foreground">
        {accountInitial(props.account)}
      </AvatarFallback>
    </Avatar>
  )
}
