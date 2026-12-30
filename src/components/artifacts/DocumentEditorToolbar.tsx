import type { ChainedCommands, Editor } from "@tiptap/core"
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  ChevronDown,
  Grid2x2X,
  Italic,
  Keyboard,
  Link as LinkIcon,
  List,
  ListOrdered,
  Minus,
  Plus,
  Quote,
  Redo2,
  RemoveFormatting,
  Search,
  Strikethrough,
  Table2,
  Underline,
  Undo2,
} from "lucide-solid"
import {
  type Component,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onSettled,
  Show,
} from "solid-js"
import { Dynamic } from "@solidjs/web"
import { isSafeLinkHref } from "@/components/MarkdownRenderer"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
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
import { isFocusDropped } from "@/lib/restoreFocusIfDropped"
import { documentToolbarState, type ToggleState } from "./documentToolbarState"
import {
  insertDocumentEditorTable,
  setDocumentEditorLineHeight,
} from "./documentEditorEngine"
import {
  DeleteColumnIcon,
  DeleteRowIcon,
  InsertColumnRightIcon,
  InsertRowBelowIcon,
} from "./documentTableIcons"
import { editorFontFamilyCSS } from "./markdownEditorFormatting"
import { typedLinkHref } from "./typedLinkHref"
import DocumentToolbarScrollbar from "./DocumentToolbarScrollbar"
import "./DocumentEditorToolbar.css"
import type { JSX } from "@solidjs/web"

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
  { value: "Inter", label: "Inter" },
  { value: "Open Sans", label: "Open Sans" },
  { value: "Nunito", label: "Nunito" },
  { value: "Lora", label: "Lora" },
  { value: "Playfair Display", label: "Playfair Display" },
  { value: "Source Serif 4", label: "Source Serif 4" },
  { value: "JetBrains Mono", label: "JetBrains Mono" },
  { value: "Ditto Brand Local", label: "Ditto" },
  { value: "system-ui", label: msg("System") },
] as const

const alignments = [
  { value: "left", label: msg("Align left"), icon: AlignLeft },
  { value: "center", label: msg("Align center"), icon: AlignCenter },
  { value: "right", label: msg("Align right"), icon: AlignRight },
  { value: "justify", label: msg("Justify"), icon: AlignJustify },
] as const

