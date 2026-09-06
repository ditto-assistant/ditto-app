/**
 * One attachment policy for every composer.
 *
 * Ditto has several places you can attach something from — the main thread
 * composer, a connector thread (Telegram, Slack, Discord), and the private
 * "ask Ditto" rail on a connector chat — and they had each grown their own
 * control. The connector composer offered a lone paperclip; the main composer
 * offered a camera item and only showed a photo-library item on devices
 * WITHOUT a camera, which is exactly backwards: a phone is the device where
 * picking an existing photo matters most.
 *
 * The policy lives here, apart from any component, because it is the part that
 * has to be identical everywhere and is worth pinning in tests:
 *
 *   - camera  — whenever the device actually has one.
 *   - gallery — phones and tablets only. A desktop file dialog already browses
 *               the photo library, so a separate gallery entry there is a
 *               second door into the same room.
 *   - files   — always. It is the only source that can reach a PDF.
 */

export type ComposerAttachSource = "camera" | "gallery" | "files"

export interface ComposerAttachEnvironment {
  /** A capture device exists (or we are in a native app, which always has one). */
  hasCamera: boolean
  /** Phone or tablet — a device whose photo library is not the file dialog. */
  isHandheld: boolean
}

/**
 * The attachment sources to offer, in the order they should be presented:
 * camera, gallery, files — quickest-to-reach first on the device where each
 * one is quickest.
 */
export function composerAttachSources(
  env: ComposerAttachEnvironment
): ComposerAttachSource[] {
  const sources: ComposerAttachSource[] = []
  if (env.hasCamera) sources.push("camera")
  if (env.isHandheld) sources.push("gallery")
  sources.push("files")
  return sources
}

/** Whether a source is offered in this environment. */
export function composerOffersAttachSource(
  env: ComposerAttachEnvironment,
  source: ComposerAttachSource
): boolean {
  return composerAttachSources(env).includes(source)
}

/**
 * `accept` for the gallery lane. Images always; video only where the surface
 * can carry it (a chat app can, a Ditto prompt cannot).
 */
export function composerGalleryAccept(withVideo: boolean): string {
  return withVideo ? "image/*,video/*" : "image/*"
}
