import { flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"

import { beforeEach, describe, expect, it, vi } from "vitest"
import StorageTabContent from "./StorageTabContent"
import type { JSX } from "@solidjs/web"

const mocks = vi.hoisted(() => ({
  status: null as unknown,
  refetch: vi.fn(),
  saveMutateAsync: vi.fn(),
  toggleMutateAsync: vi.fn(),
  deleteMutateAsync: vi.fn(),
  testMutateAsync: vi.fn(),
  showConfirmationDialog: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  teleportAvailable: false,
  openTeleport: vi.fn(),
}))

const bucket = (overrides: Record<string, unknown> = {}) => ({
  id: "bucket-1",
  name: "first-test-bucket",
  enabled: true,
  default: true,
  credentialState: "ready",
  keyHint: "hip_1234",
  bucket: "first-test-bucket",
  endpoint: "https://s3.hippius.com",
  region: "decentralized",
  tokenKind: "sub-token",
  updatedAt: new Date("2026-06-29T18:00:00Z"),
  ...overrides,
})

const status = (buckets = [bucket()]) => ({
  configured: buckets.length > 0,
  enabled: buckets.some((item) => item.default && item.enabled),
  defaultBucketID:
    (buckets.find((item) => item.default)?.id as string | undefined) ?? "",
  buckets,
  credentialState: buckets.some(
    (item) => item.credentialState === "reconnect_required"
  )
    ? "reconnect_required"
    : "ready",
  updatedAt: new Date("2026-06-29T18:00:00Z"),
})

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "storage-test" }) }),
}))
vi.mock("@tanstack/solid-query", () => ({
  useQueryClient: () => ({ getQueryData: () => mocks.status }),
}))

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    ExternalLink: Icon,
    HardDrive: Icon,
    Loader2: Icon,
    Pencil: Icon,
    Plus: Icon,
    Save: Icon,
    ShieldCheck: Icon,
    Star: Icon,
    Trash2: Icon,
    Wifi: Icon,
    X: Icon,
  }
})

vi.mock("@/lib/toast", () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
  },
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: mocks.showConfirmationDialog,
  }),
}))

vi.mock("@/components/ui/switch", () => ({
  Switch: (props: {
    checked?: boolean
    onChange?: (checked: boolean) => void
    disabled?: boolean
    "aria-label"?: string
  }) => (
    <button
      type="button"
      role="switch"
      aria-checked={props.checked ? "true" : "false"}
      aria-label={props["aria-label"]}
      disabled={props.disabled}
      onClick={() => props.onChange?.(!props.checked)}
    />
  ),
}))

// By default an API without the teleport routes: the mirror switch stays
// hidden. `mocks.teleportAvailable` serves them.
vi.mock("@/hooks/useTeleport", () => ({
  useTeleportTargets: () => ({
    get isSuccess() {
      return mocks.teleportAvailable
    },
    isPending: false,
    get isError() {
      return !mocks.teleportAvailable
    },
  }),
}))

vi.mock("@/lib/settingsDeepLinks", () => ({
  openTeleport: mocks.openTeleport,
}))

vi.mock("@/hooks/useHippiusStorage", () => ({
  hippiusStorageQueryKey: (uid: string) => ["hippiusStorage", uid],
  useHippiusStorage: () => ({
    isSuccess: true,
    isLoading: false,
    isPending: false,
    isError: false,
    get data() {
      return mocks.status
    },
    refetch: mocks.refetch,
  }),
  useSaveHippiusStorage: () => ({
    isPending: false,
    mutate: mocks.saveMutateAsync,
  }),
  useToggleHippiusStorage: () => ({
    isPending: false,
    mutate: mocks.toggleMutateAsync,
  }),
  useDeleteHippiusStorage: () => ({
    isPending: false,
    mutate: mocks.deleteMutateAsync,
  }),
  useTestHippiusStorage: () => ({
    isPending: false,
    mutate: mocks.testMutateAsync,
  }),
}))

describe("StorageTabContent", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.status = status()
    mocks.teleportAvailable = false
    mocks.refetch.mockResolvedValue({ data: status([]) })
    mocks.saveMutateAsync.mockResolvedValue(status())
    mocks.toggleMutateAsync.mockResolvedValue(status())
    mocks.deleteMutateAsync.mockResolvedValue(undefined)
    mocks.testMutateAsync.mockResolvedValue({ ok: true })
    mocks.showConfirmationDialog.mockImplementation(({ onConfirm }) => {
      void onConfirm()
    })
  })

  it("links directly to the Hippius scoped-credentials instructions", () => {
    render(() => <StorageTabContent />)

    expect(
      screen.getByRole("link", { name: "Open Hippius S3 token documentation" })
    ).toHaveAttribute(
      "href",
      "https://docs.hippius.com/storage/s3/advanced#give-an-app-scoped-credentials"
    )
  })

  // Storage lives in Data & Privacy while Teleport stays with Ditto Code
  // (DITTO-2126): the per-bucket mirror links to where capsules are managed.
  it("links the Teleport mirror to Ditto Code's Teleport section", () => {
    mocks.teleportAvailable = true
    render(() => <StorageTabContent />)

    expect(
      screen.getByLabelText("Teleport mirror for first-test-bucket")
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Manage Teleport" }))
    expect(mocks.openTeleport).toHaveBeenCalledOnce()
  })

  it("can disable the only configured bucket from the bucket list", async () => {
    render(() => <StorageTabContent />)

    expect(
      screen.queryByLabelText("Teleport mirror for first-test-bucket")
    ).toBeNull()
    fireEvent.click(screen.getByLabelText("Enable first-test-bucket"))
    flush()

    await waitFor(() =>
      expect(mocks.toggleMutateAsync).toHaveBeenCalledWith({
        id: "bucket-1",
        enabled: false,
      })
    )
  })

  it("can clear the current default bucket without editing credentials", async () => {
    render(() => <StorageTabContent />)

    fireEvent.click(
      screen.getByLabelText("Default for new files for first-test-bucket")
    )
    flush()

    await waitFor(() =>
      expect(mocks.toggleMutateAsync).toHaveBeenCalledWith({
        id: "bucket-1",
        default: false,
      })
    )
  })

  it("shows remove all for a single bucket and refetches status after delete", async () => {
    render(() => <StorageTabContent />)

    fireEvent.click(screen.getByRole("button", { name: "Remove all" }))
    flush()

    expect(mocks.showConfirmationDialog).toHaveBeenCalledTimes(1)
    await waitFor(() =>
      expect(mocks.deleteMutateAsync).toHaveBeenCalledWith(undefined)
    )
    expect(mocks.refetch).toHaveBeenCalledTimes(1)
  })

  it("keeps recovery controls available when the stored token cannot decrypt", async () => {
    mocks.status = status([bucket({ credentialState: "reconnect_required" })])
    render(() => <StorageTabContent />)

    expect(screen.getByText("Reconnect required")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Test" })).toBeDisabled()
    expect(
      screen.getByLabelText("Default for new files for first-test-bucket")
    ).toBeDisabled()

    fireEvent.click(screen.getByLabelText("Enable first-test-bucket"))
    flush()
    await waitFor(() =>
      expect(mocks.toggleMutateAsync).toHaveBeenCalledWith({
        id: "bucket-1",
        enabled: false,
      })
    )

    fireEvent.click(screen.getByRole("button", { name: "Reconnect" }))
    flush()
    expect(
      screen.getByText(
        "Re-enter both keys to reconnect this bucket in the current environment."
      )
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled()
  })
})
