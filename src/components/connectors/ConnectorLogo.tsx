import { MessageCircle } from "lucide-solid"
import { Component, createEffect, createSignal, Show } from "solid-js"
import grokSvg from "@lobehub/icons-static-svg/icons/grok.svg?raw"
import claudeColorSvg from "@lobehub/icons-static-svg/icons/claude-color.svg?raw"
import cursorSvg from "@lobehub/icons-static-svg/icons/cursor.svg?raw"
import geminiColorSvg from "@lobehub/icons-static-svg/icons/gemini-color.svg?raw"
import opencodeSvg from "@lobehub/icons-static-svg/icons/opencode.svg?raw"
import antigravitySvg from "@lobehub/icons-static-svg/icons/antigravity.svg?raw"
import openaiSvg from "@lobehub/icons-static-svg/icons/openai.svg?raw"
import googleSvg from "@lobehub/icons-static-svg/icons/google.svg?raw"
import discordSvg from "./brand-icons/discord.svg?raw"
import dittoSvg from "./brand-icons/ditto.svg?raw"
import githubSvg from "./brand-icons/github.svg?raw"
import googleMessagesSvg from "./brand-icons/googlemessages.svg?raw"
import grokbotSvg from "./brand-icons/grokbot.svg?raw"
import messengerSvg from "./brand-icons/messenger.svg?raw"
import signalSvg from "./brand-icons/signal.svg?raw"
import slackSvg from "./brand-icons/slack.svg?raw"
import telegramSvg from "./brand-icons/telegram.svg?raw"
import whatsappSvg from "./brand-icons/whatsapp.svg?raw"
import xSvg from "./brand-icons/x.svg?raw"
import {
  brandedConnectorForKey,
  brandedConnectorLogoURL,
} from "@/lib/brandedConnectors"
import { cn } from "@/lib/utils"
import type { JSX } from "@solidjs/web"

// Brand logo map keyed by connector logoKey/provider id. The chat-app brand
// glyphs are bundled locally (the @lobehub/icons-static-svg package ships AI
// *model* brand logos — OpenAI, Gemini, Meta, etc. — not chat-app logos, so it
// can't supply WhatsApp/Slack/Telegram/etc.). Add a new entry here to give a
// provider its first-party logo; anything unmapped falls back to a lucide glyph.
const BRAND_SVGS: Record<string, string> = {
  telegram: telegramSvg,
  // Monochrome by design: the Octocat path uses currentColor so it reads on
  // both themes, unlike the full-color chat marks below.
  github: githubSvg,
  googlemessages: googleMessagesSvg,
  whatsapp: whatsappSvg,
  slack: slackSvg,
  discord: discordSvg,
  signal: signalSvg,
  messenger: messengerSvg,
  google: googleSvg,
  // Monochrome by design (uses currentColor to adapt to light/dark themes).
  x: xSvg,
  twitter: xSvg,
}

const MCP_BRAND_SVGS: Record<string, string> = {
  grok: grokSvg,
  grokbot: grokbotSvg,
  // OpenAI/Codex uses the recognizable ChatGPT/OpenAI blossom mark.
  codex: openaiSvg,
  chatgpt: openaiSvg,
  claude: claudeColorSvg,
  "claude-code": claudeColorSvg,
  cursor: cursorSvg,
  gemini: geminiColorSvg,
  opencode: opencodeSvg,
  antigravity: antigravitySvg,
  openai: openaiSvg,
  // The heyditto CLI (DITTO-3930). Monochrome: the sculpted D symbol from
  // the brand kit, drawn in currentColor so it reads on both themes.
  ditto: dittoSvg,
}

const BRAND_IMAGES: Record<string, string> = {
  groupme: "/assets/integrations/groupme.png",
  teamsnap: "/assets/integrations/teamsnap-icon.png",
  // HighLevel's official mark (see public/assets/integrations/README.md).
  // `mcp-highlevel` is its Connectors entry and chat discovery slug.
  highlevel: "/assets/integrations/highlevel-mark.svg",
  "mcp-highlevel": "/assets/integrations/highlevel-mark.svg",
  // Other branded connectors' logos come from the API (`logoUrl`), never
  // from here: see lib/brandedConnectors.ts.
}

