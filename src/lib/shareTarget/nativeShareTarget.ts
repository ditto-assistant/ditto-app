import { Capacitor, registerPlugin } from "@capacitor/core"
import type { PluginListenerHandle } from "@capacitor/core"
import { type IncomingShare, normalizeSharedFields } from "./incomingShare"

type NativeSharedFile = {
  path: string
  name: string
  mimeType: string
  size?: number
}

type NativeShare = {
  id: string
  title?: string
  text?: string
  targetAgentId?: string
  skippedFiles?: number
  files?: NativeSharedFile[]
}

/** A Ditto agent offered as a contact in the OS share sheet. */
export type ShareContact = {
  id: string
  name: string
  /** Optional `data:image/png;base64,...` avatar. */
  icon?: string
}

interface DittoShareTargetPlugin {
  takePendingShares(): Promise<{ shares: NativeShare[] }>
  discardShare(options: { id: string }): Promise<void>
  setShareContacts(options: {
    contacts: ShareContact[]
  }): Promise<{ published: number }>
  addListener(
    eventName: "shareReceived",
    listener: (event: { id: string }) => void
  ): Promise<PluginListenerHandle>
}

// Implemented in android/.../DittoShareTargetPlugin.java and
// ios/App/App/DittoShareTargetPlugin.swift.
const DittoShareTarget =
  registerPlugin<DittoShareTargetPlugin>("DittoShareTarget")

export function nativeShareTargetAvailable(): boolean {
  return (
    Capacitor.isNativePlatform() &&
    Capacitor.isPluginAvailable("DittoShareTarget")
  )
}

async function readSharedFile(file: NativeSharedFile): Promise<File | null> {
  try {
    const response = await fetch(Capacitor.convertFileSrc(file.path))
    if (!response.ok) return null
    const blob = await response.blob()
    return new File([blob], file.name, {
      type: file.mimeType || blob.type || "application/octet-stream",
    })
  } catch {
    return null
  }
}

/**
 * Takes every share the native layer is holding, reads its files into memory
 * and deletes the native copies. A share is only discarded after its files
 * were read, so a failure here leaves it to be picked up again.
 */
export async function takeNativeShares(): Promise<IncomingShare[]> {
  if (!nativeShareTargetAvailable()) return []
  const { shares } = await DittoShareTarget.takePendingShares()
  const source = Capacitor.getPlatform() === "ios" ? "ios" : "android"
  const received: IncomingShare[] = []
  for (const share of shares ?? []) {
    const files: File[] = []
    let skipped = share.skippedFiles ?? 0
    for (const file of share.files ?? []) {
      const read = await readSharedFile(file)
      if (read) files.push(read)
      else skipped += 1
    }
    received.push({
      id: share.id,
      source,
      ...normalizeSharedFields(share),
      files,
      targetAgentId: share.targetAgentId || undefined,
      skippedFiles: skipped,
    })
    void DittoShareTarget.discardShare({ id: share.id }).catch(() => {})
  }
  return received
}

export function onNativeShareReceived(
  listener: () => void
): Promise<PluginListenerHandle> | null {
  if (!nativeShareTargetAvailable()) return null
  return DittoShareTarget.addListener("shareReceived", () => listener())
}

export async function publishShareContacts(
  contacts: ShareContact[]
): Promise<number> {
  if (!nativeShareTargetAvailable()) return 0
  const { published } = await DittoShareTarget.setShareContacts({ contacts })
  return published
}
