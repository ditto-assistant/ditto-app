import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
/**
 * Ditto A2UI renderer.
 *
 * Maps the Ditto catalog (`src/a2ui/catalog/ditto.catalog.json`) onto Basecoat
 * (luma) markup plus the Ditto brand components. The catalog is the contract;
 * this file is the only place that decides how a component actually looks, so
 * agents can never emit styling.
 *
 * Runtime invariants enforced here (not expressible in JSON Schema):
 *   - nested cards are rejected (Card / DecisionCard / PermissionCard children)
 *   - reference cycles are broken rather than blowing the stack
 *   - unknown component types render a visible, contained error instead of
 *     silently disappearing
 */

import {
  createMemo,
  createSignal,
  For,
  onCleanup,
  onSettled,
  Show,
} from "solid-js"
import { Dynamic } from "@solidjs/web"
import BrandWaveBanner from "@/components/brand/BrandWaveBanner"
import DittoGlyph from "@/components/brand/DittoGlyph"
import DittoLoader from "@/components/brand/DittoLoader"
import DittoLogo from "@/components/brand/DittoLogo"
import DittoThinking from "@/components/brand/DittoThinking"
import { AppMark, BrandIcon } from "@/components/shell/Brand"
import { isFirstPartyAutoLoadImageSrc } from "@/lib/trustedImageUrl"
import { cn } from "@/lib/utils"
import { holdA2UIComponentStyles } from "../a2uiComponentStyles"
import {
  resolveBoolean,
  resolveNumber,
  resolveString,
  resolve as resolveValue,
} from "../runtime/dataModel"
import {
  type FileRefHost,
  FileRefProvider,
  formatBytes,
  linkDomain,
  useFileRefs,
} from "../runtime/fileRefs"
import { runChecks, type Surface } from "../runtime/surface"
import type {
  A2UIAction,
  A2UIComponent,
  Check,
  Gap,
  IconName,
  StatusValue,
} from "../runtime/types"
import MediaPlayer from "./MediaPlayer"
import "../a2ui.css"
import type { JSX } from "@solidjs/web"

/** Longest table cell, in characters, that is kept on one line. */
const SHORT_CELL = 12

/** Icons chosen so status never depends on colour alone. */
const STATUS_ICON: Record<StatusValue, IconName> = {
  idle: "clock",
  working: "ditto",
  waiting: "pause",
  "needs-approval": "bell",
  done: "check",
  failed: "flag",
}

const CARD_COMPONENTS = new Set(["Card", "DecisionCard", "PermissionCard"])

const GAP_CLASS: Record<Gap, string> = {
  none: "dt-gap-none",
  xs: "dt-gap-xs",
  sm: "dt-gap-sm",
  md: "dt-gap-md",
  lg: "dt-gap-lg",
  xl: "dt-gap-xl",
}

const PAD_CLASS: Record<Gap, string> = {
  none: "",
  xs: "dt-pad-xs",
  sm: "dt-pad-sm",
  md: "dt-pad-md",
  lg: "dt-pad-lg",
  xl: "dt-pad-xl",
}

function iconSize(size?: string) {
  return size === "sm" ? 16 : size === "lg" ? 28 : 20
}

function A2UIIcon(props: { name: IconName; size?: number; class?: string }) {
  // The V2 shell owns the icon set; A2UI renders the same glyphs so generated
  // UI is indistinguishable from product chrome.
  return (
    <Show
      when={props.name !== "ditto"}
      fallback={
        <AppMark size={props.size ?? 20} label="" class={props.class} />
      }
    >
      <BrandIcon
        name={props.name as Exclude<IconName, "ditto">}
        size={props.size ?? 20}
        class={props.class}
      />
    </Show>
  )
}

/**
 * Tone as a glyph and a word, never colour alone. The glyph is the StatusChip's
 * for the same status, so a tone looks the same in a list and a timeline.
 */
const TONE_CHIP = {
  positive: { label: "Good", status: "done" },
  caution: { label: "Check", status: "needs-approval" },
  negative: { label: "Problem", status: "failed" },
} as const satisfies Record<string, { label: string; status: StatusValue }>

function ToneChip(props: { tone: keyof typeof TONE_CHIP }) {
  const chip = () => TONE_CHIP[props.tone]
  return (
    <Show when={chip()}>
      <span class="dt-chip" data-status={chip().status}>
        <A2UIIcon name={STATUS_ICON[chip().status]} size={14} />
        {chip().label}
      </span>
    </Show>
  )
}

function RenderError(props: { message: string }) {
  return <div class="dt-render-error">A2UI: {props.message}</div>
}

/** An image sourced from a user-owned file, never a model-authored URL. */
function A2UIImage(props: {
  fileId: string
  alt: string
  testId?: string
  style?: JSX.CSSProperties
  aspect?: string
  fit?: string
}) {
  const files = useFileRefs()
  // Displaying an image needs a real URL; a reference without one is not
  // renderable here even though FileRefCard can still link to it.
  const file = createMemo(() => {
    const resolved = files.resolve(props.fileId)
    return resolved?.url ? resolved : undefined
  })
  return (
    <Show
      when={file()}
      fallback={
        <div
          class="dt-image-missing"
          role="img"
          aria-label={`${props.alt} (unavailable)`}
        />
      }
    >
      {(resolved) => (
        <img
          src={resolved().url}
          alt={props.alt}
          data-testid={props.testId}
          style={props.style}
          loading="lazy"
          class={cn(
            "rounded-[var(--ditto-r-control)]",
            props.aspect === "square" && "aspect-square",
            props.aspect === "video" && "aspect-video",
            props.fit === "contain" ? "object-contain" : "object-cover"
          )}
        />
      )}
    </Show>
  )
}

/** A reference to one of the user's own files; opens in the Files surface. */
function A2UIFileRefCard(props: {
  fileId: string
  label?: string
  caption?: string
  testId?: string
}) {
  const files = useFileRefs()
  const file = createMemo(() => files.resolve(props.fileId))
  const name = () => props.label || file()?.name || "File"
  const meta = () => {
    const parts = [props.caption, formatBytes(file()?.sizeBytes)].filter(
      Boolean
    )
    return parts.join(" · ")
  }
  return (
    <Show
      when={file()}
      fallback={
        <div class="dt-fileref dt-fileref-missing" data-testid={props.testId}>
          <A2UIIcon name="doc" size={18} />
          <span class="dt-fileref-name">{name()}</span>
          <span class="dt-caption">Unavailable</span>
        </div>
      }
    >
      {(resolved) => (
        <button
          type="button"
          class="dt-fileref"
          data-testid={props.testId}
          onClick={() => files.open?.(resolved().fileId)}
        >
          <A2UIIcon
            name={
              resolved().mime.startsWith("image/")
                ? "image"
                : resolved().mime.startsWith("audio/")
                  ? "audio"
                  : resolved().mime.startsWith("video/")
                    ? "video"
                    : "doc"
            }
            size={18}
          />
          <span class="dt-fileref-body">
            <span class="dt-fileref-name">{name()}</span>
            <Show when={meta()}>
              <span class="dt-caption">{meta()}</span>
            </Show>
          </span>
          <A2UIIcon name="forward" size={16} />
        </button>
      )}
    </Show>
  )
}

