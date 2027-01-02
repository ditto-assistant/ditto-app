import { removesListItem } from "@/lib/doubleClick"
import { isComposingKey } from "@/lib/isComposingKey"
import { scheduleRestoreFocusIfDropped } from "@/lib/restoreFocusIfDropped"
import { queryData } from "@/lib/queryData"
import { untrackedSettled } from "@/lib/untrackedQueryData"
import { deferSurfaceLeave } from "@/lib/surfaceLeaveGuard"
import { useQueryClient } from "@tanstack/solid-query"
import {
  Camera,
  Check,
  Edit3,
  ExternalLink,
  Link as LinkIcon,
  Loader2,
  LogOut,
  Plus,
  Save,
  ShieldCheck,
  Trash2,
  UserPlus,
  X,
} from "@/components/shell/AppIcons"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  deep,
  flush,
  For,
  onCleanup,
  onSettled,
  Show,
  snapshot,
} from "solid-js"
import { createStore } from "solid-js"
import { normalizeHandleInput } from "@/lib/normalizeHandleInput"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"
import {
  AI_DATA_CONSENT_PRIVACY_POLICY_URL,
  AI_DATA_CONSENT_VERSION,
} from "@/api/aiDataConsent"
import { normalizeUserHandle, type ProfileLink, User } from "@/api/getUser"
import { setDittoHandle, validateDittoHandle } from "@/api/handle"
import {
  deleteProfileAvatar,
  updateProfileDetails,
  uploadProfileAvatar,
} from "@/api/profile"
import { updateUserName } from "@/api/updateUserName"
import {
  firstNameFromDisplayName,
  lastNameFromDisplayName,
} from "@/lib/displayName"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import {
  SettingsGroup,
  SettingsPage,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { SignInSecuritySection } from "@/components/modals/Settings/SignInSecuritySection"
import { WalletKeysSection } from "@/components/modals/Settings/WalletKeysSection"
import { ManagedWalletsSection } from "@/components/modals/Settings/ManagedWalletsSection"
import {
  type ProfileDraft,
  readProfileDraft,
  writeProfileDraft,
} from "@/components/modals/Settings/profileDraft"
import { useAIDataConsent } from "@/hooks/useAIDataConsent"
import { msg, T, useT, Var } from "@/i18n"
import { useAuth } from "@/hooks/useAuth"
import { usePersistentAvatarSrc } from "@/hooks/usePersistentAvatarSrc"
import { userQueryKey, useUser } from "@/hooks/useUser"
import { useUserAvatar } from "@/hooks/useUserAvatar"
import { userAvatarSrc } from "@/lib/userAvatar"
import { isNativeIOSPlatform } from "@/lib/platform"
import { handleRefusalMessage, notifyError } from "@/lib/errors"
import { DITTO_HANDLE_FIELD_ID } from "@/lib/settingsDeepLinks"
import { getErrorMessage } from "@/types/errors"

const MAX_PROFILE_DESCRIPTION_LENGTH = 280
// Backend limit per name part (pkg/services/userapi/name.go,
// maxUserNamePartRunes). Native maxlength would truncate a pasted name
// before we can trim surrounding spaces and count Unicode code points.
const MAX_NAME_PART_LENGTH = 255
const namePartTooLong = (value: string) =>
  [...value.trim()].length > MAX_NAME_PART_LENGTH
const MAX_PROFILE_LINKS = 8
const MAX_PROFILE_AVATAR_BYTES = 5 * 1024 * 1024
const TERMS_OF_SERVICE_URL = "https://heyditto.ai/terms/"
const APPLE_STANDARD_EULA_URL =
  "https://www.apple.com/legal/internet-services/itunes/dev/stdeula/"

const emptyProfileLink = (): ProfileLink => ({ title: "", url: "" })

const trimProfileLink = (link: ProfileLink) => ({
  title: link.title.trim(),
  url: link.url.trim(),
})

const cleanProfileLinks = (links: ProfileLink[]) =>
  links.map(trimProfileLink).filter((link) => link.title || link.url)

const isHTTPURL = (value: string) => {
  try {
    const url = new URL(value)
    return url.protocol === "https:" || url.protocol === "http:"
  } catch {
    return false
  }
}

const profileLinksEqual = (left: ProfileLink[], right: ProfileLink[]) =>
  JSON.stringify(cleanProfileLinks(left)) ===
  JSON.stringify(cleanProfileLinks(right))

const profileName = (user: User) =>
  [user.firstName, user.lastName].filter(Boolean).join(" ").trim()

// Match useProfileNameSync: only backfill when the first name is missing.
// A saved first name with no last name is already a complete profile.
const displayFirstName = (user: User, displayName: string | null | undefined) =>
  user.firstName?.trim() || firstNameFromDisplayName(displayName)

const displayLastName = (user: User, displayName: string | null | undefined) =>
  user.lastName?.trim() ||
  (user.firstName?.trim() ? "" : lastNameFromDisplayName(displayName))

const userHandle = (user: User) => user.handle || user.username || ""

const SettingsAccountAvatar: Component<{
  src?: string | null
  label: string
  class: string
}> = (props) => {
  const [failed, setFailed] = createSignal(false)
  createEffect(
    () => props.src,
    () => {
      setFailed(false)
    }
  )
  return (
    <Show
      when={props.src && !failed()}
      fallback={
        <span
          aria-hidden="true"
          class={`${props.class} inline-flex items-center justify-center font-semibold text-muted-foreground`}
        >
          {props.label.trim().charAt(0).toUpperCase() || "D"}
        </span>
      }
    >
      <img
        src={props.src || undefined}
        alt=""
        class={props.class}
        onError={() => setFailed(true)}
      />
    </Show>
  )
}

interface ProfileReadOnlyProps {
  user: User
}

const ProfileReadOnly: Component<ProfileReadOnlyProps> = (props) => {
  const t = useT()
  const safeProfileLinks = createMemo(() =>
    props.user.profileLinks.filter((link) => isHTTPURL(link.url))
  )
  const hasProfileLinks = () => safeProfileLinks().length > 0

  return (
    <>
      <SettingsRow
        title={<T>Description</T>}
        description={
          <span
            data-profile-description
            class={[
              "whitespace-pre-wrap break-words",
              {
                italic: !props.user.profileDescription,
              },
            ]}
          >
            {props.user.profileDescription || t(msg("No description"))}
          </span>
        }
      />
      <SettingsRow
        title={
          <span class="flex items-center gap-2">
            <LinkIcon class="h-4 w-4 text-muted-foreground" />
            <T>Links</T>
          </span>
        }
        description={
          <Show when={hasProfileLinks()} fallback={<T>No links</T>}>
            <span class="flex flex-wrap gap-x-4 gap-y-2">
              <For each={safeProfileLinks()}>
                {(link) => (
                  <a
                    href={link.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="inline-flex items-center gap-1 font-medium text-link hover:text-link/90"
                  >
                    <span>{link.title}</span>
                    <ExternalLink class="h-3 w-3" />
                  </a>
                )}
              </For>
            </span>
          </Show>
        }
      />
    </>
  )
}

interface AccountEditFormProps {
  autoFocus?: boolean
  embedded?: boolean
  user: User & { uid: string }
  avatar: () => string | null
  currentAvatarURL: () => string | undefined
  authDisplayName: string | null
  onCancel: () => void
  onSuccess: () => void
  /** Called once the form has focused its first field on mount. */
  onAutoFocused?: () => void
}

// Show the hint at the limit and mark it as an error above the limit.
const nameLimitShown = (value: string) =>
  [...value.trim()].length >= MAX_NAME_PART_LENGTH

const NameLimitHint: Component<{ id: string; value: string }> = (props) => {
  const t = useT()
  return (
    <Show when={nameLimitShown(props.value)}>
      <p
        id={props.id}
        class={cn(
          "text-xs",
          namePartTooLong(props.value)
            ? "text-destructive"
            : "text-muted-foreground"
        )}
        data-testid="settings-name-limit"
      >
        {t(msg("Use {{max}} characters or fewer."), {
          max: MAX_NAME_PART_LENGTH,
        })}
      </p>
    </Show>
  )
}

const AccountEditForm: Component<AccountEditFormProps> = (props) => {
  const t = useT()
  const queryClient = useQueryClient()
  const firstNameId = createUniqueId()
  const lastNameId = createUniqueId()
  const firstNameHintId = createUniqueId()
  const lastNameHintId = createUniqueId()
  const [firstNameMissing, setFirstNameMissing] = createSignal(false)
  let descriptionInput: HTMLTextAreaElement | undefined
  let guardDescriptionRepeat = false
  let firstNameInput: HTMLInputElement | undefined
  let lastNameInput: HTMLInputElement | undefined
  onSettled(() => {
    if (props.autoFocus === false) return
    firstNameInput?.focus({ preventScroll: !props.embedded })
    props.onAutoFocused?.()
  })
  const [pending, setPending] = createSignal(false)
  // Why the backend refused the last handle, shown under the field.
  const [handleError, setHandleError] = createSignal("")
  const handleHintId = createUniqueId()
  const descriptionCountId = createUniqueId()
  // A successful field write advances the baseline without replacing the
  // mounted form or overwriting other unsaved fields.
  const [baseline, setBaseline] = createSignal(snapshot(props.user))
  const [profileForm, setProfileForm] = createStore<{
    firstName: string
    lastName: string
    handle: string
    profileDescription: string
    profileLinks: ProfileLink[]
  }>({
    firstName: displayFirstName(props.user, props.authDisplayName),
    lastName: displayLastName(props.user, props.authDisplayName),
    handle: userHandle(props.user),
    profileDescription: props.user.profileDescription,
    profileLinks: props.user.profileLinks.length
      ? props.user.profileLinks.map((link) => ({ ...link }))
      : [],
    ...readProfileDraft(props.user.uid),
  })
  const descriptionLength = createMemo(
    () => [...profileForm.profileDescription].length
  )
  const descriptionTooLong = () =>
    descriptionLength() > MAX_PROFILE_DESCRIPTION_LENGTH
  const currentHandle = () => userHandle(baseline())
  // Checked as the person types, against the same rule the backend applies.
  // The saved handle is not re-judged, and an empty field is only a problem
  // when it would clear a handle already claimed.
  const handleValidation = createMemo(() => {
    const handle = profileForm.handle.trim()
    if (handle === currentHandle()) return ""
    return handle || currentHandle() ? validateDittoHandle(handle, t) : ""
  })
  const handleMessage = () => handleError() || handleValidation()
  // What a save would write, judged against the saved profile with the same
  // rules saveProfile applies. An auth display name that prefills an empty
  // backend name counts, because saving persists it.
  const pendingChanges = createMemo(() => {
    const saved = baseline()
    return {
      name:
        profileForm.firstName.trim() !== (saved.firstName ?? "").trim() ||
        profileForm.lastName.trim() !== (saved.lastName ?? "").trim(),
      handle: profileForm.handle.trim() !== currentHandle(),
      details:
        profileForm.profileDescription !== saved.profileDescription ||
        !profileLinksEqual(profileForm.profileLinks, saved.profileLinks),
    }
  })
  const canSave = () => {
    const changes = pendingChanges()
    return changes.name || changes.handle || changes.details
  }
  // The fields that differ from what a reset would put back: the saved
  // profile as the form first showed it.
  const unsavedFields = createMemo((): ProfileDraft => {
    const saved = baseline()
    const { firstName, lastName, handle, profileDescription } = profileForm
    return {
      ...(firstName.trim() !==
        displayFirstName(saved, props.authDisplayName).trim() && { firstName }),
      ...(lastName.trim() !==
        displayLastName(saved, props.authDisplayName).trim() && { lastName }),
      ...(handle.trim() !== currentHandle() && { handle }),
      ...(profileDescription !== saved.profileDescription && {
        profileDescription,
      }),
      ...(!profileLinksEqual(profileForm.profileLinks, saved.profileLinks) && {
        profileLinks: profileForm.profileLinks.map(({ title, url }) => ({
          title,
          url,
        })),
      }),
    }
  })
  const canReset = () => Object.keys(unsavedFields()).length > 0
  createEffect(
    () => ({ uid: props.user.uid, draft: unsavedFields() }),
    ({ uid, draft }) => writeProfileDraft(uid, draft)
  )
  let handleInput: HTMLInputElement | undefined
  const canAddLink = () => profileForm.profileLinks.length < MAX_PROFILE_LINKS

  const linkErrorId = createUniqueId()
  const [validateLinks, setValidateLinks] = createSignal(false)
  const linkError = createMemo(() => {
    // Keep the displayed row numbers. Completely blank rows are omitted on save.
    for (const [index, row] of profileForm.profileLinks.entries()) {
      const { title, url } = trimProfileLink(row)
      if (!!title !== !!url) {
        return { index, field: title ? "url" : "title", incomplete: true }
      }
      if (url && !isHTTPURL(url)) {
        return { index, field: "url", incomplete: false }
      }
    }
  })
  const invalidLinkField = (index: number, field: "title" | "url") => {
    const error = linkError()
    return validateLinks() && error?.index === index && error.field === field
      ? "true"
      : undefined
  }

  let addLinkButton: HTMLButtonElement | undefined
  let linkList: HTMLDivElement | undefined
  const focusLinkAfterEdit = (event: MouseEvent, index: number) => {
    // Only keyboard activations should move into a field and open a keyboard.
    if (event.detail !== 0) return
    flush()
    const titles =
      linkList?.querySelectorAll<HTMLInputElement>("[data-link-title]")
    const target = titles?.[Math.min(index, titles.length - 1)] ?? addLinkButton
    target?.focus()
  }

  const updateCachedUser = (patch: Partial<User>) => {
    queryClient.setQueryData<User>(userQueryKey(props.user.uid), (current) =>
      normalizeUserHandle({
        ...(current ?? props.user),
        ...patch,
      })
    )
    setBaseline((current) => ({
      ...normalizeUserHandle({ ...current, ...patch }),
      uid: current.uid,
    }))
  }

  const saveProfile = async (event: Event) => {
    event.preventDefault()
    // Each save is a new attempt: an earlier refusal no longer describes it,
    // whether this one fails for another reason or succeeds.
    setHandleError("")
    const firstName = profileForm.firstName.trim()
    const lastName = profileForm.lastName.trim()
    const handle = profileForm.handle.trim()
    const profileLinks = cleanProfileLinks(profileForm.profileLinks)
    const profileDescription = profileForm.profileDescription

    if (!firstName) {
      setFirstNameMissing(true)
      flush()
      firstNameInput?.focus()
      toast.error(t(msg("First name is required")))
      return
    }
    // The limit is already showing under the field; send the person there.
    if (namePartTooLong(firstName)) {
      firstNameInput?.focus()
      return
    }
    if (namePartTooLong(lastName)) {
      lastNameInput?.focus()
      return
    }
    // The reason is already showing under the field; send the person there.
    if (handleValidation()) {
      handleInput?.focus()
      return
    }
    if (descriptionTooLong()) {
      guardDescriptionRepeat = document.activeElement !== descriptionInput
      descriptionInput?.focus()
      toast.error(t(msg("Profile description is too long")))
      return
    }
    if (linkError()) {
      setValidateLinks(true)
      flush()
      linkList
        ?.querySelector<HTMLInputElement>('[aria-invalid="true"]')
        ?.focus()
      return
    }
    setValidateLinks(false)

    const {
      name: nameChanged,
      handle: handleChanged,
      details: profileDetailsChanged,
    } = pendingChanges()

    setPending(true)
    try {
      await queryClient.cancelQueries({
        queryKey: userQueryKey(props.user.uid),
      })

      let savedHandle = handle
      if (nameChanged) {
        const result = await updateUserName({ firstName, lastName })
        if (result.err) {
          notifyError(result.err, t, {
            operation: t(msg("Couldn't update your name")),
            where: "Settings › Profile",
          })
          return
        }
        updateCachedUser({ firstName, lastName })
      }

      if (handleChanged) {
        try {
          const response = await setDittoHandle(handle)
          savedHandle = response.handle
          updateCachedUser({ username: savedHandle, handle: savedHandle })
          // Preserve any text entered while the request was pending.
          if (profileForm.handle.trim() === handle)
            setProfileForm((form) => {
              form.handle = savedHandle
            })
        } catch (error) {
          // A refused handle is the person's to fix, so say why next to the
          // field. Anything else is a fault: toast it with a reference.
          const refusal = handleRefusalMessage(error, t)
          if (refusal) {
            if (profileForm.handle.trim() === handle) setHandleError(refusal)
          } else
            notifyError(error, t, {
              operation: t(msg("Couldn't update your handle")),
              where: "Settings › Profile",
            })
          return
        }
      }

      if (profileDetailsChanged) {
        const result = await updateProfileDetails({
          profileDescription,
          profileLinks,
        })
        if (result.err) {
          toast.error(
            t(msg("Failed to update profile: {{error}}"), {
              error: getErrorMessage(result.err),
            })
          )
          return
        }
        updateCachedUser({ profileDescription, profileLinks })
      }
      // Publish the saved baseline before checking for edits made in flight.
      // Closing the standalone editor would discard those newer changes.
      flush()
      if (canSave()) return
      toast.success(
        nameChanged || handleChanged || profileDetailsChanged
          ? t(msg("Profile updated"))
          : t(msg("No profile changes to save"))
      )
      props.onSuccess()
    } catch (error) {
      toast.error(
        t(msg("Unable to save remaining changes: {{error}}"), {
          error: getErrorMessage(error),
        })
      )
    } finally {
      setPending(false)
    }
  }

  return (
    <form
      onSubmit={saveProfile}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || isComposingKey(event)) return
        // Validation can move a held submit key into the description. A
        // fresh press in the textarea should still repeat native line breaks.
        if (!event.repeat) {
          guardDescriptionRepeat = false
          return
        }
        if (
          !(event.target instanceof HTMLTextAreaElement) ||
          (event.target === descriptionInput && guardDescriptionRepeat)
        ) {
          event.preventDefault()
        }
      }}
      onKeyUp={(event) => {
        if (event.key === "Enter") guardDescriptionRepeat = false
      }}
      class={["space-y-5", { "studio-profile-form": !!props.embedded }]}
    >
      <div class="flex min-w-0 flex-wrap items-center gap-3">
        <span class="shrink-0" hidden={props.embedded}>
          <SettingsAccountAvatar
            src={props.avatar()}
            label={profileForm.firstName}
            class="h-12 w-12 rounded-full bg-muted object-cover"
          />
        </span>
        <AvatarControls
          user={props.user}
          currentAvatarURL={props.currentAvatarURL}
        />
      </div>
      <div class="grid min-w-0 gap-3 sm:grid-cols-2">
        <div class="space-y-2">
          <Label class="block" for={firstNameId}>
            <T>First name</T>
          </Label>
          <Input
            ref={(element) => {
              firstNameInput = element
            }}
            id={firstNameId}
            name="firstName"
            autocomplete="given-name"
            placeholder={t(msg("First name"))}
            value={profileForm.firstName}
            required
            aria-invalid={
              firstNameMissing() || namePartTooLong(profileForm.firstName)
                ? "true"
                : undefined
            }
            aria-describedby={
              firstNameMissing() || nameLimitShown(profileForm.firstName)
                ? firstNameHintId
                : undefined
            }
            class="h-9"
            onInput={(event) => {
              const value = event.currentTarget.value
              if (value.trim()) setFirstNameMissing(false)
              setProfileForm((form) => {
                form.firstName = value
              })
            }}
          />
          <Show when={firstNameMissing()}>
            <p id={firstNameHintId} class="text-xs text-destructive">
              <T>First name is required</T>
            </p>
          </Show>
          <NameLimitHint id={firstNameHintId} value={profileForm.firstName} />
        </div>
        <div class="space-y-2">
          <Label class="block" for={lastNameId}>
            <T>Last name</T>
          </Label>
          <Input
            ref={(element) => {
              lastNameInput = element
            }}
            id={lastNameId}
            name="lastName"
            autocomplete="family-name"
            placeholder={t(msg("Last name"))}
            value={profileForm.lastName}
            aria-invalid={
              namePartTooLong(profileForm.lastName) ? "true" : undefined
            }
            aria-describedby={
              nameLimitShown(profileForm.lastName) ? lastNameHintId : undefined
            }
            class="h-9"
            onInput={(event) => {
              const value = event.currentTarget.value
              setProfileForm((form) => {
                form.lastName = value
              })
            }}
          />
          <NameLimitHint id={lastNameHintId} value={profileForm.lastName} />
        </div>
      </div>

      <div class="border-t pt-4">
        <div class="mb-3">
          <p class="text-sm font-medium">
            <T>Ditto handle</T>
          </p>
          <p class="mt-1 text-base text-muted-foreground [overflow-wrap:anywhere]">
            {currentHandle()
              ? `@${currentHandle()}`
              : t(msg("Claim a public handle for shared files."))}
          </p>
        </div>
        <div class="max-w-sm space-y-1.5">
          <div class="relative">
            <span class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
              @
            </span>
            <Input
              ref={(element) => {
                handleInput = element
              }}
              id={DITTO_HANDLE_FIELD_ID}
              value={profileForm.handle}
              onInput={(event) => {
                // Drop a typed "@" here so it never counts against the cap.
                const value = normalizeHandleInput(event.currentTarget)
                setProfileForm((form) => {
                  form.handle = value
                })
                setHandleError("")
              }}
              class="h-10 pl-7 font-mono"
              aria-invalid={handleMessage() ? "true" : undefined}
              aria-describedby={handleHintId}
              autocapitalize="none"
              autocomplete="off"
              spellcheck={false}
              name="handle"
              aria-label={t(msg("Ditto handle"))}
              placeholder={t(msg("yourname"))}
            />
          </div>
          <Show
            when={handleMessage()}
            fallback={
              <p id={handleHintId} class="text-xs text-muted-foreground">
                <T>Use 3-20 letters, numbers, or underscores.</T>
              </p>
            }
          >
            {(message) => (
              <p
                id={handleHintId}
                role="alert"
                class="text-xs text-destructive"
                data-testid="settings-handle-error"
              >
                {message()}
              </p>
            )}
          </Show>
        </div>
      </div>

      <div class="grid gap-4">
        <div class="space-y-2">
          <div class="flex items-center justify-between gap-3">
            <Label for="profile-description">
              <T>Description</T>
            </Label>
            <span
              id={descriptionCountId}
              class={cn(
                "text-xs",
                descriptionTooLong()
                  ? "text-destructive"
                  : "text-muted-foreground"
              )}
              data-testid="settings-description-count"
            >
              {descriptionLength()}/{MAX_PROFILE_DESCRIPTION_LENGTH}
            </span>
          </div>
          <Textarea
            ref={(element) => {
              descriptionInput = element
            }}
            id="profile-description"
            value={profileForm.profileDescription}
            // maxlength counts UTF-16 units. Each code point can occupy two.
            maxlength={(MAX_PROFILE_DESCRIPTION_LENGTH + 20) * 2}
            rows={3}
            aria-invalid={descriptionTooLong() ? "true" : undefined}
            aria-describedby={descriptionCountId}
            onInput={(event) => {
              const value = event.currentTarget.value
              setProfileForm((form) => {
                form.profileDescription = value
              })
            }}
          />
        </div>

        <div class="space-y-2">
          <div class="flex items-center justify-between gap-3">
            <Label class="flex items-center gap-2">
              <LinkIcon class="h-4 w-4 text-muted-foreground" />
              <T>Links</T>
            </Label>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              ref={(element) => {
                addLinkButton = element
              }}
              disabled={!canAddLink()}
              onClick={(event) => {
                const index = profileForm.profileLinks.length
                setProfileForm((form) => {
                  form.profileLinks.push(emptyProfileLink())
                })
                focusLinkAfterEdit(event, index)
              }}
            >
              <Plus class="h-4 w-4" />
              <T>Add</T>
            </Button>
          </div>
          <div
            class="space-y-2"
            ref={(element) => {
              linkList = element
            }}
          >
            <For each={profileForm.profileLinks}>
              {(link, index) => (
                <div class="grid gap-2 rounded-md border bg-background/60 p-2 sm:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)_auto]">
                  <Input
                    data-link-title=""
                    value={link.title}
                    aria-invalid={invalidLinkField(index(), "title")}
                    aria-describedby={
                      invalidLinkField(index(), "title")
                        ? linkErrorId
                        : undefined
                    }
                    placeholder={t(msg("Title"))}
                    aria-label={t(msg("Link {{n}} title"), { n: index() + 1 })}
                    maxlength={80}
                    onInput={(event) => {
                      const value = event.currentTarget.value
                      const i = index()
                      setProfileForm((form) => {
                        form.profileLinks[i].title = value
                      })
                    }}
                  />
                  <Input
                    value={link.url}
                    aria-invalid={invalidLinkField(index(), "url")}
                    aria-describedby={
                      invalidLinkField(index(), "url") ? linkErrorId : undefined
                    }
                    placeholder="https://example.com"
                    aria-label={t(msg("Link {{n}} URL"), { n: index() + 1 })}
                    inputmode="url"
                    onInput={(event) => {
                      const value = event.currentTarget.value
                      const i = index()
                      setProfileForm((form) => {
                        form.profileLinks[i].url = value
                      })
                    }}
                  />
                  <Button
                    ref={removesListItem}
                    type="button"
                    variant="ghost"
                    size="sm"
                    class="h-11 min-w-11 px-3"
                    aria-label={t(msg("Remove link {{n}}"), {
                      n: index() + 1,
                    })}
                    onClick={(event) => {
                      const i = index()
                      setProfileForm((form) => {
                        form.profileLinks.splice(i, 1)
                      })
                      focusLinkAfterEdit(event, i)
                    }}
                  >
                    <X class="h-4 w-4" />
                  </Button>
                  <Show
                    when={validateLinks() && linkError()?.index === index()}
                  >
                    <p
                      id={linkErrorId}
                      role="alert"
                      class="col-span-full text-xs text-destructive"
                    >
                      {linkError()?.incomplete
                        ? t(msg("Each profile link needs a title and URL"))
                        : t(msg("Profile links must use http or https URLs"))}
                    </p>
                  </Show>
                </div>
              )}
            </For>
            <Show when={profileForm.profileLinks.length === 0}>
              <div class="rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
                <T>No links</T>
              </div>
            </Show>
          </div>
        </div>
      </div>

      <div class="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={pending() || !canSave()}>
          <Show
            when={pending()}
            fallback={
              <>
                <Save class="h-4 w-4" />
                <T>Save profile</T>
              </>
            }
          >
            <Skeleton class="h-3 w-3 rounded-full" />
            <T>Saving</T>
          </Show>
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={pending() || (!!props.embedded && !canReset())}
          onClick={() => {
            writeProfileDraft(props.user.uid, {})
            props.onCancel()
          }}
        >
          <X class="h-4 w-4" />
          <Show when={props.embedded} fallback={<T>Cancel</T>}>
            <T>Reset changes</T>
          </Show>
        </Button>
      </div>
    </form>
  )
}

