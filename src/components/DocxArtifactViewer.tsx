import {
  AlertCircle,
  Check,
  Download,
  Loader2,
  Pencil,
  Redo2,
  RefreshCw,
  Undo2,
  X,
} from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  onCleanup,
  onMount,
  Show,
  Switch,
} from "solid-js"
import { Dynamic, Portal } from "solid-js/web"
import { toast } from "sonner-solid"
import type {
  AgentArtifact,
  AgentArtifactAttachment,
} from "@/api/agentArtifacts"
import {
  fetchAgentArtifactContent,
  updateAgentArtifactBinary,
} from "@/api/agentArtifacts"
import { Button } from "@/components/ui/button"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { downloadBlob } from "@/lib/artifactDownloads"
import {
  DOCX_CONTENT_TYPE,
  DOCX_MAX_COMPRESSED_BYTES,
  DOCX_MAX_EDIT_BYTES,
  DOCX_MAX_EDIT_EXPANDED_BYTES,
  type DocxBlock,
  type DocxDocument,
  type DocxParagraph,
  type DocxParagraphEdit,
  editDocxParagraphs,
  parseDocx,
  parseDocxAsync,
  registerDocxSession,
  uint8ToBase64,
} from "@/lib/docx"
import { cn } from "@/lib/utils"
import { getErrorMessage, hasErrorStatus } from "@/types/errors"

type Props = {
  artifact: AgentArtifact
  attachment?: AgentArtifactAttachment | null
  canEdit: boolean
  commandContainer?: HTMLElement
}

