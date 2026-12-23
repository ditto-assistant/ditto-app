import { session, WebContentsView } from "electron"

export function xProfileHandle(location: string | null): string | undefined {
  const handle = location?.match(
    /^(?:https:\/\/x\.com)?\/([A-Za-z0-9_]{1,15})\/?$/
  )?.[1]
  if (
    !handle ||
    /^(?:i|home|login|logout|signup|explore|search|settings|messages|notifications|account|intent|tos|privacy|help|[0-9]+)$/i.test(
      handle
    )
  )
    return
  return handle
}

export function renderedProfileHandle(
  url: string,
  title: string,
  sourceId?: string
): string | undefined {
  if (!url.startsWith("https://x.com/")) return
  const handle = xProfileHandle(url)
  // X can leave the numeric page title in place after replacing the URL.
  if (
    sourceId &&
    /^[1-9][0-9]{0,19}$/.test(sourceId) &&
    title === "x.com/i/user/" + sourceId
  )
    return handle
  const displayed = title.match(/\(@([A-Za-z0-9_]{1,15})\) \/ X$/)?.[1]
  if (handle && displayed?.toLowerCase() === handle.toLowerCase()) return handle
}

// Public profile lookups must never use the app or signed-in browser partition.
function createPublicSession() {
  const isolated = session.fromPartition("x-public-profile-lookup", {
    cache: false,
  })
  isolated.setPermissionCheckHandler(() => false)
  isolated.setPermissionRequestHandler((_contents, _permission, done) =>
    done(false)
  )
  isolated.on("will-download", (event) => event.preventDefault())
  return isolated
}
let publicSession: ReturnType<typeof createPublicSession> | undefined

export function isPublicXSession(candidate: Electron.Session): boolean {
  return !!publicSession && candidate === publicSession
}

export async function lookupRenderedXProfile(
  id: string,
  signal: AbortSignal
): Promise<string | undefined> {
  if (signal.aborted || !/^[1-9][0-9]{0,19}$/.test(id)) return
  publicSession ??= createPublicSession()
  const view = new WebContentsView({
    webPreferences: {
      session: publicSession,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  })
  const contents = view.webContents
  const initial = "https://x.com/i/user/" + id
  try {
    contents.setWindowOpenHandler(() => ({ action: "deny" }))
    const restrictNavigation = (event: {
      isMainFrame: boolean
      url: string
      preventDefault(): void
    }) => {
      if (
        event.isMainFrame &&
        event.url !== initial &&
        !(event.url.startsWith("https://x.com/") && xProfileHandle(event.url))
      )
        event.preventDefault()
    }
    contents.on("will-frame-navigate", restrictNavigation)
    contents.on("will-redirect", restrictNavigation)
    return await new Promise<string | undefined>((resolve) => {
      const finish = (value?: string) => {
        clearTimeout(timer)
        signal.removeEventListener("abort", cancel)
        resolve(value)
      }
      const cancel = () => finish()
      const timer = setTimeout(cancel, 15000)
      signal.addEventListener("abort", cancel, { once: true })
      const check = () => {
        if (contents.isDestroyed() || signal.aborted) return cancel()
        const handle = renderedProfileHandle(
          contents.getURL(),
          contents.getTitle()
        )
        if (handle) finish(handle)
      }
      contents.on("page-title-updated", check)
      let onNumericPage = false
      contents.on("did-navigate", (_event, url, code) => {
        onNumericPage = url === initial && code === 200
      })
      contents.on("did-navigate-in-page", (_event, url, main) => {
        if (!main || url === initial || contents.isDestroyed()) return
        if (url !== contents.getURL() || signal.aborted) return cancel()
        const sourceId = onNumericPage ? id : undefined
        onNumericPage = false
        const handle = renderedProfileHandle(url, contents.getTitle(), sourceId)
        if (handle) finish(handle)
      })
      contents.once("destroyed", cancel)
      contents.once("render-process-gone", cancel)
      void contents.loadURL(initial).then(check, cancel)
    })
  } finally {
    if (!contents.isDestroyed()) contents.close()
  }
}