interface AvatarControlsProps {
  user: User & { uid: string }
  currentAvatarURL: () => string | undefined
}

const AvatarControls: Component<AvatarControlsProps> = (props) => {
  const t = useT()
  const queryClient = useQueryClient()
  let fileInput: HTMLInputElement | undefined
  const [avatarPending, setAvatarPending] = createSignal(false)

  const writeUserToCache = (updatedUser: User) => {
    queryClient.setQueryData(
      userQueryKey(props.user.uid),
      normalizeUserHandle(updatedUser)
    )
  }

  const uploadAvatar = async (event: Event) => {
    const input = event.currentTarget as HTMLInputElement
    const file = input.files?.[0]
    input.value = ""
    if (!file) return
    if (!file.type.startsWith("image/")) {
      toast.error(t(msg("Choose an image file")))
      return
    }
    if (file.size > MAX_PROFILE_AVATAR_BYTES) {
      toast.error(t(msg("Profile picture must be 5 MB or smaller")))
      return
    }

    setAvatarPending(true)
    try {
      const result = await uploadProfileAvatar(file)
      if (result.err) {
        toast.error(
          t(msg("Failed to upload profile picture: {{error}}"), {
            error: getErrorMessage(result.err),
          })
        )
        return
      }
      writeUserToCache(result.ok)
      toast.success(t(msg("Profile picture updated")))
    } finally {
      setAvatarPending(false)
    }
  }

  const removeAvatar = async () => {
    setAvatarPending(true)
    try {
      const result = await deleteProfileAvatar()
      if (result.err) {
        toast.error(
          t(msg("Failed to remove profile picture: {{error}}"), {
            error: getErrorMessage(result.err),
          })
        )
        return
      }
      writeUserToCache(result.ok)
      toast.success(t(msg("Profile picture removed")))
    } finally {
      setAvatarPending(false)
    }
  }

  return (
    <div class="flex flex-wrap gap-2">
      <input
        ref={(element) => {
          fileInput = element
        }}
        type="file"
        accept="image/jpeg,image/png,image/gif,image/webp,image/heic,image/heif,image/avif"
        class="hidden"
        onChange={uploadAvatar}
      />
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={avatarPending()}
        onClick={() => fileInput?.click()}
      >
        <Camera class="h-4 w-4" />
        <T>Upload</T>
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={avatarPending() || !props.currentAvatarURL()}
        onClick={removeAvatar}
      >
        <Trash2 class="h-4 w-4" />
        <T>Remove</T>
      </Button>
    </div>
  )
}