/**
 * An external reference. Renders NOTHING remote: no favicon, no preview fetch,
 * no prefetch — showing the chip must not tell a third-party host that this
 * user read this card. The domain is parsed from the href locally so the user
 * can see where a click will take them before taking it.
 */
function A2UICitationChip(props: {
  href: string
  label: string
  index?: number
  onOpen: () => void
}) {
  const domain = createMemo(() => linkDomain(props.href))
  return (
    <Show
      when={domain()}
      fallback={
        // Not http(s) — refuse to render a link at all.
        <span class="dt-citation dt-citation-blocked">
          {props.label} <span class="dt-caption">(unsupported link)</span>
        </span>
      }
    >
      <button
        type="button"
        class="dt-citation"
        onClick={props.onOpen}
        title={props.href}
      >
        <Show when={props.index !== undefined}>
          <span class="dt-citation-index">{props.index}</span>
        </Show>
        <span class="dt-citation-label">{props.label}</span>
        <span class="dt-citation-domain dt-caption">{domain()}</span>
        <A2UIIcon name="link" size={14} />
      </button>
    </Show>
  )
}

export interface NodeProps {
  id: string
  surface: Surface
  /** Pointer prefix for relative bindings; set by List while templating. */
  scope?: string
  /** Ancestor ids, used to break reference cycles. */
  ancestors?: string[]
}

/**
 * Render one component by id. Everything flows through here so guards
 * (visibility, cycles, unknown types) apply uniformly.
 */
export function A2UINode(props: NodeProps): JSX.Element {
  const scope = () => props.scope ?? ""
  const ancestors = () => props.ancestors ?? []
  const node = () => props.surface.state.components[props.id]
  const data = () => props.surface.state.data

  // An explicit memo, not an inline expression: `visible` is the one prop that
  // must re-evaluate whenever the data model changes (local functionCalls flip
  // disclosures with no server round-trip), and an inline `when={...}` inside
  // Show's callback does not reliably re-track that dependency.
  const isVisible = createMemo(() => {
    const component = node()
    if (!component || component.visible === undefined) return true
    return resolveBoolean(component.visible as never, data(), scope())
  })

  return (
    <Show
      when={node()}
      fallback={
        // Mid-stream a parent routinely lands before its children, so an
        // unresolved id means "not here yet" — show the space it will occupy
        // rather than flashing an error box that resolves itself.
        props.surface.state.streaming ? (
          <div class="dt-node-pending" aria-hidden="true" />
        ) : (
          <RenderError message={`missing component "${props.id}"`} />
        )
      }
    >
      {(component) => (
        <Show
          when={!ancestors().includes(props.id)}
          fallback={
            <RenderError message={`reference cycle at "${props.id}"`} />
          }
        >
          <Show when={isVisible()}>
            <ComponentSwitch
              node={component()}
              surface={props.surface}
              scope={scope()}
              ancestors={[...ancestors(), props.id]}
            />
          </Show>
        </Show>
      )}
    </Show>
  )
}

interface SwitchProps {
  node: A2UIComponent
  surface: Surface
  scope: string
  ancestors: string[]
}

