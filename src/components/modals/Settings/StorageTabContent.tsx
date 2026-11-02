import { deepData, queryData } from "@/lib/queryData"
import {
  ExternalLink,
  Loader2,
  Pencil,
  Plus,
  Save,
  ShieldCheck,
  Star,
  Trash2,
  Wifi,
  X,
} from "@/components/shell/AppIcons"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch as SolidSwitch,
} from "solid-js"
import { toast } from "@/lib/toast"
import { createStore, reconcile } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { hasErrorStatus } from "@/types/errors"
import {
  HIPPIUS_STORAGE_DEFAULT_ENDPOINT,
  HIPPIUS_STORAGE_DEFAULT_REGION,
  type HippiusStorageBucket,
  type HippiusStorageSettingsInput,
  type HippiusStorageStatus,
  type HippiusStorageTestInput,
  S3_STORAGE_DEFAULT_REGION,
  storageProviderKindForEndpoint,
} from "@/api/hippiusStorage"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import {
  SettingsIntro,
  SettingsPage,
} from "@/components/shell/SettingsPrimitives"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  useDeleteHippiusStorage,
  useHippiusStorage,
  useSaveHippiusStorage,
  useTestHippiusStorage,
  useToggleHippiusStorage,
} from "@/hooks/useHippiusStorage"
import { useTeleportTargets } from "@/hooks/useTeleport"
import { requestSettings } from "@/hooks/useHomeScreen"
import { msg, T, useT, Var } from "@/i18n"
import { cn } from "@/lib/utils"
import type { JSX } from "@solidjs/web"

const HIPPIUS_TOKEN_DOCS_URL =
  "https://docs.hippius.com/use/s3-token-management"

const storageFieldIds = {
  accessKeyID: "hippius-storage-access-key-id",
  secretAccessKey: "hippius-storage-secret-access-key",
  bucket: "hippius-storage-bucket",
  endpoint: "hippius-storage-endpoint",
  region: "hippius-storage-region",
} as const

type StorageFieldName = keyof typeof storageFieldIds
type StorageFieldErrors = Partial<Record<StorageFieldName, string>>

const storageFieldDescriptionId = (inputId: string) => `${inputId}-description`
const storageFieldErrorId = (inputId: string) => `${inputId}-error`
const storageFieldDescribedBy = (
  inputId: string,
  hasDescription: boolean,
  hasError: boolean
) =>
  [
    hasDescription ? storageFieldDescriptionId(inputId) : "",
    hasError ? storageFieldErrorId(inputId) : "",
  ]
    .filter(Boolean)
    .join(" ") || undefined

function formatDateTime(value?: Date): string {
  if (!value) return "Never"
  const date = new Date(value)
  const formattedDate = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date)
  const formattedTime = new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
  }).format(date)
  return `${formattedDate} at ${formattedTime}`
}

const StorageField: Component<{
  label: string
  inputId: string
  description?: string
  error?: string
  children: JSX.Element
}> = (props) => (
  <label class="block" for={props.inputId}>
    <span class="text-sm font-medium">{props.label}</span>
    <div class="mt-2">{props.children}</div>
    <Show when={props.description}>
      {(description) => (
        <span
          id={storageFieldDescriptionId(props.inputId)}
          class="mt-1 block text-xs leading-5 text-muted-foreground"
        >
          {description()}
        </span>
      )}
    </Show>
    <Show when={props.error}>
      {(error) => (
        <span
          id={storageFieldErrorId(props.inputId)}
          role="alert"
          class="mt-1 block text-xs leading-5 text-destructive"
        >
          {error()}
        </span>
      )}
    </Show>
  </label>
)