/**
 * True when a chat-app key has its own bundled logo (not the generic glyph),
 * so a row can rely on the logo alone to say which app it is.
 */
export function hasConnectorBrand(key: string | undefined): boolean {
  const normalized = key?.trim().toLowerCase()
  return Boolean(
    normalized &&
    (Object.hasOwn(BRAND_SVGS, normalized) ||
      Object.hasOwn(BRAND_IMAGES, normalized) ||
      brandedLogo(normalized))
  )
}

/** A branded connector's API-served logo, when the key names one. */
const brandedLogo = (key: string | undefined) =>
  brandedConnectorLogoURL(brandedConnectorForKey(key))

function resolveBrandSvg(
  key: string | undefined,
  mcpClient = false
): string | undefined {
  if (!key) return undefined
  const normalized = key.toLowerCase()
  if (mcpClient && Object.hasOwn(MCP_BRAND_SVGS, normalized))
    return MCP_BRAND_SVGS[normalized]
  return Object.hasOwn(BRAND_SVGS, normalized)
    ? BRAND_SVGS[normalized]
    : undefined
}

/**
 * Whether a provider has a first-party brand mark bundled here. A surface that
 * would otherwise draw a remote catalog icon (Composio's) prefers this one, so
 * Slack shows the same official mark everywhere rather than whatever the
 * catalog returns, or the generic fallback when its icon fails (DITTO-2572).
 */
export function hasBundledBrandLogo(key: string | undefined): boolean {
  if (resolveBrandSvg(key)) return true
  const normalized = key?.trim().toLowerCase()
  // A branded connector's logo counts: it is the partner's own mark too.
  return (
    !!normalized &&
    (Object.hasOwn(BRAND_IMAGES, normalized) || !!brandedLogo(normalized))
  )
}

/**
 * Strip the vendored `role="img"` off a brand glyph before it is injected.
 *
 * Every file in `brand-icons/` ships with `role="img"` on its root `<svg>` and
 * no title of its own — that is how brand sites publish them. Injected as-is
 * the result is an unnamed image node (a WCAG 1.1.1 failure) nested inside the
 * wrapper that already carries the real name, so assistive tech sees two
 * images where the design has one.
 *
 * Normalising here rather than editing the seven asset files keeps the fix
 * durable: re-vendoring a logo from its brand source cannot reintroduce the
 * defect.
 */