function ComponentSwitch(props: SwitchProps) {
  const n = () => props.node
  const data = () => props.surface.state.data
  const str = (v: unknown) => resolveString(v as never, data(), props.scope)
  const bool = (v: unknown) => resolveBoolean(v as never, data(), props.scope)
  const num = (v: unknown) => resolveNumber(v as never, data(), props.scope)
  const fire = (action: unknown) =>
    props.surface.dispatch(action as A2UIAction | undefined, props.scope)

  /** Render a child id, rejecting card-in-card. */
  const child = (id: unknown, opts?: { noCard?: boolean }) => (
    <Show when={typeof id === "string" && id} keyed>
      {(childId) => {
        const childNode = props.surface.state.components[childId]
        if (
          opts?.noCard &&
          childNode &&
          CARD_COMPONENTS.has(childNode.component)
        ) {
          return (
            <RenderError
              message={`nested cards are not allowed ("${childId}")`}
            />
          )
        }
        return (
          <A2UINode
            id={childId}
            surface={props.surface}
            scope={props.scope}
            ancestors={props.ancestors}
          />
        )
      }}
    </Show>
  )

  const style = () =>
    n().weight !== undefined ? { flex: `${n().weight} 1 0%` } : undefined

  switch (n().component) {
    /* --- Primitives --------------------------------------------------- */

    case "Text": {
      const variant = () => (n().variant as string) ?? "body"
      const tone = () => (n().tone as string) ?? "default"
      const maxLines = () => n().maxLines as number | undefined
      const tag = () =>
        variant() === "display"
          ? "h1"
          : variant() === "headline"
            ? "h2"
            : variant() === "title"
              ? "h3"
              : "p"
      return (
        <Dynamic
          component={tag()}
          data-testid={n().testId}
          style={{
            ...style(),
            ...(maxLines() ? { "-webkit-line-clamp": String(maxLines()) } : {}),
          }}
          class={cn(
            `dt-${variant()}`,
            variant() === "body" && "dt-prose",
            tone() === "muted" && "dt-muted",
            tone() === "destructive" && "dt-destructive",
            Boolean(n().uppercase) && variant() === "label" && "dt-uppercase",
            Boolean(maxLines()) && "dt-clamp"
          )}
        >
          {str(n().text)}
        </Dynamic>
      )
    }

    case "Icon":
      return (
        <A2UIIcon
          name={n().name as IconName}
          size={iconSize(n().size as string)}
        />
      )

    case "Image":
      // Resolved from a fileId the user owns — never a model-authored URL,
      // which would make rendering a card leak the viewer's IP to a host the
      // model picked. An unresolvable id shows an inert placeholder.
      return (
        <A2UIImage
          fileId={str(n().fileId)}
          alt={str(n().alt)}
          testId={n().testId as string | undefined}
          style={style()}
          aspect={n().aspect as string | undefined}
          fit={n().fit as string | undefined}
        />
      )

    case "MediaPlayer":
      return (
        <MediaPlayer
          fileId={str(n().fileId)}
          title={n().title === undefined ? undefined : str(n().title)}
          kind={n().kind as "audio" | "video" | undefined}
          transcript={
            (resolveValue(n().transcript, data(), props.scope) as
              | { timeMs: number; text: string }[]
              | undefined) ?? undefined
          }
        />
      )

    case "FileRefCard":
      return (
        <A2UIFileRefCard
          fileId={str(n().fileId)}
          label={n().label === undefined ? undefined : str(n().label)}
          caption={n().caption === undefined ? undefined : str(n().caption)}
          testId={n().testId as string | undefined}
        />
      )

    case "CitationChip":
      return (
        <A2UICitationChip
          href={str(n().href)}
          label={str(n().label)}
          index={n().index as number | undefined}
          onOpen={() =>
            props.surface.dispatch(
              {
                functionCall: { call: "openUrl", args: { url: str(n().href) } },
              },
              props.scope
            )
          }
        />
      )

    case "Divider":
      return <hr class="dt-divider" />

    case "Column":
      return (
        <div
          data-testid={n().testId}
          style={style()}
          class={cn(
            "dt-col",
            GAP_CLASS[(n().gap as Gap) ?? "md"],
            PAD_CLASS[(n().padding as Gap) ?? "none"],
            n().align === "start" && "items-start",
            n().align === "center" && "items-center",
            n().align === "end" && "items-end"
          )}
        >
          <For each={(n().children as string[]) ?? []}>{(id) => child(id)}</For>
        </div>
      )

    case "Row":
      return (
        <div
          data-testid={n().testId}
          style={style()}
          class={cn(
            "dt-row-flex",
            GAP_CLASS[(n().gap as Gap) ?? "md"],
            n().wrap !== false && "flex-wrap",
            n().align === "start" && "items-start",
            n().align === "end" && "items-end",
            n().align === "baseline" && "items-baseline",
            (n().align ?? "center") === "center" && "items-center",
            n().justify === "center" && "justify-center",
            n().justify === "end" && "justify-end",
            n().justify === "between" && "justify-between"
          )}
        >
          <For each={(n().children as string[]) ?? []}>{(id) => child(id)}</For>
        </div>
      )

    case "Section":
      return (
        <section
          data-testid={n().testId}
          class="dt-col dt-gap-sm"
          style={style()}
        >
          <div class="dt-row-flex dt-gap-md items-center justify-between">
            <div class="dt-col dt-gap-xs">
              <Show when={n().eyebrow}>
                <p class="dt-label dt-uppercase dt-muted">{str(n().eyebrow)}</p>
              </Show>
              <Show when={n().title}>
                <h3 class="dt-title">{str(n().title)}</h3>
              </Show>
            </div>
            {child(n().action)}
          </div>
          {child(n().child)}
        </section>
      )

    case "Card":
      return (
        <div data-testid={n().testId} class="card" style={style()}>
          <section>{child(n().child, { noCard: true })}</section>
        </div>
      )

    /* --- Actions ------------------------------------------------------- */

    case "Button": {
      const disabled = () => bool(n().disabled)
      const reason = () => str(n().disabledReason)
      return (
        <div class="dt-col dt-gap-xs" style={style()}>
          <button
            type="button"
            data-testid={n().testId}
            class="btn"
            data-variant={
              n().variant === "primary"
                ? "primary"
                : n().variant === "ghost"
                  ? "ghost"
                  : "outline"
            }
            data-tone={n().tone}
            disabled={disabled() || bool(n().busy)}
            aria-describedby={reason() ? `${n().id}-reason` : undefined}
            style={
              n().tone === "destructive"
                ? {
                    color: "var(--destructive)",
                    "border-color":
                      "color-mix(in srgb, var(--destructive) 45%, var(--border))",
                  }
                : undefined
            }
            onClick={() => fire(n().action)}
          >
            <span class="dt-btn-busy">
              <Show when={bool(n().busy)}>
                <DittoLoader size={16} />
              </Show>
              <Show when={n().icon && !bool(n().busy)}>
                <A2UIIcon name={n().icon as IconName} size={16} />
              </Show>
              {str(n().label)}
            </span>
          </button>
          <Show when={disabled() && reason()}>
            <p id={`${n().id}-reason`} class="dt-caption">
              {reason()}
            </p>
          </Show>
        </div>
      )
    }

    case "IconButton":
      return (
        <button
          type="button"
          data-testid={n().testId}
          class="dt-icon-btn"
          data-variant={n().variant ?? "ghost"}
          data-tone={n().tone}
          aria-label={str(n().label)}
          disabled={bool(n().disabled)}
          style={style()}
          onClick={() => fire(n().action)}
        >
          <A2UIIcon name={n().icon as IconName} size={20} />
        </button>
      )

    /* --- Identity and state -------------------------------------------- */

    case "StatusChip": {
      // Resolvable so a List template can bind each row's own status; a
      // constant glyph beside a varying label would make state text-only.
      const status = () =>
        ((str(n().status) || (n().status as string)) as StatusValue) ?? "idle"
      return (
        <span class="dt-chip" data-status={status()} data-testid={n().testId}>
          <A2UIIcon name={STATUS_ICON[status()]} size={14} />
          {str(n().label)}
        </span>
      )
    }

    case "Avatar": {
      const initials = () =>
        str(n().name)
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .map((w) => w[0]?.toUpperCase() ?? "")
          .join("")
      const size = () => (n().size as string) ?? "md"
      const px = () =>
        size() === "sm" ? 18 : size() === "lg" ? 30 : size() === "xl" ? 44 : 22
      return (
        <span
          class="avatar"
          data-size={size() === "xl" ? "lg" : size()}
          role="img"
          aria-label={str(n().name)}
          data-testid={n().testId}
        >
          <Show
            when={
              !str(n().imageUrl) ||
              !isFirstPartyAutoLoadImageSrc(str(n().imageUrl))
            }
            fallback={
              <img
                src={str(n().imageUrl)}
                alt=""
                referrerPolicy="no-referrer"
              />
            }
          >
            <span>
              <Show
                when={n().kind !== "ditto"}
                fallback={<DittoGlyph size={px()} label="" />}
              >
                {initials()}
              </Show>
            </span>
          </Show>
        </span>
      )
    }

    /* --- Lists ---------------------------------------------------------- */

    case "ListRow": {
      const interactive = () => Boolean(n().action)
      const inner = (
        <>
          <Show when={n().leading}>
            <figure>{child(n().leading)}</figure>
          </Show>
          <div class="dt-row-main">
            <h4>{str(n().title)}</h4>
            <Show when={n().subtitle}>
              <p>{str(n().subtitle)}</p>
            </Show>
          </div>
          <Show when={n().meta}>
            <span class="dt-caption">{str(n().meta)}</span>
          </Show>
          {child(n().trailing)}
        </>
      )
      return (
        <Show
          when={interactive()}
          fallback={
            <div
              class="item dt-row"
              data-selected={bool(n().selected) ? "true" : "false"}
              data-testid={n().testId}
              style={style()}
            >
              {inner}
            </div>
          }
        >
          <button
            type="button"
            class="item dt-row"
            data-selected={bool(n().selected) ? "true" : "false"}
            aria-current={bool(n().selected) ? "true" : undefined}
            data-testid={n().testId}
            style={style()}
            onClick={() => fire(n().action)}
          >
            {inner}
          </button>
        </Show>
      )
    }

    case "List": {
      const itemsPath = () => (n().items as { path: string })?.path ?? ""
      const items = createMemo(() => {
        const value = props.surface.getData(itemsPath(), props.scope)
        return Array.isArray(value) ? value : []
      })
      return (
        <div class="dt-col" data-testid={n().testId} style={style()}>
          <Show when={items().length > 0} fallback={child(n().emptyState)}>
            <For each={items()}>
              {(_item, index) => (
                <>
                  <Show when={index() > 0 && n().dividers !== false}>
                    <hr class="dt-divider" />
                  </Show>
                  <A2UINode
                    id={n().template as string}
                    surface={props.surface}
                    // Scope relative bindings to this item.
                    scope={`${itemsPath()}/${index()}`}
                    ancestors={props.ancestors}
                  />
                </>
              )}
            </For>
          </Show>
        </div>
      )
    }

    /* --- Decisions ------------------------------------------------------ */

    case "DecisionCard":
      return (
        <article class="dt-decision" data-testid={n().testId} style={style()}>
          <div class="dt-row-flex dt-gap-sm items-center justify-between">
            <span class="dt-label dt-muted">{str(n().source)}</span>
            <Show when={n().status}>
              <span class="dt-chip" data-status={n().status}>
                <A2UIIcon
                  name={STATUS_ICON[(n().status as StatusValue) ?? "idle"]}
                  size={14}
                />
                {String(n().status).replace("-", " ")}
              </span>
            </Show>
          </div>
          <h3 class="dt-title">{str(n().title)}</h3>
          <p class="dt-body dt-prose">{str(n().body)}</p>
          <Show when={n().preview}>{child(n().preview, { noCard: true })}</Show>
          <div class="dt-row-flex dt-gap-sm flex-wrap">
            {child(n().secondaryAction)}
            {child(n().primaryAction)}
          </div>
        </article>
      )

    case "DecisionDeck": {
      const cards = () => (n().cards as string[]) ?? []
      const [index, setIndex] = createSignal(0)
      const [interacted, setInteracted] = createSignal(false)
      const current = () => cards()[index()]
      const advance = () => {
        setInteracted(true)
        setIndex((i) => Math.min(i + 1, cards().length))
      }
      return (
        <div class="dt-col dt-gap-sm" data-testid={n().testId} style={style()}>
          <Show
            when={index() < cards().length}
            fallback={
              <div class="dt-card dt-col dt-gap-xs items-center text-center">
                <A2UIIcon name="check" size={20} />
                <p class="dt-title">All caught up</p>
                <p class="dt-caption">
                  Every decision in this deck has been handled.
                </p>
              </div>
            }
          >
            <div class="dt-deck">
              <Show when={cards().length - index() > 2}>
                <div class="dt-deck-back" data-depth="2" aria-hidden="true" />
              </Show>
              <Show when={cards().length - index() > 1}>
                <div class="dt-deck-back" data-depth="1" aria-hidden="true" />
              </Show>
              <div class="dt-deck-active">
                <A2UINode
                  id={current()}
                  surface={props.surface}
                  scope={props.scope}
                  ancestors={props.ancestors}
                />
              </div>
            </div>
            {/* Gestures always have visible button equivalents. */}
            <div class="dt-row-flex dt-gap-sm">
              <button
                type="button"
                class="btn"
                data-variant="outline"
                style={{ flex: "1" }}
                onClick={() => {
                  setInteracted(true)
                  fire(n().onSaveDeck)
                }}
              >
                Save for later
              </button>
              <button
                type="button"
                class="btn"
                data-variant="primary"
                style={{ flex: "1" }}
                onClick={() => {
                  fire(n().onAct)
                  advance()
                }}
              >
                Act now
              </button>
            </div>
            <Show when={n().coach !== false && !interacted()}>
              <p class="dt-caption text-center">
                Swipe right to act, left to save the deck, or use the buttons.
              </p>
            </Show>
            <div class="dt-deck-progress" aria-hidden="true">
              <For each={cards()}>
                {(_c, i) => (
                  <span class="dt-deck-dot" data-active={i() === index()} />
                )}
              </For>
            </div>
          </Show>
        </div>
      )
    }

    /* --- Generative mini-app -------------------------------------------- */

    case "ChoicePanel": {
      const options = () =>
        (n().options as {
          id: string
          label: string
          description?: string
          icon?: IconName
        }[]) ?? []
      const selectedPath = () => (n().selectedId as { path: string })?.path
      const selected = () =>
        selectedPath()
          ? String(props.surface.getData(selectedPath()!, props.scope) ?? "")
          : ""
      return (
        <section class="dt-choice" data-testid={n().testId} style={style()}>
          <div class="dt-col dt-gap-xs">
            <h3 class="dt-headline">{str(n().headline)}</h3>
            <Show when={n().context}>
              <p class="dt-body dt-prose dt-muted">{str(n().context)}</p>
            </Show>
          </div>
          <div class="dt-choice-options" role="radiogroup">
            <For each={options()}>
              {(option) => (
                <button
                  type="button"
                  role="radio"
                  aria-checked={selected() === option.id ? "true" : "false"}
                  class="dt-choice-option"
                  data-selected={selected() === option.id ? "true" : "false"}
                  onClick={() => {
                    if (selectedPath()) {
                      props.surface.setData(selectedPath()!, option.id)
                    }
                    props.surface.dispatch(
                      withContext(n().action as A2UIAction, {
                        optionId: option.id,
                      }),
                      props.scope
                    )
                  }}
                >
                  <Show when={option.icon}>
                    <A2UIIcon name={option.icon!} size={20} />
                  </Show>
                  <span class="dt-col dt-gap-xs" style={{ flex: "1" }}>
                    <span class="dt-title">{option.label}</span>
                    <Show when={option.description}>
                      <span class="dt-caption">{option.description}</span>
                    </Show>
                  </span>
                  <Show when={selected() === option.id}>
                    <span class="dt-choice-check">
                      <A2UIIcon name="check" size={18} />
                    </span>
                  </Show>
                </button>
              )}
            </For>
          </div>
          {/* Honest result state: only shown when the agent reports one. */}
          <Show when={str(n().resultText)}>
            <p class="dt-caption">{str(n().resultText)}</p>
          </Show>
        </section>
      )
    }

    /* --- Permission ------------------------------------------------------ */

    case "PermissionCard":
      return (
        <section class="dt-permission" data-testid={n().testId} style={style()}>
          <div class="dt-col dt-gap-xs">
            <h2 class="dt-headline">{str(n().title)}</h2>
            <p class="dt-body dt-prose">{str(n().benefit)}</p>
          </div>
          {/* Product-shaped preview of the data actually in use. */}
          <div class="dt-permission-preview">
            {child(n().preview, { noCard: true })}
          </div>
          <dl class="dt-permission-facts">
            <div class="dt-fact">
              <dt>Data used</dt>
              <dd>{str(n().dataUsed)}</dd>
            </div>
            <div class="dt-fact">
              <dt>Processing</dt>
              <dd>{str(n().processing)}</dd>
            </div>
          </dl>
          <div class="dt-row-flex dt-gap-sm flex-wrap">
            {child(n().denyAction)}
            {child(n().allowAction)}
          </div>
        </section>
      )

    /* --- What's Next ------------------------------------------------------ */

    case "WhatsNextItem": {
      const total = () => (n().countdownSeconds as number) ?? 0
      const [remaining, setRemaining] = createSignal(total())
      const [paused, setPaused] = createSignal(false)
      onSettled(() => {
        if (total() <= 0) return
        const timer = setInterval(() => {
          if (paused()) return
          const next = Math.max(0, remaining() - 1)
          setRemaining(next)
          if (next === 0) {
            clearInterval(timer)
            fire(n().openAction)
          }
        }, 1000)
        return () => clearInterval(timer)
      })
      return (
        <article class="dt-whatsnext" data-testid={n().testId} style={style()}>
          <div class="dt-row-flex dt-gap-sm items-center justify-between">
            <span class="dt-label dt-muted">{str(n().source)}</span>
            <span class="dt-chip" data-status={n().status}>
              <A2UIIcon
                name={STATUS_ICON[(n().status as StatusValue) ?? "waiting"]}
                size={14}
              />
              {String(n().status).replace("-", " ")}
            </span>
          </div>
          <h3 class="dt-title">{str(n().title)}</h3>
          <p class="dt-body dt-prose">{str(n().consequence)}</p>

          {/* Autoplay always exposes a visible countdown plus pause/defer. */}
          <Show when={total() > 0 && remaining() > 0}>
            <div class="dt-countdown">
              <div class="dt-countdown-track">
                <div
                  class="dt-countdown-fill"
                  style={{ width: `${(remaining() / total()) * 100}%` }}
                />
              </div>
              <span class="dt-caption">
                {paused() ? "Paused" : `Opens in ${remaining()}s`}
              </span>
              <button
                type="button"
                class="btn"
                data-variant="ghost"
                data-size="sm"
                onClick={() => setPaused((p) => !p)}
              >
                {paused() ? "Resume" : "Pause"}
              </button>
            </div>
          </Show>

          <div class="dt-row-flex dt-gap-sm flex-wrap">
            <Show when={n().deferAction}>
              <button
                type="button"
                class="btn"
                data-variant="outline"
                onClick={() => {
                  setPaused(true)
                  fire(n().deferAction)
                }}
              >
                Defer
              </button>
            </Show>
            <button
              type="button"
              class="btn"
              data-variant="primary"
              onClick={() => fire(n().openAction)}
            >
              {n().status === "done" ? "View result" : "Open"}
            </button>
          </div>
        </article>
      )
    }

    /* --- Composer -------------------------------------------------------- */

    case "Composer": {
      const path = () => (n().value as { path: string })?.path ?? ""
      const value = () =>
        String(props.surface.getData(path(), props.scope) ?? "")
      const empty = () => value().trim().length === 0
      return (
        <div class="dt-composer" data-testid={n().testId} style={style()}>
          {/* Grammar is fixed: plus-left, text-centre, send-right. */}
          <button
            type="button"
            class="dt-icon-btn"
            aria-label="Add"
            onClick={() => fire(n().onPlus)}
          >
            <A2UIIcon name="plus" size={20} />
          </button>
          <input
            class="dt-composer-input"
            value={value()}
            placeholder={str(n().placeholder) || "Message Ditto"}
            aria-label={str(n().placeholder) || "Message Ditto"}
            onInput={(e) =>
              props.surface.setData(path(), e.currentTarget.value)
            }
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !empty()) {
                e.preventDefault()
                fire(n().onSend)
              }
            }}
          />
          <button
            type="button"
            class="dt-icon-btn"
            data-variant="primary"
            aria-label="Send"
            disabled={empty() || bool(n().busy)}
            onClick={() => fire(n().onSend)}
          >
            <Show when={!bool(n().busy)} fallback={<DittoLoader size={18} />}>
              <A2UIIcon name="send" size={20} />
            </Show>
          </button>
        </div>
      )
    }

    /* --- Context switching ------------------------------------------------ */

    case "SegmentedControl": {
      const segments = () =>
        (n().segments as { id: string; label: string; locked?: boolean }[]) ??
        []
      const path = () => (n().value as { path: string })?.path ?? ""
      const value = () =>
        String(props.surface.getData(path(), props.scope) ?? "")
      const activeIndex = () =>
        Math.max(
          0,
          segments().findIndex((s) => s.id === value())
        )
      return (
        <div
          class="dt-segmented"
          role="radiogroup"
          data-testid={n().testId}
          style={{
            ...style(),
            "--dt-seg-count": String(segments().length),
            "--dt-seg-index": String(activeIndex()),
          }}
        >
          <span class="dt-segmented-indicator" aria-hidden="true" />
          <For each={segments()}>
            {(segment) => (
              <button
                type="button"
                role="radio"
                aria-checked={value() === segment.id ? "true" : "false"}
                class="dt-segment"
                data-selected={value() === segment.id ? "true" : "false"}
                data-locked={segment.locked ? "true" : "false"}
                onClick={() => {
                  props.surface.setData(path(), segment.id)
                  props.surface.dispatch(
                    withContext(n().action as A2UIAction, {
                      segmentId: segment.id,
                      locked: Boolean(segment.locked),
                    }),
                    props.scope
                  )
                }}
              >
                {segment.label}
                <Show when={segment.locked}>
                  <span class="dt-segment-lock">
                    <A2UIIcon name="lock" size={13} />
                  </span>
                </Show>
              </button>
            )}
          </For>
        </div>
      )
    }

    case "FilterPills": {
      const pills = () =>
        (n().pills as { id: string; label: string; count?: number }[]) ?? []
      const path = () => (n().value as { path: string })?.path ?? ""
      const value = () =>
        String(props.surface.getData(path(), props.scope) ?? "")
      return (
        <div
          class="dt-pills"
          role="tablist"
          data-testid={n().testId}
          style={style()}
        >
          <For each={pills()}>
            {(pill) => (
              <button
                type="button"
                role="tab"
                aria-selected={value() === pill.id ? "true" : "false"}
                class="dt-pill"
                data-selected={value() === pill.id ? "true" : "false"}
                onClick={() => {
                  props.surface.setData(path(), pill.id)
                  props.surface.dispatch(
                    withContext(n().action as A2UIAction, { pillId: pill.id }),
                    props.scope
                  )
                }}
              >
                {pill.label}
                <Show when={pill.count !== undefined}>
                  <span class="dt-pill-count">{pill.count}</span>
                </Show>
              </button>
            )}
          </For>
        </div>
      )
    }

    case "Tabs": {
      const tabs = () =>
        (n().tabs as { id: string; label: string; child: string }[]) ?? []
      const path = () => (n().value as { path: string })?.path ?? ""
      const value = () =>
        String(
          props.surface.getData(path(), props.scope) ?? tabs()[0]?.id ?? ""
        )
      return (
        <div class="dt-col dt-gap-md" data-testid={n().testId} style={style()}>
          <div class="dt-tablist" role="tablist">
            <For each={tabs()}>
              {(tab) => (
                <button
                  type="button"
                  role="tab"
                  aria-selected={value() === tab.id ? "true" : "false"}
                  class="dt-tab"
                  data-selected={value() === tab.id ? "true" : "false"}
                  onClick={() => {
                    props.surface.setData(path(), tab.id)
                    props.surface.dispatch(
                      withContext(n().action as A2UIAction, { tabId: tab.id }),
                      props.scope
                    )
                  }}
                >
                  {tab.label}
                </button>
              )}
            </For>
          </div>
          <For each={tabs()}>
            {(tab) => <Show when={value() === tab.id}>{child(tab.child)}</Show>}
          </For>
        </div>
      )
    }

    /* --- Form controls ---------------------------------------------------- */

    case "TextField": {
      const path = () => (n().value as { path: string })?.path ?? ""
      const value = () =>
        String(props.surface.getData(path(), props.scope) ?? "")
      const [dirty, setDirty] = createSignal(false)
      const error = () =>
        dirty()
          ? runChecks(n().checks as Check[] | undefined, data(), props.scope)
          : undefined
      return (
        <div class="field" data-testid={n().testId} style={style()}>
          <label class="label" for={n().id}>
            {str(n().label)}
          </label>
          <Dynamic
            component={n().multiline ? "textarea" : "input"}
            id={n().id}
            class={n().multiline ? "textarea" : "input"}
            type={n().multiline ? undefined : ((n().type as string) ?? "text")}
            rows={n().multiline ? 4 : undefined}
            value={value()}
            placeholder={str(n().placeholder)}
            disabled={bool(n().disabled)}
            aria-invalid={error() ? "true" : undefined}
            aria-describedby={error() ? `${n().id}-error` : undefined}
            onInput={(e: { currentTarget: { value: string } }) =>
              props.surface.setData(path(), e.currentTarget.value)
            }
            onBlur={() => setDirty(true)}
          />
          <Show
            when={error()}
            fallback={
              <Show when={n().hint}>
                <p class="dt-caption">{str(n().hint)}</p>
              </Show>
            }
          >
            <p id={`${n().id}-error`} role="alert">
              {error()}
            </p>
          </Show>
        </div>
      )
    }

    case "Switch": {
      const path = () => (n().value as { path: string })?.path ?? ""
      const on = () => Boolean(props.surface.getData(path(), props.scope))
      return (
        <div
          class="dt-row-flex dt-gap-md items-center justify-between"
          data-testid={n().testId}
          style={style()}
        >
          <span class="dt-body">{str(n().label)}</span>
          <input
            type="checkbox"
            role="switch"
            class="input"
            aria-label={str(n().label)}
            checked={on()}
            data-tone={n().tone}
            disabled={bool(n().disabled)}
            onChange={() => {
              props.surface.setData(path(), !on())
              props.surface.dispatch(
                withContext(n().action as A2UIAction, { value: !on() }),
                props.scope
              )
            }}
          />
        </div>
      )
    }

    case "CheckBox": {
      const path = () => (n().value as { path: string })?.path ?? ""
      const on = () => Boolean(props.surface.getData(path(), props.scope))
      return (
        <label class="label" data-testid={n().testId} style={style()}>
          <input
            type="checkbox"
            class="input"
            checked={on()}
            disabled={bool(n().disabled)}
            onChange={() => {
              props.surface.setData(path(), !on())
              props.surface.dispatch(
                withContext(n().action as A2UIAction, { value: !on() }),
                props.scope
              )
            }}
          />
          <span class="dt-body">{str(n().label)}</span>
        </label>
      )
    }

    /* --- Feedback --------------------------------------------------------- */

    case "Progress": {
      const pct = () => Math.min(100, Math.max(0, num(n().value)))
      return (
        <div class="dt-col dt-gap-xs" data-testid={n().testId} style={style()}>
          <Show when={n().label}>
            <div class="dt-row-flex justify-between">
              <span class="dt-label">{str(n().label)}</span>
              <span class="dt-caption">{Math.round(pct())}%</span>
            </div>
          </Show>
          <div
            class="progress"
            role="progressbar"
            aria-valuenow={Math.round(pct())}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={str(n().label) || "Progress"}
          >
            <span style={{ transform: `translateX(-${100 - pct()}%)` }} />
          </div>
        </div>
      )
    }

    case "ThinkingIndicator":
      return <DittoThinking size={22} label={str(n().label) || undefined} />

    case "LoaderSweep":
      return (
        <DittoLoader
          size={40}
          label={str(n().label) || undefined}
          delayedLabel
          done={bool(n().done)}
        />
      )

    case "Skeleton": {
      const count = () => (n().count as number) ?? 3
      const shape = () => (n().shape as string) ?? "row"
      return (
        <div
          class="dt-col dt-gap-sm"
          aria-hidden="true"
          data-testid={n().testId}
        >
          <For each={Array.from({ length: count() })}>
            {() => (
              <Show
                when={shape() !== "avatar"}
                fallback={
                  <div
                    class="skeleton"
                    style={{
                      width: "40px",
                      height: "40px",
                      "border-radius": "999px",
                    }}
                  />
                }
              >
                <div
                  class="skeleton"
                  style={{
                    height:
                      shape() === "card"
                        ? "96px"
                        : shape() === "text"
                          ? "14px"
                          : "56px",
                    width: shape() === "text" ? "72%" : "100%",
                  }}
                />
              </Show>
            )}
          </For>
        </div>
      )
    }

    case "EmptyState":
      return (
        <div class="empty" data-testid={n().testId} style={style()}>
          <header>
            <Show when={n().icon}>
              <figure>
                <A2UIIcon name={n().icon as IconName} size={22} />
              </figure>
            </Show>
            <h3>{str(n().title)}</h3>
            <p>{str(n().body)}</p>
          </header>
          <Show when={n().action}>
            <footer>{child(n().action)}</footer>
          </Show>
        </div>
      )

    case "Callout":
      return (
        <div
          class="alert"
          data-variant={n().tone === "destructive" ? "destructive" : undefined}
          role={n().tone === "destructive" ? "alert" : undefined}
          data-testid={n().testId}
          style={style()}
        >
          <Show when={n().icon}>
            <A2UIIcon name={n().icon as IconName} size={16} />
          </Show>
          <h3 data-title>{str(n().title)}</h3>
          <Show when={n().body}>
            <section>{str(n().body)}</section>
          </Show>
          <Show when={n().action}>
            <footer>{child(n().action)}</footer>
          </Show>
        </div>
      )

    /* --- Overlays --------------------------------------------------------- */

    case "Sheet": {
      const path = () => (n().open as { path: string })?.path ?? ""
      const open = () => Boolean(props.surface.getData(path(), props.scope))
      return (
        <Dialog
          open={open()}
          onOpenChange={(open) => {
            if (!open) {
              props.surface.setData(path(), false)
              fire(n().onClose)
            }
          }}
        >
          <DialogContent
            hideCloseButton
            class="dt-sheet"
            aria-label={str(n().title)}
            data-testid={n().testId}
          >
            <header class="dt-sheet-header">
              <DialogTitle class="dt-title">{str(n().title)}</DialogTitle>
              <button
                type="button"
                class="dt-icon-btn"
                aria-label="Close"
                onClick={() => {
                  props.surface.setData(path(), false)
                  fire(n().onClose)
                }}
              >
                <A2UIIcon name="back" size={20} />
              </button>
            </header>
            {child(n().child)}
          </DialogContent>
        </Dialog>
      )
    }

    /* --- Luma data + disclosure ------------------------------------------ */

    case "Table": {
      const cols = () =>
        (n().columns as {
          key: string
          label: string
          align?: "start" | "end"
        }[]) ?? []
      const rowsPath = () => (n().rows as { path: string })?.path ?? ""
      const rows = createMemo(() => {
        const value = props.surface.getData(rowsPath(), props.scope)
        return Array.isArray(value) ? value : []
      })
      // A labelled chip on rows whose flag field is true, so the mark is
      // never colour or position alone.
      const flag = () => n().flag as { key: string; label: unknown } | undefined
      const flagged = (i: number) => {
        const f = flag()
        if (!f || typeof f.key !== "string" || !f.key) return false
        return props.surface.getData(f.key, `${rowsPath()}/${i}`) === true
      }
      return (
        <Show when={rows().length > 0} fallback={child(n().emptyState)}>
          {/* Overflow is contained to the table, never the page. */}
          <div class="table-container" data-testid={n().testId} style={style()}>
            <table class="table">
              <caption class="sr-only">{str(n().caption)}</caption>
              <thead>
                <tr>
                  <For each={cols()}>
                    {(col) => (
                      <th style={{ "text-align": col.align ?? "start" }}>
                        {str(col.label)}
                      </th>
                    )}
                  </For>
                </tr>
              </thead>
              <tbody>
                <For each={rows()}>
                  {(_row, i) => (
                    <tr data-flagged={flagged(i()) ? "" : undefined}>
                      <For each={cols()}>
                        {(col, c) => {
                          const cell = () =>
                            String(
                              props.surface.getData(
                                col.key,
                                `${rowsPath()}/${i()}`
                              ) ?? ""
                            )
                          return (
                            <td
                              style={{ "text-align": col.align ?? "start" }}
                              // A single short value (a time, a price, a code)
                              // reads wrong broken over two lines.
                              data-short={
                                cell().length <= SHORT_CELL ? "" : undefined
                              }
                            >
                              {cell()}
                              {/* In the first cell, so it stays in view when a
                                narrow table scrolls sideways. */}
                              <Show when={c() === 0 && flagged(i())}>
                                <span class="dt-table-flag">
                                  <A2UIIcon name="flag" size={12} />
                                  {str(flag()?.label)}
                                </span>
                              </Show>
                            </td>
                          )
                        }}
                      </For>
                    </tr>
                  )}
                </For>
              </tbody>
            </table>
          </div>
        </Show>
      )
    }

    case "Metric": {
      const series = createMemo(() => {
        const binding = n().series as { path: string } | undefined
        const value = binding
          ? props.surface.getData(binding.path, props.scope)
          : undefined
        return Array.isArray(value)
          ? value.filter((v): v is number => typeof v === "number")
          : []
      })
      // Bars start at zero when every value is positive, so a bar half as
      // tall is half as much. A series that crosses zero is scaled between its
      // own low and high instead. Either way a sliver keeps the smallest value
      // visible.
      const heights = createMemo(() => {
        const values = series()
        if (values.length === 0) return []
        const hi = Math.max(...values)
        const lo = Math.min(...values)
        if (lo >= 0) {
          return values.map((v) =>
            hi === 0 ? 4 : Math.max(4, Math.round((v / hi) * 100))
          )
        }
        return values.map((v) =>
          hi === lo ? 60 : 8 + Math.round(((v - lo) / (hi - lo)) * 92)
        )
      })
      // Anything but a known direction draws no trend, never a false "Flat".
      const trend = () => {
        const value = n().trend
        return value === "up" || value === "down" || value === "flat"
          ? value
          : undefined
      }
      const trendWord = () =>
        trend() === "up" ? "Up" : trend() === "down" ? "Down" : "Flat"
      const trendIcon = (): IconName =>
        trend() === "up" ? "up" : trend() === "down" ? "down" : "minus"
      return (
        <div class="dt-metric" data-testid={n().testId} style={style()}>
          <p class="dt-label dt-muted">{str(n().label)}</p>
          <p class="dt-metric-value">{str(n().value)}</p>
          <div class="dt-row-flex dt-gap-sm items-center flex-wrap">
            <Show when={trend()}>
              <span class="dt-metric-trend">
                <A2UIIcon name={trendIcon()} size={14} />
                {trendWord()}
              </span>
            </Show>
            <Show when={bool(n().estimate)}>
              <span class="badge" data-variant="outline">
                Estimate
              </span>
            </Show>
          </div>
          <Show when={heights().length > 0}>
            <div
              class="dt-metric-bars"
              role="img"
              aria-label={`${str(n().label)}: ${series().join(", ")}`}
            >
              <For each={heights()}>
                {(h) => <span style={{ height: `${h}%` }} />}
              </For>
            </div>
          </Show>
          <Show when={n().detail}>
            <p class="dt-caption dt-muted">{str(n().detail)}</p>
          </Show>
        </div>
      )
    }

    case "Timeline": {
      type TimelineItem = {
        when: string
        datetime: string
        title: string
        detail?: string
        tone?: "positive" | "caution" | "negative"
      }
      const itemsPath = () => (n().items as { path: string })?.path ?? ""
      const items = createMemo(() => {
        const value = props.surface.getData(itemsPath(), props.scope)
        // An event without its date words, machine date and title would draw
        // a blank row, so it is left out (and an all-blank list is empty).
        return Array.isArray(value)
          ? value.filter(
              (item): item is TimelineItem =>
                typeof item === "object" &&
                item !== null &&
                typeof item.when === "string" &&
                typeof item.datetime === "string" &&
                typeof item.title === "string"
            )
          : []
      })
      return (
        <Show when={items().length > 0} fallback={child(n().emptyState)}>
          <ol class="dt-timeline" data-testid={n().testId} style={style()}>
            <For each={items()}>
              {(item) => (
                <li data-tone={item.tone}>
                  <time class="dt-caption dt-muted" datetime={item.datetime}>
                    {item.when}
                  </time>
                  <div class="dt-row-flex dt-gap-sm items-center">
                    <h4 class="dt-timeline-title">{item.title}</h4>
                    {/* A tone the catalog does not know draws no chip. */}
                    <Show
                      when={
                        item.tone && Object.hasOwn(TONE_CHIP, item.tone)
                          ? item.tone
                          : undefined
                      }
                    >
                      {(tone) => <ToneChip tone={tone()} />}
                    </Show>
                  </div>
                  <Show when={item.detail}>
                    <p class="dt-caption">{item.detail}</p>
                  </Show>
                </li>
              )}
            </For>
          </ol>
        </Show>
      )
    }

    case "Accordion":
      return (
        <div class="accordion" data-testid={n().testId} style={style()}>
          <For
            each={
              (n().items as {
                id: string
                label: string
                child: string
                open?: boolean
              }[]) ?? []
            }
          >
            {(item) => (
              <details open={item.open}>
                <summary>
                  {str(item.label)}
                  <A2UIIcon name="forward" size={16} />
                </summary>
                <div>{child(item.child)}</div>
              </details>
            )}
          </For>
        </div>
      )

    case "Select": {
      const path = () => (n().value as { path: string })?.path ?? ""
      const value = () =>
        String(props.surface.getData(path(), props.scope) ?? "")
      return (
        <div class="field" data-testid={n().testId} style={style()}>
          <label class="label" for={n().id}>
            {str(n().label)}
          </label>
          <select
            id={n().id}
            class="select"
            disabled={bool(n().disabled)}
            onChange={(e) => {
              props.surface.setData(path(), e.currentTarget.value)
              props.surface.dispatch(
                withContext(n().action as A2UIAction, {
                  value: e.currentTarget.value,
                }),
                props.scope
              )
            }}
          >
            <For
              each={(n().options as { value: string; label: string }[]) ?? []}
            >
              {(option) => (
                <option
                  value={option.value}
                  selected={value() === option.value}
                >
                  {str(option.label)}
                </option>
              )}
            </For>
          </select>
          <Show when={n().hint}>
            <p>{str(n().hint)}</p>
          </Show>
        </div>
      )
    }

    case "RadioGroup": {
      const path = () => (n().value as { path: string })?.path ?? ""
      const value = () =>
        String(props.surface.getData(path(), props.scope) ?? "")
      return (
        <fieldset class="fieldset" data-testid={n().testId} style={style()}>
          <legend data-variant="label">{str(n().label)}</legend>
          <div role="radiogroup" class="dt-col dt-gap-sm">
            <For
              each={
                (n().options as {
                  value: string
                  label: string
                  description?: string
                }[]) ?? []
              }
            >
              {(option) => (
                <label class="label dt-radio">
                  <input
                    type="radio"
                    class="input"
                    name={n().id}
                    checked={value() === option.value}
                    onChange={() => {
                      props.surface.setData(path(), option.value)
                      props.surface.dispatch(
                        withContext(n().action as A2UIAction, {
                          value: option.value,
                        }),
                        props.scope
                      )
                    }}
                  />
                  <span class="dt-col dt-gap-xs">
                    <span>{str(option.label)}</span>
                    <Show when={option.description}>
                      <span class="dt-caption">{str(option.description)}</span>
                    </Show>
                  </span>
                </label>
              )}
            </For>
          </div>
        </fieldset>
      )
    }

    case "Badge":
      return (
        <span
          class="badge"
          data-variant={(n().variant as string) ?? "secondary"}
          data-testid={n().testId}
        >
          {str(n().label)}
        </span>
      )

    case "Kbd":
      return (
        <span
          class="dt-row-flex dt-gap-xs items-center"
          data-testid={n().testId}
        >
          <For each={(n().keys as string[]) ?? []}>
            {(key) => <kbd class="kbd">{key}</kbd>}
          </For>
        </span>
      )

    case "ButtonGroup":
      return (
        <div
          class="button-group"
          role="group"
          data-testid={n().testId}
          style={style()}
        >
          <For each={(n().children as string[]) ?? []}>{(id) => child(id)}</For>
        </div>
      )

    case "Breadcrumb": {
      const items = () => (n().items as { id: string; label: string }[]) ?? []
      return (
        <nav
          class="breadcrumb"
          aria-label="Breadcrumb"
          data-testid={n().testId}
        >
          <ol>
            <For each={items()}>
              {(item, i) => (
                <li>
                  {/* The last entry is the current location, not a link. */}
                  <Show
                    when={i() < items().length - 1}
                    fallback={
                      <span aria-current="page">{str(item.label)}</span>
                    }
                  >
                    <button
                      type="button"
                      onClick={() =>
                        props.surface.dispatch(
                          withContext(n().action as A2UIAction, {
                            itemId: item.id,
                          }),
                          props.scope
                        )
                      }
                    >
                      {str(item.label)}
                    </button>
                  </Show>
                </li>
              )}
            </For>
          </ol>
        </nav>
      )
    }

    /* --- Brand ------------------------------------------------------------ */

    case "Wordmark":
      return (
        <DittoLogo
          size={((n().size as string) ?? "lg") as "sm" | "md" | "lg"}
          wink={bool(n().wink)}
        />
      )

    case "BrandWave":
      return (
        <div class="dt-brandwave" data-testid={n().testId} style={style()}>
          <BrandWaveBanner
            variant={
              ((n().variant as string) ?? "banner") as "banner" | "square"
            }
            animated={n().animated !== false}
            autoplay={n().animated !== false}
            showReplay={false}
          />
          {/* Authored content overlays the selected animated or still kit field. */}
          <Show when={n().child}>
            <div class="dt-brandwave-overlay">
              {child(n().child, { noCard: true })}
            </div>
          </Show>
        </div>
      )

    case "ActivityIsland": {
      const expanded = () => bool(n().expanded)
      return (
        <div class="dt-col dt-gap-none items-center" data-testid={n().testId}>
          <div class="dt-island" role="status">
            <A2UIIcon
              name={STATUS_ICON[(n().status as StatusValue) ?? "working"]}
              size={14}
            />
            <span>{str(n().activity)}</span>
            {child(n().action)}
          </div>
          {/* Expanded detail grows beneath while the screen stays stable. */}
          <Show when={expanded() && n().detail}>
            <div class="dt-island-detail" style={{ width: "100%" }}>
              {child(n().detail, { noCard: true })}
            </div>
          </Show>
        </div>
      )
    }

    default:
      return <RenderError message={`unknown component "${n().component}"`} />
  }
}