interface AccountTabContentProps {
  accountOnly?: boolean
  onLogout: () => void
  onAddAccount?: () => void
}

interface EditingProfile {
  user: User & { uid: string }
  authDisplayName: string | null
}

/** The Account overview's Edit profile action opens the form, not the hub. */
export const AccountProfileEditor: Component<{
  onClose?: () => void
  embedded?: boolean
}> = (props) => {
  const { user: authUser } = useAuth()
  const userQuery = useUser()
  const authAvatar = useUserAvatar()
  // Reset remounts the form and disables the button that had focus, which
  // would drop keyboard and screen-reader users onto the page body. The
  // remounted form takes focus on its first field instead (DITTO-3864).
  const [focusAfterReset, setFocusAfterReset] = createSignal(false)
  const currentProfile = createMemo(() => {
    const profile = queryData(userQuery)
    return profile === undefined ? undefined : deep(profile)
  })
  const editSnapshot = (): EditingProfile | null => {
    const profile = currentProfile()
    const auth = authUser()
    return profile && auth
      ? {
          user: { ...profile, uid: auth.uid },
          authDisplayName: auth.displayName,
        }
      : null
  }
  // The profile is usually cached by now, so the form can be there on the first
  // frame. Waiting for the effect below showed "Loading profile…" and then
  // pushed the rest of the page off the screen.
  const [editingProfile, setEditingProfile] =
    createSignal<EditingProfile | null>(untrackedSettled(editSnapshot) ?? null)
  const avatarSource = createMemo(() =>
    userAvatarSrc(currentProfile()?.avatarURL, authAvatar())
  )
  const avatar = usePersistentAvatarSrc(avatarSource)

  // Retrying replaces the focused button with progress, then either a new
  // retry button or the form. A tap should never open the software keyboard.
  let profileGroup: HTMLDivElement | undefined
  let restoreRetry = false
  let cancelRestore: (() => void) | undefined
  onCleanup(() => cancelRestore?.())
  createEffect(
    () => editingProfile() ?? userQuery.isError,
    (ready) => {
      if (!ready || !restoreRetry) return
      restoreRetry = false
      cancelRestore = scheduleRestoreFocusIfDropped(() => {
        if (profileGroup?.closest("[hidden], [inert]")) return
        return profileGroup?.querySelector<HTMLElement>(
          '[role="alert"] button, input[autocomplete="given-name"]'
        )
      })
    }
  )

  // Take one edit snapshot. Background profile refetches must not replace a
  // draft or unmount its focused input while the user is making changes.
  createEffect(
    () => ({ next: editSnapshot(), editing: editingProfile() }),
    ({ next, editing }) => {
      if (!editing && next) setEditingProfile(next)
    }
  )

  return (
    <div
      class={[
        "settings-panel-system",
        {
          "h-full min-h-0": !props.embedded,
          "studio-profile-editor": !!props.embedded,
        },
      ]}
    >
      <div
        class={
          props.embedded
            ? undefined
            : "settings-surface-scroll native-bottom-reachability-scroll h-full min-h-0 overflow-auto"
        }
        data-settings-tab="general"
      >
        <SettingsPage>
          <SettingsGroup title={<T>Public profile</T>}>
            <div class="p-4" ref={profileGroup}>
              <Show
                when={editingProfile()}
                keyed
                fallback={
                  <Show
                    when={userQuery.isError}
                    fallback={
                      <p role="status">
                        <T>Loading profile…</T>
                      </p>
                    }
                  >
                    <div class="space-y-3" role="alert">
                      <p>
                        <T>Profile could not be loaded.</T>
                      </p>
                      <Button
                        variant="outline"
                        onClick={(event) => {
                          cancelRestore?.()
                          restoreRetry =
                            !!props.embedded &&
                            event.detail === 0 &&
                            event.currentTarget === document.activeElement
                          void userQuery.refetch()
                        }}
                      >
                        <T>Try again</T>
                      </Button>
                    </div>
                  </Show>
                }
              >
                {(editing) => (
                  <AccountEditForm
                    user={editing.user}
                    embedded={props.embedded}
                    autoFocus={!props.embedded || focusAfterReset()}
                    onAutoFocused={() => setFocusAfterReset(false)}
                    avatar={avatar}
                    currentAvatarURL={() =>
                      userAvatarSrc(currentProfile()?.avatarURL)
                    }
                    authDisplayName={editing.authDisplayName}
                    onCancel={() => {
                      if (props.embedded) {
                        setFocusAfterReset(true)
                        setEditingProfile(null)
                      } else props.onClose?.()
                    }}
                    onSuccess={() => {
                      if (!props.embedded) props.onClose?.()
                    }}
                  />
                )}
              </Show>
            </div>
          </SettingsGroup>
        </SettingsPage>
      </div>
    </div>
  )
}