/** One tool row: desktop has a draggable scrollbar and mobile uses touch swiping.
 * The editor owns selection and history;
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
  const [narrow, setNarrow] = createSignal(false)
  const [touchMobile, setTouchMobile] = createSignal(false)
  const [linkAnchor, setLinkAnchor] = createSignal<HTMLElement>()
  const [toolbar, setToolbar] = createSignal<HTMLDivElement>()
  const toolbarId = `${fieldId}-toolbar`
  let linkTrigger: HTMLButtonElement | undefined
  let linkInput: HTMLInputElement | undefined
  let linkSelection: { from: number; to: number } | undefined
  let linkContent: HTMLElement | undefined
  let linkReturnFocus: HTMLElement | undefined
  let originalLinkText = ""
  let originalLinkURL = ""
  let commandCount = 0

  onSettled(() => {
    // Phone layouts and narrow document panes keep a swipe row without a
    // desktop track. A document can live in a narrow split pane on desktop too.
    const mobileLayout = window.matchMedia(
      "(max-width: 767px), (max-width: 1023px) and (pointer: coarse)"
    )
    const updateLayout = () => {
      setTouchMobile(mobileLayout.matches)
      setNarrow(
        mobileLayout.matches ||
          (toolbar()?.clientWidth ?? window.innerWidth) < 900
      )
    }
    updateLayout()
    mobileLayout.addEventListener("change", updateLayout)
    const element = toolbar()
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(updateLayout)
    if (element) observer?.observe(element)
    if (!observer) window.addEventListener("resize", updateLayout)
    return () => {
      mobileLayout.removeEventListener("change", updateLayout)
      observer?.disconnect()
      if (!observer) window.removeEventListener("resize", updateLayout)
    }
  })

  onSettled(() => {
    const handleLinkShortcut = (event: KeyboardEvent) => {
      const instance = props.editor()
      if (
        !props.canEdit ||
        !instance?.isEditable ||
        event.isComposing ||
        !(event.metaKey || event.ctrlKey) ||
        event.shiftKey ||
        event.altKey ||
        event.key.toLowerCase() !== "k" ||
        !(event.target instanceof Node) ||
        !instance.view.dom.contains(event.target)
      )
        return
      event.preventDefault()
      // The app's Search listens on the document for the same keys.
      event.stopPropagation()
      openLink(true, linkTrigger)
    }
    document.addEventListener("keydown", handleLinkShortcut, true)
    return () =>
      document.removeEventListener("keydown", handleLinkShortcut, true)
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
    icon: Component<{ size?: number; "aria-hidden"?: "true" }>
    onClick: () => void
    disabled?: boolean
    destructive?: boolean
    pressed?: ToggleState
  }) {
    return (
      <button
        type="button"
        class={["doc-tool", { "is-destructive": !!tool.destructive }]}
        aria-label={tool.label}
        title={tool.label}
        aria-pressed={
          tool.pressed === undefined
            ? undefined
            : tool.pressed === "mixed"
              ? "mixed"
              : tool.pressed
                ? "true"
                : "false"
        }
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
          class={`doc-menu-trigger ${menu.class ?? ""}`}
          aria-label={menu.label}
          title={menu.label}
          disabled={!menu.readOnly && disabled()}
        >
          {menu.trigger}
          <ChevronDown size={12} aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          class="doc-menu"
          data-narrow={narrow() ? "true" : "false"}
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

  // Closes the link box without a change and goes back to where it was opened
  // from, unless the person has already moved somewhere else.
  const closeLink = () => {
    const target = linkReturnFocus
    linkReturnFocus = undefined
    setLinkOpen(false)
    if (
      !target?.isConnected ||
      !isFocusDropped((active) => !!linkContent?.contains(active))
    )
      return
    const view = props.editor()?.view
    // The editor puts its own selection back; a plain focus() would not.
    if (view?.dom.contains(target)) view.focus()
    else target.focus({ preventScroll: true })
  }
  const openLink = (open: boolean, anchor?: HTMLElement) => {
    if (!open) {
      closeLink()
      return
    }
    const instance = props.editor()
    if (!instance || disabled()) return
    const trigger = anchor ?? linkTrigger
    // Keyboard shortcuts can open the link tool while it is offscreen.
    const row = toolbar()
    if (trigger && row) {
      const rowBounds = row.getBoundingClientRect()
      const bounds = trigger.getBoundingClientRect()
      if (bounds.left < rowBounds.left)
        row.scrollLeft -= rowBounds.left - bounds.left
      else if (bounds.right > rowBounds.right)
        row.scrollLeft += bounds.right - rowBounds.right
    }
    setLinkAnchor(trigger)
    const existing = instance.isActive("link")
    if (existing) instance.commands.extendMarkRange("link")
    const { from, to } = instance.state.selection
    linkSelection = { from, to }
    originalLinkText = instance.state.doc.textBetween(from, to, " ")
    setLinkText(originalLinkText)
    originalLinkURL = String(instance.getAttributes("link").href || "")
    setLinkURL(originalLinkURL)
    setEditingLink(existing)
    setLinkError(false)
    linkReturnFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : undefined
    setLinkOpen(true)
  }
  const applyLink = () => {
    const instance = props.editor()
    const typed = linkURL().trim()
    // Changing only the text of a link keeps its address as it was.
    const href =
      typed && typed === originalLinkURL && isSafeLinkHref(typed)
        ? typed
        : typedLinkHref(typed)
    if (!href) {
      setLinkError(true)
      linkInput?.focus({ preventScroll: true })
      return
    }
    if (!instance || !linkSelection || disabled()) return
    const text = linkText().trim() || typed
    const selection = linkSelection
    linkReturnFocus = undefined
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

  const FormattingControls = () => (
    <>
      <div class="doc-group">
        <Menu
          label={t(msg("Document zoom"))}
          class="doc-zoom"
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
      <div class="doc-group">
        <Menu
          label={t(msg("Paragraph style"))}
          class="doc-paragraph"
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
      <div class="doc-group">
        <Menu
          label={t(msg("Font family"))}
          class="doc-font"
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
                  style={{ "font-family": editorFontFamilyCSS(font.value) }}
                  onSelect={() =>
                    run((chain) =>
                      chain.setFontFamily(editorFontFamilyCSS(font.value))
                    )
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
        <div class="doc-size" role="group" aria-label={t(msg("Font size"))}>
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
      <div class="doc-group">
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
      <div class="doc-group doc-secondary">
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
            class="doc-tool"
            aria-label={t(msg("Insert or edit link"))}
            title={t(msg("Insert or edit link"))}
            disabled={disabled()}
          >
            <LinkIcon size={18} aria-hidden="true" />
          </PopoverTrigger>
          <PopoverPortal mount={getInteractiveOverlayRoot()}>
            <PopoverContent
              class="doc-link-popover"
              aria-label={t(msg("Insert or edit link"))}
              ref={(element: HTMLElement) => {
                linkContent = element
              }}
            >
              <form
                onSubmit={(event) => {
                  event.preventDefault()
                  applyLink()
                }}
              >
                <label class="doc-link-field" for={`${fieldId}-text`}>
                  <span>{t(msg("Text"))}</span>
                  <input
                    id={`${fieldId}-text`}
                    value={linkText()}
                    onInput={(event) => setLinkText(event.currentTarget.value)}
                  />
                </label>
                <label class="doc-link-field" for={`${fieldId}-url`}>
                  <span>{t(msg("Link"))}</span>
                  <input
                    ref={(element) => {
                      linkInput = element
                      // A non-modal popover never moves focus into itself, so
                      // typing would replace the text selected in the page.
                      queueMicrotask(() =>
                        element.focus({ preventScroll: true })
                      )
                    }}
                    id={`${fieldId}-url`}
                    type="text"
                    inputmode="url"
                    autocomplete="off"
                    placeholder="https://"
                    value={linkURL()}
                    aria-invalid={linkError() ? "true" : "false"}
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
                  <p id={`${fieldId}-error`} role="alert">
                    {t(msg("Enter a valid link."))}
                  </p>
                </Show>
                <div class="doc-link-actions">
                  <Show when={editingLink()}>
                    <button
                      type="button"
                      onClick={() => {
                        if (!linkSelection) return
                        const selection = linkSelection
                        linkReturnFocus = undefined
                        setLinkOpen(false)
                        run((chain) =>
                          chain.setTextSelection(selection).unsetLink()
                        )
                      }}
                    >
                      {t(msg("Remove link"))}
                    </button>
                  </Show>
                  <button type="button" onClick={closeLink}>
                    {t(msg("Cancel"))}
                  </button>
                  <button type="submit">{t(msg("Apply"))}</button>
                </div>
              </form>
            </PopoverContent>
          </PopoverPortal>
        </Popover>
      </div>
      <div class="doc-group doc-secondary">
        <Menu
          label={
            formatting()?.alignment === "mixed"
              ? t(msg("Text alignment: mixed"))
              : t(msg("Text alignment"))
          }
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
      <div class="doc-group">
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
                  }}
                >
                  {value === "default" ? t(msg("Default")) : value}
                </DropdownMenuRadioItem>
              )}
            </For>
          </DropdownMenuRadioGroup>
        </Menu>
      </div>
      <div class="doc-group">
        <Tool
          label={t(msg("Strikethrough"))}
          icon={Strikethrough}
          pressed={pressed("strike")}
          onClick={() => run((chain) => chain.toggleStrike())}
        />
        <Tool
          label={t(msg("Clear formatting"))}
          icon={RemoveFormatting}
          onClick={() => run((chain) => chain.unsetAllMarks())}
        />
        <Tool
          label={t(msg("Insert table"))}
          icon={Table2}
          onClick={() => {
            const instance = props.editor()
            if (!instance || disabled()) return
            commandCount += 1
            insertDocumentEditorTable(instance)
          }}
        />
        <Tool
          label={t(msg("Quote"))}
          icon={Quote}
          pressed={pressed("blockquote")}
          onClick={() => run((chain) => chain.toggleBlockquote())}
        />
        <Tool
          label={t(msg("Divider"))}
          icon={Minus}
          onClick={() => run((chain) => chain.setHorizontalRule())}
        />
        <Show when={active("table")}>
          <Tool
            label={t(msg("Insert row below"))}
            icon={InsertRowBelowIcon}
            disabled={!can((instance) => instance.can().addRowAfter())}
            onClick={() => run((chain) => chain.addRowAfter())}
          />
          <Tool
            label={t(msg("Insert column right"))}
            icon={InsertColumnRightIcon}
            disabled={!can((instance) => instance.can().addColumnAfter())}
            onClick={() => run((chain) => chain.addColumnAfter())}
          />
          <Tool
            label={t(msg("Delete row"))}
            icon={DeleteRowIcon}
            destructive
            disabled={!can((instance) => instance.can().deleteRow())}
            onClick={() => run((chain) => chain.deleteRow())}
          />
          <Tool
            label={t(msg("Delete column"))}
            icon={DeleteColumnIcon}
            destructive
            disabled={!can((instance) => instance.can().deleteColumn())}
            onClick={() => run((chain) => chain.deleteColumn())}
          />
          <Tool
            label={t(msg("Delete table"))}
            icon={Grid2x2X}
            destructive
            disabled={!can((instance) => instance.can().deleteTable())}
            onClick={() => run((chain) => chain.deleteTable())}
          />
        </Show>
      </div>
      <Show when={props.onFind}>
        <button
          type="button"
          class="doc-tool doc-find"
          aria-label={t(msg("Find in document"))}
          title={t(msg("Find in document"))}
          onClick={() => {
            props.onFind?.()
          }}
        >
          <Search size={18} aria-hidden="true" />
        </button>
      </Show>
      <div class="doc-group doc-view-slot">{props.viewSlot}</div>
      <Show when={!narrow()}>
        <Popover>
          <PopoverTrigger
            class="doc-tool"
            aria-label={t(msg("Keyboard shortcuts"))}
            title={t(msg("Keyboard shortcuts"))}
          >
            <Keyboard size={18} aria-hidden="true" />
          </PopoverTrigger>
          <PopoverPortal mount={getInteractiveOverlayRoot()}>
            <PopoverContent
              class="doc-shortcuts-popover"
              aria-label={t(msg("Keyboard shortcuts"))}
            >
              <h2>{t(msg("Keyboard shortcuts"))}</h2>
              <dl>
                <For
                  each={[
                    [msg("Save document"), "⌘ / Ctrl", "S"],
                    [msg("Find in document"), "⌘ / Ctrl", "F"],
                    [msg("Insert or edit link"), "⌘ / Ctrl", "K"],
                    [msg("Bold"), "⌘ / Ctrl", "B"],
                    [msg("Italic"), "⌘ / Ctrl", "I"],
                    [msg("Underline"), "⌘ / Ctrl", "U"],
                    [msg("Undo"), "⌘ / Ctrl", "Z"],
                    [msg("Redo"), "⇧⌘ / Ctrl", "Z / Y"],
                    [msg("Heading 1–6"), "⌘ / Ctrl + ⌥ / Alt", "1–6"],
                    [msg("Numbered list"), "⌘ / Ctrl + ⇧", "7"],
                    [msg("Bulleted list"), "⌘ / Ctrl + ⇧", "8"],
                  ]}
                >
                  {(shortcut) => (
                    <div>
                      <dt>{t(shortcut[0])}</dt>
                      <dd>
                        <kbd>{shortcut[1]}</kbd>
                        <kbd>{shortcut[2]}</kbd>
                      </dd>
                    </div>
                  )}
                </For>
              </dl>
            </PopoverContent>
          </PopoverPortal>
        </Popover>
      </Show>
    </>
  )

  return (
    <div class="doc-toolbar-shell" data-narrow={narrow() ? "true" : "false"}>
      <div
        id={toolbarId}
        ref={setToolbar}
        class="doc-toolbar doc-toolbar-adaptive"
        data-narrow={narrow() ? "true" : "false"}
        role="toolbar"
        aria-label={t(msg("Document formatting"))}
        onMouseDown={(event) => {
          if ((event.target as Element).closest("button"))
            event.preventDefault()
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
        <div class="doc-group">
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
        <FormattingControls />
      </div>
      <Show when={!touchMobile() && toolbar()} keyed>
        {(target) => (
          <DocumentToolbarScrollbar target={target} controlsId={toolbarId} />
        )}
      </Show>
    </div>
  )
}