/** Merge extra context into an event action without mutating the original. */
function withContext(
  action: A2UIAction | undefined,
  extra: Record<string, unknown>
): A2UIAction | undefined {
  if (!action) return undefined
  if ("event" in action) {
    return {
      event: {
        ...action.event,
        context: { ...(action.event.context ?? {}), ...extra },
      },
    }
  }
  return action
}

export interface A2UISurfaceProps {
  surface: Surface
  class?: string
  /** Force a theme; omit to inherit the V2 shell's `html.dark` state. */
  theme?: "light" | "dark"
  /**
   * Mark this surface as a rich object rendered inside a conversation. It
   * then takes V2's light chat-card material in BOTH shell themes and the
   * 24px conversation-card radius, matching `[data-chat-inline-card]`.
   */
  conversation?: boolean
  /**
   * Resolves model-supplied fileIds to real files the viewer owns. Omit and
   * every media/file component renders as unavailable — no network access.
   */
  files?: FileRefHost
  /**
   * How prominent this surface is. `attention` is for a card that is asking
   * rather than reporting — it gets emphasis so it does not read as one more
   * inline block. Comes from the validated wire field, never from the agent.
   */
  placement?: "inline" | "attention"
  /**
   * What KIND of thing the card is, which changes how it reads:
   *   review   — a decision to make (default emphasis)
   *   choice   — the options are the point
   *   status   — reporting progress, not asking
   *   receipt  — a record of something already done, so it recedes
   */
  presentation?: "review" | "choice" | "status" | "receipt"
  /**
   * The surface renders inside the V2 shell, which already supplies the --app-*
   * tokens. The portal scope is then left off: under a brand-kit theme it
   * makes `--app-ink` read `--ditto-ink` on the same element where this
   * surface defines `--ditto-ink` from `--app-ink`, a cycle that empties every
   * token derived from them (foreground, muted, chip fills).
   */
  inShell?: boolean
}