const AccountTabContent: Component<AccountTabContentProps> = (props) => {
  const t = useT()
  const {
    user: authUser,
    accountSessions,
    activeAccountID,
    addAccount,
    switchAccount,
    removeAccount,
  } = useAuth()
  const aiDataConsent = useAIDataConsent()
  const userQuery = useUser()
  const authAvatar = useUserAvatar()
  const [editingProfile, setEditingProfile] =
    createSignal<EditingProfile | null>(null)
  const [accountAction, setAccountAction] = createSignal<{
    accountID: string
    kind: "switch" | "remove"
  } | null>(null)
  const [accountActionError, setAccountActionError] = createSignal<
    string | null
  >(null)
  const user = () => queryData(userQuery)
  const userAvatarSource = createMemo(() =>
    userAvatarSrc(user()?.avatarURL, authAvatar())
  )
  const userAvatar = usePersistentAvatarSrc(userAvatarSource)
  const username = () => user()?.handle || user()?.username || ""
  const showNativeIOSLegalLinks = isNativeIOSPlatform()
  const displayName = () => {
    const profile = user()
    return (
      (profile && profileName(profile)) ||
      authUser()?.displayName ||
      t(msg("No name"))
    )
  }
  const accountLabel = (account: {
    displayName: string | null
    email: string | null
  }) => account.displayName || account.email || t(msg("Ditto account"))
  const accountInitial = (account: {
    displayName: string | null
    email: string | null
  }) => accountLabel(account).trim().charAt(0).toUpperCase() || "D"
  const aiConsentAcceptedAt = () => {
    if (aiDataConsent.isLoading()) return ""
    const value = aiDataConsent.status().acceptedAt
    if (!value) return ""

    const acceptedAt = new Date(value)
    if (Number.isNaN(acceptedAt.getTime())) return ""

    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(acceptedAt)
  }

  const startEditingProfile = () => {
    const profile = user()
    const auth = authUser()
    if (!profile || !auth) return

    setEditingProfile({
      user: {
        ...snapshot(profile),
        uid: auth.uid,
      },
      authDisplayName: auth.displayName,
    })
  }

  const stopEditingProfile = () => setEditingProfile(null)

  const currentPath = () =>
    `${window.location.pathname}${window.location.search}${window.location.hash}`

  const handleAddAccount = async () => {
    await addAccount()
    if (props.onAddAccount) {
      props.onAddAccount()
    } else {
      window.location.assign(
        `/login?redirect=${encodeURIComponent(currentPath())}`
      )
    }
  }

  const handleSwitchAccount = async (accountID: string) => {
    if (
      deferSurfaceLeave(() => {
        void handleSwitchAccount(accountID)
      })
    )
      return
    setAccountAction({ accountID, kind: "switch" })
    setAccountActionError(null)
    try {
      await switchAccount(accountID)
      toast.success(t(msg("Switched account")))
    } catch (error) {
      const message = getErrorMessage(error)
      setAccountActionError(message)
      toast.error(t(msg("Unable to switch accounts: {{message}}"), { message }))
    } finally {
      setAccountAction(null)
    }
  }

  const handleRemoveAccount = async (accountID: string) => {
    setAccountAction({ accountID, kind: "remove" })
    setAccountActionError(null)
    try {
      await removeAccount(accountID)
      toast.success(t(msg("Account removed")))
    } catch (error) {
      const message = getErrorMessage(error)
      setAccountActionError(message)
      toast.error(t(msg("Unable to remove account: {{message}}"), { message }))
    } finally {
      setAccountAction(null)
    }
  }

  return (
    <SettingsPage>
      <SettingsGroup title={<T>Identity and sign-in</T>}>
        <SettingsRow
          class="settings-row-compact-action"
          iconStyle="bare"
          icon={
            <SettingsAccountAvatar
              src={userAvatar()}
              label={displayName()}
              class="h-10 w-10 rounded-full bg-muted object-cover"
            />
          }
          title={displayName()}
          description={authUser()?.email || user()?.email}
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={props.onLogout}
            >
              <LogOut class="h-4 w-4" />
              <T>Log out</T>
            </Button>
          }
        />
      </SettingsGroup>

      <SignInSecuritySection fallbackEmail={() => user()?.email} />
      <WalletKeysSection />
      <ManagedWalletsSection />

      <SettingsGroup
        title={<T>Signed-in accounts</T>}
        description={
          <T>Switch between saved Ditto accounts without signing out.</T>
        }
        action={
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleAddAccount()}
          >
            <UserPlus class="h-4 w-4" />
            <T>Add account</T>
          </Button>
        }
      >
        <Show when={accountActionError()}>
          {(error) => (
            <SettingsRow
              tone="warning"
              role="alert"
              title={<T>Account action failed</T>}
              description={error()}
            />
          )}
        </Show>
        <For each={accountSessions()}>
          {(account) => {
            const isActive = () => account.id === activeAccountID()
            return (
              <SettingsRow
                class={isActive() ? "bg-muted/30" : undefined}
                iconStyle="bare"
                icon={
                  <SettingsAccountAvatar
                    src={userAvatarSrc(account.photoURL)}
                    label={accountInitial(account)}
                    class="h-9 w-9 shrink-0 rounded-full bg-muted object-cover"
                  />
                }
                title={accountLabel(account)}
                description={account.email || account.uid}
                action={
                  <span class="flex items-center gap-1.5">
                    <Show
                      when={!isActive()}
                      fallback={
                        <Badge variant="outline" class="gap-1">
                          <Check class="h-3 w-3" />
                          <T>Current</T>
                        </Badge>
                      }
                    >
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={accountAction() !== null}
                        onClick={() => void handleSwitchAccount(account.id)}
                        aria-label={t(msg("Switch to {{name}}"), {
                          name: accountLabel(account),
                        })}
                      >
                        <Show
                          when={
                            accountAction()?.accountID === account.id &&
                            accountAction()?.kind === "switch"
                          }
                          fallback={<T>Switch</T>}
                        >
                          <Loader2 class="h-4 w-4 animate-spin" />
                          <T>Switching</T>
                        </Show>
                      </Button>
                    </Show>
                    <Button
                      ref={removesListItem}
                      type="button"
                      variant="ghost"
                      size="sm"
                      class="h-11 w-11 p-0"
                      disabled={accountAction() !== null}
                      onClick={() => void handleRemoveAccount(account.id)}
                      aria-label={t(msg("Remove {{name}}"), {
                        name: accountLabel(account),
                      })}
                    >
                      <Show
                        when={
                          accountAction()?.accountID === account.id &&
                          accountAction()?.kind === "remove"
                        }
                        fallback={<X class="h-4 w-4" />}
                      >
                        <Loader2 class="h-4 w-4 animate-spin" />
                      </Show>
                    </Button>
                  </span>
                }
              />
            )
          }}
        </For>
      </SettingsGroup>

      <Show when={!props.accountOnly}>
        <SettingsGroup title={<T>Public profile</T>}>
          <Show
            when={editingProfile()}
            fallback={
              <Show when={user()}>
                {(profile) => (
                  <>
                    <SettingsRow
                      title={<T>Ditto handle</T>}
                      description={
                        username()
                          ? `@${username()}`
                          : t(msg("Claim a public handle for shared files."))
                      }
                    />
                    <ProfileReadOnly user={profile()} />
                    <SettingsRow
                      class="settings-row-compact-action"
                      title={<T>Edit your public profile</T>}
                      description={
                        <T>
                          Change your name, avatar, handle, description, or
                          links.
                        </T>
                      }
                      action={
                        <Button
                          variant="default"
                          size="sm"
                          onClick={startEditingProfile}
                          disabled={!user() || !authUser()}
                          class="min-h-11 px-4"
                          title={t(msg("Edit profile"))}
                          aria-label={t(msg("Edit profile"))}
                        >
                          <Edit3 class="h-3.5 w-3.5" />
                          <T>Edit profile</T>
                        </Button>
                      }
                    />
                  </>
                )}
              </Show>
            }
          >
            {(editing) => (
              <div class="p-4">
                <AccountEditForm
                  user={editing().user}
                  avatar={userAvatar}
                  currentAvatarURL={() => userAvatarSrc(user()?.avatarURL)}
                  authDisplayName={editing().authDisplayName}
                  onCancel={stopEditingProfile}
                  onSuccess={stopEditingProfile}
                />
              </div>
            )}
          </Show>
        </SettingsGroup>
      </Show>

      <SettingsGroup
        title={
          <span class="flex items-center gap-2">
            <ShieldCheck class="h-4 w-4 text-muted-foreground" />
            <T>AI data sharing</T>
          </span>
        }
        description={
          <T>
            Required before Ditto sends messages, attachments, audio, or memory
            context to selected AI providers.
          </T>
        }
      >
        <SettingsRow
          title={<T>Provider consent</T>}
          description={
            <span class="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span>
                <T>
                  Version <Var>{AI_DATA_CONSENT_VERSION}</Var>
                </T>
              </span>
              <Show when={aiConsentAcceptedAt()}>
                {(acceptedAt) => (
                  <span>
                    <T>
                      Accepted <Var>{acceptedAt()}</Var>
                    </T>
                  </span>
                )}
              </Show>
            </span>
          }
          action={
            <Show
              when={!aiDataConsent.isLoading()}
              fallback={<Skeleton class="h-6 w-20 rounded-md" />}
            >
              <Badge
                variant={aiDataConsent.hasAccepted() ? "success" : "outline"}
              >
                {aiDataConsent.hasAccepted() ? (
                  <T>Allowed</T>
                ) : (
                  <T>Not allowed</T>
                )}
              </Badge>
            </Show>
          }
        />
        <SettingsRow
          title={<T>Legal and privacy</T>}
          description={
            <span class="flex flex-wrap items-center gap-x-4 gap-y-2">
              <Show when={showNativeIOSLegalLinks}>
                <>
                  <a
                    href={TERMS_OF_SERVICE_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="inline-flex items-center gap-1 font-medium text-link hover:text-link/90"
                  >
                    <T>Terms of Service</T>
                    <ExternalLink class="h-3 w-3" />
                  </a>
                  <a
                    href={APPLE_STANDARD_EULA_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="inline-flex items-center gap-1 font-medium text-link hover:text-link/90"
                  >
                    <T>EULA</T>
                    <ExternalLink class="h-3 w-3" />
                  </a>
                </>
              </Show>
              <a
                href={AI_DATA_CONSENT_PRIVACY_POLICY_URL}
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1 font-medium text-link hover:text-link/90"
              >
                <T>Privacy Policy</T>
                <ExternalLink class="h-3 w-3" />
              </a>
            </span>
          }
        />
      </SettingsGroup>
    </SettingsPage>
  )
}

export default AccountTabContent
