import type { ChainedCommands, Editor } from "@tiptap/core"
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  ChevronDown,
  Italic,
  Link as LinkIcon,
  List,
  ListOrdered,
  Minus,
  MoreHorizontal,
  Plus,
  Quote,
  Redo2,
  RemoveFormatting,
  Search,
  Strikethrough,
  Table2,
  Underline,
  Undo2,
  X,
} from "lucide-solid"
import {
  createMemo,
  createSignal,
  createUniqueId,
  For,
  type JSX,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import { Dynamic } from "solid-js/web"
import { isSafeLinkHref } from "@/components/MarkdownRenderer"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Popover,
  PopoverContent,
  PopoverPortal,
  PopoverTrigger,
} from "@/components/ui/popover"
import { msg, useT } from "@/i18n"
import { getInteractiveOverlayRoot } from "@/lib/interactive-overlay-root"
import { documentToolbarState, type ToggleState } from "./documentToolbarState"
import { setDocumentEditorLineHeight } from "./documentEditorEngine"
import "./DocumentEditorToolbar.css"

export interface DocumentEditorToolbarProps {
  editor: () => Editor | undefined
  revision: () => number
  zoom: () => number
  onZoom: (value: number) => void
  canEdit: boolean
  onFind?: () => void
  viewSlot?: JSX.Element
}

const paragraphStyles = [
  { level: 0, label: msg("Normal text") },
  { level: 1, label: msg("Heading 1") },
  { level: 2, label: msg("Heading 2") },
  { level: 3, label: msg("Heading 3") },
  { level: 4, label: msg("Heading 4") },
  { level: 5, label: msg("Heading 5") },
  { level: 6, label: msg("Heading 6") },
] as const

const fontFamilies = [
  { value: "Arial", label: "Arial" },
  { value: "Georgia", label: "Georgia" },
  { value: "Courier New", label: "Courier New" },
  { value: "system-ui", label: msg("System") },
] as const

const alignments = [
  { value: "left", label: msg("Align left"), icon: AlignLeft },
  { value: "center", label: msg("Align center"), icon: AlignCenter },
  { value: "right", label: msg("Align right"), icon: AlignRight },
  { value: "justify", label: msg("Justify"), icon: AlignJustify },
] as const

/** A single, scrollable formatting bar. The editor owns selection and history;
 * menus never replace either with a separate DOM range or browser command. */