/** Root of an A2UI surface. A V2 portal surface that owns its theme scope. */
export function A2UISurface(props: A2UISurfaceProps) {
  // Component styles live outside the global sheet; see a2uiComponentStyles.
  onCleanup(holdA2UIComponentStyles())
  // A function, not a value: Solid resolves context at creation time, so the
  // tree must be built INSIDE the provider below to see the file host.
  const content = () => (
    <div
      // `portal-scope` resolves the --app-* tokens when this renders
      // outside the shell (portals, docs, exports).
      class={cn(
        "ditto-a2ui",
        !props.inShell && "portal-scope",
        props.theme === "dark" && "dark",
        props.class
      )}
      data-chat-inline-card={props.conversation ? "" : undefined}
      data-placement={props.placement}
      data-presentation={props.presentation}
    >
      <Show
        when={props.surface.state.rootId}
        fallback={
          <div class="dt-empty dt-caption">No surface content yet.</div>
        }
      >
        {(rootId) => <A2UINode id={rootId()} surface={props.surface} />}
      </Show>
    </div>
  )

  // Without a host, media/file components resolve to nothing and render inert
  // placeholders — the safe default for tests, docs, and exports.
  return (
    <Show when={props.files} fallback={content()}>
      {(host) => <FileRefProvider value={host()}>{content()}</FileRefProvider>}
    </Show>
  )
}

export default A2UISurface
