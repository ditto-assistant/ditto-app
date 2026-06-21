import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
} from "solid-js"
import { Copy, Store, Upload } from "lucide-solid"
import { fileToBase64 } from "@/api/appStore"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import {
  useAcceptAppInvite,
  useAppInvites,
  useCreateAppInvite,
  useMyAppInvites,
  usePublishRequest,
  useStoreApps,
  useSubmitPublishRequest,
  useUploadAppIcon,
} from "@/hooks/useAppStore"
import { toast } from "sonner-solid"

const MAX_ICON_BYTES = 512 * 1024
const ALLOWED_ICON_TYPES = ["image/png", "image/jpeg", "image/webp"]

function statusBadge(status: string) {
  switch (status) {
    case "approved":
      return <Badge variant="secondary">Approved — listed</Badge>
    case "rejected":
      return <Badge variant="destructive">Rejected</Badge>
    case "pending":
      return <Badge variant="secondary">In review</Badge>
    default:
      return <Badge variant="outline">Not submitted</Badge>
  }
}

// AppIcon renders a small square icon with a neutral placeholder fallback.
const AppIcon: Component<{ url?: string; alt: string }> = (props) => (
  <Show
    when={props.url}
    fallback={
      <div class="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <Store class="h-5 w-5" />
      </div>
    }
  >
    <img
      src={props.url}
      alt={props.alt}
      class="h-12 w-12 shrink-0 rounded-lg object-cover"
    />
  </Show>
)

// ===== invitee section: tryout invites addressed to me =====
const MyInvites: Component = () => {
  const invites = useMyAppInvites()
  const accept = useAcceptAppInvite()
  const list = createMemo(() =>
    invites.isLoading ? [] : (invites.data?.invites ?? [])
  )
  return (
    <Show when={list().length > 0}>
      <section class="space-y-3">
        <div>
          <h3 class="text-sm font-semibold">App invitations</h3>
          <p class="text-xs text-muted-foreground">
            Apps that invited you to try them. Accepting gives the app its own
            isolated memory for you — it must ask separately before touching
            your main memory.
          </p>
        </div>
        <For each={list()}>
          {(inv) => (
            <div class="flex items-center gap-3 rounded-lg border border-border p-3">
              <AppIcon url={inv.iconUrl} alt={inv.appName} />
              <div class="min-w-0 flex-1">
                <div class="truncate text-sm font-medium">
                  {inv.appName || inv.appId}
                </div>
                <Show when={inv.adminEmail}>
                  <div class="truncate text-xs text-muted-foreground">
                    Invited by {inv.adminEmail}
                  </div>
                </Show>
              </div>
              <Button
                size="sm"
                disabled={accept.isPending}
                onClick={() => accept.mutate(inv.token)}
              >
                Accept
              </Button>
            </div>
          )}
        </For>
      </section>
    </Show>
  )
}

// ===== discover: public store catalog =====
const DiscoverApps: Component = () => {
  const apps = useStoreApps()
  const list = createMemo(() => (apps.isLoading ? [] : (apps.data?.apps ?? [])))
  return (
    <section class="space-y-3">
      <div>
        <h3 class="text-sm font-semibold">Discover apps</h3>
        <p class="text-xs text-muted-foreground">
          Approved apps anyone can connect.
        </p>
      </div>
      <Show
        when={list().length > 0}
        fallback={
          <p class="text-sm text-muted-foreground">No apps published yet.</p>
        }
      >
        <div class="grid gap-2 sm:grid-cols-2">
          <For each={list()}>
            {(app) => (
              <div class="flex items-start gap-3 rounded-lg border border-border p-3">
                <AppIcon url={app.iconUrl} alt={app.name} />
                <div class="min-w-0">
                  <div class="truncate text-sm font-medium">{app.name}</div>
                  <Show when={app.tagline}>
                    <div class="truncate text-xs text-muted-foreground">
                      {app.tagline}
                    </div>
                  </Show>
                </div>
              </div>
            )}
          </For>
        </div>
      </Show>
    </section>
  )
}