export default function DocumentEditorToolbar(
  props: DocumentEditorToolbarProps
) {
  const t = useT()
  const fieldId = createUniqueId()
  const [sizeDraft, setSizeDraft] = createSignal<string | null>(null)
  const [linkOpen, setLinkOpen] = createSignal(false)
  const [linkURL, setLinkURL] = createSignal("")
  const [linkText, setLinkText] = createSignal("")
  const [linkError, setLinkError] = createSignal(false)
  const [editingLink, setEditingLink] = createSignal(false)
  const [compact, setCompact] = createSignal(false)
  const [narrow, setNarrow] = createSignal(false)
  const [formatOpen, setFormatOpen] = createSignal(false)
  let formatTrigger: HTMLButtonElement | undefined
  const [linkAnchor, setLinkAnchor] = createSignal<HTMLElement>()
  let toolbar: HTMLDivElement | undefined
  let moreTrigger: HTMLButtonElement | undefined
  let linkTrigger: HTMLButtonElement | undefined
  let linkInput: HTMLInputElement | undefined
  let linkSelection: { from: number; to: number } | undefined
  let originalLinkText = ""
  let linkApplied = false
  let commandCount = 0

  onMount(() => {
    if (!toolbar) return
    const measure = () => {
      const width = toolbar?.clientWidth ?? 0
      setCompact(width < 1000)
      setNarrow(width < 900)
      if (width >= 900) setFormatOpen(false)
    }
    measure()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measure)
    observer.observe(toolbar)
    onCleanup(() => observer.disconnect())
  })

  onMount(() => {
    const handleLinkShortcut = (event: KeyboardEvent) => {
      const instance = props.editor()
      if (
        !props.canEdit ||
        !instance?.isEditable ||
        event.isComposing ||
        !(event.metaKey || event.ctrlKey) ||
        event.key.toLowerCase() !== "k" ||
        !(event.target instanceof Node) ||
        !instance.view.dom.contains(event.target)
      )
        return
      event.preventDefault()
      openLink(
        true,
        narrow() ? formatTrigger : compact() ? moreTrigger : linkTrigger
      )
    }
    document.addEventListener("keydown", handleLinkShortcut)
    onCleanup(() => document.removeEventListener("keydown", handleLinkShortcut))
  })

  // Tiptap state is not a Solid store. Every read subscribes to transactions
  // and selection changes through the revision supplied by the workspace.
  const editor = () => {
    props.revision()
    return props.editor()
  }
  const disabled = () => !props.canEdit || !editor()?.isEditable
  const active = (name: string, attrs?: Record<string, unknown>) =>
    editor()?.isActive(name, attrs) ?? false
  const can = (query: (instance: Editor) => boolean) => {
    const instance = editor()
    return !disabled() && !!instance && query(instance)
  }
  const run = (command: (chain: ChainedCommands) => ChainedCommands) => {
    const instance = props.editor()
    if (!props.canEdit || !instance?.isEditable) return
    commandCount += 1
    command(instance.chain().focus(undefined, { scrollIntoView: false })).run()
    if (narrow()) setFormatOpen(false)
  }
  const formatting = createMemo(() => {
    const instance = editor()
    return instance ? documentToolbarState(instance) : undefined
  })
  const paragraphLevel = () => formatting()?.paragraph ?? 0
  const fontFamily = () => formatting()?.font ?? "Arial"
  const fontSize = () => formatting()?.size ?? 12
  const pressed = (
    name:
      | "bold"
      | "italic"
      | "underline"
      | "strike"
      | "bulletList"
      | "orderedList"
      | "blockquote"
  ) => formatting()?.[name] ?? false
  const applySize = (value: string | number) => {
    const points = typeof value === "number" ? value : Number(value)
    setSizeDraft(null)
    if (!Number.isFinite(points) || points < 6 || points > 72) return
    if (points === fontSize()) return
    const px = Math.round((points / 0.75) * 1000) / 1000
    run((chain) => chain.setFontSize(`${px}px`))
  }
  const stepSize = (step: number) =>
    applySize(
      Math.min(
        72,
        Math.max(
          6,
          (Number(sizeDraft()) ||
            (fontSize() === "mixed" ? 12 : Number(fontSize()))) + step
        )
      )
    )
  const alignment = () =>
    alignments.find((item) => item.value === formatting()?.alignment)

  function Tool(tool: {
    label: string
    icon: typeof Bold
    onClick: () => void
    disabled?: boolean
    pressed?: ToggleState
  }) {
    return (
      <button
        type="button"
        class="v2-doc-tool"
        aria-label={tool.label}
        title={tool.label}
        aria-pressed={tool.pressed}
        disabled={disabled() || tool.disabled}
        onClick={tool.onClick}
      >
        <Dynamic component={tool.icon} size={18} aria-hidden="true" />
      </button>
    )
  }

  function Menu(menu: {
    label: string
    class?: string
    trigger: JSX.Element
    children: JSX.Element
    readOnly?: boolean
    triggerRef?: (element: HTMLButtonElement) => void
  }) {
    let commandAtOpen = commandCount
    return (
      <DropdownMenu
        modal={false}
        onOpenChange={(open) => {
          if (open) commandAtOpen = commandCount
        }}
      >
        <DropdownMenuTrigger
          ref={menu.triggerRef}
          class={`v2-doc-menu-trigger ${menu.class ?? ""}`}
          aria-label={menu.label}
          title={menu.label}
          disabled={!menu.readOnly && disabled()}
        >
          {menu.trigger}
          <ChevronDown size={12} aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          class="v2-doc-menu"
          data-compact={compact() && !narrow()}
          data-narrow={narrow()}
          onCloseAutoFocus={(event) => {
            // Mutations return to the document selection. Escape/cancel still
            // returns focus to the menu trigger for keyboard users.
            if (commandAtOpen !== commandCount) event.preventDefault()
          }}
        >
          {menu.children}
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }

  const openLink = (open: boolean, anchor?: HTMLElement) => {
    if (!open) {
      setLinkOpen(false)
      return
    }
    const instance = props.editor()
    if (!instance || disabled()) return
    setLinkAnchor(anchor ?? linkTrigger)
    const existing = instance.isActive("link")
    if (existing) instance.commands.extendMarkRange("link")
    const { from, to } = instance.state.selection
    linkSelection = { from, to }
    originalLinkText = instance.state.doc.textBetween(from, to, " ")
    setLinkText(originalLinkText)
    setLinkURL(String(instance.getAttributes("link").href || ""))
    setEditingLink(existing)
    setLinkError(false)
    linkApplied = false
    setLinkOpen(true)
    if (narrow()) setFormatOpen(true)
  }
  const applyLink = () => {
    const instance = props.editor()
    const href = linkURL().trim()
    if (!href || !isSafeLinkHref(href)) {
      setLinkError(true)
      linkInput?.focus({ preventScroll: true })
      return
    }
    if (!instance || !linkSelection || disabled()) return
    const text = linkText().trim() || href
    const selection = linkSelection
    linkApplied = true
    setLinkOpen(false)
    run((chain) => {
      const selected = chain.setTextSelection(selection)
      if (text === originalLinkText && selection.from !== selection.to)
        return selected.setLink({ href })
      const marks = (
        instance.state.storedMarks ?? instance.state.selection.$from.marks()
      )
        .filter((mark) => mark.type.name !== "link")
        .map((mark) => mark.toJSON())
      return selected.insertContent({
        type: "text",
        text,
        marks: [...marks, { type: "link", attrs: { href } }],
      })
    })
  }

  let formatPanel: HTMLDivElement | undefined
  let formatCommandAtOpen = 0
  const FormattingControls = () => (
    <>
      <div class="v2-doc-group">
        <Menu
          label={t(msg("Document zoom"))}
          class="v2-doc-zoom"
          readOnly
          trigger={<span>{props.zoom()}%</span>}
        >
          <DropdownMenuRadioGroup value={String(props.zoom())}>
            <For each={[75, 100, 125, 150]}>
              {(zoom) => (
                <DropdownMenuRadioItem
                  value={String(zoom)}
                  onSelect={() => props.onZoom(zoom)}
                >
                  <span>{zoom}%</span>
                </DropdownMenuRadioItem>
              )}
            </For>
          </DropdownMenuRadioGroup>
        </Menu>
      </div>
      <div class="v2-doc-group">
        <Menu
          label={t(msg("Paragraph style"))}
          class="v2-doc-paragraph"
          trigger={
            <span>
              {t(
                paragraphLevel() === "mixed"
                  ? msg("Mixed")
                  : (paragraphStyles.find(
                      (style) => style.level === paragraphLevel()
                    )?.label ?? msg("Normal text"))
              )}
            </span>
          }
        >
          <DropdownMenuRadioGroup value={String(paragraphLevel())}>
            <For each={paragraphStyles}>
              {(style) => (
                <DropdownMenuRadioItem
                  value={String(style.level)}
                  class={`v2-doc-style-option v2-doc-style-${style.level}`}
                  onSelect={() =>
                    run((chain) =>
                      style.level === 0
                        ? chain.setParagraph()
                        : chain.setHeading({ level: style.level })
                    )
                  }
                >
                  <span>{t(style.label)}</span>
                </DropdownMenuRadioItem>
              )}
            </For>
          </DropdownMenuRadioGroup>
        </Menu>
      </div>
      <div class="v2-doc-group v2-doc-typeface">
        <Menu
          label={t(msg("Font family"))}
          class="v2-doc-font"
          trigger={
            <span>
              {fontFamilies.find((font) => font.value === fontFamily())
                ?.label ??
                (fontFamily() === "mixed" ? t(msg("Mixed")) : fontFamily())}
            </span>
          }
        >
          <DropdownMenuRadioGroup value={fontFamily()}>
            <For each={fontFamilies}>
              {(font) => (
                <DropdownMenuRadioItem
                  value={font.value}
                  style={{ "font-family": font.value }}
                  onSelect={() =>
                    run((chain) => chain.setFontFamily(font.value))
                  }
                >
                  <span>
                    {font.label === "System" ? t(msg("System")) : font.label}
                  </span>
                </DropdownMenuRadioItem>
              )}
            </For>
          </DropdownMenuRadioGroup>
        </Menu>
        <div class="v2-doc-size" role="group" aria-label={t(msg("Font size"))}>
          <Tool
            label={t(msg("Decrease font size"))}
            icon={Minus}
            disabled={Number(fontSize()) <= 6}
            onClick={() => stepSize(-1)}
          />
          <input
            type="text"
            inputmode="decimal"
            aria-label={t(msg("Font size in points"))}
            title={t(msg("Font size in points"))}
            value={
              sizeDraft() ?? (fontSize() === "mixed" ? "" : String(fontSize()))
            }
            placeholder={fontSize() === "mixed" ? t(msg("Mixed")) : undefined}
            disabled={disabled()}
            onFocus={(event) => {
              setSizeDraft(event.currentTarget.value)
              event.currentTarget.select()
            }}
            onInput={(event) => setSizeDraft(event.currentTarget.value)}
            onBlur={() => {
              if (sizeDraft() !== null) applySize(sizeDraft()!)
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault()
                applySize(event.currentTarget.value)
              } else if (event.key === "Escape") {
                event.preventDefault()
                setSizeDraft(null)
                props
                  .editor()
                  ?.commands.focus(undefined, { scrollIntoView: false })
              } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                event.preventDefault()
                stepSize(event.key === "ArrowUp" ? 1 : -1)
              }
            }}
          />
          <Tool
            label={t(msg("Increase font size"))}
            icon={Plus}
            disabled={Number(fontSize()) >= 72}
            onClick={() => stepSize(1)}
          />
        </div>
      </div>
      <div class="v2-doc-group v2-doc-emphasis">
        <Tool
          label={t(msg("Bold"))}
          icon={Bold}
          pressed={pressed("bold")}
          onClick={() => run((chain) => chain.toggleBold())}
        />
        <Tool
          label={t(msg("Italic"))}
          icon={Italic}
          pressed={pressed("italic")}
          onClick={() => run((chain) => chain.toggleItalic())}
        />
        <Tool
          label={t(msg("Underline"))}
          icon={Underline}
          pressed={pressed("underline")}
          onClick={() => run((chain) => chain.toggleUnderline())}
        />
      </div>
      <div class="v2-doc-group v2-doc-link v2-doc-secondary">
        <Popover
          modal={false}
          open={linkOpen()}
          onOpenChange={openLink}
          anchorRef={linkAnchor}
        >
          <PopoverTrigger
            ref={(element: HTMLButtonElement) => {
              linkTrigger = element
            }}
            class="v2-doc-tool"
            aria-label={t(msg("Insert or edit link"))}
            title={t(msg("Insert or edit link"))}
            disabled={disabled()}
          >
            <LinkIcon size={18} aria-hidden="true" />
          </PopoverTrigger>
          <PopoverPortal mount={getInteractiveOverlayRoot()}>
            <PopoverContent
              class="v2-doc-link-popover"
              aria-label={t(msg("Insert or edit link"))}
              onOpenAutoFocus={(event) => {
                event.preventDefault()
                linkInput?.focus({ preventScroll: true })
              }}
              onCloseAutoFocus={(event) => {
                if (linkApplied) event.preventDefault()
                else if (
                  linkAnchor() === moreTrigger ||
                  linkAnchor() === formatTrigger
                ) {
                  event.preventDefault()
                  linkAnchor()?.focus({ preventScroll: true })
                }
              }}
            >
              <form
                class="v2-doc-link-form"
                onSubmit={(event) => {
                  event.preventDefault()
                  applyLink()
                }}
              >
                <label class="v2-doc-link-field" for={`${fieldId}-text`}>
                  <span>{t(msg("Text"))}</span>
                  <input
                    id={`${fieldId}-text`}
                    value={linkText()}
                    onInput={(event) => setLinkText(event.currentTarget.value)}
                  />
                </label>
                <label class="v2-doc-link-field" for={`${fieldId}-url`}>
                  <span>{t(msg("Link"))}</span>
                  <input
                    ref={(element) => {
                      linkInput = element
                    }}
                    id={`${fieldId}-url`}
                    type="text"
                    inputmode="url"
                    autocomplete="off"
                    placeholder="https://"
                    value={linkURL()}
                    aria-invalid={linkError()}
                    aria-describedby={
                      linkError() ? `${fieldId}-error` : undefined
                    }
                    onInput={(event) => {
                      setLinkURL(event.currentTarget.value)
                      setLinkError(false)
                    }}
                  />
                </label>
                <Show when={linkError()}>
                  <p
                    class="v2-doc-link-error"
                    id={`${fieldId}-error`}
                    role="alert"
                  >
                    {t(msg("Enter a valid link."))}
                  </p>
                </Show>
                <div class="v2-doc-link-actions">
                  <Show when={editingLink()}>
                    <button
                      type="button"
                      class="v2-doc-link-remove"
                      onClick={() => {
                        if (!linkSelection) return
                        const selection = linkSelection
                        linkApplied = true
                        setLinkOpen(false)
                        run((chain) =>
                          chain.setTextSelection(selection).unsetLink()
                        )
                      }}
                    >
                      {t(msg("Remove link"))}
                    </button>
                  </Show>
                  <button type="button" onClick={() => setLinkOpen(false)}>
                    {t(msg("Cancel"))}
                  </button>
                  <button type="submit" class="v2-doc-link-apply">
                    {t(msg("Apply"))}
                  </button>
                </div>
              </form>
            </PopoverContent>
          </PopoverPortal>
        </Popover>
      </div>
      <div class="v2-doc-group v2-doc-lists v2-doc-secondary">
        <Menu
          label={
            formatting()?.alignment === "mixed"
              ? t(msg("Text alignment: mixed"))
              : t(msg("Text alignment"))
          }
          class="v2-doc-alignment"
          trigger={
            <Show when={alignment()} fallback={<span>{t(msg("Mixed"))}</span>}>
              <Dynamic
                component={alignment()?.icon ?? AlignLeft}
                size={18}
                aria-hidden="true"
              />
            </Show>
          }
        >
          <DropdownMenuRadioGroup value={formatting()?.alignment ?? "left"}>
            <For each={alignments}>
              {(item) => (
                <DropdownMenuRadioItem
                  value={item.value}
                  onSelect={() =>
                    run((chain) => chain.setTextAlign(item.value))
                  }
                >
                  <item.icon size={18} aria-hidden="true" />
                  <span>{t(item.label)}</span>
                </DropdownMenuRadioItem>
              )}
            </For>
          </DropdownMenuRadioGroup>
        </Menu>
        <Tool
          label={t(msg("Numbered list"))}
          icon={ListOrdered}
          pressed={pressed("orderedList")}
          onClick={() => run((chain) => chain.toggleOrderedList())}
        />
        <Tool
          label={t(msg("Bulleted list"))}
          icon={List}
          pressed={pressed("bulletList")}
          onClick={() => run((chain) => chain.toggleBulletList())}
        />
      </div>
      <div class="v2-doc-group v2-doc-spacing">
        <Menu
          label={t(msg("Line spacing"))}
          trigger={<span>{t(msg("Spacing"))}</span>}
        >
          <DropdownMenuRadioGroup value={formatting()?.lineHeight ?? "default"}>
            <For each={["default", "1", "1.15", "1.5", "2"]}>
              {(value) => (
                <DropdownMenuRadioItem
                  value={value}
                  onSelect={() => {
                    const instance = props.editor()
                    if (!instance || disabled()) return
                    commandCount += 1
                    setDocumentEditorLineHeight(
                      instance,
                      value === "default" ? null : value
                    )
                    instance.commands.focus(undefined, {
                      scrollIntoView: false,
                    })
                    if (narrow()) setFormatOpen(false)
                  }}
                >
                  {value === "default" ? t(msg("Default")) : value}
                </DropdownMenuRadioItem>
              )}
            </For>
          </DropdownMenuRadioGroup>
        </Menu>
      </div>
      <div class="v2-doc-group v2-doc-more">
        <Menu
          label={t(msg("More formatting"))}
          class="v2-doc-more-trigger"
          trigger={<MoreHorizontal size={18} aria-hidden="true" />}
          triggerRef={(element) => {
            moreTrigger = element
          }}
        >
          <DropdownMenuItem
            class="v2-doc-overflow-item"
            disabled={!compact() || narrow()}
            onSelect={() => {
              commandCount += 1
              queueMicrotask(() => openLink(true, moreTrigger))
            }}
          >
            <LinkIcon size={18} aria-hidden="true" />
            {t(msg("Insert or edit link"))}
          </DropdownMenuItem>
          <DropdownMenuRadioGroup value={formatting()?.alignment ?? "left"}>
            <For each={alignments}>
              {(item) => (
                <DropdownMenuRadioItem
                  value={item.value}
                  class="v2-doc-overflow-item"
                  disabled={!compact() || narrow()}
                  onSelect={() =>
                    run((chain) => chain.setTextAlign(item.value))
                  }
                >
                  <item.icon size={18} aria-hidden="true" />
                  <span>{t(item.label)}</span>
                </DropdownMenuRadioItem>
              )}
            </For>
          </DropdownMenuRadioGroup>
          <DropdownMenuCheckboxItem
            checked={pressed("orderedList") === true}
            indeterminate={pressed("orderedList") === "mixed"}
            class="v2-doc-overflow-item"
            disabled={!compact() || narrow()}
            onSelect={() => run((chain) => chain.toggleOrderedList())}
          >
            <ListOrdered size={18} aria-hidden="true" />
            <span>{t(msg("Numbered list"))}</span>
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem
            checked={pressed("bulletList") === true}
            indeterminate={pressed("bulletList") === "mixed"}
            class="v2-doc-overflow-item"
            disabled={!compact() || narrow()}
            onSelect={() => run((chain) => chain.toggleBulletList())}
          >
            <List size={18} aria-hidden="true" />
            <span>{t(msg("Bulleted list"))}</span>
          </DropdownMenuCheckboxItem>
          <DropdownMenuSeparator class="v2-doc-overflow-item" />
          <DropdownMenuCheckboxItem
            checked={pressed("strike") === true}
            indeterminate={pressed("strike") === "mixed"}
            onSelect={() => run((chain) => chain.toggleStrike())}
          >
            <Strikethrough size={18} aria-hidden="true" />
            <span>{t(msg("Strikethrough"))}</span>
          </DropdownMenuCheckboxItem>
          <DropdownMenuItem
            onSelect={() => run((chain) => chain.unsetAllMarks())}
          >
            <RemoveFormatting size={18} aria-hidden="true" />
            {t(msg("Clear formatting"))}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() =>
              run((chain) =>
                chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true })
              )
            }
          >
            <Table2 size={18} aria-hidden="true" />
            {t(msg("Insert table"))}
          </DropdownMenuItem>
          <DropdownMenuCheckboxItem
            checked={pressed("blockquote") === true}
            indeterminate={pressed("blockquote") === "mixed"}
            onSelect={() => run((chain) => chain.toggleBlockquote())}
          >
            <Quote size={18} aria-hidden="true" />
            <span>{t(msg("Quote"))}</span>
          </DropdownMenuCheckboxItem>
          <DropdownMenuItem
            onSelect={() => run((chain) => chain.setHorizontalRule())}
          >
            <Minus size={18} aria-hidden="true" />
            {t(msg("Divider"))}
          </DropdownMenuItem>
          <Show when={active("table")}>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              disabled={!can((instance) => instance.can().addRowAfter())}
              onSelect={() => run((chain) => chain.addRowAfter())}
            >
              {t(msg("Insert row below"))}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!can((instance) => instance.can().addColumnAfter())}
              onSelect={() => run((chain) => chain.addColumnAfter())}
            >
              {t(msg("Insert column right"))}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!can((instance) => instance.can().deleteRow())}
              onSelect={() => run((chain) => chain.deleteRow())}
            >
              {t(msg("Delete row"))}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!can((instance) => instance.can().deleteColumn())}
              onSelect={() => run((chain) => chain.deleteColumn())}
            >
              {t(msg("Delete column"))}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!can((instance) => instance.can().deleteTable())}
              onSelect={() => run((chain) => chain.deleteTable())}
            >
              {t(msg("Delete table"))}
            </DropdownMenuItem>
          </Show>
        </Menu>
      </div>
      <Show when={props.onFind}>
        <button
          type="button"
          class="v2-doc-tool v2-doc-find"
          aria-label={t(msg("Find in document"))}
          title={t(msg("Find in document"))}
          onClick={() => {
            setFormatOpen(false)
            props.onFind?.()
          }}
        >
          <Search size={18} aria-hidden="true" />
          <Show when={narrow()}>
            <span>{t(msg("Find in document"))}</span>
          </Show>
        </button>
      </Show>
      {props.viewSlot}
    </>
  )

  return (
    <div
      ref={(element) => {
        toolbar = element
      }}
      class="v2-doc-toolbar v2-doc-toolbar-adaptive"
      data-narrow={narrow()}
      role="toolbar"
      aria-label={t(msg("Document formatting"))}
      onMouseDown={(event) => {
        if ((event.target as Element).closest("button")) event.preventDefault()
      }}
      onKeyDown={(event) => {
        if (
          (event.target as Element).closest(
            "input,[role=menu],[role=dialog]"
          ) ||
          !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)
        )
          return
        const controls = Array.from(
          event.currentTarget.querySelectorAll<
            HTMLButtonElement | HTMLInputElement
          >("button:not(:disabled), input:not(:disabled)")
        ).filter((control) => control.getClientRects().length > 0)
        const current = controls.indexOf(
          document.activeElement as HTMLButtonElement
        )
        if (current < 0 || controls.length === 0) return
        const index =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? controls.length - 1
              : (current +
                  (event.key === "ArrowRight" ? 1 : -1) +
                  controls.length) %
                controls.length
        event.preventDefault()
        const next = controls[index]
        next.focus({ preventScroll: true })
        const toolbarBounds = event.currentTarget.getBoundingClientRect()
        const controlBounds = next.getBoundingClientRect()
        if (controlBounds.left < toolbarBounds.left)
          event.currentTarget.scrollLeft -=
            toolbarBounds.left - controlBounds.left
        else if (controlBounds.right > toolbarBounds.right)
          event.currentTarget.scrollLeft +=
            controlBounds.right - toolbarBounds.right
      }}
    >
      <div class="v2-doc-group v2-doc-history">
        <Tool
          label={t(msg("Undo"))}
          icon={Undo2}
          disabled={!can((instance) => instance.can().undo())}
          onClick={() => run((chain) => chain.undo())}
        />
        <Tool
          label={t(msg("Redo"))}
          icon={Redo2}
          disabled={!can((instance) => instance.can().redo())}
          onClick={() => run((chain) => chain.redo())}
        />
      </div>
      <Show when={narrow()} fallback={<FormattingControls />}>
        <div class="v2-doc-group v2-doc-phone-style">
          <Menu
            label={t(msg("Paragraph style"))}
            class="v2-doc-paragraph"
            trigger={
              <span>
                {t(
                  paragraphLevel() === "mixed"
                    ? msg("Mixed")
                    : (paragraphStyles.find(
                        (style) => style.level === paragraphLevel()
                      )?.label ?? msg("Normal text"))
                )}
              </span>
            }
          >
            <DropdownMenuRadioGroup value={String(paragraphLevel())}>
              <For each={paragraphStyles}>
                {(style) => (
                  <DropdownMenuRadioItem
                    value={String(style.level)}
                    class={`v2-doc-style-option v2-doc-style-${style.level}`}
                    onSelect={() =>
                      run((chain) =>
                        style.level === 0
                          ? chain.setParagraph()
                          : chain.setHeading({ level: style.level })
                      )
                    }
                  >
                    <span>{t(style.label)}</span>
                  </DropdownMenuRadioItem>
                )}
              </For>
            </DropdownMenuRadioGroup>
          </Menu>
        </div>
        <div class="v2-doc-group v2-doc-phone-emphasis">
          <Tool
            label={t(msg("Bold"))}
            icon={Bold}
            pressed={pressed("bold")}
            onClick={() => run((chain) => chain.toggleBold())}
          />
          <Tool
            label={t(msg("Italic"))}
            icon={Italic}
            pressed={pressed("italic")}
            onClick={() => run((chain) => chain.toggleItalic())}
          />
        </div>
        <div class="v2-doc-group v2-doc-phone-lists">
          <Tool
            label={t(msg("Bulleted list"))}
            icon={List}
            pressed={pressed("bulletList")}
            onClick={() => run((chain) => chain.toggleBulletList())}
          />
          <Tool
            label={t(msg("Numbered list"))}
            icon={ListOrdered}
            pressed={pressed("orderedList")}
            onClick={() => run((chain) => chain.toggleOrderedList())}
          />
        </div>
        <Popover
          modal={false}
          open={formatOpen()}
          onOpenChange={setFormatOpen}
          placement="bottom-end"
        >
          <PopoverTrigger
            ref={(element: HTMLButtonElement) => {
              formatTrigger = element
            }}
            class="v2-doc-format-trigger"
            aria-label={t(msg("Format document"))}
          >
            {t(msg("Format"))}
            <ChevronDown size={14} aria-hidden="true" />
          </PopoverTrigger>
          <PopoverPortal mount={getInteractiveOverlayRoot()}>
            <PopoverContent
              class="v2-doc-format-panel"
              aria-label={t(msg("Document formatting"))}
              onInteractOutside={(event) => {
                if (linkOpen()) event.preventDefault()
              }}
              onOpenAutoFocus={(event) => {
                event.preventDefault()
                if (linkOpen()) return
                formatPanel
                  ?.querySelector<HTMLButtonElement>("button:not(:disabled)")
                  ?.focus({ preventScroll: true })
              }}
              onCloseAutoFocus={(event) => {
                if (formatCommandAtOpen !== commandCount) event.preventDefault()
              }}
            >
              <div
                ref={(element) => {
                  formatPanel = element
                  formatCommandAtOpen = commandCount
                }}
              >
                <div class="v2-doc-format-heading">
                  <strong>{t(msg("Format"))}</strong>
                  <button
                    type="button"
                    aria-label={t(msg("Close formatting"))}
                    onClick={() => setFormatOpen(false)}
                  >
                    <X size={18} aria-hidden="true" />
                  </button>
                </div>
                <FormattingControls />
              </div>
            </PopoverContent>
          </PopoverPortal>
        </Popover>
      </Show>
    </div>
  )
}
