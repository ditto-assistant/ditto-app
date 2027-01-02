import { AlertCircle, Download, Loader2, RefreshCw } from "lucide-solid"
import {
  createEffect,
  createSignal,
  Match,
  onCleanup,
  Show,
  snapshot,
  Switch,
  untrack,
} from "solid-js"
import { Portal } from "@solidjs/web"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { fetchAgentArtifactContent } from "@/api/agentArtifacts"
import { Button } from "@/components/ui/button"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { msg, useT } from "@/i18n"
import { downloadBlob } from "@/lib/artifactDownloads"
import { renderDocxPreview } from "@/lib/docxPreview"
import { isConnectionError } from "@/lib/errors"
import { toast, type ToastId } from "@/lib/toast"
import {
  DOCX_CONTENT_TYPE,
  DOCX_MAX_COMPRESSED_BYTES,
  type DocxDocument,
  type DocxParagraph,
  parseDocxAsync,
  registerDocxSession,
} from "@/lib/docx"
import { getErrorMessage, hasErrorStatus } from "@/types/errors"

type Props = {
  artifact: AgentArtifact
  /** Retained for callers while manual paragraph editing is paused. */
  canEdit?: boolean
  commandContainer?: HTMLElement
  onSelectionChange?: (text: string) => void
}

const HTML_OPEN = "<"
const DOCX_CONTENT_FETCH_TIMEOUT_MS = 30_000
const MAX_SELECTION_CONTEXT_LENGTH = 4_000
const DOCX_PREVIEW_SRCDOC = [
  HTML_OPEN + "!doctype html>",
  HTML_OPEN + "html>" + HTML_OPEN + "head>",
  HTML_OPEN +
    "meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data: blob:; connect-src 'none'; media-src 'none'; frame-src 'none'; form-action 'none'\">",
  HTML_OPEN +
    "style>html,body{margin:0;background:transparent;overflow:hidden}body{padding:0}.docx-wrapper{background:transparent!important;padding:0!important}section.docx{margin:0 auto 20px!important;box-shadow:0 1px 3px rgba(0,0,0,.16)!important}" +
    HTML_OPEN +
    "/style>",
  HTML_OPEN +
    "/head>" +
    HTML_OPEN +
    "body>" +
    HTML_OPEN +
    "/body>" +
    HTML_OPEN +
    "/html>",
].join("")

const revokePreviewBlobURLs = (container: ParentNode) => {
  container
    .querySelectorAll<HTMLImageElement>('img[src^="blob:"]')
    .forEach((image) => URL.revokeObjectURL(image.src))
}

export const DOCX_PREVIEW_OPTIONS = {
  breakPages: true,
  experimental: false,
  ignoreHeight: false,
  ignoreLastRenderedPageBreak: false,
  ignoreWidth: false,
  renderAltChunks: false,
  renderChanges: false,
  renderComments: false,
  renderEndnotes: true,
  renderFooters: true,
  renderFootnotes: true,
  renderHeaders: true,
  // JSZip does not preserve image MIME types, so docx-preview's base64 mode
  // produces data:application/octet-stream URLs. Blob URLs stay local to the
  // sandboxed iframe and let the browser sniff validated package image bytes.
  useBase64URL: false,
} as const

