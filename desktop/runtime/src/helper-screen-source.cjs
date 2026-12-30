"use strict"

// One session per active relay screen source. The stream manager releases it
// when the final viewer leaves. Never prepare/enable a helper on remote demand.
function createHelperScreenSource(service, nativeImage) {
  let sessionPromise = null
  let failures = 0
  let display = null
  const ready = () => service?.enabled && !service.localPolicy?.status().localStopped
  const unavailable = () => ({
    granted: false,
    code: "computer_use_unavailable",
    message: "Open Ditto Desktop on this Mac and enable Computer Use in Settings → On this computer.",
  })
  return {
    display: () => ready() ? display : null,
    async checkPermission() {
      if (!ready()) return unavailable()
      const status = await service.status().catch(() => null)
      if (!ready() || status?.enabled === false) return unavailable()
      if (!status || status.permissionsChecked === false || status.probeError ||
          typeof status.screenRecording !== "boolean") {
        return {
          granted: false,
          code: "computer_use_unavailable",
          message: "Ditto Computer Use could not verify its permissions on this Mac. Reconnect in a moment.",
        }
      }
      if (!status.screenRecording) {
        return {
          granted: false,
          code: "screen_recording_lapsed",
          message: "Turn on Ditto Computer Use in System Settings → Privacy & Security → Screen & System Audio Recording on this Mac.",
        }
      }
      if (failures >= 3) {
        return {
          granted: false,
          code: "computer_use_unavailable",
          message: "Ditto Computer Use could not capture the display. Check Computer Use on this Mac and reconnect.",
        }
      }
      return { granted: true }
    },
    async capture({ maxWidth, maxHeight, quality }) {
      if (!ready()) return null
      const pending = (sessionPromise ??= service.createSession())
      const failed = () => {
        if (pending === sessionPromise) {
          display = null
          if (ready()) failures++
        }
        return null
      }
      try {
        const session = await pending
        if (pending !== sessionPromise || !ready()) return null
        // Use normal tool dispatch for serialization, STOP, local policy and audit.
        const result = await session.call("computer_get_desktop_state", {
          max_image_dimension: Math.max(maxWidth, maxHeight),
        })
        if (pending !== sessionPromise || !ready()) return null
        if (result.isError) return failed()
        const png = result.content?.find(item => item.type === "image" && item.mimeType === "image/png")
        if (!png?.data) return failed()
        const image = nativeImage.createFromBuffer(Buffer.from(png.data, "base64"))
        if (image.isEmpty()) return failed()
        const size = image.getSize()
        const points = result.structuredContent
        const screenWidth = points?.screen_width
        const screenHeight = points?.screen_height
        const scale = size.width / screenWidth
        if (!(screenWidth > 0 && screenHeight > 0 && Number.isFinite(scale))) {
          display = null
        } else if (display?.width !== screenWidth || display.height !== screenHeight || display.scale !== scale) {
          display = { width: screenWidth, height: screenHeight, scale }
        }
        const ratio = Math.min(1, maxWidth / size.width, maxHeight / size.height)
        const thumbnail = ratio < 1 ? image.resize({
          width: Math.max(1, Math.floor(size.width * ratio)),
          height: Math.max(1, Math.floor(size.height * ratio)),
          quality: "good",
        }) : image
        const jpeg = thumbnail.toJPEG(quality)
        if (!jpeg.length) return failed()
        const { width, height } = thumbnail.getSize()
        failures = 0
        return {
          width, height, mimeType: "image/jpeg", data: jpeg.toString("base64"),
          scaleFactor: result.structuredContent?.scale_factor || 1,
        }
      } catch {
        failed()
        if (pending === sessionPromise) {
          sessionPromise = null
          void pending.then(session => session.close()).catch(() => {})
        }
        return null
      }
    },
    stop() {
      display = null
      failures = 0
      const pending = sessionPromise
      sessionPromise = null
      void pending?.then(session => session.close()).catch(() => {})
    },
  }
}

module.exports = { createHelperScreenSource }