// ===== dev: publish form + icon + TestFlight invites =====
const PublishSection: Component = () => {
  const req = usePublishRequest()
  const submit = useSubmitPublishRequest()
  const uploadIcon = useUploadAppIcon()
  const invites = useAppInvites()
  const createInvite = useCreateAppInvite()

  const current = createMemo(() => (req.isLoading ? undefined : req.data))
  const [name, setName] = createSignal("")
  const [tagline, setTagline] = createSignal("")
  const [description, setDescription] = createSignal("")
  const [iconURL, setIconURL] = createSignal("")
  const [inviteTo, setInviteTo] = createSignal("")
  let fileInput: HTMLInputElement | undefined

  // Seed the form from the existing request once it loads (one-way; the dev edits
  // freely after). This is a side effect, so it belongs in a createEffect rather
  // than a createMemo — a memo must stay pure, and seeding from inside one would
  // re-populate the moment the dev clears the name field back to empty.
  createEffect(() => {
    const c = current()
    if (c && c.status !== "none" && name() === "" && c.name) {
      setName(c.name)
      setTagline(c.tagline)
      setDescription(c.description)
      setIconURL(c.iconUrl)
    }
  })

  const onPickIcon = async (e: Event) => {
    const input = e.currentTarget as HTMLInputElement
    const file = input.files?.[0]
    input.value = ""
    if (!file) return
    if (!ALLOWED_ICON_TYPES.includes(file.type)) {
      toast.error("Icon must be PNG, JPEG, or WebP")
      return
    }
    if (file.size > MAX_ICON_BYTES) {
      toast.error("Icon must be 512 KB or smaller")
      return
    }
    const dataBase64 = await fileToBase64(file)
    const result = await uploadIcon.mutateAsync({
      contentType: file.type,
      dataBase64,
    })
    const url = (result as { iconURL?: string } | undefined)?.iconURL
    if (url) setIconURL(url)
  }

  const onSubmit = () => {
    if (name().trim() === "") {
      toast.error("Name is required")
      return
    }
    submit.mutate({
      name: name().trim(),
      tagline: tagline().trim(),
      description: description().trim(),
      iconURL: iconURL(),
    })
  }

  const onCreateInvite = () => {
    const v = inviteTo().trim()
    const body = v.includes("@") ? { email: v } : { username: v }
    createInvite.mutate(body)
    setInviteTo("")
  }

  const inviteList = createMemo(() =>
    invites.isLoading ? [] : (invites.data?.invites ?? [])
  )

  return (
    <section class="space-y-4">
      <div class="flex items-center justify-between gap-2">
        <div>
          <h3 class="text-sm font-semibold">Publish your app</h3>
          <p class="text-xs text-muted-foreground">
            Submit your app for review to list it publicly. Until approved you
            can still share it TestFlight-style with invites below.
          </p>
        </div>
        {statusBadge(current()?.status ?? "none")}
      </div>

      <Show when={current()?.status === "rejected" && current()?.reviewNotes}>
        <p class="rounded-md bg-destructive/10 p-2 text-xs text-destructive">
          Reviewer notes: {current()?.reviewNotes}
        </p>
      </Show>

      <div class="flex items-start gap-3">
        <AppIcon url={iconURL()} alt="app icon" />
        <div class="space-y-1">
          <input
            ref={(el) => (fileInput = el)}
            type="file"
            accept={ALLOWED_ICON_TYPES.join(",")}
            class="hidden"
            onChange={onPickIcon}
          />
          <Button
            variant="outline"
            size="sm"
            disabled={uploadIcon.isPending}
            onClick={() => fileInput?.click()}
          >
            <Upload class="mr-1.5 h-4 w-4" />
            {uploadIcon.isPending ? "Uploading…" : "Upload icon"}
          </Button>
          <p class="text-xs text-muted-foreground">PNG/JPEG/WebP, ≤512 KB.</p>
        </div>
      </div>

      <div class="space-y-2">
        <Input
          placeholder="App name"
          value={name()}
          onInput={(e) => setName(e.currentTarget.value)}
        />
        <Input
          placeholder="Tagline (one line)"
          value={tagline()}
          onInput={(e) => setTagline(e.currentTarget.value)}
        />
        <Textarea
          placeholder="Description"
          value={description()}
          onInput={(e) => setDescription(e.currentTarget.value)}
        />
        <Button disabled={submit.isPending} onClick={onSubmit}>
          {current()?.status === "none"
            ? "Submit for review"
            : "Re-submit for review"}
        </Button>
      </div>

      <div class="space-y-2 border-t border-border pt-3">
        <h4 class="text-sm font-medium">TestFlight invites</h4>
        <p class="text-xs text-muted-foreground">
          Invite a user by email or username to try your app before it's public.
        </p>
        <div class="flex gap-2">
          <Input
            placeholder="email or username"
            value={inviteTo()}
            onInput={(e) => setInviteTo(e.currentTarget.value)}
          />
          <Button
            variant="outline"
            disabled={createInvite.isPending || inviteTo().trim() === ""}
            onClick={onCreateInvite}
          >
            Invite
          </Button>
        </div>
        <Show when={inviteList().length > 0}>
          <ul class="space-y-1">
            <For each={inviteList()}>
              {(inv) => (
                <li class="flex items-center justify-between gap-2 rounded-md border border-border px-2.5 py-1.5 text-xs">
                  <span class="truncate">
                    {inv.invitedEmail || inv.invitedUserId || "shareable link"}
                  </span>
                  <span class="flex items-center gap-2">
                    <Badge
                      variant={
                        inv.status === "accepted" ? "secondary" : "outline"
                      }
                    >
                      {inv.status}
                    </Badge>
                    <Show when={inv.token}>
                      <button
                        type="button"
                        class="text-muted-foreground hover:text-foreground"
                        title="Copy invite link"
                        onClick={() => {
                          void navigator.clipboard?.writeText(
                            `${window.location.origin}/apps/invite/${inv.token}`
                          )
                          toast.success("Invite link copied")
                        }}
                      >
                        <Copy class="h-3.5 w-3.5" />
                      </button>
                    </Show>
                  </span>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </div>
    </section>
  )
}

const AppStoreTabContent: Component = () => {
  return (
    <div class="space-y-8">
      <div class="flex items-center gap-2">
        <Store class="h-5 w-5 text-muted-foreground" />
        <h2 class="text-base font-semibold">App Store</h2>
      </div>
      <MyInvites />
      <DiscoverApps />
      <PublishSection />
    </div>
  )
}

export default AppStoreTabContent
