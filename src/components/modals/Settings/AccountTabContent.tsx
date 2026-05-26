import { useQueryClient } from "@tanstack/solid-query"
import {
  Check,
  Edit3,
  ExternalLink,
  LogOut,
  ShieldCheck,
  UserCircle,
  X,
} from "lucide-solid"
import { Component, createSignal, Show } from "solid-js"
import { toast } from "sonner-solid"
import {
  AI_DATA_CONSENT_PRIVACY_POLICY_URL,
  AI_DATA_CONSENT_VERSION,
} from "@/api/aiDataConsent"
import { User } from "@/api/getUser"
import { updateUserName } from "@/api/updateUserName"
import { DittoHandleForm } from "@/components/DittoHandleForm"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { useAIDataConsent } from "@/hooks/useAIDataConsent"
import { useAuth } from "@/hooks/useAuth"
import { useUser } from "@/hooks/useUser"
import { useUserAvatar } from "@/hooks/useUserAvatar"
import { getErrorMessage } from "@/types/errors"

interface NameEditFormProps {
  user: User & {
    uid: string
    displayName: string | null
  }
  onCancel: () => void
  onSuccess: () => void
}

const NameEditForm: Component<NameEditFormProps> = (props) => {
  const queryClient = useQueryClient()
  const [pending, setPending] = createSignal(false)

  const currentFirstName = () =>
    props.user.firstName || props.user.displayName?.split(" ")[0] || ""
  const currentLastName = () =>
    props.user.lastName || props.user.displayName?.split(" ")[1] || ""

  const updateNameAction = async (event: Event) => {
    event.preventDefault()
    const formData = new FormData(event.currentTarget as HTMLFormElement)
    const firstName = (formData.get("firstName") as string).trim()
    const lastName = (formData.get("lastName") as string).trim()
    if (!firstName || !lastName) {
      toast.error("Both first and last name are required")
      return
    }

    setPending(true)
    try {
      const result = await updateUserName({ firstName, lastName })
      if (result.err) {
        toast.error(`Failed to update name: ${getErrorMessage(result.err)}`)
        return
      }
      queryClient.setQueryData(["user", props.user.uid], result.ok)
      toast.success("Name updated")
      props.onSuccess()
    } finally {
      setPending(false)
    }
  }

  return (
    <form onSubmit={updateNameAction} class="space-y-3">
      <div class="grid gap-3 sm:grid-cols-2">
        <Input
          name="firstName"
          placeholder="First name"
          aria-label="First name"
          value={currentFirstName()}
          required
          class="h-9"
        />
        <Input
          name="lastName"
          placeholder="Last name"
          aria-label="Last name"
          value={currentLastName()}
          required
          class="h-9"
        />
      </div>
      <div class="flex gap-2">
        <Button type="submit" size="sm" disabled={pending()}>
          <Show
            when={pending()}
            fallback={
              <>
                <Check class="h-4 w-4" />
                Save
              </>
            }
          >
            <Skeleton class="h-3 w-3 rounded-full" />
            Saving
          </Show>
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={props.onCancel}
        >
          <X class="h-4 w-4" />
          Cancel
        </Button>
      </div>
    </form>
  )
}

interface AccountTabContentProps {
  onLogout: () => void
}

const AccountTabContent: Component<AccountTabContentProps> = (props) => {
  const { user: authUser } = useAuth()
  const aiDataConsent = useAIDataConsent()
  const userQuery = useUser()
  const userAvatar = useUserAvatar()
  const [isEditingName, setIsEditingName] = createSignal(false)
  const user = () => (userQuery.isLoading ? undefined : userQuery.data)
  const username = () => user()?.handle || user()?.username || ""
  const displayName = () => {
    const profile = user()
    if (profile?.firstName && profile.lastName) {
      return `${profile.firstName} ${profile.lastName}`
    }
    return authUser()?.displayName || "No name"
  }
  const aiConsentAcceptedAt = () => {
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

  return (
    <div class="mx-auto flex w-full max-w-5xl flex-col gap-4 p-4 md:p-6">
      <Card class="rounded-lg border bg-card/80 shadow-sm">
        <CardHeader class="pb-3">
          <CardTitle class="flex items-center gap-2 text-base">
            <UserCircle class="h-4 w-4 text-muted-foreground" />
            Account
          </CardTitle>
          <CardDescription>
            {authUser()?.email || user()?.email || "Signed in"}
          </CardDescription>
        </CardHeader>
        <CardContent class="space-y-5">
          <div class="flex flex-wrap items-center justify-between gap-4">
            <div class="flex min-w-0 items-center gap-3">
              <img
                src={userAvatar || undefined}
                alt="User avatar"
                class="h-10 w-10 rounded-full bg-muted"
              />
              <div class="min-w-0">
                <Show
                  when={isEditingName() && user() && authUser()}
                  fallback={
                    <div class="flex items-center gap-2">
                      <span class="truncate text-sm font-medium">
                        {displayName()}
                      </span>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setIsEditingName(true)}
                        class="h-7 w-7 p-0"
                        title="Edit name"
                        aria-label="Edit display name"
                      >
                        <Edit3 class="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  }
                >
                  <NameEditForm
                    user={{
                      ...user()!,
                      uid: authUser()!.uid,
                      displayName: authUser()!.displayName,
                    }}
                    onCancel={() => setIsEditingName(false)}
                    onSuccess={() => setIsEditingName(false)}
                  />
                </Show>
                <Show when={!isEditingName()}>
                  <p class="truncate text-sm text-muted-foreground">
                    {authUser()?.email || user()?.email}
                  </p>
                </Show>
              </div>
            </div>
            <Button variant="outline" size="sm" onClick={props.onLogout}>
              <LogOut class="h-4 w-4" />
              Log Out
            </Button>
          </div>

          <Show when={user()}>
            <div class="border-t pt-4">
              <div class="mb-3">
                <p class="text-sm font-medium">Ditto handle</p>
                <p class="text-xs text-muted-foreground">
                  {username()
                    ? `@${username()}`
                    : "Claim a public handle for shared files."}
                </p>
              </div>
              <DittoHandleForm
                initialHandle={username()}
                submitLabel={username() ? "Change handle" : "Claim handle"}
                class="max-w-sm"
              />
            </div>
          </Show>

          <div class="border-t pt-4">
            <div class="mb-3 flex items-start justify-between gap-3">
              <div>
                <p class="flex items-center gap-2 text-sm font-medium">
                  <ShieldCheck class="h-4 w-4 text-muted-foreground" />
                  AI data sharing
                </p>
                <p class="mt-1 max-w-2xl text-xs leading-5 text-muted-foreground">
                  Required before Ditto sends messages, attachments, audio, or
                  memory context to selected AI providers.
                </p>
              </div>
              <Show
                when={!aiDataConsent.isLoading()}
                fallback={<Skeleton class="h-6 w-20 rounded-md" />}
              >
                <Badge
                  variant={aiDataConsent.hasAccepted() ? "success" : "outline"}
                >
                  {aiDataConsent.hasAccepted() ? "Allowed" : "Not allowed"}
                </Badge>
              </Show>
            </div>
            <div class="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
              <span>Version {AI_DATA_CONSENT_VERSION}</span>
              <Show when={aiConsentAcceptedAt()}>
                {(acceptedAt) => <span>Accepted {acceptedAt()}</span>}
              </Show>
              <a
                href={AI_DATA_CONSENT_PRIVACY_POLICY_URL}
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1 font-medium text-link hover:text-link/90"
              >
                Privacy Policy
                <ExternalLink class="h-3 w-3" />
              </a>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

export default AccountTabContent
