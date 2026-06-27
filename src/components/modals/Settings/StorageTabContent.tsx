import {
  ChevronRight,
  ExternalLink,
  FileText,
  Folder,
  HardDrive,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Star,
  Trash2,
  Wifi,
} from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  JSX,
  Match,
  Show,
  Switch as SolidSwitch,
} from "solid-js"
import { toast } from "sonner-solid"
import {
  HIPPIUS_STORAGE_DEFAULT_ENDPOINT,
  HIPPIUS_STORAGE_DEFAULT_REGION,
  type HippiusStorageBucket,
  type HippiusStorageObject,
  type HippiusStorageSettingsInput,
  type HippiusStorageStatus,
} from "@/api/hippiusStorage"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  useDeleteHippiusStorage,
  useHippiusStorage,
  useHippiusStorageObjects,
  usePresignHippiusStorageObject,
  useSaveHippiusStorage,
  useTestHippiusStorage,
  useToggleHippiusStorage,
} from "@/hooks/useHippiusStorage"
import { cn } from "@/lib/utils"

const HIPPIUS_TOKEN_DOCS_URL =
  "https://docs.hippius.com/use/s3-token-management"

function formatDateTime(value?: Date): string {
  if (!value) return "Never"
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value))
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return ""
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${kb.toFixed(kb < 10 ? 1 : 0)} KB`
  const mb = kb / 1024
  if (mb < 1024) return `${mb.toFixed(mb < 10 ? 1 : 0)} MB`
  const gb = mb / 1024
  return `${gb.toFixed(gb < 10 ? 1 : 0)} GB`
}

function storageStatusLabel(status: HippiusStorageStatus | null): string {
  if (!status?.configured) return "Not connected"
  return status.enabled ? "Enabled" : "Disabled"
}

function storageStatusClass(status: HippiusStorageStatus | null): string {
  if (!status?.configured) {
    return "border-border bg-muted text-muted-foreground"
  }
  if (status.enabled) {
    return "border-[var(--status-positive)]/30 bg-[var(--status-positive)]/10 text-[var(--status-positive)]"
  }
  return "border-border bg-muted text-muted-foreground"
}

const StorageField: Component<{
  label: string
  description?: string
  children: JSX.Element
}> = (props) => (
  <label class="block">
    <span class="text-sm font-medium">{props.label}</span>
    <div class="mt-2">{props.children}</div>
    <Show when={props.description}>
      {(description) => (
        <span class="mt-1 block text-xs leading-5 text-muted-foreground">
          {description()}
        </span>
      )}
    </Show>
  </label>
)

const BucketConnectionRow: Component<{
  bucket: HippiusStorageBucket
  selected: boolean
  busy: boolean
  testing: boolean
  onSelect: () => void
  onTest: () => void
  onToggle: (enabled: boolean) => void
  onMakeDefault: () => void
  onRemove: () => void
}> = (props) => (
  <div
    class={cn(
      "rounded-md border bg-background/70 p-3",
      props.selected && "border-primary/50 bg-primary/5"
    )}
  >
    <div class="flex items-start gap-3">
      <button
        type="button"
        class="min-w-0 flex-1 text-left"
        onClick={props.onSelect}
        title={props.bucket.bucket}
      >
        <div class="flex min-w-0 flex-wrap items-center gap-2">
          <span class="truncate font-mono text-xs font-semibold">
            {props.bucket.bucket}
          </span>
          <Show when={props.bucket.default}>
            <span class="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
              <Star class="h-3 w-3 fill-current" />
              Default
            </span>
          </Show>
        </div>
        <div class="mt-1 truncate text-xs text-muted-foreground">
          {props.bucket.endpoint} - {props.bucket.region}
        </div>
        <div class="mt-1 text-xs text-muted-foreground">
          {props.bucket.keyHint ?? "Stored key"} - Updated{" "}
          {formatDateTime(props.bucket.updatedAt)}
        </div>
      </button>

      <Switch
        checked={props.bucket.enabled}
        onChange={props.onToggle}
        disabled={props.busy}
        aria-label={`Enable ${props.bucket.bucket}`}
      />
    </div>

    <div class="mt-3 flex flex-wrap gap-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={props.onTest}
        disabled={props.busy}
      >
        <Show
          when={!props.testing}
          fallback={<Loader2 class="h-4 w-4 animate-spin" />}
        >
          <Wifi class="h-4 w-4" />
        </Show>
        Test
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={props.onMakeDefault}
        disabled={props.busy || props.bucket.default}
      >
        <Star class="h-4 w-4" />
        Make default
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        class="text-destructive hover:text-destructive"
        onClick={props.onRemove}
        disabled={props.busy}
      >
        <Trash2 class="h-4 w-4" />
        Remove
      </Button>
    </div>
  </div>
)

const BucketObjectRow: Component<{
  item: HippiusStorageObject
  opening: boolean
  onOpenFolder: (prefix: string) => void
  onOpenFile: (key: string) => void
}> = (props) => {
  const isFolder = () => props.item.kind === "folder"
  const path = () => (isFolder() ? props.item.prefix : props.item.key)

  return (
    <div class="flex min-h-12 items-center gap-3 border-b px-3 py-2 last:border-b-0">
      <span class="shrink-0 text-muted-foreground">
        <Show
          when={isFolder()}
          fallback={<FileText class="h-4 w-4" aria-hidden="true" />}
        >
          <Folder class="h-4 w-4" aria-hidden="true" />
        </Show>
      </span>
      <button
        type="button"
        class="min-w-0 flex-1 text-left"
        onClick={() => {
          if (isFolder()) props.onOpenFolder(props.item.prefix)
          else props.onOpenFile(props.item.key)
        }}
        title={path()}
      >
        <span class="block truncate text-sm font-medium">
          {props.item.name}
        </span>
        <span class="block truncate text-xs text-muted-foreground">
          {path()}
        </span>
      </button>
      <Show when={!isFolder()}>
        <span class="hidden shrink-0 text-xs tabular-nums text-muted-foreground sm:inline">
          {formatBytes(props.item.size)}
        </span>
        <span class="hidden w-36 shrink-0 text-right text-xs text-muted-foreground lg:inline">
          {formatDateTime(props.item.lastModified)}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          class="h-8 w-8 shrink-0"
          onClick={() => props.onOpenFile(props.item.key)}
          disabled={props.opening}
          aria-label={`Open ${props.item.name}`}
        >
          <Show
            when={!props.opening}
            fallback={<Loader2 class="h-4 w-4 animate-spin" />}
          >
            <ExternalLink class="h-4 w-4" />
          </Show>
        </Button>
      </Show>
    </div>
  )
}

const StorageTabContent: Component = () => {
  const statusQuery = useHippiusStorage()
  const saveMutation = useSaveHippiusStorage()
  const toggleMutation = useToggleHippiusStorage()
  const deleteMutation = useDeleteHippiusStorage()
  const testMutation = useTestHippiusStorage()
  const presignObjectMutation = usePresignHippiusStorageObject()
  const { showConfirmationDialog } = useConfirmationDialog()

  const [accessKeyID, setAccessKeyID] = createSignal("")
  const [secretAccessKey, setSecretAccessKey] = createSignal("")
  const [bucket, setBucket] = createSignal("")
  const [endpoint, setEndpoint] = createSignal(HIPPIUS_STORAGE_DEFAULT_ENDPOINT)
  const [region, setRegion] = createSignal(HIPPIUS_STORAGE_DEFAULT_REGION)
  const [enabled, setEnabled] = createSignal(true)
  const [makeDefault, setMakeDefault] = createSignal(true)
  const [isDirty, setIsDirty] = createSignal(false)
  const [selectedBucketID, setSelectedBucketID] = createSignal("")
  const [bucketPrefix, setBucketPrefix] = createSignal("")
  const [openingObjectKey, setOpeningObjectKey] = createSignal("")

  const status = createMemo(() =>
    statusQuery.isLoading || statusQuery.isPending
      ? null
      : (statusQuery.data ?? null)
  )
  const storageBuckets = createMemo(() => status()?.buckets ?? [])
  const defaultBucket = createMemo(
    () =>
      storageBuckets().find((bucket) => bucket.default) ??
      storageBuckets()[0] ??
      null
  )
  const selectedBucket = createMemo(
    () =>
      storageBuckets().find((bucket) => bucket.id === selectedBucketID()) ??
      defaultBucket()
  )
  const bucketBrowserEnabled = createMemo(() => !!selectedBucket()?.enabled)
  const bucketObjectsQuery = useHippiusStorageObjects(
    bucketPrefix,
    () => selectedBucket()?.id ?? "",
    bucketBrowserEnabled
  )
  const bucketBreadcrumbs = createMemo(() => {
    const normalized = bucketPrefix().replace(/\/+$/, "")
    if (!normalized) return []
    const parts = normalized.split("/").filter(Boolean)
    return parts.map((name, index) => ({
      name,
      prefix: `${parts.slice(0, index + 1).join("/")}/`,
    }))
  })

  let lastBucketID = ""
  createEffect(() => {
    const nextBucketID = selectedBucket()?.id ?? ""
    if (nextBucketID !== lastBucketID) {
      lastBucketID = nextBucketID
      setBucketPrefix("")
    }
  })

  createEffect(() => {
    const buckets = storageBuckets()
    if (!buckets.length) {
      setSelectedBucketID("")
      return
    }
    if (
      selectedBucketID() &&
      buckets.some((bucket) => bucket.id === selectedBucketID())
    ) {
      return
    }
    setSelectedBucketID(defaultBucket()?.id ?? buckets[0]?.id ?? "")
  })

  const applyStatusToDraft = (nextStatus: HippiusStorageStatus | null) => {
    setAccessKeyID("")
    setSecretAccessKey("")
    setBucket("")
    setEndpoint(HIPPIUS_STORAGE_DEFAULT_ENDPOINT)
    setRegion(HIPPIUS_STORAGE_DEFAULT_REGION)
    setEnabled(true)
    setMakeDefault(!(nextStatus?.buckets?.length ?? 0))
  }

  createEffect(() => {
    const nextStatus = status()
    if (isDirty()) return
    applyStatusToDraft(nextStatus)
  })

  const markDirty = () => setIsDirty(true)
  const isBusy = () =>
    saveMutation.isPending ||
    toggleMutation.isPending ||
    deleteMutation.isPending ||
    testMutation.isPending

  const draftHasCredentials = () =>
    !!accessKeyID().trim() && !!secretAccessKey().trim() && !!bucket().trim()
  const canTest = () => draftHasCredentials() || !!defaultBucket()

  const draftInput = (): HippiusStorageSettingsInput => ({
    accessKeyID: accessKeyID(),
    secretAccessKey: secretAccessKey(),
    bucket: bucket(),
    endpoint: endpoint(),
    region: region(),
    enabled: enabled(),
    default: makeDefault() || storageBuckets().length === 0,
  })

  const handleSave = async (event: SubmitEvent) => {
    event.preventDefault()
    if (!draftHasCredentials()) {
      toast.error("Access key ID, secret access key, and bucket are required")
      return
    }

    try {
      const nextStatus = await saveMutation.mutateAsync(draftInput())
      setIsDirty(false)
      applyStatusToDraft(nextStatus)
      toast.success("Hippius bucket saved")
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to save storage"
      )
    }
  }

  const handleTest = async () => {
    if (!canTest()) {
      toast.error("Enter credentials and bucket first")
      return
    }

    try {
      await testMutation.mutateAsync(
        draftHasCredentials()
          ? draftInput()
          : defaultBucket()
            ? { id: defaultBucket()!.id }
            : undefined
      )
      toast.success("Hippius connection verified")
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to test storage"
      )
    }
  }

  const handleEnabledChange = async (checked: boolean) => {
    setEnabled(checked)
    markDirty()
  }

  const handleRemove = () => {
    if (!status()?.configured) return
    showConfirmationDialog({
      title: "Remove all Hippius buckets?",
      content:
        "New files will return to Ditto-managed storage. Files already stored in Hippius buckets may no longer be readable from Ditto after removal.",
      confirmLabel: "Remove all",
      cancelLabel: "Cancel",
      variant: "destructive",
      onConfirm: async () => {
        try {
          const nextStatus = await deleteMutation.mutateAsync(undefined)
          setIsDirty(false)
          applyStatusToDraft(nextStatus)
          toast.success("Hippius buckets removed")
        } catch (error) {
          toast.error(
            error instanceof Error ? error.message : "Failed to remove storage"
          )
        }
      },
    })
  }

  const handleTestBucket = async (bucketID: string) => {
    try {
      await testMutation.mutateAsync({ id: bucketID })
      toast.success("Hippius connection verified")
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to test storage"
      )
    }
  }

  const handleToggleBucket = async (bucketID: string, checked: boolean) => {
    try {
      const nextStatus = await toggleMutation.mutateAsync({
        id: bucketID,
        enabled: checked,
      })
      applyStatusToDraft(nextStatus)
      toast.success(
        checked ? "Hippius bucket enabled" : "Hippius bucket disabled"
      )
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to update storage"
      )
    }
  }

  const handleMakeDefaultBucket = async (bucketID: string) => {
    try {
      const nextStatus = await toggleMutation.mutateAsync({
        id: bucketID,
        default: true,
      })
      applyStatusToDraft(nextStatus)
      toast.success("Default Hippius bucket updated")
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Failed to update default bucket"
      )
    }
  }

  const handleRemoveBucket = (bucket: HippiusStorageBucket) => {
    showConfirmationDialog({
      title: "Remove Hippius bucket?",
      content:
        "New files will stop using this bucket. Files already stored there may no longer be readable from Ditto after removal.",
      confirmLabel: "Remove",
      cancelLabel: "Cancel",
      variant: "destructive",
      onConfirm: async () => {
        try {
          const nextStatus = await deleteMutation.mutateAsync(bucket.id)
          applyStatusToDraft(nextStatus)
          toast.success("Hippius bucket removed")
        } catch (error) {
          toast.error(
            error instanceof Error ? error.message : "Failed to remove bucket"
          )
        }
      },
    })
  }

  const handleOpenBucketObject = async (key: string) => {
    if (!key) return
    setOpeningObjectKey(key)
    try {
      const result = await presignObjectMutation.mutateAsync({
        key,
        bucketID: selectedBucket()?.id,
      })
      const opened = window.open(result.downloadURL, "_blank", "noopener")
      if (!opened) {
        window.location.href = result.downloadURL
      }
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to open bucket file"
      )
    } finally {
      setOpeningObjectKey("")
    }
  }

  return (
    <div class="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 md:p-6">
      <div class="rounded-lg border bg-card/80 p-5 shadow-sm">
        <div class="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
          <div>
            <h2 class="flex items-center gap-2 text-lg font-semibold tracking-tight">
              <HardDrive class="h-5 w-5 text-primary" />
              Private storage
            </h2>
            <p class="mt-1 max-w-3xl text-sm text-muted-foreground">
              Store new uploads and generated files in your own Hippius S3
              bucket.
            </p>
          </div>
          <span
            class={cn(
              "inline-flex w-fit items-center rounded-full border px-2.5 py-1 text-xs font-medium",
              storageStatusClass(status())
            )}
          >
            {storageStatusLabel(status())}
          </span>
        </div>
      </div>

      <SolidSwitch>
        <Match when={statusQuery.isLoading || statusQuery.isPending}>
          <div class="grid gap-4 md:grid-cols-[320px_1fr]">
            <Skeleton class="h-64 rounded-lg" />
            <Skeleton class="h-[520px] rounded-lg" />
          </div>
        </Match>
        <Match when={statusQuery.isError}>
          <div class="rounded-lg border bg-card/80 p-6 text-sm text-muted-foreground">
            <p>Couldn't load storage settings.</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              class="mt-4"
              onClick={() => statusQuery.refetch()}
            >
              Try again
            </Button>
          </div>
        </Match>
        <Match when={true}>
          <div class="space-y-4">
            <div class="grid gap-4 md:grid-cols-[320px_1fr]">
              <section class="rounded-lg border bg-card/80 p-4 shadow-sm">
                <div class="flex items-center justify-between gap-3">
                  <div class="flex items-center gap-2 text-sm font-semibold">
                    <ShieldCheck class="h-4 w-4 text-primary" />
                    Current buckets
                  </div>
                  <Show when={storageBuckets().length > 1}>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      class="text-destructive hover:text-destructive"
                      onClick={handleRemove}
                      disabled={isBusy()}
                    >
                      <Trash2 class="h-4 w-4" />
                      Remove all
                    </Button>
                  </Show>
                </div>
                <Show
                  when={storageBuckets().length > 0}
                  fallback={
                    <div class="mt-4 rounded-md border bg-background/70 p-4 text-sm text-muted-foreground">
                      No Hippius buckets connected.
                    </div>
                  }
                >
                  <div class="mt-4 space-y-3 text-sm">
                    <For each={storageBuckets()}>
                      {(item) => (
                        <BucketConnectionRow
                          bucket={item}
                          selected={selectedBucket()?.id === item.id}
                          busy={isBusy()}
                          testing={testMutation.isPending}
                          onSelect={() => setSelectedBucketID(item.id)}
                          onTest={() => handleTestBucket(item.id)}
                          onToggle={(checked) =>
                            handleToggleBucket(item.id, checked)
                          }
                          onMakeDefault={() => handleMakeDefaultBucket(item.id)}
                          onRemove={() => handleRemoveBucket(item)}
                        />
                      )}
                    </For>
                  </div>
                </Show>
              </section>

              <form
                class="rounded-lg border bg-card/80 p-4 shadow-sm"
                onSubmit={handleSave}
              >
                <div class="flex flex-col gap-3 border-b pb-4 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <h3 class="text-base font-semibold">
                      Add Hippius S3 bucket
                    </h3>
                    <p class="mt-1 max-w-2xl text-sm text-muted-foreground">
                      Use a bucket-scoped Hippius Sub Token with read, write,
                      and delete access. Existing files stay where they are.
                    </p>
                  </div>
                  <a
                    href={HIPPIUS_TOKEN_DOCS_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                    aria-label="Open Hippius S3 token documentation"
                  >
                    <ExternalLink class="h-4 w-4" />
                  </a>
                </div>

                <div class="grid gap-4 pt-4 sm:grid-cols-2">
                  <StorageField label="Access Key ID">
                    <Input
                      type="text"
                      autocomplete="off"
                      autocapitalize="off"
                      autocorrect="off"
                      spellcheck={false}
                      data-1p-ignore="true"
                      data-lpignore="true"
                      value={accessKeyID()}
                      placeholder="hip_..."
                      onInput={(event) => {
                        markDirty()
                        setAccessKeyID(event.currentTarget.value)
                      }}
                    />
                  </StorageField>

                  <StorageField
                    label="Secret Access Key"
                    description="The secret is encrypted by Ditto and never shown again."
                  >
                    <Input
                      type="password"
                      autocomplete="off"
                      autocapitalize="off"
                      autocorrect="off"
                      spellcheck={false}
                      data-1p-ignore="true"
                      data-lpignore="true"
                      value={secretAccessKey()}
                      placeholder="Paste secret access key"
                      onInput={(event) => {
                        markDirty()
                        setSecretAccessKey(event.currentTarget.value)
                      }}
                    />
                  </StorageField>

                  <StorageField label="Bucket">
                    <Input
                      type="text"
                      autocomplete="off"
                      autocapitalize="off"
                      autocorrect="off"
                      spellcheck={false}
                      value={bucket()}
                      placeholder="my-private-ditto-bucket"
                      onInput={(event) => {
                        markDirty()
                        setBucket(event.currentTarget.value)
                      }}
                    />
                  </StorageField>

                  <StorageField label="Endpoint">
                    <Input
                      type="url"
                      autocomplete="off"
                      autocapitalize="off"
                      autocorrect="off"
                      spellcheck={false}
                      value={endpoint()}
                      placeholder={HIPPIUS_STORAGE_DEFAULT_ENDPOINT}
                      onInput={(event) => {
                        markDirty()
                        setEndpoint(event.currentTarget.value)
                      }}
                    />
                  </StorageField>

                  <StorageField label="Region">
                    <Input
                      type="text"
                      autocomplete="off"
                      autocapitalize="off"
                      autocorrect="off"
                      spellcheck={false}
                      value={region()}
                      placeholder={HIPPIUS_STORAGE_DEFAULT_REGION}
                      onInput={(event) => {
                        markDirty()
                        setRegion(event.currentTarget.value)
                      }}
                    />
                  </StorageField>
                </div>

                <div class="mt-5 flex flex-col gap-4 rounded-md border bg-background/60 p-3 sm:flex-row sm:items-center sm:justify-between">
                  <div class="flex flex-col gap-3 sm:flex-row sm:items-center">
                    <label class="flex items-center gap-3 text-sm font-medium">
                      <Switch
                        checked={enabled()}
                        onChange={handleEnabledChange}
                        disabled={isBusy()}
                        aria-label="Enable bucket after saving"
                      />
                      Enabled after saving
                    </label>
                    <label class="flex items-center gap-3 text-sm font-medium">
                      <Switch
                        checked={makeDefault()}
                        onChange={(checked) => {
                          setMakeDefault(checked)
                          markDirty()
                        }}
                        disabled={isBusy()}
                        aria-label="Use as default bucket"
                      />
                      Default for new files
                    </label>
                  </div>

                  <div class="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleTest}
                      disabled={isBusy() || !canTest()}
                    >
                      <Show
                        when={!testMutation.isPending}
                        fallback={<Loader2 class="h-4 w-4 animate-spin" />}
                      >
                        <Wifi class="h-4 w-4" />
                      </Show>
                      Test
                    </Button>
                    <Button type="submit" size="sm" disabled={isBusy()}>
                      <Show
                        when={!saveMutation.isPending}
                        fallback={<Loader2 class="h-4 w-4 animate-spin" />}
                      >
                        <Plus class="h-4 w-4" />
                      </Show>
                      Add bucket
                    </Button>
                  </div>
                </div>
              </form>
            </div>

            <Show when={selectedBucket()}>
              <section class="rounded-lg border bg-card/80 shadow-sm">
                <div class="flex flex-col gap-3 border-b p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div class="min-w-0">
                    <h3 class="flex items-center gap-2 text-base font-semibold">
                      <Folder class="h-4 w-4 text-primary" />
                      Bucket files
                    </h3>
                    <div class="mt-2 flex min-w-0 flex-wrap items-center gap-1 text-sm">
                      <button
                        type="button"
                        class="max-w-[220px] truncate rounded-md px-1.5 py-1 font-mono text-xs text-foreground hover:bg-muted"
                        onClick={() => setBucketPrefix("")}
                        title={selectedBucket()?.bucket ?? ""}
                      >
                        {selectedBucket()?.bucket ?? "bucket"}
                      </button>
                      <For each={bucketBreadcrumbs()}>
                        {(crumb) => (
                          <>
                            <ChevronRight class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                            <button
                              type="button"
                              class="max-w-[180px] truncate rounded-md px-1.5 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                              onClick={() => setBucketPrefix(crumb.prefix)}
                              title={crumb.prefix}
                            >
                              {crumb.name}
                            </button>
                          </>
                        )}
                      </For>
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => bucketObjectsQuery.refetch()}
                    disabled={
                      !bucketBrowserEnabled() || bucketObjectsQuery.isFetching
                    }
                  >
                    <Show
                      when={!bucketObjectsQuery.isFetching}
                      fallback={<Loader2 class="h-4 w-4 animate-spin" />}
                    >
                      <RefreshCw class="h-4 w-4" />
                    </Show>
                    Refresh
                  </Button>
                </div>

                <SolidSwitch>
                  <Match when={!selectedBucket()?.enabled}>
                    <div class="p-6 text-sm text-muted-foreground">
                      This Hippius bucket is disabled.
                    </div>
                  </Match>
                  <Match when={bucketObjectsQuery.isLoading}>
                    <div class="space-y-2 p-4">
                      <Skeleton class="h-12 rounded-md" />
                      <Skeleton class="h-12 rounded-md" />
                      <Skeleton class="h-12 rounded-md" />
                    </div>
                  </Match>
                  <Match when={bucketObjectsQuery.isError}>
                    <div class="p-6 text-sm text-muted-foreground">
                      <p>Couldn't load bucket files.</p>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        class="mt-4"
                        onClick={() => bucketObjectsQuery.refetch()}
                      >
                        Try again
                      </Button>
                    </div>
                  </Match>
                  <Match when={true}>
                    <Show
                      when={(bucketObjectsQuery.data?.items.length ?? 0) > 0}
                      fallback={
                        <div class="p-6 text-sm text-muted-foreground">
                          This folder is empty.
                        </div>
                      }
                    >
                      <div class="divide-y">
                        <For each={bucketObjectsQuery.data?.items ?? []}>
                          {(item) => (
                            <BucketObjectRow
                              item={item}
                              opening={openingObjectKey() === item.key}
                              onOpenFolder={setBucketPrefix}
                              onOpenFile={handleOpenBucketObject}
                            />
                          )}
                        </For>
                      </div>
                      <Show when={bucketObjectsQuery.data?.isTruncated}>
                        <div class="border-t p-3 text-xs text-muted-foreground">
                          Showing the first 500 items in this folder.
                        </div>
                      </Show>
                    </Show>
                  </Match>
                </SolidSwitch>
              </section>
            </Show>
          </div>
        </Match>
      </SolidSwitch>
    </div>
  )
}

export default StorageTabContent