export function presentationalSvg(markup: string): string {
  return markup.replace(/<svg\b[^>]*>/i, (openTag) => {
    const stripped = openTag.replace(/\srole=(["'])[^"']*\1/gi, "")
    if (/\saria-hidden=/i.test(stripped)) return stripped
    return stripped.replace(/\/?>$/, (end) => ` aria-hidden="true"${end}`)
  })
}

/**
 * Wrap a glyph's drawing in one `<g data-sway>` group, so a working agent
 * avatar can rock the drawing inside the SVG (repainted as vectors) rather
 * than transform the HTML box (resampled as a bitmap, DITTO-1901).
 * Self-closing or unrecognised markup is returned unchanged.
 */
export function swayableSvg(markup: string): string {
  const open = /<svg\b[^>]*>/i.exec(markup)
  const close = markup.lastIndexOf("</svg>")
  if (!open || open[0].endsWith("/>") || close < open.index + open[0].length)
    return markup
  const start = open.index + open[0].length
  return `${markup.slice(0, start)}<g data-sway="">${markup.slice(start, close)}</g>${markup.slice(close)}`
}

interface ConnectorLogoProps {
  /** Adjacent text already names the logo. */
  decorative?: boolean
  /** Only opted-in MCP contact surfaces enable client-specific marks. */
  mcpClient?: boolean
  /** Group the glyph's drawing so an agent avatar can rock it (`swayableSvg`). */
  swayable?: boolean
  /** Brand key: a connector's logoKey, falling back to its provider/id. */
  logoKey?: string
  /**
   * A logo the API serves (a branded connector's, lib/brandedConnectors.ts).
   * Drawn in preference to any bundled mark.
   */
  logoUrl?: string
  provider?: string
  /** Pixel size of the inner glyph (default 24). */
  size?: number
  /** Render inside a circular avatar with a subtle border + surface. */
  avatar?: boolean
  /** Avatar diameter when `avatar` is set (default size + 16). */
  avatarSize?: number
  class?: string
  "aria-label"?: string
}

/**
 * Renders a connector's brand logo. Given a provider/logoKey it draws the
 * bundled brand SVG; unmapped providers fall back to a neutral lucide chat
 * glyph so a newly-scaffolded server-side connector still renders cleanly.
 * With `avatar`, wraps the glyph in a circular surface — this is how a
 * connected chat-app agent shows its brand logo instead of the robot face.
 */
const ConnectorLogo: Component<ConnectorLogoProps> = (props) => {
  // The API-served logo: given, or a branded connector the key names. If it
  // fails to load, the bundled mark or the neutral glyph takes its place.
  const served = (): string | undefined =>
    props.logoUrl ?? brandedLogo(props.logoKey) ?? brandedLogo(props.provider)
  const [servedFailed, setServedFailed] = createSignal(false)
  createEffect(served, () => {
    setServedFailed(false)
  })
  const usingServed = () => !!served() && !servedFailed()
  const svg = (): string | undefined =>
    usingServed()
      ? undefined
      : (resolveBrandSvg(props.logoKey, props.mcpClient) ??
        resolveBrandSvg(props.provider, props.mcpClient))
  const label = (): string =>
    props["aria-label"] ?? `${props.provider ?? props.logoKey ?? "app"} logo`
  const glyphSize = (): number => props.size ?? 24
  const image = (): string | undefined => {
    if (usingServed()) return served()
    for (const value of [props.logoKey, props.provider]) {
      const key = value?.trim().toLowerCase()
      if (key && Object.hasOwn(BRAND_IMAGES, key)) return BRAND_IMAGES[key]
    }
    return undefined
  }

  // `named` is false when an ancestor already carries the image role and its
  // label — the avatar wrapper below. Nesting a second named image inside the
  // first describes one logo twice.
  const glyph = (named: boolean): JSX.Element => (
    <Show
      when={svg()}
      fallback={
        <Show
          when={image()}
          fallback={
            <MessageCircle
              size={glyphSize()}
              class="text-muted-foreground"
              aria-hidden="true"
            />
          }
        >
          <img
            src={image()}
            width={glyphSize()}
            height={glyphSize()}
            alt={named ? label() : ""}
            aria-hidden={named ? undefined : "true"}
            onError={() => {
              if (usingServed()) setServedFailed(true)
            }}
          />
        </Show>
      }
    >
      {(content) => (
        <span
          innerHTML={
            props.swayable
              ? swayableSvg(presentationalSvg(content()))
              : presentationalSvg(content())
          }
          class={cn(
            "inline-flex items-center justify-center align-middle [&>svg]:h-full [&>svg]:w-full",
            props.mcpClient && "shrink-0"
          )}
          style={{ width: `${glyphSize()}px`, height: `${glyphSize()}px` }}
          role={named ? "img" : undefined}
          aria-label={named ? label() : undefined}
          aria-hidden={named ? undefined : "true"}
        />
      )}
    </Show>
  )

  return (
    <Show when={props.avatar} fallback={<>{glyph(!props.decorative)}</>}>
      <span
        class={cn(
          "inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border bg-background",
          props.class
        )}
        style={{
          width: `${props.avatarSize ?? glyphSize() + 16}px`,
          height: `${props.avatarSize ?? glyphSize() + 16}px`,
        }}
        role={props.decorative ? undefined : "img"}
        aria-label={props.decorative ? undefined : label()}
        aria-hidden={props.decorative ? "true" : undefined}
      >
        {glyph(false)}
      </span>
    </Show>
  )
}

export default ConnectorLogo
