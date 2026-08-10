import {
  AlertCircle,
  Download,
  Loader2,
  Redo2,
  RefreshCw,
  Save,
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
import { Dynamic } from "solid-js/web"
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
import { msg, T, useT, Var } from "@/i18n"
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
  editing: boolean
  value: string
  onInput: (value: string) => void
}) => {
  const t = useT()
  const tag = () =>
    props.paragraph.headingLevel
      ? (`h${Math.min(6, props.paragraph.headingLevel)}` as const)
      : "p"
  return (
    <div
      class={cn(
        "relative",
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
      <Dynamic
        component={tag()}
        data-docx-paragraph={props.paragraph.id}
        contentEditable={props.editing}
        suppressContentEditableWarning
        onInput={(event: InputEvent & { currentTarget: HTMLElement }) =>
          props.onInput(event.currentTarget.textContent ?? "")
        }
        class={cn(
          "min-h-6 flex-1 whitespace-pre-wrap break-words text-foreground outline-none",
          props.paragraph.headingLevel === 1 && "mb-3 mt-2 text-2xl font-bold",
          props.paragraph.headingLevel === 2 &&
            "mb-2 mt-2 text-xl font-semibold",
          props.paragraph.headingLevel === 3 &&
            "mb-2 mt-2 text-lg font-semibold",
          !props.paragraph.headingLevel && "my-1.5 text-sm leading-6",
          props.editing &&
            "rounded px-1 -mx-1 hover:bg-muted/40 focus:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring"
        )}
        role={props.editing ? "textbox" : undefined}
        aria-label={
          props.editing ? t(msg("Editable Word paragraph")) : undefined
        }
      >
        <Show
          when={!props.editing}
          fallback={props.value || <br aria-hidden="true" />}
        >
          <For each={props.paragraph.runs}>{renderRun}</For>
          <Show when={props.paragraph.runs.length === 0}>
            {props.paragraph.text}
          </Show>
        </Show>
      </Dynamic>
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
  editing: boolean
  drafts: Record<string, string>
  limitationsId: string
  onInput: (id: string, value: string) => void
}) => {
  const t = useT()
  return (
    <Switch>
      <Match when={props.block.type === "pageBreak"}>
        <div
          class="my-6 border-t border-dashed border-border"
          aria-label={t(msg("Page break"))}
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
              editing={props.editing && paragraph.editable}
              value={props.drafts[paragraph.id] ?? paragraph.text}
              onInput={(value) => props.onInput(paragraph.id, value)}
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
              aria-label={t(msg("Document table"))}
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
                                    editing={false}
                                    value={
                                      props.drafts[paragraph.id] ??
                                      paragraph.text
                                    }
                                    onInput={() => undefined}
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
}

export default function DocxArtifactViewer(props: Props) {
  const t = useT()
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
  const [editing, setEditing] = createSignal(false)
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

  const installDocument = (bytes: Uint8Array, parsedModel?: DocxDocument) => {
    const nextModel = parsedModel ?? parseDocx(bytes)
    const nextDrafts = paragraphRecord(nextModel)
    setSavedBytes(bytes)
    setModel(nextModel)
    setDrafts(nextDrafts)
    setBaseline(nextDrafts)
    setHistory([])
    setHistoryIndex(0)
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
          t(
            msg(
              "Your session expired. Sign in again to open this Word document."
            )
          )
        )
      } else if (hasErrorStatus(cause, 403)) {
        setError(
          t(msg("You do not have permission to open this Word document."))
        )
      } else if (hasErrorStatus(cause, 409)) {
        setError(
          t(msg("This Word document changed. Reload Files and try again."))
        )
      } else if (hasErrorStatus(cause, 413)) {
        setError(
          t(msg("This Word file is larger than the 25 MB preview limit."))
        )
      } else if (timedOut) {
        setError(t(msg("Opening this Word document timed out. Try again.")))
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
    const isEditing = editing()
    model()
    previewFrameReady()
    if (!bytes || isEditing) return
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

  const updateParagraph = (id: string, value: string) => {
    const before = drafts()[id] ?? ""
    if (before === value) return
    setDrafts((current) => ({ ...current, [id]: value }))
    const applied = history().slice(0, historyIndex())
    const previous = applied.at(-1)
    const nextHistory =
      previous?.id === id
        ? [...applied.slice(0, -1), { ...previous, after: value }]
        : [...applied, { id, before, after: value }].slice(-100)
    setHistory(nextHistory)
    setHistoryIndex(nextHistory.length)
  }
  const undo = () => {
    const operation = history()[historyIndex() - 1]
    if (!operation) return
    setDrafts((current) => ({ ...current, [operation.id]: operation.before }))
    setHistoryIndex((index) => index - 1)
  }
  const redo = () => {
    const operation = history()[historyIndex()]
    if (!operation) return
    setDrafts((current) => ({ ...current, [operation.id]: operation.after }))
    setHistoryIndex((index) => index + 1)
  }
  const cancel = () => {
    setDrafts({ ...baseline() })
    setHistory([])
    setHistoryIndex(0)
    setConflict(false)
    setEditing(false)
  }
  const save = async () => {
    const bytes = savedBytes()
    if (!bytes || !dirty() || saving()) return
    const edits: DocxParagraphEdit[] = Object.entries(drafts())
      .filter(([id, value]) => baseline()[id] !== value)
      .map(([paragraphId, text]) => ({ paragraphId, text }))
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
      installDocument(updatedBytes)
      setRevision(updated.revision)
      setEditing(false)
      toast.success(t(msg("Word document saved")))
    } catch (cause) {
      if (hasErrorStatus(cause, 409)) {
        setConflict(true)
      } else {
        toast.error(getErrorMessage(cause))
      }
    } finally {
      setSaving(false)
    }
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

  return (
    <div
      class="flex h-full min-h-0 flex-col bg-muted/20"
      onKeyDown={(event) => {
        if (!(event.metaKey || event.ctrlKey)) return
        const key = event.key.toLowerCase()
        if (key === "s") {
          event.preventDefault()
          void save()
        } else if (key === "z" && !event.shiftKey) {
          event.preventDefault()
          undo()
        } else if ((key === "z" && event.shiftKey) || key === "y") {
          event.preventDefault()
          redo()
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
              <T>Opening Word document locally</T>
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
              <p class="text-sm font-medium">
                <T>Word document did not open</T>
              </p>
              <p class="mt-1 max-w-md text-xs text-muted-foreground">
                {error()}
              </p>
            </div>
            <Button
              class="min-h-11"
              variant="outline"
              onClick={() => void load()}
            >
              <RefreshCw /> <T>Retry</T>
            </Button>
          </div>
        </Match>
        <Match when={model()}>
          {(document) => (
            <>
              <div class="flex min-h-12 shrink-0 flex-wrap items-center gap-1 border-b border-border bg-background px-2 py-1.5 sm:px-3">
                <Show
                  when={editing()}
                  fallback={
                    <Button
                      variant="outline"
                      class="min-h-11"
                      disabled={!canSafelyEdit()}
                      aria-describedby={`docx-edit-limitations-${props.artifact.id}`}
                      title={
                        document().editLimitation ||
                        ((savedBytes()?.length ?? 0) > DOCX_MAX_EDIT_BYTES
                          ? t(
                              msg(
                                "Large Word files stay view-only in the browser. Use Edit with Ditto for document-aware changes."
                              )
                            )
                          : undefined)
                      }
                      onClick={() => setEditing(true)}
                    >
                      <T>Edit text</T>
                    </Button>
                  }
                >
                  <Button
                    variant="ghost"
                    size="icon"
                    class="h-11 w-11"
                    disabled={historyIndex() === 0}
                    aria-label={t(msg("Undo Word edit"))}
                    onClick={undo}
                  >
                    <Undo2 />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    class="h-11 w-11"
                    disabled={historyIndex() >= history().length}
                    aria-label={t(msg("Redo Word edit"))}
                    onClick={redo}
                  >
                    <Redo2 />
                  </Button>
                  <span class="mx-1 hidden h-6 w-px bg-border sm:block" />
                  <Button
                    class="min-h-11"
                    disabled={!dirty() || saving()}
                    onClick={() => void save()}
                  >
                    <Show when={saving()} fallback={<Save />}>
                      <Loader2 class="animate-spin" />
                    </Show>
                    <T>Save</T>
                  </Button>
                  <Button
                    variant="ghost"
                    class="min-h-11"
                    disabled={saving()}
                    onClick={cancel}
                  >
                    <X /> <T>Cancel</T>
                  </Button>
                  <span
                    class="text-xs text-muted-foreground"
                    aria-live="polite"
                  >
                    {dirty() ? <T>Unsaved changes</T> : <T>Saved</T>}
                  </span>
                </Show>
                <Button
                  variant="ghost"
                  size="icon"
                  class="ml-auto h-11 w-11"
                  aria-label={t(msg("Download Word document"))}
                  onClick={download}
                >
                  <Download />
                </Button>
              </div>
              <Show when={conflict()}>
                <div class="flex flex-wrap items-center gap-2 border-b border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-foreground">
                  <span class="min-w-0 flex-1">
                    <T>
                      A newer version was saved elsewhere. Your edits remain
                      here.
                    </T>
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
                    {reloadArmed() ? (
                      <T>Confirm reload and discard edits</T>
                    ) : (
                      <T>Reload newer version</T>
                    )}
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
                      ? t(
                          msg(
                            "This large Word file is view/download/agent-edit only in the browser to keep chat responsive."
                          )
                        )
                      : document().warnings.join(" "))}
                </div>
              </Show>
              <Show
                when={editing()}
                fallback={
                  <div class="min-h-0 flex-1 overflow-auto overscroll-contain bg-muted/20 p-2 sm:p-5">
                    <Show when={previewError()}>
                      <div class="mx-auto mb-3 flex max-w-[52rem] items-center gap-2 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
                        <AlertCircle class="h-4 w-4" />
                        <T>
                          The paged preview could not render:{" "}
                          <Var>{previewError()}</Var>
                        </T>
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
                      title={t(msg("Local Word document preview"))}
                      role="document"
                      onLoad={() => setPreviewFrameReady((value) => value + 1)}
                    />
                  </div>
                }
              >
                <div class="min-h-0 flex-1 overflow-auto overscroll-contain p-2 sm:p-5">
                  <div class="mx-auto flex w-full max-w-[52rem] flex-col gap-3 sm:gap-5">
                    <For each={pages()}>
                      {(page, pageIndex) => (
                        <article
                          class="min-h-[min(68rem,calc(100dvh-10rem))] w-full bg-background px-5 py-6 text-foreground shadow-sm sm:px-12 sm:py-10"
                          aria-label={t(msg("Word document page {{page}}"), {
                            page: pageIndex() + 1,
                          })}
                        >
                          <Show when={document().headers.length > 0}>
                            <header class="mb-8 border-b border-border pb-3 text-xs text-muted-foreground">
                              <For each={document().headers}>
                                {(paragraph) => (
                                  <ViewerParagraph
                                    paragraph={paragraph}
                                    editing={false}
                                    value={paragraph.text}
                                    onInput={() => undefined}
                                  />
                                )}
                              </For>
                            </header>
                          </Show>
                          <For each={page}>
                            {(block) => (
                              <DocxBlockView
                                block={block}
                                editing={editing() && canSafelyEdit()}
                                drafts={drafts()}
                                limitationsId={`docx-edit-limitations-${props.artifact.id}`}
                                onInput={updateParagraph}
                              />
                            )}
                          </For>
                          <Show when={document().footers.length > 0}>
                            <footer class="mt-8 border-t border-border pt-3 text-xs text-muted-foreground">
                              <For each={document().footers}>
                                {(paragraph) => (
                                  <ViewerParagraph
                                    paragraph={paragraph}
                                    editing={false}
                                    value={paragraph.text}
                                    onInput={() => undefined}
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