const BucketConnectionRow: Component<{
  bucket: HippiusStorageBucket
  selected: boolean
  defaultSelected: boolean
  editing: boolean
  busy: boolean
  testing: boolean
  onSelect: () => void
  onTest: () => void
  onToggle: (enabled: boolean) => void
  onDefaultToggle: (defaultSelected: boolean) => void
  onTeleportMirrorToggle: (mirror: boolean) => void
  /** Only when the API serves teleport; an older server ignores the flag. */
  teleportMirrorAvailable: boolean
  onEdit: () => void
  onRemove: () => void
}> = (props) => {
  const t = useT()
  const cardControlsDisabled = () => props.busy || props.editing
  const reconnectRequired = () =>
    props.bucket.credentialState === "reconnect_required"

  return (
    <div
      class={cn(
        "rounded-md border bg-background/70 p-3",
        props.selected && "border-primary/50 bg-primary/5"
      )}
    >
      <div class="flex items-start gap-3">
        <button
          type="button"
          class={cn(
            "min-w-0 flex-1 text-left",
            props.editing && "cursor-not-allowed opacity-60"
          )}
          onClick={props.onSelect}
          disabled={props.editing}
          title={props.bucket.bucket}
          aria-pressed={props.selected ? "true" : "false"}
          aria-label={
            props.selected
              ? t(msg("Edit Hippius bucket {{bucket}}, selected"), {
                  bucket: props.bucket.bucket,
                })
              : t(msg("Edit Hippius bucket {{bucket}}"), {
                  bucket: props.bucket.bucket,
                })
          }
        >
          <div class="flex min-w-0 flex-wrap items-center gap-2">
            <span class="truncate font-mono text-xs font-semibold">
              {props.bucket.bucket}
            </span>
            <Show when={props.defaultSelected}>
              <span class="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                <Star class="h-3 w-3 fill-current" />
                <T>Default</T>
              </span>
            </Show>
            <Show when={reconnectRequired()}>
              <span class="inline-flex items-center rounded-full border border-destructive/30 bg-destructive/10 px-2 py-0.5 text-[11px] font-medium text-destructive">
                Reconnect required
              </span>
            </Show>
          </div>
          <div class="mt-2 space-y-1 text-xs text-muted-foreground">
            <div class="truncate">{props.bucket.endpoint}</div>
            <div class="truncate">{props.bucket.region}</div>
            <div>
              <T>
                Updated <Var>{formatDateTime(props.bucket.updatedAt)}</Var>
              </T>
            </div>
          </div>
        </button>

        <Switch
          checked={props.bucket.enabled}
          onChange={props.onToggle}
          disabled={
            cardControlsDisabled() ||
            (reconnectRequired() && !props.bucket.enabled)
          }
          aria-label={t(msg("Enable {{bucket}}"), {
            bucket: props.bucket.bucket,
          })}
        />
      </div>

      <div class="mt-3 flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
        <div class="flex items-center gap-2">
          <Switch
            checked={props.defaultSelected}
            onChange={props.onDefaultToggle}
            disabled={cardControlsDisabled() || reconnectRequired()}
            aria-label={t(msg("Default for new files for {{bucket}}"), {
              bucket: props.bucket.bucket,
            })}
          />
          <span>
            <T>Default for new files</T>
          </span>
        </div>
        <Show when={props.teleportMirrorAvailable}>
          <div class="flex items-center gap-2">
            <Switch
              checked={!!props.bucket.teleportMirror}
              onChange={props.onTeleportMirrorToggle}
              disabled={cardControlsDisabled()}
              aria-label={t(msg("Teleport mirror for {{bucket}}"), {
                bucket: props.bucket.bucket,
              })}
            />
            <span>
              <T>Teleport mirror</T>
            </span>
            {/* Storage lives in Settings; Teleport stays with Ditto Code in
                Customize (DITTO-2126), so the mirror links to where its
                capsules are managed. */}
            <Button
              type="button"
              variant="link"
              size="sm"
              class="h-auto p-0 text-xs"
              onClick={() => requestSettings("teleport")}
            >
              <T>Manage Teleport</T>
            </Button>
          </div>
        </Show>
        <Show when={props.bucket.providerKind === "s3"}>
          <span class="rounded bg-muted px-1.5 py-0.5 text-[10px] uppercase tracking-wide">
            S3
          </span>
        </Show>
      </div>

      <div class="mt-3 flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={props.onTest}
          disabled={cardControlsDisabled() || reconnectRequired()}
        >
          <Show
            when={!props.testing}
            fallback={<Loader2 class="h-4 w-4 animate-spin" />}
          >
            <Wifi class="h-4 w-4" />
          </Show>
          <T>Test</T>
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={props.onEdit}
          disabled={cardControlsDisabled()}
        >
          <Pencil class="h-4 w-4" />
          <Show when={reconnectRequired()} fallback={<T>Edit</T>}>
            <T>Reconnect</T>
          </Show>
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          class="text-destructive hover:text-destructive"
          onClick={props.onRemove}
          disabled={cardControlsDisabled()}
        >
          <Trash2 class="h-4 w-4" />
          <T>Remove</T>
        </Button>
      </div>
    </div>
  )
}