const HTML_OPEN = "<"
const DOCX_CONTENT_FETCH_TIMEOUT_MS = 30_000
const DOCX_PREVIEW_SRCDOC = [
  HTML_OPEN + "!doctype html>",
  HTML_OPEN + "html>" + HTML_OPEN + "head>",
  HTML_OPEN +
    "meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data: blob:; connect-src 'none'; media-src 'none'; frame-src 'none'; form-action 'none'\">",
  HTML_OPEN +
    "style>html,body{margin:0;background:transparent}body{padding:0}.docx-wrapper{background:transparent!important;padding:0!important}section.docx{margin:0 auto 20px!important;box-shadow:0 1px 3px rgba(0,0,0,.16)!important}" +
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

const revokePreviewBlobURLs = (document: Document) => {
  document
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

const renderRun = (run: DocxParagraph["runs"][number]) => {
  let content = <>{run.text}</>
  if (run.bold) content = <strong>{content}</strong>
  if (run.italic) content = <em>{content}</em>
  if (run.underline) content = <u>{content}</u>
  return run.href ? (
    <a
      href={run.href}
      target="_blank"
      rel="noopener noreferrer"
      class="text-primary underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {content}
    </a>
  ) : (
    content
  )
}

const ViewerParagraph = (props: {
  paragraph: DocxParagraph
  editable: boolean
  editing: boolean
  value: string
  saving: boolean
  onBeginEdit: () => void
  onInput: (value: string) => void
  onSave: () => void
  onCancel: () => void
}) => {
  const tag = () =>
    props.paragraph.headingLevel
      ? (`h${Math.min(6, props.paragraph.headingLevel)}` as const)
      : "p"
  return (
    <div
      class={cn(
        "group/docx-paragraph relative rounded-md",
        props.editable && !props.editing && "hover:bg-muted/35",
        props.editing && "bg-muted/40 p-2 ring-1 ring-ring/40",
        props.paragraph.listLevel !== undefined && "flex items-start gap-2"
      )}
      style={{
        "padding-left": props.paragraph.listLevel
          ? `${Math.min(props.paragraph.listLevel, 5) * 1.25}rem`
          : undefined,
      }}
    >
      <Show when={props.paragraph.listLevel !== undefined}>
        <span class="mt-1.5 w-4 shrink-0 text-right text-xs text-muted-foreground">
          {props.paragraph.ordered ? "1." : "•"}
        </span>
      </Show>
      <Show
        when={props.editing}
        fallback={
          <Dynamic
            component={tag()}
            data-docx-paragraph={props.paragraph.id}
            class={cn(
              "min-h-6 flex-1 whitespace-pre-wrap break-words pr-10 text-foreground",
              props.paragraph.headingLevel === 1 &&
                "mb-3 mt-2 text-2xl font-bold",
              props.paragraph.headingLevel === 2 &&
                "mb-2 mt-2 text-xl font-semibold",
              props.paragraph.headingLevel === 3 &&
                "mb-2 mt-2 text-lg font-semibold",
              !props.paragraph.headingLevel && "my-1.5 text-sm leading-6"
            )}
          >
            <For each={props.paragraph.runs}>{renderRun}</For>
            <Show when={props.paragraph.runs.length === 0}>
              {props.paragraph.text}
            </Show>
          </Dynamic>
        }
      >
        <div class="min-w-0 flex-1">
          <textarea
            value={props.value}
            autofocus
            rows={Math.max(2, Math.min(12, props.value.split("\n").length + 1))}
            class="min-h-24 w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm leading-6 text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="Edit Word paragraph"
            onInput={(event) => props.onInput(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault()
                props.onCancel()
              } else if (
                event.key === "Enter" &&
                (event.metaKey || event.ctrlKey)
              ) {
                event.preventDefault()
                props.onSave()
              }
            }}
          />
          <div class="mt-2 flex items-center justify-end gap-1">
            <Button
              type="button"
              size="icon"
              variant="ghost"
              class="h-9 w-9"
              disabled={props.saving}
              aria-label="Discard paragraph edit"
              onClick={props.onCancel}
            >
              <X class="h-4 w-4" />
            </Button>
            <Button
              type="button"
              size="icon"
              class="h-9 w-9"
              disabled={props.saving}
              aria-label="Save paragraph"
              onClick={props.onSave}
            >
              <Show when={props.saving} fallback={<Check class="h-4 w-4" />}>
                <Loader2 class="h-4 w-4 animate-spin" />
              </Show>
            </Button>
          </div>
        </div>
      </Show>
      <Show when={props.editable && !props.editing}>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          class="absolute right-1 top-1 h-9 w-9 opacity-0 transition-opacity focus-visible:opacity-100 group-hover/docx-paragraph:opacity-100"
          aria-label="Edit paragraph"
          onClick={props.onBeginEdit}
        >
          <Pencil class="h-4 w-4" />
        </Button>
      </Show>
      <Show when={props.paragraph.image}>
        {(image) => (
          <img
            src={image().dataUrl}
            alt={image().alt}
            class="my-3 max-h-[32rem] max-w-full object-contain"
            loading="lazy"
          />
        )}
      </Show>
    </div>
  )
}

const DocxBlockView = (props: {
  block: DocxBlock
  canEdit: boolean
  editingParagraphId?: string
  saving: boolean
  drafts: Record<string, string>
  limitationsId: string
  onBeginEdit: (id: string) => void
  onInput: (id: string, value: string) => void
  onSave: (id: string) => void
  onCancel: (id: string) => void
}) => (
  <Switch>
    <Match when={props.block.type === "pageBreak"}>
      <div
        class="my-6 border-t border-dashed border-border"
        aria-label="Page break"
      />
    </Match>
    <Match when={props.block.type === "paragraph"}>
      {(() => {
        const paragraph = (
          props.block as Extract<DocxBlock, { type: "paragraph" }>
        ).paragraph
        return (
          <ViewerParagraph
            paragraph={paragraph}
            editable={props.canEdit && paragraph.editable}
            editing={props.editingParagraphId === paragraph.id}
            value={props.drafts[paragraph.id] ?? paragraph.text}
            saving={props.saving}
            onBeginEdit={() => props.onBeginEdit(paragraph.id)}
            onInput={(value) => props.onInput(paragraph.id, value)}
            onSave={() => props.onSave(paragraph.id)}
            onCancel={() => props.onCancel(paragraph.id)}
          />
        )
      })()}
    </Match>
    <Match when={props.block.type === "table"}>
      {(() => {
        const table = (props.block as Extract<DocxBlock, { type: "table" }>)
          .table
        return (
          <div
            class="my-4 overflow-x-auto"
            role="region"
            aria-label="Document table"
            aria-describedby={props.limitationsId}
            tabindex="0"
          >
            <table class="w-full border-collapse text-sm">
              <tbody>
                <For each={table.rows}>
                  {(row) => (
                    <tr>
                      <For each={row}>
                        {(cell) => (
                          <td class="min-w-32 border border-border p-2 align-top">
                            <For each={cell}>
                              {(paragraph) => (
                                <ViewerParagraph
                                  paragraph={paragraph}
                                  editable={false}
                                  editing={false}
                                  value={
                                    props.drafts[paragraph.id] ?? paragraph.text
                                  }
                                  saving={false}
                                  onBeginEdit={() => undefined}
                                  onInput={() => undefined}
                                  onSave={() => undefined}
                                  onCancel={() => undefined}
                                />
                              )}
                            </For>
                          </td>
                        )}
                      </For>
                    </tr>
                  )}
                </For>
              </tbody>
            </table>
          </div>
        )
      })()}
    </Match>
  </Switch>
)

export default function DocxArtifactViewer(props: Props) {
  const graph = useActiveGraphState()
  const [loading, setLoading] = createSignal(true)
  const [loadingProgress, setLoadingProgress] = createSignal<number>()
  const [error, setError] = createSignal("")
  const [previewError, setPreviewError] = createSignal("")
  const [model, setModel] = createSignal<DocxDocument>()
  const [savedBytes, setSavedBytes] = createSignal<Uint8Array>()
  const [drafts, setDrafts] = createSignal<Record<string, string>>({})
  const [baseline, setBaseline] = createSignal<Record<string, string>>({})
  const [history, setHistory] = createSignal<
    Array<{ id: string; before: string; after: string }>
  >([])
  const [historyIndex, setHistoryIndex] = createSignal(0)
  const [editingParagraphId, setEditingParagraphId] = createSignal<string>()
  const [saving, setSaving] = createSignal(false)
  const [conflict, setConflict] = createSignal(false)
  const [reloadArmed, setReloadArmed] = createSignal(false)
  const [revision, setRevision] = createSignal(props.artifact.revision)
  const contentIdentity = () =>
    `${props.artifact.agentId || "main"}/${props.artifact.id}?kg=${graph().kgID}`
  const [loadedIdentity, setLoadedIdentity] = createSignal(contentIdentity())
  const [sourceArtifact, setSourceArtifact] = createSignal(props.artifact)
  const [sourceKG, setSourceKG] = createSignal(graph().kgID)
  let loadGeneration = 0
  let previewGeneration = 0
  const [previewFrameReady, setPreviewFrameReady] = createSignal(0)
  let previewFrame: HTMLIFrameElement | undefined
  let parseController: AbortController | undefined

  const dirty = createMemo(() =>
    Object.keys(drafts()).some((id) => drafts()[id] !== baseline()[id])
  )
  const pages = createMemo(() => {
    const result: DocxBlock[][] = []
    let current: DocxBlock[] = []
    for (const block of model()?.blocks ?? []) {
      if (block.type === "pageBreak") {
        if (current.length > 0) result.push(current)
        current = []
        continue
      }
      current.push(block)
    }
    if (current.length > 0 || result.length === 0) result.push(current)
    return result
  })
  const canSafelyEdit = () =>
    props.canEdit &&
    graph().ready &&
    !!model()?.editable &&
    (savedBytes()?.length ?? 0) <= DOCX_MAX_EDIT_BYTES &&
    (model()?.expandedBytes ?? 0) <= DOCX_MAX_EDIT_EXPANDED_BYTES

  const installDocument = (
    bytes: Uint8Array,
    parsedModel?: DocxDocument,
    preservedHistory?: {
      operations: Array<{ id: string; before: string; after: string }>
      index: number
    }
  ) => {
    const nextModel = parsedModel ?? parseDocx(bytes)
    const nextDrafts = paragraphRecord(nextModel)
    setSavedBytes(bytes)
    setModel(nextModel)
    setDrafts(nextDrafts)
    setBaseline(nextDrafts)
    setEditingParagraphId(undefined)
    setHistory(preservedHistory?.operations ?? [])
    setHistoryIndex(preservedHistory?.index ?? 0)
    setConflict(false)
    setReloadArmed(false)
  }

  const load = async () => {
    const generation = ++loadGeneration
    parseController?.abort()
    parseController = new AbortController()
    let timedOut = false
    const fetchTimeout = window.setTimeout(() => {
      timedOut = true
      parseController?.abort()
    }, DOCX_CONTENT_FETCH_TIMEOUT_MS)
    setLoading(true)
    setError("")
    try {
      const response = await fetchAgentArtifactContent(
        sourceArtifact().agentId || "main",
        sourceArtifact().id,
        {
          kg: sourceKG(),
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
      installDocument(bytes, parsedModel)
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
        setError(getErrorMessage(cause))
      }
    } finally {
      window.clearTimeout(fetchTimeout)
      if (generation === loadGeneration) {
        setLoading(false)
        setLoadingProgress(undefined)
      }
    }
  }

  onMount(() => void load())
  createEffect(() => {
    const nextRevision = props.artifact.revision
    const nextIdentity = contentIdentity()
    if (nextRevision <= revision() && nextIdentity === loadedIdentity()) return
    if (dirty()) {
      setConflict(true)
      setReloadArmed(false)
      return
    }
    setSourceArtifact(props.artifact)
    setSourceKG(graph().kgID)
    setLoadedIdentity(nextIdentity)
    setRevision(nextRevision)
    void load()
  })
  onCleanup(() => {
    loadGeneration += 1
    previewGeneration += 1
    parseController?.abort()
  })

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

  createEffect(() => {
    const bytes = savedBytes()
    model()
    previewFrameReady()
    if (!bytes || canSafelyEdit()) return
    const generation = ++previewGeneration
    queueMicrotask(async () => {
      const frameDocument = previewFrame?.contentDocument
      if (!frameDocument || generation !== previewGeneration) return
      revokePreviewBlobURLs(frameDocument)
      frameDocument.body.replaceChildren()
      frameDocument.head
        .querySelectorAll("style[data-docx-preview]")
        .forEach((style) => style.remove())
      setPreviewError("")
      try {
        const { renderAsync: renderDocxPreview } = await import("docx-preview")
        if (generation !== previewGeneration || !previewFrame?.contentDocument)
          return
        const styleHost = frameDocument.createElement("div")
        styleHost.dataset.docxPreview = "true"
        frameDocument.head.append(styleHost)
        await renderDocxPreview(
          new Blob([bytes.slice()], { type: DOCX_CONTENT_TYPE }),
          frameDocument.body,
          styleHost,
          DOCX_PREVIEW_OPTIONS
        )
        if (generation !== previewGeneration || !previewFrame?.contentDocument)
          return
        normalizeDocxPreviewListMarkerStyles(styleHost)
        sanitizePreview(frameDocument.body)
        previewFrame.style.height = `${Math.max(320, frameDocument.documentElement.scrollHeight)}px`
      } catch (cause) {
        if (generation !== previewGeneration) return
        setPreviewError(getErrorMessage(cause))
      }
    })
  })

  onCleanup(() => {
    const frameDocument = previewFrame?.contentDocument
    if (frameDocument) revokePreviewBlobURLs(frameDocument)
  })

  createEffect(() => {
    const currentModel = model()
    if (!currentModel) return
    const dispose = registerDocxSession(sourceArtifact().id, {
      revision: revision(),
      plainText: currentModel.plainText,
      paragraphs: Object.entries(drafts()).map(([id, text]) => ({ id, text })),
    })
    onCleanup(dispose)
  })

  const updateParagraphDraft = (id: string, value: string) => {
    setDrafts((current) => ({ ...current, [id]: value }))
  }
  const beginParagraphEdit = (id: string) => {
    const activeId = editingParagraphId()
    if (activeId && activeId !== id) {
      setDrafts((current) => ({
        ...current,
        [activeId]: baseline()[activeId] ?? "",
      }))
    }
    setEditingParagraphId(id)
  }
  const cancelParagraphEdit = (id: string) => {
    setDrafts((current) => ({
      ...current,
      [id]: baseline()[id] ?? "",
    }))
    if (editingParagraphId() === id) setEditingParagraphId(undefined)
    setConflict(false)
  }
  const persistParagraph = async (
    id: string,
    text: string,
    preservedHistory: {
      operations: Array<{ id: string; before: string; after: string }>
      index: number
    }
  ) => {
    const bytes = savedBytes()
    if (!bytes || saving()) return false
    const edits: DocxParagraphEdit[] = [{ paragraphId: id, text }]
    setSaving(true)
    try {
      const updatedBytes = editDocxParagraphs(bytes, edits)
      const updated = await updateAgentArtifactBinary({
        agentId: sourceArtifact().agentId || "main",
        artifactId: sourceArtifact().id,
        contentBase64: uint8ToBase64(updatedBytes),
        baseRevision: revision(),
        title: sourceArtifact().title,
        kg: sourceKG(),
      })
      installDocument(updatedBytes, undefined, preservedHistory)
      setRevision(updated.revision)
      setSourceArtifact((artifact) => ({
        ...artifact,
        revision: updated.revision,
      }))
      setEditingParagraphId(undefined)
      toast.success("Word document saved")
      return true
    } catch (cause) {
      if (hasErrorStatus(cause, 409)) {
        setConflict(true)
      } else {
        toast.error(getErrorMessage(cause))
      }
      return false
    } finally {
      setSaving(false)
    }
  }
  const saveParagraph = async (id: string) => {
    const before = baseline()[id] ?? ""
    const after = drafts()[id] ?? ""
    if (before === after) {
      setEditingParagraphId(undefined)
      return
    }
    const applied = history().slice(0, historyIndex())
    const operations = [...applied, { id, before, after }].slice(-100)
    await persistParagraph(id, after, {
      operations,
      index: operations.length,
    })
  }
  const undo = async () => {
    const nextIndex = historyIndex() - 1
    const operation = history()[nextIndex]
    if (!operation || saving()) return
    await persistParagraph(operation.id, operation.before, {
      operations: history(),
      index: nextIndex,
    })
  }
  const redo = async () => {
    const operation = history()[historyIndex()]
    if (!operation || saving()) return
    await persistParagraph(operation.id, operation.after, {
      operations: history(),
      index: historyIndex() + 1,
    })
  }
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
    <>
      <Button
        variant="ghost"
        size="icon"
        class="h-8 w-8"
        disabled={historyIndex() === 0 || saving()}
        aria-label="Undo Word edit"
        onClick={() => void undo()}
      >
        <Undo2 class="h-4 w-4" />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        class="h-8 w-8"
        disabled={historyIndex() >= history().length || saving()}
        aria-label="Redo Word edit"
        onClick={() => void redo()}
      >
        <Redo2 class="h-4 w-4" />
      </Button>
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
    </>
  )

  return (
    <div
      class="flex h-full min-h-0 flex-col bg-muted/20"
      onKeyDown={(event) => {
        if (!(event.metaKey || event.ctrlKey)) return
        const key = event.key.toLowerCase()
        if (key === "s") {
          const id = editingParagraphId()
          if (id) {
            event.preventDefault()
            void saveParagraph(id)
          }
        } else if (key === "z" && !event.shiftKey) {
          event.preventDefault()
          void undo()
        } else if ((key === "z" && event.shiftKey) || key === "y") {
          event.preventDefault()
          void redo()
        }
      }}
    >
      <Switch>
        <Match when={loading()}>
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
        <Match when={error()}>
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
          {(document) => (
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
              <Show when={conflict()}>
                <div class="flex flex-wrap items-center gap-2 border-b border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-foreground">
                  <span class="min-w-0 flex-1">
                    A newer version was saved elsewhere. Your edits remain here.
                  </span>
                  <Button
                    variant="outline"
                    class="min-h-11"
                    onClick={() => {
                      if (!reloadArmed()) {
                        setReloadArmed(true)
                        return
                      }
                      setSourceArtifact(props.artifact)
                      setSourceKG(graph().kgID)
                      setLoadedIdentity(contentIdentity())
                      void load()
                    }}
                  >
                    {reloadArmed()
                      ? "Confirm reload and discard edits"
                      : "Reload newer version"}
                  </Button>
                </div>
              </Show>
              <Show
                when={
                  document().editLimitation ||
                  document().warnings.length > 0 ||
                  (savedBytes()?.length ?? 0) > DOCX_MAX_EDIT_BYTES
                }
              >
                <div
                  id={`docx-edit-limitations-${props.artifact.id}`}
                  class="border-b border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground"
                >
                  {document().editLimitation ||
                    ((savedBytes()?.length ?? 0) > DOCX_MAX_EDIT_BYTES
                      ? "This large Word file is view/download/agent-edit only in the browser to keep chat responsive."
                      : document().warnings.join(" "))}
                </div>
              </Show>
              <Show
                when={canSafelyEdit()}
                fallback={
                  <div class="min-h-0 flex-1 overflow-auto overscroll-contain bg-muted/20 p-2 sm:p-5">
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
                      sandbox="allow-same-origin"
                      srcdoc={DOCX_PREVIEW_SRCDOC}
                      class="mx-auto min-h-full w-full max-w-[60rem] border-0 bg-transparent"
                      title="Local Word document preview"
                      role="document"
                      onLoad={() => setPreviewFrameReady((value) => value + 1)}
                    />
                  </div>
                }
              >
                <div class="min-h-0 flex-1 overflow-auto overscroll-contain bg-muted/20 p-2 sm:p-5">
                  <div class="mx-auto flex w-full max-w-[52rem] flex-col gap-3 sm:gap-5">
                    <For each={pages()}>
                      {(page, pageIndex) => (
                        <article
                          class="min-h-[min(68rem,calc(100dvh-10rem))] w-full bg-background px-5 py-6 text-foreground shadow-sm sm:px-12 sm:py-10"
                          aria-label={`Word document page ${pageIndex() + 1}`}
                        >
                          <Show when={document().headers.length > 0}>
                            <header class="mb-8 border-b border-border pb-3 text-xs text-muted-foreground">
                              <For each={document().headers}>
                                {(paragraph) => (
                                  <ViewerParagraph
                                    paragraph={paragraph}
                                    editable={false}
                                    editing={false}
                                    value={paragraph.text}
                                    saving={false}
                                    onBeginEdit={() => undefined}
                                    onInput={() => undefined}
                                    onSave={() => undefined}
                                    onCancel={() => undefined}
                                  />
                                )}
                              </For>
                            </header>
                          </Show>
                          <For each={page}>
                            {(block) => (
                              <DocxBlockView
                                block={block}
                                canEdit={canSafelyEdit()}
                                editingParagraphId={editingParagraphId()}
                                saving={saving()}
                                drafts={drafts()}
                                limitationsId={`docx-edit-limitations-${props.artifact.id}`}
                                onBeginEdit={beginParagraphEdit}
                                onInput={updateParagraphDraft}
                                onSave={(id) => void saveParagraph(id)}
                                onCancel={cancelParagraphEdit}
                              />
                            )}
                          </For>
                          <Show when={document().footers.length > 0}>
                            <footer class="mt-8 border-t border-border pt-3 text-xs text-muted-foreground">
                              <For each={document().footers}>
                                {(paragraph) => (
                                  <ViewerParagraph
                                    paragraph={paragraph}
                                    editable={false}
                                    editing={false}
                                    value={paragraph.text}
                                    saving={false}
                                    onBeginEdit={() => undefined}
                                    onInput={() => undefined}
                                    onSave={() => undefined}
                                    onCancel={() => undefined}
                                  />
                                )}
                              </For>
                            </footer>
                          </Show>
                        </article>
                      )}
                    </For>
                  </div>
                </div>
              </Show>
            </>
          )}
        </Match>
      </Switch>
    </div>
  )
}
