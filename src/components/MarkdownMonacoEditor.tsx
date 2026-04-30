import type * as Monaco from "monaco-editor"
import "monaco-editor/min/vs/editor/editor.main.css"
import { AlertCircle, Loader2 } from "lucide-solid"
import {
  type Component,
  createEffect,
  createSignal,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"

type MonacoModule = typeof Monaco

interface MarkdownMonacoEditorProps {
  value: string
  onChange: (value: string) => void
  onSave?: () => void | Promise<void>
  readOnly?: boolean
}

const configureMonacoEnvironment = () => {
  if (typeof self === "undefined") return
  const monacoEnvironment = self as unknown as {
    MonacoEnvironment?: {
      getWorker: () => Worker
    }
  }
  monacoEnvironment.MonacoEnvironment = {
    getWorker: () =>
      new Worker(
        new URL(
          "monaco-editor/esm/vs/editor/editor.worker.js",
          import.meta.url
        ),
        { type: "module", name: "monaco-editor-worker" }
      ),
  }
}

const loadMonaco = async (): Promise<MonacoModule> => {
  configureMonacoEnvironment()
  const [monaco] = await Promise.all([
    import("monaco-editor/esm/vs/editor/editor.api.js"),
    import("monaco-editor/esm/vs/basic-languages/markdown/markdown.contribution.js"),
  ])
  return monaco
}

const defineDittoTheme = (monaco: MonacoModule) => {
  monaco.editor.defineTheme("ditto-artifact-dark", {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "strong", fontStyle: "bold" },
      { token: "emphasis", fontStyle: "italic" },
      { token: "keyword", foreground: "7dd3fc" },
      { token: "string", foreground: "a7f3d0" },
      { token: "variable", foreground: "bfdbfe" },
      { token: "comment", foreground: "7c8596" },
    ],
    colors: {
      "editor.background": "#0f1115",
      "editor.foreground": "#e7e9ee",
      "editor.lineHighlightBackground": "#1a2130",
      "editorLineNumber.foreground": "#626b7c",
      "editorLineNumber.activeForeground": "#93c5fd",
      "editorCursor.foreground": "#60a5fa",
      "editor.selectionBackground": "#2563eb55",
      "editor.inactiveSelectionBackground": "#33415566",
      "editorIndentGuide.background1": "#293141",
      "editorIndentGuide.activeBackground1": "#3b82f6",
      "editorWidget.background": "#12151c",
      "editorWidget.border": "#2f3645",
    },
  })
}

const MarkdownMonacoEditor: Component<MarkdownMonacoEditorProps> = (props) => {
  let container: HTMLDivElement | null = null
  let editor: Monaco.editor.IStandaloneCodeEditor | null = null
  let model: Monaco.editor.ITextModel | null = null
  let applyingExternalValue = false
  const disposables: Array<{ dispose: () => void }> = []
  const [ready, setReady] = createSignal(false)
  const [loadError, setLoadError] = createSignal<string | null>(null)

  onMount(async () => {
    if (!container) return
    try {
      const monaco = await loadMonaco()
      defineDittoTheme(monaco)
      model = monaco.editor.createModel(props.value, "markdown")
      editor = monaco.editor.create(container, {
        model,
        ariaLabel: "Markdown artifact content",
        automaticLayout: true,
        fontFamily:
          "'SFMono-Regular', 'Cascadia Code', 'Roboto Mono', Menlo, Consolas, monospace",
        fontLigatures: false,
        fontSize: 13,
        lineHeight: 22,
        lineNumbers: "on",
        minimap: { enabled: false },
        padding: { top: 16, bottom: 16 },
        readOnly: props.readOnly ?? false,
        renderLineHighlight: "line",
        scrollBeyondLastLine: false,
        smoothScrolling: true,
        tabSize: 2,
        theme: "ditto-artifact-dark",
        wordWrap: "on",
        wrappingIndent: "same",
      })
      disposables.push(
        model.onDidChangeContent(() => {
          if (applyingExternalValue || !model) return
          props.onChange(model.getValue())
        })
      )
      disposables.push(
        editor.addAction({
          id: "save-artifact",
          label: "Save artifact",
          keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS],
          run: () => {
            void props.onSave?.()
          },
        })
      )
      setReady(true)
    } catch (error) {
      console.error("Failed to load Monaco editor:", error)
      setLoadError(
        error instanceof Error ? error.message : "Monaco editor failed to load"
      )
    }
  })

  createEffect(() => {
    if (!ready() || !editor) return
    editor.updateOptions({
      readOnly: props.readOnly ?? false,
      domReadOnly: props.readOnly ?? false,
    })
  })

  createEffect(() => {
    if (!ready() || !model) return
    const nextValue = props.value
    if (model.getValue() === nextValue) return
    applyingExternalValue = true
    model.setValue(nextValue)
    applyingExternalValue = false
  })

  onCleanup(() => {
    disposables.forEach((disposable) => disposable.dispose())
    editor?.dispose()
    model?.dispose()
  })

  return (
    <div class="relative h-full min-h-[460px] overflow-hidden bg-[#0f1115]">
      <Show
        when={!loadError()}
        fallback={
          <div class="h-full min-h-[460px] bg-background">
            <div class="flex items-center gap-2 border-b border-border bg-destructive/10 px-3 py-2 text-xs text-destructive">
              <AlertCircle class="h-4 w-4" />
              Monaco failed to load. Falling back to plain text editing.
            </div>
            <Textarea
              value={props.value}
              onInput={(event) => props.onChange(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (
                  event.key.toLowerCase() === "s" &&
                  (event.metaKey || event.ctrlKey)
                ) {
                  event.preventDefault()
                  void props.onSave?.()
                }
              }}
              disabled={props.readOnly}
              spellcheck={false}
              class="h-[calc(100%-37px)] min-h-[420px] resize-none rounded-none border-0 bg-background p-4 font-mono text-sm leading-6 focus-visible:ring-0"
              aria-label="Markdown artifact content"
            />
          </div>
        }
      >
        <div
          ref={(element) => {
            container = element
          }}
          class={cn("h-full min-h-[460px]", !ready() && "opacity-0")}
        />
        <Show when={!ready()}>
          <div class="absolute inset-0 flex items-center justify-center gap-2 bg-[#0f1115] text-sm text-muted-foreground">
            <Loader2 class="h-4 w-4 animate-spin" />
            Loading Monaco editor
          </div>
        </Show>
      </Show>
    </div>
  )
}

export default MarkdownMonacoEditor