const StorageTabContent: Component = () => {
  const t = useT()
  const statusQuery = useHippiusStorage()
  const saveMutation = useSaveHippiusStorage()
  const toggleMutation = useToggleHippiusStorage()
  const deleteMutation = useDeleteHippiusStorage()
  const testMutation = useTestHippiusStorage()
  const teleportTargetsQuery = useTeleportTargets()
  const { showConfirmationDialog } = useConfirmationDialog()

  const [accessKeyID, setAccessKeyID] = createSignal("")
  const [secretAccessKey, setSecretAccessKey] = createSignal("")
  const [bucket, setBucket] = createSignal("")
  const [endpoint, setEndpoint] = createSignal(HIPPIUS_STORAGE_DEFAULT_ENDPOINT)
  const [region, setRegion] = createSignal(HIPPIUS_STORAGE_DEFAULT_REGION)
  const [enabled, setEnabled] = createSignal(true)
  const [makeDefault, setMakeDefault] = createSignal(true)
  const [isDirty, setIsDirty] = createSignal(false)
  const [isAdding, setIsAdding] = createSignal(false)
  const [editingBucketID, setEditingBucketID] = createSignal("")
  const [selectedBucketID, setSelectedBucketID] = createSignal("")
  const [fieldErrors, setFieldErrors] = createSignal<StorageFieldErrors>({})

  let accessKeyIDInputRef: HTMLInputElement | undefined
  let addBucketButtonRef: HTMLButtonElement | undefined
  let lastFormTriggerElement: HTMLElement | undefined

  const { user } = useAuth()
  const [status, setStatus] = createSignal<HippiusStorageStatus | null>(null)
  const [bucketRecords, setBucketRecords] = createStore<{
    items: HippiusStorageBucket[]
  }>({ items: [] })
  const storageBuckets = () => bucketRecords.items
  let statusUID = user()?.uid

  // Retain the exact account's settled data. Warm resets must keep
  // the editor mounted; settled responses still update and remove buckets.
  createEffect(
    () => ({
      uid: user()?.uid,
      next: user()?.uid ? deepData(queryData(statusQuery)) : undefined,
      error: statusQuery.error,
      editingID: editingBucketID(),
    }),
    ({ uid, next, error, editingID }) => {
      if (
        !uid ||
        uid !== statusUID ||
        hasErrorStatus(error, 401) ||
        hasErrorStatus(error, 403)
      ) {
        statusUID = uid
        setStatus(null)
        setBucketRecords((state) => {
          state.items = []
        })
        setIsAdding(false)
        setEditingBucketID("")
        setSelectedBucketID("")
        setIsDirty(false)
        setEnabled(true)
        setMakeDefault(true)
        setAccessKeyID("")
        setSecretAccessKey("")
        setBucket("")
        setEndpoint(HIPPIUS_STORAGE_DEFAULT_ENDPOINT)
        setRegion(HIPPIUS_STORAGE_DEFAULT_REGION)
        setFieldErrors({})
        if (!uid || hasErrorStatus(error, 401) || hasErrorStatus(error, 403))
          return
      }
      if (next !== undefined) {
        setStatus(next)
        setBucketRecords((state) => {
          reconcile(next.buckets, "id")(state.items)
        })
        if (editingID && !next.buckets.some((item) => item.id === editingID)) {
          setEditingBucketID("")
          setIsDirty(false)
          setAccessKeyID("")
          setSecretAccessKey("")
        }
      }
    }
  )
  const defaultBucket = createMemo(
    () => storageBuckets().find((bucket) => bucket.default) ?? null
  )
  const firstBucket = createMemo(() => storageBuckets()[0] ?? null)
  const selectedBucket = createMemo(
    () =>
      storageBuckets().find((bucket) => bucket.id === selectedBucketID()) ??
      defaultBucket() ??
      firstBucket()
  )
  const editingBucket = createMemo(
    () =>
      storageBuckets().find((bucket) => bucket.id === editingBucketID()) ?? null
  )
  const isEditing = createMemo(() => !!editingBucket())
  const editingRequiresReconnect = createMemo(
    () => editingBucket()?.credentialState === "reconnect_required"
  )
  const formOpen = createMemo(() => isAdding() || isEditing())
  const accessKeyDescription = createMemo(() => {
    if (editingRequiresReconnect()) {
      return t(
        msg(
          "Required because the stored token was encrypted in a different environment."
        )
      )
    }
    return isEditing()
      ? t(msg("Leave both key fields blank to keep the stored token."))
      : ""
  })
  const secretKeyDescription = createMemo(() => {
    if (editingRequiresReconnect()) {
      return t(
        msg(
          "Enter a new key pair. It will be encrypted for the current environment."
        )
      )
    }
    return isEditing()
      ? t(
          msg(
            "Enter a new key pair only when rotating the token. Saving a new pair replaces the stored token."
          )
        )
      : t(msg("The secret is encrypted by Ditto and never shown again."))
  })
  const bucketDefaultSelected = (bucket: HippiusStorageBucket) => {
    const editing = editingBucket()
    if (!editing || !isDirty()) return bucket.default
    if (makeDefault()) return bucket.id === editing.id
    if (bucket.id === editing.id) return false
    return bucket.default
  }

  const selectedFallbackBucketID = createMemo(
    () => defaultBucket()?.id ?? firstBucket()?.id ?? ""
  )

  createEffect(
    () => ({
      buckets: [...storageBuckets()],
      currentID: selectedBucketID(),
      nextID: selectedFallbackBucketID(),
    }),
    ({ buckets, currentID, nextID }) => {
      if (!buckets.length) {
        if (selectedBucketID()) setSelectedBucketID("")
        return
      }
      if (currentID && buckets.some((bucket) => bucket.id === currentID)) {
        return
      }
      if (currentID !== nextID) setSelectedBucketID(nextID)
    }
  )

  const draftStatusSignature = (nextStatus: HippiusStorageStatus | null) =>
    (nextStatus?.buckets ?? [])
      .map((bucket) => `${bucket.id}:${bucket.default ? "1" : "0"}`)
      .join("|")

  let lastDraftStatusSignature = ""

  const applyStatusToDraft = (nextStatus: HippiusStorageStatus | null) => {
    setAccessKeyID("")
    setSecretAccessKey("")
    setBucket("")
    setEndpoint(HIPPIUS_STORAGE_DEFAULT_ENDPOINT)
    setRegion(HIPPIUS_STORAGE_DEFAULT_REGION)
    setEnabled(true)
    setMakeDefault(!(nextStatus?.buckets?.length ?? 0))
    setFieldErrors({})
    lastDraftStatusSignature = draftStatusSignature(nextStatus)
  }

  createEffect(
    () => ({
      nextStatus: status(),
      blocked: isDirty() || !!editingBucketID() || isAdding(),
    }),
    ({ nextStatus, blocked }) => {
      if (blocked) return
      const nextSignature = draftStatusSignature(nextStatus)
      if (nextSignature === lastDraftStatusSignature) return
      applyStatusToDraft(nextStatus)
    }
  )

  const clearFieldError = (field: StorageFieldName) => {
    setFieldErrors((current) => {
      if (!current[field]) return current
      const next = { ...current }
      delete next[field]
      return next
    })
  }
  const clearCredentialErrors = () => {
    clearFieldError("accessKeyID")
    clearFieldError("secretAccessKey")
  }
  const focusField = (field: StorageFieldName) => {
    queueMicrotask(() => {
      if (field === "accessKeyID") accessKeyIDInputRef?.focus()
      else document.getElementById(storageFieldIds[field])?.focus()
    })
  }
  const firstErrorField = (errors: StorageFieldErrors) =>
    (
      [
        "accessKeyID",
        "secretAccessKey",
        "bucket",
        "endpoint",
        "region",
      ] as const
    ).find((field) => !!errors[field])
  const applyFieldErrors = (errors: StorageFieldErrors, message: string) => {
    setFieldErrors(errors)
    const firstField = firstErrorField(errors)
    if (firstField) focusField(firstField)
    toast.error(message)
  }
  const markDirty = () => setIsDirty(true)
  const isBusy = () =>
    saveMutation.isPending ||
    toggleMutation.isPending ||
    deleteMutation.isPending ||
    testMutation.isPending

  const draftHasAnyCredentials = () =>
    !!accessKeyID().trim() || !!secretAccessKey().trim()
  const draftHasCredentialPair = () =>
    !!accessKeyID().trim() && !!secretAccessKey().trim()
  const draftHasCredentials = () =>
    draftHasCredentialPair() && !!bucket().trim()
  const draftCanSave = () => {
    if (!bucket().trim()) return false
    if (isEditing()) {
      if (editingRequiresReconnect()) return draftHasCredentialPair()
      return !draftHasAnyCredentials() || draftHasCredentialPair()
    }
    return draftHasCredentialPair()
  }
  const canTest = () => {
    if (isEditing()) return draftCanSave()
    if (isAdding()) return draftHasCredentials()
    return !!selectedBucket() || !!defaultBucket()
  }

  const draftInput = (): HippiusStorageSettingsInput => ({
    id: editingBucket()?.id,
    accessKeyID: accessKeyID(),
    secretAccessKey: secretAccessKey(),
    bucket: bucket(),
    endpoint: endpoint(),
    region: region(),
    enabled: enabled(),
    default: makeDefault(),
  })

  const draftTestInput = (): HippiusStorageTestInput | undefined => {
    if (formOpen()) {
      const editing = editingBucket()
      if (
        editing &&
        editing.credentialState !== "reconnect_required" &&
        !draftHasAnyCredentials()
      ) {
        return { kind: "stored", id: editing.id }
      }
      return { kind: "draft", settings: draftInput() }
    }
    const bucketToTest = selectedBucket() ?? defaultBucket()
    return bucketToTest ? { kind: "stored", id: bucketToTest.id } : undefined
  }

  const validateDraftForSave = () => {
    const errors: StorageFieldErrors = {}
    if (!bucket().trim()) {
      errors.bucket = t(msg("Bucket is required"))
    }
    if (
      isEditing() &&
      (editingRequiresReconnect() || draftHasAnyCredentials()) &&
      !draftHasCredentialPair()
    ) {
      if (!accessKeyID().trim()) {
        errors.accessKeyID = editingRequiresReconnect()
          ? t(msg("Access key ID is required to reconnect"))
          : t(msg("Access key ID is required when rotating a token"))
      }
      if (!secretAccessKey().trim()) {
        errors.secretAccessKey = editingRequiresReconnect()
          ? t(msg("Secret access key is required to reconnect"))
          : t(msg("Secret access key is required when rotating a token"))
      }
      applyFieldErrors(
        errors,
        editingRequiresReconnect()
          ? t(msg("Enter both keys to reconnect this bucket"))
          : t(
              msg(
                "Enter both access key ID and secret access key, or leave both blank"
              )
            )
      )
      return false
    }
    if (!isEditing() && !draftHasCredentialPair()) {
      if (!accessKeyID().trim()) {
        errors.accessKeyID = t(msg("Access key ID is required"))
      }
      if (!secretAccessKey().trim()) {
        errors.secretAccessKey = t(msg("Secret access key is required"))
      }
    }
    if (Object.keys(errors).length) {
      applyFieldErrors(
        errors,
        t(msg("Fix the highlighted fields before saving"))
      )
      return false
    }
    setFieldErrors({})
    return true
  }

  const validateDraftForTest = () => {
    if (!formOpen()) return true
    const errors: StorageFieldErrors = {}
    if (!bucket().trim()) {
      errors.bucket = t(msg("Bucket is required"))
    }
    if (
      !isEditing() ||
      editingRequiresReconnect() ||
      draftHasAnyCredentials()
    ) {
      if (!accessKeyID().trim()) {
        errors.accessKeyID = t(msg("Access key ID is required for a test"))
      }
      if (!secretAccessKey().trim()) {
        errors.secretAccessKey = t(
          msg("Secret access key is required for a test")
        )
      }
    }
    if (Object.keys(errors).length) {
      applyFieldErrors(errors, t(msg("Enter credentials and bucket first")))
      return false
    }
    setFieldErrors({})
    return true
  }

  const performSave = async (
    input: HippiusStorageSettingsInput,
    wasEditing: boolean
  ) => {
    try {
      const nextStatus = await saveMutation.mutate(input)
      setIsAdding(false)
      setEditingBucketID("")
      setIsDirty(false)
      applyStatusToDraft(nextStatus)
      toast.success(
        wasEditing
          ? t(msg("Hippius bucket updated"))
          : t(msg("Hippius bucket saved"))
      )
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t(msg("Failed to save storage"))
      )
    }
  }

  const handleSave = async (event: SubmitEvent) => {
    event.preventDefault()
    if (!validateDraftForSave()) return

    const input = draftInput()
    const wasEditing = isEditing()
    if (wasEditing && draftHasCredentialPair()) {
      showConfirmationDialog({
        title: t(msg("Replace stored Hippius token?")),
        content: t(
          msg(
            "Saving this key pair replaces the encrypted Sub Token for this bucket. Ditto will use the new token for future access."
          )
        ),
        confirmLabel: t(msg("Replace token")),
        cancelLabel: t(msg("Cancel")),
        variant: "destructive",
        onConfirm: () => performSave(input, wasEditing),
      })
      return
    }

    await performSave(input, wasEditing)
  }

  const handleTest = async () => {
    if (!canTest()) {
      toast.error(t(msg("Enter credentials and bucket first")))
      return
    }
    if (!validateDraftForTest()) return

    try {
      await testMutation.mutate(draftTestInput())
      toast.success(t(msg("Hippius connection verified")))
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t(msg("Failed to test storage"))
      )
    }
  }

  const handleEnabledChange = (checked: boolean) => {
    setEnabled(checked)
    markDirty()
  }

  const handleDefaultChange = (checked: boolean) => {
    setMakeDefault(checked)
    markDirty()
  }

  const handleRemove = () => {
    if (!status()?.configured) return
    showConfirmationDialog({
      title: t(msg("Remove all Hippius buckets?")),
      content: t(
        msg(
          "New files will return to Ditto-managed storage. Files already stored in Hippius buckets may no longer be readable from Ditto after removal."
        )
      ),
      confirmLabel: t(msg("Remove all")),
      cancelLabel: t(msg("Cancel")),
      variant: "destructive",
      onConfirm: async () => {
        try {
          await deleteMutation.mutate(undefined)
          setIsAdding(false)
          setEditingBucketID("")
          setIsDirty(false)
          const result = await statusQuery.refetch()
          const nextStatus = result.data ?? null
          applyStatusToDraft(nextStatus)
          toast.success(t(msg("Hippius buckets removed")))
        } catch (error) {
          toast.error(
            error instanceof Error
              ? error.message
              : t(msg("Failed to remove storage"))
          )
        }
      },
    })
  }

  const handleTestBucket = async (bucketID: string) => {
    try {
      await testMutation.mutate({ kind: "stored", id: bucketID })
      toast.success(t(msg("Hippius connection verified")))
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t(msg("Failed to test storage"))
      )
    }
  }

  const handleToggleBucket = async (bucketID: string, checked: boolean) => {
    try {
      const nextStatus = await toggleMutation.mutate({
        id: bucketID,
        enabled: checked,
      })
      applyStatusToDraft(nextStatus)
      toast.success(
        checked
          ? t(msg("Hippius bucket enabled"))
          : t(msg("Hippius bucket disabled"))
      )
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t(msg("Failed to update storage"))
      )
    }
  }

  const handleDefaultBucket = async (bucketID: string, checked: boolean) => {
    try {
      const nextStatus = await toggleMutation.mutate({
        id: bucketID,
        default: checked,
      })
      applyStatusToDraft(nextStatus)
      toast.success(
        checked
          ? t(msg("Hippius bucket set as default"))
          : t(msg("New files will use Ditto-managed storage"))
      )
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t(msg("Failed to update storage"))
      )
    }
  }

  const handleTeleportMirrorBucket = async (
    bucketID: string,
    checked: boolean
  ) => {
    try {
      const nextStatus = await toggleMutation.mutate({
        id: bucketID,
        teleportMirror: checked,
      })
      applyStatusToDraft(nextStatus)
      toast.success(
        checked
          ? t(msg("Bucket will mirror your teleport capsules"))
          : t(msg("Bucket removed from teleport mirrors"))
      )
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t(msg("Failed to update storage"))
      )
    }
  }

  const handleRemoveBucket = (bucket: HippiusStorageBucket) => {
    showConfirmationDialog({
      title: t(msg("Remove Hippius bucket?")),
      content: t(
        msg(
          "New files will stop using this bucket. Files already stored there may no longer be readable from Ditto after removal."
        )
      ),
      confirmLabel: t(msg("Remove")),
      cancelLabel: t(msg("Cancel")),
      variant: "destructive",
      onConfirm: async () => {
        try {
          await deleteMutation.mutate(bucket.id)
          setIsAdding(false)
          if (editingBucketID() === bucket.id) {
            setEditingBucketID("")
            setIsDirty(false)
          }
          const result = await statusQuery.refetch()
          const nextStatus = result.data ?? null
          applyStatusToDraft(nextStatus)
          toast.success(t(msg("Hippius bucket removed")))
        } catch (error) {
          toast.error(
            error instanceof Error
              ? error.message
              : t(msg("Failed to remove bucket"))
          )
        }
      },
    })
  }

  const handleEditBucket = (bucketConfig: HippiusStorageBucket) => {
    lastFormTriggerElement =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : undefined
    setIsAdding(false)
    setSelectedBucketID(bucketConfig.id)
    setEditingBucketID(bucketConfig.id)
    setAccessKeyID("")
    setSecretAccessKey("")
    setBucket(bucketConfig.bucket)
    setEndpoint(bucketConfig.endpoint || HIPPIUS_STORAGE_DEFAULT_ENDPOINT)
    setRegion(bucketConfig.region || HIPPIUS_STORAGE_DEFAULT_REGION)
    setEnabled(bucketConfig.enabled)
    setMakeDefault(bucketConfig.default)
    setIsDirty(false)
    setFieldErrors({})
    queueMicrotask(() => accessKeyIDInputRef?.focus())
  }

  const handleStartAdd = () => {
    lastFormTriggerElement =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : addBucketButtonRef
    setEditingBucketID("")
    setIsDirty(false)
    applyStatusToDraft(status())
    setIsAdding(true)
    queueMicrotask(() => accessKeyIDInputRef?.focus())
  }

  const handleCancelDraft = () => {
    setIsAdding(false)
    setEditingBucketID("")
    setIsDirty(false)
    applyStatusToDraft(status())
    queueMicrotask(() => {
      ;(lastFormTriggerElement ?? addBucketButtonRef)?.focus()
      lastFormTriggerElement = undefined
    })
  }

  return (
    <SettingsPage class="storage-settings-page">
      <SettingsIntro
        title={<T>Storage destination</T>}
        description={
          <T>
            Store new uploads and generated files in your own Hippius S3 bucket,
            and access your existing files.
          </T>
        }
      />

      <SolidSwitch>
        <Match when={!status() && statusQuery.isPending}>
          <div class="grid border-b border-border md:grid-cols-[320px_1fr] md:divide-x md:divide-border">
            <Skeleton class="h-64 rounded-lg" />
            <Skeleton class="h-[520px] rounded-lg" />
          </div>
        </Match>
        <Match when={!status() && statusQuery.isError}>
          <div
            role="alert"
            class="border-b border-border p-6 text-sm text-muted-foreground"
          >
            <p>
              <T>Couldn't load storage settings.</T>
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              class="mt-4"
              onClick={() => statusQuery.refetch()}
            >
              <T>Try again</T>
            </Button>
          </div>
        </Match>
        <Match when={true}>
          <div class="space-y-4">
            <div class="grid border-b border-border md:grid-cols-[320px_1fr] md:divide-x md:divide-border">
              <section class="border-b border-border p-4 md:border-b-0">
                <div class="flex items-center justify-between gap-3">
                  <div class="flex items-center gap-2 text-sm font-semibold">
                    <ShieldCheck class="h-4 w-4 text-primary" />
                    <T>Current buckets</T>
                  </div>
                  <Show when={storageBuckets().length > 0}>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      class="text-destructive hover:text-destructive"
                      onClick={handleRemove}
                      disabled={isBusy()}
                    >
                      <Trash2 class="h-4 w-4" />
                      <T>Remove all</T>
                    </Button>
                  </Show>
                </div>
                <Show
                  when={storageBuckets().length > 0}
                  fallback={
                    <div
                      role="status"
                      aria-live="polite"
                      class="mt-4 py-3 text-sm text-muted-foreground"
                    >
                      <T>No Hippius buckets connected.</T>
                    </div>
                  }
                >
                  <div class="mt-4 space-y-3 text-sm">
                    <For each={storageBuckets()}>
                      {(item) => (
                        <BucketConnectionRow
                          bucket={item}
                          selected={selectedBucket()?.id === item.id}
                          defaultSelected={bucketDefaultSelected(item)}
                          editing={editingBucketID() === item.id}
                          busy={isBusy()}
                          testing={testMutation.isPending}
                          onSelect={() => handleEditBucket(item)}
                          onTest={() => handleTestBucket(item.id)}
                          onToggle={(checked) =>
                            handleToggleBucket(item.id, checked)
                          }
                          onDefaultToggle={(checked) =>
                            handleDefaultBucket(item.id, checked)
                          }
                          onTeleportMirrorToggle={(checked) =>
                            handleTeleportMirrorBucket(item.id, checked)
                          }
                          teleportMirrorAvailable={
                            teleportTargetsQuery.isSuccess
                          }
                          onEdit={() => handleEditBucket(item)}
                          onRemove={() => handleRemoveBucket(item)}
                        />
                      )}
                    </For>
                  </div>
                </Show>
              </section>

              <form
                class="p-4"
                onSubmit={handleSave}
                aria-labelledby="hippius-storage-form-title"
              >
                <div class="flex flex-col gap-3 border-b pb-4 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <h3
                      id="hippius-storage-form-title"
                      class="text-base font-semibold"
                    >
                      <Show
                        when={isEditing()}
                        fallback={<T>Add Hippius S3 bucket</T>}
                      >
                        <Show
                          when={editingRequiresReconnect()}
                          fallback={<T>Edit Hippius S3 bucket</T>}
                        >
                          <T>Reconnect Hippius S3 bucket</T>
                        </Show>
                      </Show>
                    </h3>
                    <p class="mt-1 max-w-2xl text-sm text-muted-foreground">
                      <Show
                        when={isEditing()}
                        fallback={
                          <T>
                            Use a bucket-scoped Hippius Sub Token with read,
                            write, and delete access. Existing files stay where
                            they are.
                          </T>
                        }
                      >
                        <T>
                          Update this bucket's location or rotate its stored Sub
                          Token.
                        </T>
                      </Show>
                    </p>
                  </div>
                  <div class="flex shrink-0 items-center gap-1">
                    <a
                      href={HIPPIUS_TOKEN_DOCS_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                      aria-label={t(msg("Open Hippius S3 token documentation"))}
                    >
                      <ExternalLink class="h-4 w-4" />
                    </a>
                  </div>
                </div>

                <Show
                  when={formOpen()}
                  fallback={
                    <div class="pt-4">
                      <Button
                        ref={(element) => {
                          addBucketButtonRef = element
                        }}
                        type="button"
                        size="sm"
                        onClick={handleStartAdd}
                        disabled={isBusy()}
                      >
                        <Plus class="h-4 w-4" />
                        <T>Add new bucket</T>
                      </Button>
                    </div>
                  }
                >
                  <Show when={editingRequiresReconnect()}>
                    <div
                      role="alert"
                      class="mt-4 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
                    >
                      Re-enter both keys to reconnect this bucket in the current
                      environment.
                    </div>
                  </Show>
                  <div
                    class="grid gap-4 pt-4 sm:grid-cols-2"
                    role="region"
                    aria-labelledby="hippius-storage-form-title"
                  >
                    <StorageField
                      label={t(msg("Access Key ID"))}
                      inputId={storageFieldIds.accessKeyID}
                      description={accessKeyDescription()}
                      error={fieldErrors().accessKeyID}
                    >
                      <Input
                        ref={(element) => {
                          accessKeyIDInputRef = element
                        }}
                        id={storageFieldIds.accessKeyID}
                        type="password"
                        autocomplete="off"
                        autocapitalize="off"
                        autocorrect="off"
                        spellcheck={false}
                        data-1p-ignore="true"
                        data-lpignore="true"
                        value={accessKeyID()}
                        placeholder={
                          isEditing() ? t(msg("Stored token")) : "hip_..."
                        }
                        aria-invalid={
                          !!fieldErrors().accessKeyID || undefined
                            ? "true"
                            : "false"
                        }
                        aria-describedby={storageFieldDescribedBy(
                          storageFieldIds.accessKeyID,
                          !!accessKeyDescription(),
                          !!fieldErrors().accessKeyID
                        )}
                        onInput={(event) => {
                          markDirty()
                          clearCredentialErrors()
                          setAccessKeyID(event.currentTarget.value)
                        }}
                      />
                    </StorageField>

                    <StorageField
                      label={t(msg("Secret Access Key"))}
                      inputId={storageFieldIds.secretAccessKey}
                      description={secretKeyDescription()}
                      error={fieldErrors().secretAccessKey}
                    >
                      <Input
                        id={storageFieldIds.secretAccessKey}
                        type="password"
                        autocomplete="off"
                        autocapitalize="off"
                        autocorrect="off"
                        spellcheck={false}
                        data-1p-ignore="true"
                        data-lpignore="true"
                        value={secretAccessKey()}
                        placeholder={t(msg("Paste secret access key"))}
                        aria-invalid={
                          fieldErrors().secretAccessKey ? "true" : undefined
                        }
                        aria-describedby={storageFieldDescribedBy(
                          storageFieldIds.secretAccessKey,
                          !!secretKeyDescription(),
                          !!fieldErrors().secretAccessKey
                        )}
                        onInput={(event) => {
                          markDirty()
                          clearCredentialErrors()
                          setSecretAccessKey(event.currentTarget.value)
                        }}
                      />
                    </StorageField>

                    <StorageField
                      label={t(msg("Bucket"))}
                      inputId={storageFieldIds.bucket}
                      error={fieldErrors().bucket}
                    >
                      <Input
                        id={storageFieldIds.bucket}
                        type="text"
                        autocomplete="off"
                        autocapitalize="off"
                        autocorrect="off"
                        spellcheck={false}
                        value={bucket()}
                        placeholder="my-private-ditto-bucket"
                        aria-invalid={
                          !!fieldErrors().bucket || undefined ? "true" : "false"
                        }
                        aria-describedby={storageFieldDescribedBy(
                          storageFieldIds.bucket,
                          false,
                          !!fieldErrors().bucket
                        )}
                        onInput={(event) => {
                          markDirty()
                          clearFieldError("bucket")
                          setBucket(event.currentTarget.value)
                        }}
                      />
                    </StorageField>

                    <StorageField
                      label={t(msg("Endpoint"))}
                      inputId={storageFieldIds.endpoint}
                      description={
                        storageProviderKindForEndpoint(endpoint()) === "s3"
                          ? t(
                              msg(
                                "Any S3-compatible endpoint works: AWS S3, Cloudflare R2, MinIO, Backblaze S3. Region defaults to {{region}}."
                              ),
                              { region: S3_STORAGE_DEFAULT_REGION }
                            )
                          : t(
                              msg(
                                "Hippius by default. Paste another S3-compatible endpoint to use your own bucket."
                              )
                            )
                      }
                    >
                      <Input
                        id={storageFieldIds.endpoint}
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

                    <StorageField
                      label={t(msg("Region"))}
                      inputId={storageFieldIds.region}
                    >
                      <Input
                        id={storageFieldIds.region}
                        type="text"
                        autocomplete="off"
                        autocapitalize="off"
                        autocorrect="off"
                        spellcheck={false}
                        value={region()}
                        placeholder={
                          storageProviderKindForEndpoint(endpoint()) === "s3"
                            ? S3_STORAGE_DEFAULT_REGION
                            : HIPPIUS_STORAGE_DEFAULT_REGION
                        }
                        onInput={(event) => {
                          markDirty()
                          setRegion(event.currentTarget.value)
                        }}
                      />
                    </StorageField>
                  </div>

                  <div class="mt-5 flex flex-col gap-4 rounded-md border bg-background/60 p-3 sm:flex-row sm:items-center sm:justify-between">
                    <div class="flex flex-col gap-3 sm:flex-row sm:items-center">
                      <div class="flex items-center gap-3 text-sm font-medium">
                        <Switch
                          checked={enabled()}
                          onChange={handleEnabledChange}
                          disabled={isBusy()}
                          aria-label={t(msg("Enable bucket after saving"))}
                        />
                        <T>Enabled after saving</T>
                      </div>
                      <div class="flex items-center gap-3 text-sm font-medium">
                        <Switch
                          checked={makeDefault()}
                          onChange={handleDefaultChange}
                          aria-label={t(msg("Use as default bucket"))}
                          disabled={isBusy()}
                        />
                        <T>Default for new files</T>
                      </div>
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
                        <T>Test</T>
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        class="text-destructive hover:text-destructive"
                        onClick={handleCancelDraft}
                        disabled={isBusy()}
                      >
                        <X class="h-4 w-4" />
                        <Show when={isEditing()} fallback={<T>Cancel</T>}>
                          <T>Cancel Edit</T>
                        </Show>
                      </Button>
                      <Button
                        type="submit"
                        size="sm"
                        disabled={isBusy() || !draftCanSave()}
                      >
                        <Show
                          when={!saveMutation.isPending}
                          fallback={<Loader2 class="h-4 w-4 animate-spin" />}
                        >
                          <Show
                            when={isEditing()}
                            fallback={<Plus class="h-4 w-4" />}
                          >
                            <Save class="h-4 w-4" />
                          </Show>
                        </Show>
                        <Show when={isEditing()} fallback={<T>Add bucket</T>}>
                          <T>Save changes</T>
                        </Show>
                      </Button>
                    </div>
                  </div>
                </Show>
              </form>
            </div>
          </div>
        </Match>
      </SolidSwitch>
    </SettingsPage>
  )
}

export default StorageTabContent
