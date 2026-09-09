import { useQueryClient } from "@tanstack/solid-query"
import {
  Camera,
  Check,
  Edit3,
  ExternalLink,
  Link as LinkIcon,
  LogOut,
  Plus,
  Save,
  ShieldCheck,
  Trash2,
  UserCircle,
  UserPlus,
  X,
} from "lucide-solid"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { toast } from "sonner-solid"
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
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { SignInSecuritySection } from "@/components/modals/Settings/SignInSecuritySection"
import { useAIDataConsent } from "@/hooks/useAIDataConsent"
import { msg, T, useT, Var } from "@/i18n"
import { useAuth } from "@/hooks/useAuth"
import { usePersistentAvatarSrc } from "@/hooks/usePersistentAvatarSrc"
import { userQueryKey, useUser } from "@/hooks/useUser"
import { useUserAvatar } from "@/hooks/useUserAvatar"
import { isNativeIOSPlatform } from "@/lib/platform"
import { getErrorMessage } from "@/types/errors"

const MAX_PROFILE_DESCRIPTION_LENGTH = 280
const MAX_PROFILE_LINKS = 8
const MAX_PROFILE_AVATAR_BYTES = 5 * 1024 * 1024
const TERMS_OF_SERVICE_URL = "https://heyditto.ai/terms/"
const APPLE_STANDARD_EULA_URL =
  "https://www.apple.com/legal/internet-services/itunes/dev/stdeula/"

const emptyProfileLink = (): ProfileLink => ({ title: "", url: "" })

const cleanProfileLinks = (links: ProfileLink[]) =>
  links
    .map((link) => ({
      title: link.title.trim(),
      url: link.url.trim(),
    }))
    .filter((link) => link.title || link.url)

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

const displayFirstName = (user: User, displayName: string | null | undefined) =>
  user.firstName || displayName?.split(" ")[0] || ""

const displayLastName = (user: User, displayName: string | null | undefined) =>
  user.lastName || displayName?.split(" ").slice(1).join(" ") || ""

const userHandle = (user: User) => user.handle || user.username || ""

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
    <div class="grid gap-4">
      <div class="space-y-1">
        <Label>
          <T>Description</T>
        </Label>
        <p
          class="whitespace-pre-wrap break-words text-sm leading-5 text-muted-foreground"
          classList={{
            italic: !props.user.profileDescription,
          }}
        >
          {props.user.profileDescription || t(msg("No description"))}
        </p>
      </div>

      <div class="space-y-1">
        <Label class="flex items-center gap-2">
          <LinkIcon class="h-4 w-4 text-muted-foreground" />
          <T>Links</T>
        </Label>
        <Show
          when={hasProfileLinks()}
          fallback={
            <p class="text-sm text-muted-foreground">
              <T>No links</T>
            </p>
          }
        >
          <div class="flex flex-wrap gap-x-4 gap-y-2">
            <For each={safeProfileLinks()}>
              {(link) => (
                <a
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex items-center gap-1 text-sm font-medium text-link hover:text-link/90"
                >
                  <span>{link.title}</span>
                  <ExternalLink class="h-3 w-3" />
                </a>
              )}
            </For>
          </div>
        </Show>
      </div>
    </div>
  )
}

interface AccountEditFormProps {
  user: User & { uid: string }
  avatar: () => string | null
  currentAvatarURL: () => string | undefined
  authDisplayName: string | null
  onCancel: () => void
  onLogout: () => void
  onSuccess: () => void
}