const OFFICE_LIST_MARKER_RULE = /[^{}]+\{[^{}]*\}/g
const OFFICE_LIST_MARKER_CONTENT = /(content\s*:\s*)(["'])(.*?)\2/gi
const OFFICE_SYMBOL_FONT =
  /font-family:\s*["']?(?:Symbol|Wingdings(?: [23])?)["']?\s*;?/gi
const OFFICE_SYMBOL_FONT_IN_RULE =
  /font-family:\s*["']?(?:Symbol|Wingdings(?: [23])?)["']?\s*;?/i
const DOCX_CSS_RULE = /([^{}]+)\{([^{}]*)\}/g
const DOCX_LINKED_PARAGRAPH_RUN_SELECTOR = /^p\.docx_[\w-]+\s+span$/i

const normalizeOfficeListMarkerContent = (content: string) =>
  content
    .replace(/\uF0B7/g, "\u2022")
    .replace(/\uF0A7/g, "\u25AA")
    .replace(/\uF0D8/g, "\u25B8")
    .replace(/\\f0b7(?=[\s"'\\])/gi, "\\2022")
    .replace(/\\f0a7(?=[\s"'\\])/gi, "\\25aa")
    .replace(/\\f0d8(?=[\s"'\\])/gi, "\\25b8")

export const normalizeDocxPreviewListMarkerCSS = (css: string) =>
  css.replace(OFFICE_LIST_MARKER_RULE, (rule) => {
    if (!/:before\b/.test(rule) || !OFFICE_SYMBOL_FONT_IN_RULE.test(rule))
      return rule
    const normalized = rule.replace(
      OFFICE_LIST_MARKER_CONTENT,
      (declaration, prefix: string, quote: string, content: string) =>
        `${prefix}${quote}${normalizeOfficeListMarkerContent(content)}${quote}`
    )
    if (normalized === rule) return rule
    return normalized.replace(
      OFFICE_SYMBOL_FONT,
      'font-family: Arial, "Liberation Sans", sans-serif;'
    )
  })

const normalizeDocxPreviewListMarkerStyles = (styleHost: HTMLElement) => {
  styleHost.querySelectorAll<HTMLStyleElement>("style").forEach((style) => {
    const css = style.textContent ?? ""
    const normalized = normalizeDocxPreviewListMarkerCSS(css)
    if (normalized !== css) style.textContent = normalized
  })
}

/**
 * docx-preview appends a linked character style after the paragraph style's
 * own run properties. Word gives the paragraph style precedence when that
 * style is applied to a paragraph, so the library's order can replace current
 * formatting with stale linked-style values (for example, red headings render
 * blue). Repeat the paragraph rule last while leaving direct run formatting
 * free to win through its inline styles.
 */
export const getDocxPreviewLinkedParagraphStyleOverrides = (css: string) => {
  const firstRules = new Map<string, string>()
  const linkedSelectors = new Set<string>()

  for (const match of css.matchAll(DOCX_CSS_RULE)) {
    const selector = match[1].trim()
    if (!DOCX_LINKED_PARAGRAPH_RUN_SELECTOR.test(selector)) continue
    if (firstRules.has(selector)) linkedSelectors.add(selector)
    else firstRules.set(selector, match[2])
  }

  return [...linkedSelectors]
    .map((selector) => `${selector} {${firstRules.get(selector)}}`)
    .join("\n")
}

const restoreDocxPreviewLinkedParagraphStyles = (styleHost: HTMLElement) => {
  const css = [...styleHost.querySelectorAll<HTMLStyleElement>("style")]
    .map((style) => style.textContent ?? "")
    .join("\n")
  const overrides = getDocxPreviewLinkedParagraphStyleOverrides(css)
  if (!overrides) return
  const style = styleHost.ownerDocument.createElement("style")
  style.dataset.docxPreviewFidelity = "linked-paragraph-styles"
  style.textContent = overrides
  styleHost.append(style)
}

const paragraphRecord = (document: DocxDocument) => {
  const record: Record<string, string> = {}
  const add = (paragraph: DocxParagraph) => {
    record[paragraph.id] = paragraph.text
  }
  document.blocks.forEach((block) => {
    if (block.type === "paragraph") add(block.paragraph)
    if (block.type === "table") {
      block.table.rows.forEach((row) =>
        row.forEach((cell) => cell.forEach(add))
      )
    }
  })
  return record
}

export default function DocxArtifactViewer(props: Props) {
  const graph = useActiveGraphState()
  const [loading, setLoading] = createSignal(true)
  const [loadingProgress, setLoadingProgress] = createSignal<number>()
  const t = useT()
  const [error, setError] = createSignal("")
  const [previewError, setPreviewError] = createSignal("")
  const [model, setModel] = createSignal<DocxDocument>()
  const [savedBytes, setSavedBytes] = createSignal<Uint8Array>()
  const [revision, setRevision] = createSignal(props.artifact.revision)
  const contentIdentity = () =>
    `${props.artifact.agentId || "main"}/${props.artifact.id}?kg=${graph().kgID}`
  const [loadedIdentity, setLoadedIdentity] = createSignal("")
  const [sourceArtifact, setSourceArtifact] = createSignal(
    snapshot(props.artifact)
  )
  const [sourceKG, setSourceKG] = createSignal(graph().kgID)
  const [previewFrameReady, setPreviewFrameReady] = createSignal(0)
  let loadGeneration = 0
  let previewGeneration = 0
  let previewFrame: HTMLIFrameElement | undefined
  let previewResizeObserver: ResizeObserver | undefined
  let lastRenderedBytes: Uint8Array | undefined
  let lastRenderedDoc: Document | undefined
  let renderingBytes: Uint8Array | undefined
  let renderingDoc: Document | undefined
  let selectionDocument: Document | undefined
  let parseController: AbortController | undefined
  let updateNotice: ToastId | undefined

  const syncPreviewLayout = () => {
    const frame = previewFrame
    const frameDocument = frame?.contentDocument
    if (!frame || !frameDocument) return
    const wrapper =
      frameDocument.querySelector<HTMLElement>(".docx-wrapper") ??
      frameDocument.body
    const firstPage = frameDocument.querySelector<HTMLElement>("section.docx")
    const availableWidth = Math.max(0, frame.clientWidth)
    const naturalPageWidth = firstPage?.offsetWidth ?? 0
    if (wrapper && availableWidth > 0 && naturalPageWidth > availableWidth) {
      const scale = availableWidth / naturalPageWidth
      wrapper.style.transformOrigin = "top left"
      wrapper.style.transform = `scale(${scale})`
      wrapper.style.width = `${naturalPageWidth}px`
      const unscaledHeight =
        wrapper.scrollHeight || frameDocument.documentElement.scrollHeight
      frame.style.height = `${Math.max(320, Math.ceil(unscaledHeight * scale) + 16)}px`
    } else {
      if (wrapper) {
        wrapper.style.transform = ""
        wrapper.style.transformOrigin = ""
        wrapper.style.width = ""
      }
      frame.style.height = `${Math.max(
        320,
        frameDocument.documentElement.scrollHeight
      )}px`
    }
  }

  const emitSelection = () => {
    const selected = selectionDocument?.getSelection()?.toString().trim() ?? ""
    props.onSelectionChange?.(selected.slice(0, MAX_SELECTION_CONTEXT_LENGTH))
  }
  const detachSelectionListeners = () => {
    selectionDocument?.removeEventListener("selectionchange", emitSelection)
    selectionDocument?.removeEventListener("mouseup", emitSelection)
    selectionDocument?.removeEventListener("keyup", emitSelection)
    selectionDocument = undefined
  }
  const attachSelectionListeners = (document: Document) => {
    detachSelectionListeners()
    selectionDocument = document
    document.addEventListener("selectionchange", emitSelection)
    document.addEventListener("mouseup", emitSelection)
    document.addEventListener("keyup", emitSelection)
  }

  const load = async (
    artifact = sourceArtifact(),
    kg = sourceKG(),
    identity = untrack(contentIdentity)
  ) => {
    const generation = ++loadGeneration
    parseController?.abort()
    parseController = new AbortController()
    if (updateNotice !== undefined) toast.dismiss(updateNotice)
    const notice = untrack(model)
      ? toast.loading("Updating Word preview", {
          description: artifact.originalFilename || artifact.title,
          retention: "transient",
          duration: Infinity,
          dismissible: false,
        })
      : undefined
    updateNotice = notice
    let timedOut = false
    const fetchTimeout = window.setTimeout(() => {
      timedOut = true
      parseController?.abort()
    }, DOCX_CONTENT_FETCH_TIMEOUT_MS)
    setLoading(true)
    setError("")
    props.onSelectionChange?.("")
    try {
      const response = await fetchAgentArtifactContent(
        artifact.agentId || "main",
        artifact.id,
        {
          kg,
          signal: parseController.signal,
        }
      )
      const declaredLength = Number(response.headers.get("content-length") ?? 0)
      const revisionHeader = response.headers.get("x-artifact-revision")
      const authoritativeRevision = Number(revisionHeader)
      if (
        !revisionHeader ||
        !Number.isSafeInteger(authoritativeRevision) ||
        authoritativeRevision < 1
      ) {
        throw new Error(
          "The Word document response is missing valid version metadata. Reload Files and try again."
        )
      }
      if (declaredLength > DOCX_MAX_COMPRESSED_BYTES) {
        throw new Error("This Word file is larger than the 25 MB limit.")
      }
      const reader = response.body?.getReader()
      let bytes: Uint8Array
      if (!reader) {
        bytes = new Uint8Array(await response.arrayBuffer())
      } else {
        const chunks: Uint8Array[] = []
        let loaded = 0
        while (true) {
          const chunk = await reader.read()
          if (chunk.done) break
          loaded += chunk.value.length
          if (loaded > DOCX_MAX_COMPRESSED_BYTES) {
            await reader.cancel()
            throw new Error("This Word file is larger than the 25 MB limit.")
          }
          chunks.push(chunk.value)
          if (declaredLength > 0) {
            setLoadingProgress(
              Math.min(100, Math.round((loaded / declaredLength) * 100))
            )
          }
        }
        bytes = new Uint8Array(loaded)
        let offset = 0
        chunks.forEach((chunk) => {
          bytes.set(chunk, offset)
          offset += chunk.length
        })
      }
      if (generation !== loadGeneration) return
      const parsedModel = await parseDocxAsync(bytes, parseController.signal)
      if (generation !== loadGeneration) return
      setSavedBytes(bytes)
      setModel(parsedModel)
      setLoadedIdentity(identity)
      setRevision(authoritativeRevision)
      setSourceArtifact((artifact) => ({
        ...artifact,
        revision: authoritativeRevision,
      }))
    } catch (cause) {
      if (generation !== loadGeneration) return
      if (hasErrorStatus(cause, 401)) {
        setError(
          "Your session expired. Sign in again to open this Word document."
        )
      } else if (hasErrorStatus(cause, 403)) {
        setError("You do not have permission to open this Word document.")
      } else if (hasErrorStatus(cause, 409)) {
        setError("This Word document changed. Reload Files and try again.")
      } else if (hasErrorStatus(cause, 413)) {
        setError("This Word file is larger than the 25 MB preview limit.")
      } else if (timedOut) {
        setError("Opening this Word document timed out. Try again.")
      } else if (
        !(cause instanceof DOMException && cause.name === "AbortError")
      ) {
        setError(
          isConnectionError(cause)
            ? t(msg("Check your connection and try again."))
            : getErrorMessage(cause)
        )
      }
    } finally {
      if (notice !== undefined) toast.dismiss(notice)
      if (updateNotice === notice) updateNotice = undefined
      window.clearTimeout(fetchTimeout)
      if (generation === loadGeneration) {
        setLoading(false)
        setLoadingProgress(undefined)
      }
    }
  }

  createEffect(
    () => ({
      artifact: props.artifact,
      revision: props.artifact.revision,
      identity: contentIdentity(),
      kg: graph().kgID,
      ready: graph().ready,
    }),
    ({ artifact, revision: nextRevision, identity, kg, ready }) => {
      if (!ready) return
      const currentLoaded = untrack(loadedIdentity)
      if (currentLoaded === identity && nextRevision <= untrack(revision))
        return
      const detached = snapshot(artifact)
      setSourceArtifact(detached)
      setSourceKG(kg)
      void load(detached, kg, identity)
    }
  )

  const sanitizePreview = (container: HTMLElement) => {
    container
      .querySelectorAll("script,iframe,object,embed,form,input,button")
      .forEach((element) => element.remove())
    container.querySelectorAll<HTMLAnchorElement>("a[href]").forEach((link) => {
      try {
        const protocol = new URL(link.href).protocol
        if (!["https:", "http:", "mailto:"].includes(protocol)) {
          link.removeAttribute("href")
        } else {
          link.target = "_blank"
          link.rel = "noopener noreferrer"
        }
      } catch {
        link.removeAttribute("href")
      }
    })
    container
      .querySelectorAll<HTMLImageElement>("img[src]")
      .forEach((image) => {
        if (
          !/^(?:data:image\/(?:png|jpe?g|gif|webp);|blob:)/i.test(image.src)
        ) {
          image.removeAttribute("src")
        }
      })
  }

  createEffect(
    () => [savedBytes(), previewFrameReady()] as const,
    ([bytes]) => {
      if (!bytes) return
      const currentDoc = previewFrame?.contentDocument
      if (
        currentDoc &&
        ((bytes === lastRenderedBytes && currentDoc === lastRenderedDoc) ||
          (bytes === renderingBytes && currentDoc === renderingDoc))
      ) {
        syncPreviewLayout()
        return
      }
      const generation = ++previewGeneration
      queueMicrotask(async () => {
        const frameDocument = previewFrame?.contentDocument
        if (!frameDocument || generation !== previewGeneration) return
        if (
          (bytes === lastRenderedBytes && frameDocument === lastRenderedDoc) ||
          (bytes === renderingBytes && frameDocument === renderingDoc)
        ) {
          syncPreviewLayout()
          return
        }
        renderingBytes = bytes
        renderingDoc = frameDocument
        setPreviewError("")
        const nextBody = frameDocument.createElement("div")
        const nextStyleHost = frameDocument.createElement("div")
        nextStyleHost.dataset.docxPreview = "true"
        try {
          if (
            generation !== previewGeneration ||
            !previewFrame?.contentDocument
          )
            return
          await renderDocxPreview(
            new Blob([bytes.slice()], { type: DOCX_CONTENT_TYPE }),
            nextBody,
            nextStyleHost,
            DOCX_PREVIEW_OPTIONS
          )
          if (
            generation !== previewGeneration ||
            !previewFrame?.contentDocument
          ) {
            revokePreviewBlobURLs(nextBody)
            return
          }
          normalizeDocxPreviewListMarkerStyles(nextStyleHost)
          restoreDocxPreviewLinkedParagraphStyles(nextStyleHost)
          sanitizePreview(nextBody)

          // Keep the last good revision visible while the replacement renders.
          // Swapping the completed DOM and styles together avoids blanking the
          // iframe during DOCX parsing/rendering (Solid's stale-while-refresh
          // pattern rather than a loading branch that destroys the subtree).
          detachSelectionListeners()
          revokePreviewBlobURLs(frameDocument.body)
          frameDocument.body.replaceChildren(...nextBody.childNodes)
          frameDocument.head
            .querySelectorAll("[data-docx-preview]")
            .forEach((host) => host.remove())
          frameDocument.head.append(nextStyleHost)
          lastRenderedBytes = bytes
          lastRenderedDoc = frameDocument
          attachSelectionListeners(frameDocument)
          frameDocument
            .querySelectorAll<HTMLImageElement>("img")
            .forEach((image) => {
              image.addEventListener("load", syncPreviewLayout, { once: true })
              image.addEventListener("error", syncPreviewLayout, { once: true })
            })
          syncPreviewLayout()
        } catch (cause) {
          revokePreviewBlobURLs(nextBody)
          if (generation !== previewGeneration) return
          console.error("Failed to render Word preview:", cause)
          setPreviewError(getErrorMessage(cause))
        } finally {
          if (renderingBytes === bytes && renderingDoc === frameDocument) {
            renderingBytes = undefined
            renderingDoc = undefined
          }
        }
      })
    }
  )

  createEffect(
    () => ({
      model: model(),
      artifactID: sourceArtifact().id,
      revision: revision(),
    }),
    ({ model: currentModel, artifactID, revision }) => {
      if (!currentModel) return
      return registerDocxSession(artifactID, {
        revision,
        plainText: currentModel.plainText,
        paragraphs: Object.entries(paragraphRecord(currentModel)).map(
          ([id, text]) => ({ id, text })
        ),
      })
    }
  )

  onCleanup(() => {
    loadGeneration += 1
    previewGeneration += 1
    parseController?.abort()
    previewResizeObserver?.disconnect()
    previewResizeObserver = undefined
    if (updateNotice !== undefined) toast.dismiss(updateNotice)
    updateNotice = undefined
    detachSelectionListeners()
    props.onSelectionChange?.("")
    const frameDocument = previewFrame?.contentDocument
    if (frameDocument) revokePreviewBlobURLs(frameDocument)
  })

  const download = () => {
    const bytes = savedBytes()
    if (!bytes) return
    downloadBlob(
      new Blob([bytes.slice()], { type: DOCX_CONTENT_TYPE }),
      (
        sourceArtifact().originalFilename ||
        sourceArtifact().title ||
        "document.docx"
      ).replace(/(?:\.docx)?$/i, ".docx")
    )
  }

  const commandStrip = () => (
    <Button
      variant="ghost"
      size="icon"
      class="h-8 w-8"
      disabled={!savedBytes()}
      aria-label="Download Word document"
      onClick={download}
    >
      <Download class="h-4 w-4" />
    </Button>
  )

  return (
    <div class="flex h-full min-h-0 flex-col bg-muted/20">
      <Switch>
        <Match when={loading() && !model()}>
          <div
            class="flex h-full min-h-[360px] flex-col items-center justify-center gap-3 p-6 text-sm text-muted-foreground"
            role="status"
            aria-live="polite"
          >
            <Loader2 class="h-5 w-5 animate-spin" />
            <span>
              Opening Word document locally
              {loadingProgress() !== undefined
                ? ` (${loadingProgress()}%)`
                : ""}
            </span>
          </div>
        </Match>
        <Match when={error() && !model()}>
          <div
            class="flex h-full min-h-[360px] flex-col items-center justify-center gap-3 p-6 text-center"
            role="alert"
          >
            <AlertCircle class="h-8 w-8 text-destructive" />
            <div>
              <p class="text-sm font-medium">Word document did not open</p>
              <p class="mt-1 max-w-md text-xs text-muted-foreground">
                {error()}
              </p>
            </div>
            <Button
              class="min-h-11"
              variant="outline"
              onClick={() => void load()}
            >
              <RefreshCw /> Retry
            </Button>
          </div>
        </Match>
        <Match when={model()}>
          <>
            <Show
              when={props.commandContainer}
              fallback={
                <div class="flex min-h-12 shrink-0 items-center gap-1 border-b border-border bg-background px-3 py-1.5">
                  {commandStrip()}
                </div>
              }
            >
              {(container) => (
                <Portal mount={container()}>{commandStrip()}</Portal>
              )}
            </Show>
            <div
              ref={(element) => {
                previewResizeObserver?.disconnect()
                if (typeof ResizeObserver !== "undefined") {
                  previewResizeObserver = new ResizeObserver(() => {
                    syncPreviewLayout()
                  })
                  previewResizeObserver.observe(element)
                }
              }}
              class="relative min-h-0 flex-1 overflow-auto overscroll-contain bg-muted/20 p-2 sm:p-5"
            >
              <Show when={error()}>
                <div class="mx-auto mb-3 flex max-w-[52rem] items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-200">
                  <AlertCircle class="h-4 w-4 shrink-0" />
                  The latest revision could not load. Showing the last saved
                  version: {error()}
                </div>
              </Show>
              <Show when={previewError()}>
                <div class="mx-auto mb-3 flex max-w-[52rem] items-center gap-2 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
                  <AlertCircle class="h-4 w-4" />
                  The paged preview could not render: {previewError()}
                </div>
              </Show>
              <iframe
                ref={(element) => {
                  previewFrame = element
                  queueMicrotask(() =>
                    setPreviewFrameReady((value) => value + 1)
                  )
                }}
                sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
                srcdoc={DOCX_PREVIEW_SRCDOC}
                class="mx-auto min-h-full w-full max-w-[60rem] border-0 bg-transparent"
                title="Local Word document preview"
                role="document"
                onLoad={() => setPreviewFrameReady((value) => value + 1)}
              />
            </div>
          </>
        </Match>
      </Switch>
    </div>
  )
}