const AccountEditForm: Component<AccountEditFormProps> = (props) => {
  const t = useT()
  const queryClient = useQueryClient()
  const [pending, setPending] = createSignal(false)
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
  })
  const descriptionLength = createMemo(
    () => [...profileForm.profileDescription].length
  )
  const currentHandle = () => userHandle(props.user)
  const canAddLink = () => profileForm.profileLinks.length < MAX_PROFILE_LINKS

  const updateCachedUser = (patch: Partial<User>) => {
    queryClient.setQueryData<User>(userQueryKey(props.user.uid), (current) =>
      normalizeUserHandle({
        ...(current ?? props.user),
        ...patch,
      })
    )
  }

  const saveProfile = async (event: Event) => {
    event.preventDefault()
    const firstName = profileForm.firstName.trim()
    const lastName = profileForm.lastName.trim()
    const handle = profileForm.handle.trim()
    const profileLinks = cleanProfileLinks(profileForm.profileLinks)

    if (!firstName || !lastName) {
      toast.error(t(msg("Both first and last name are required")))
      return
    }
    const handleValidationMessage =
      handle || currentHandle() ? validateDittoHandle(handle) : ""
    if (handleValidationMessage) {
      toast.error(handleValidationMessage)
      return
    }
    if (descriptionLength() > MAX_PROFILE_DESCRIPTION_LENGTH) {
      toast.error(t(msg("Profile description is too long")))
      return
    }
    const incompleteLink = profileLinks.find((link) => !link.title || !link.url)
    if (incompleteLink) {
      toast.error(t(msg("Each profile link needs a title and URL")))
      return
    }
    const invalidLink = profileLinks.find((link) => !isHTTPURL(link.url))
    if (invalidLink) {
      toast.error(t(msg("Profile links must use http or https URLs")))
      return
    }

    const nameChanged =
      firstName !== displayFirstName(props.user, props.authDisplayName) ||
      lastName !== displayLastName(props.user, props.authDisplayName)
    const handleChanged = handle !== currentHandle()
    const profileDetailsChanged =
      profileForm.profileDescription !== props.user.profileDescription ||
      !profileLinksEqual(profileLinks, props.user.profileLinks)

    setPending(true)
    try {
      await queryClient.cancelQueries({
        queryKey: userQueryKey(props.user.uid),
      })

      let savedHandle = handle
      if (nameChanged) {
        const result = await updateUserName({ firstName, lastName })
        if (result.err) {
          toast.error(
            t(msg("Failed to update name: {{error}}"), {
              error: getErrorMessage(result.err),
            })
          )
          return
        }
      }

      if (handleChanged) {
        try {
          const response = await setDittoHandle(handle)
          savedHandle = response.handle
        } catch (error) {
          toast.error(
            t(msg("Failed to update handle: {{error}}"), {
              error: getErrorMessage(error),
            })
          )
          return
        }
      }

      if (profileDetailsChanged) {
        const result = await updateProfileDetails({
          profileDescription: profileForm.profileDescription,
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
      }

      updateCachedUser({
        firstName,
        lastName,
        username: savedHandle,
        handle: savedHandle,
        profileDescription: profileForm.profileDescription,
        profileLinks,
      })
      toast.success(
        nameChanged || handleChanged || profileDetailsChanged
          ? t(msg("Profile updated"))
          : t(msg("No profile changes to save"))
      )
      props.onSuccess()
    } finally {
      setPending(false)
    }
  }

  return (
    <form onSubmit={saveProfile} class="space-y-5">
      <div class="flex flex-wrap items-start justify-between gap-4">
        <div class="flex min-w-0 flex-1 items-start gap-3">
          <img
            src={props.avatar() || undefined}
            alt={t(msg("User avatar"))}
            class="h-12 w-12 shrink-0 rounded-full bg-muted object-cover"
          />
          <div class="min-w-0 space-y-3">
            <div class="grid gap-3 sm:grid-cols-2">
              <Input
                name="firstName"
                placeholder={t(msg("First name"))}
                aria-label={t(msg("First name"))}
                value={profileForm.firstName}
                required
                class="h-9"
                onInput={(event) =>
                  setProfileForm("firstName", event.currentTarget.value)
                }
              />
              <Input
                name="lastName"
                placeholder={t(msg("Last name"))}
                aria-label={t(msg("Last name"))}
                value={profileForm.lastName}
                required
                class="h-9"
                onInput={(event) =>
                  setProfileForm("lastName", event.currentTarget.value)
                }
              />
            </div>
            <AvatarControls
              user={props.user}
              currentAvatarURL={props.currentAvatarURL}
            />
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={props.onLogout}
        >
          <LogOut class="h-4 w-4" />
          <T>Log Out</T>
        </Button>
      </div>

      <div class="border-t pt-4">
        <div class="mb-3">
          <p class="text-sm font-medium">
            <T>Ditto handle</T>
          </p>
          <p class="mt-1 text-base text-muted-foreground">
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
              value={profileForm.handle}
              onInput={(event) =>
                setProfileForm("handle", event.currentTarget.value)
              }
              class="h-10 pl-7 font-mono"
              autocapitalize="none"
              autocomplete="off"
              spellcheck={false}
              aria-label={t(msg("Ditto handle"))}
              placeholder={t(msg("yourname"))}
            />
          </div>
          <p class="text-xs text-muted-foreground">
            <T>Use 3-20 letters, numbers, or underscores.</T>
          </p>
        </div>
      </div>

      <div class="grid gap-4">
        <div class="space-y-2">
          <div class="flex items-center justify-between gap-3">
            <Label for="profile-description">
              <T>Description</T>
            </Label>
            <span
              class="text-xs text-muted-foreground"
              classList={{
                "text-destructive":
                  descriptionLength() > MAX_PROFILE_DESCRIPTION_LENGTH,
              }}
            >
              {descriptionLength()}/{MAX_PROFILE_DESCRIPTION_LENGTH}
            </span>
          </div>
          <Textarea
            id="profile-description"
            value={profileForm.profileDescription}
            maxLength={MAX_PROFILE_DESCRIPTION_LENGTH + 20}
            rows={3}
            onInput={(event) =>
              setProfileForm("profileDescription", event.currentTarget.value)
            }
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
              disabled={!canAddLink()}
              onClick={() =>
                setProfileForm("profileLinks", [
                  ...profileForm.profileLinks,
                  emptyProfileLink(),
                ])
              }
            >
              <Plus class="h-4 w-4" />
              <T>Add</T>
            </Button>
          </div>
          <div class="space-y-2">
            <For each={profileForm.profileLinks}>
              {(link, index) => (
                <div class="grid gap-2 rounded-md border bg-background/60 p-2 sm:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)_auto]">
                  <Input
                    value={link.title}
                    placeholder={t(msg("Title"))}
                    aria-label={t(msg("Link {{n}} title"), { n: index() + 1 })}
                    maxLength={80}
                    onInput={(event) =>
                      setProfileForm(
                        "profileLinks",
                        index(),
                        "title",
                        event.currentTarget.value
                      )
                    }
                  />
                  <Input
                    value={link.url}
                    placeholder="https://example.com"
                    aria-label={t(msg("Link {{n}} URL"), { n: index() + 1 })}
                    inputMode="url"
                    onInput={(event) =>
                      setProfileForm(
                        "profileLinks",
                        index(),
                        "url",
                        event.currentTarget.value
                      )
                    }
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    class="h-11 min-w-11 px-3"
                    aria-label={t(msg("Remove link {{n}}"), {
                      n: index() + 1,
                    })}
                    onClick={() =>
                      setProfileForm("profileLinks", (links) =>
                        links.filter((_, linkIndex) => linkIndex !== index())
                      )
                    }
                  >
                    <X class="h-4 w-4" />
                  </Button>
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
        <Button type="submit" size="sm" disabled={pending()}>
          <Show
            when={pending()}
            fallback={
              <>
                <Save class="h-4 w-4" />
                <T>Save Profile</T>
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
          disabled={pending()}
          onClick={props.onCancel}
        >
          <X class="h-4 w-4" />
          <T>Cancel</T>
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
  onLogout: () => void
  onAddAccount?: () => void
}

interface EditingProfile {
  user: User & { uid: string }
  authDisplayName: string | null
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
  const user = () => (userQuery.isPending ? undefined : userQuery.data)
  const userAvatarSource = createMemo(() => user()?.avatarURL || authAvatar())
  const userAvatar = usePersistentAvatarSrc(userAvatarSource)
  const username = () => user()?.handle || user()?.username || ""
  const showNativeIOSLegalLinks = isNativeIOSPlatform()
  const displayName = () => {
    const profile = user()
    if (profile?.firstName && profile.lastName) {
      return `${profile.firstName} ${profile.lastName}`
    }
    return authUser()?.displayName || t(msg("No name"))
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
        ...profile,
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
    await switchAccount(accountID)
    toast.success(t(msg("Switched account")))
  }

  const handleRemoveAccount = async (accountID: string) => {
    await removeAccount(accountID)
    toast.success(t(msg("Account removed")))
  }

  return (
    <div class="mx-auto flex w-full max-w-5xl flex-col gap-4 p-4 md:p-6">
      <Card class="gap-4 rounded-lg border bg-card/80 shadow-sm">
        <CardHeader class="pb-0">
          <CardTitle class="flex items-center gap-2 text-base">
            <UserCircle class="h-4 w-4 text-muted-foreground" />
            <T>Account</T>
          </CardTitle>
        </CardHeader>
        <CardContent class="space-y-5">
          <Show
            when={editingProfile()}
            fallback={
              <>
                <div class="flex flex-wrap items-start justify-between gap-4">
                  <div class="flex min-w-0 flex-1 items-start gap-3">
                    <img
                      src={userAvatar() || undefined}
                      alt={t(msg("User avatar"))}
                      class="h-12 w-12 shrink-0 rounded-full bg-muted object-cover"
                    />
                    <div class="min-w-0">
                      <div class="flex items-center gap-2">
                        <span class="truncate text-sm font-medium">
                          {displayName()}
                        </span>
                      </div>
                      <p class="truncate text-sm text-muted-foreground">
                        {authUser()?.email || user()?.email}
                      </p>
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={props.onLogout}
                  >
                    <LogOut class="h-4 w-4" />
                    <T>Log Out</T>
                  </Button>
                </div>

                <div class="border-t pt-4">
                  <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <p class="text-sm font-medium">
                      <T>Signed in accounts</T>
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void handleAddAccount()}
                    >
                      <UserPlus class="h-4 w-4" />
                      <T>Add account</T>
                    </Button>
                  </div>
                  <div class="space-y-2">
                    <For each={accountSessions()}>
                      {(account) => {
                        const isActive = () => account.id === activeAccountID()
                        return (
                          <div
                            class="flex items-center gap-2 rounded-md border border-border bg-background p-2"
                            classList={{
                              "border-primary/40 bg-primary/5": isActive(),
                            }}
                          >
                            <button
                              type="button"
                              class="flex min-w-0 flex-1 items-center gap-3 rounded-md p-1 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              onClick={() =>
                                void handleSwitchAccount(account.id)
                              }
                              aria-current={isActive() ? "true" : undefined}
                            >
                              <Show
                                when={account.photoURL}
                                fallback={
                                  <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold text-muted-foreground">
                                    {accountInitial(account)}
                                  </div>
                                }
                              >
                                {(photoURL) => (
                                  <img
                                    src={photoURL()}
                                    alt=""
                                    class="h-9 w-9 shrink-0 rounded-full object-cover"
                                  />
                                )}
                              </Show>
                              <span class="min-w-0">
                                <span class="block truncate text-sm font-medium text-foreground">
                                  {accountLabel(account)}
                                </span>
                                <span class="block truncate text-xs text-muted-foreground">
                                  {account.email || account.uid}
                                </span>
                              </span>
                            </button>
                            <Show when={isActive()}>
                              <Badge
                                variant="outline"
                                class="hidden gap-1 sm:inline-flex"
                              >
                                <Check class="h-3 w-3" />
                                <T>Current</T>
                              </Badge>
                            </Show>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              class="h-8 w-8 p-0"
                              onClick={() =>
                                void handleRemoveAccount(account.id)
                              }
                              aria-label={t(msg("Remove {{name}}"), {
                                name: accountLabel(account),
                              })}
                            >
                              <X class="h-4 w-4" />
                            </Button>
                          </div>
                        )
                      }}
                    </For>
                  </div>
                </div>

                <Show when={user()}>
                  <div class="border-t pt-4">
                    <p class="text-sm font-medium">
                      <T>Ditto handle</T>
                    </p>
                    <p class="mt-1 text-base text-muted-foreground">
                      {username()
                        ? `@${username()}`
                        : t(msg("Claim a public handle for shared files."))}
                    </p>
                  </div>
                </Show>

                <Show when={user()}>
                  {(profile) => (
                    <>
                      <ProfileReadOnly user={profile()} />
                      <div class="pt-1">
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
                      </div>
                    </>
                  )}
                </Show>
              </>
            }
          >
            {(editing) => (
              <AccountEditForm
                user={editing().user}
                avatar={userAvatar}
                currentAvatarURL={() => user()?.avatarURL}
                authDisplayName={editing().authDisplayName}
                onCancel={stopEditingProfile}
                onLogout={props.onLogout}
                onSuccess={stopEditingProfile}
              />
            )}
          </Show>

          <div class="border-t pt-4">
            <div class="mb-3 flex items-start justify-between gap-3">
              <div>
                <p class="flex items-center gap-2 text-sm font-medium">
                  <ShieldCheck class="h-4 w-4 text-muted-foreground" />
                  <T>AI data sharing</T>
                </p>
                <p class="mt-1 max-w-2xl text-xs leading-5 text-muted-foreground">
                  <T>
                    Required before Ditto sends messages, attachments, audio, or
                    memory context to selected AI providers.
                  </T>
                </p>
              </div>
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
            </div>
            <div class="space-y-2 text-xs text-muted-foreground">
              <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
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
              </div>
              <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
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
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <SignInSecuritySection fallbackEmail={() => user()?.email} />
    </div>
  )
}

export default AccountTabContent
