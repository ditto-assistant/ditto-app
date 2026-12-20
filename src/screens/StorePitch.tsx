import { createSignal, For, Show } from "solid-js"
import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  Check,
  Layers,
  MessageSquareText,
  Play,
  Plus,
  Quote,
  Sparkles,
} from "lucide-solid"
import type { z } from "zod"
import type { storePageSchema } from "@/api/partnerStorefront"
import PixelAvatar, { storedPixelLook } from "@/components/shell/PixelAvatar"
import gmail from "@/components/apps/google-icons/gmail.svg?url"
import calendar from "@/components/apps/google-icons/google-calendar.svg?url"
import sheets from "@/components/apps/google-icons/google-sheets.svg?url"
import docs from "@/components/apps/google-icons/google-docs.svg?url"
import drive from "@/components/apps/google-icons/google-drive.svg?url"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"

type Page = z.infer<typeof storePageSchema>
type Block = NonNullable<Page["showcase"]["sections"]>[number]
function setup() {
  document.getElementById("setup")?.scrollIntoView?.()
  document.getElementById("setup")?.focus({ preventScroll: true })
}

function Mark(props: { name: string }) {
  return (
    <span aria-hidden="true" class="store-mark">
      {props.name
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((word) => Array.from(word)[0])
        .join("")
        .toUpperCase()}
    </span>
  )
}

type Card = Block["items"][number]
const googleMarks = new Map([
  ["gmail", gmail],
  ["googlecalendar", calendar],
  ["googledocs", docs],
  ["googledrive", drive],
  ["googlesheets", sheets],
])
function Face(props: { card: Card; size: number }) {
  return (
    <PixelAvatar
      id={props.card.title}
      name={props.card.title}
      size={props.size}
      variant={props.card.avatar?.variant}
      pixelLook={storedPixelLook(props.card.avatar)}
    />
  )
}
function ProductDemo(props: { copy: Page["showcase"] }) {
  const [selected, select] = createSignal(0)
  const current = () => props.copy.demos?.[selected()] ?? props.copy.demos?.[0]
  const card = () =>
    props.copy.sections
      ?.find((s) => s.kind === "agents")
      ?.items.find((a) => a.title === current()?.agent)
  return (
    <Show when={current()}>
      {(demo) => (
        <section class="pitch-demo" id="pitch-demo" aria-label="Product demo">
          <div>
            <p class="pitch-label">
              <Play size={14} /> Interactive demo
            </p>
            <h2>See it in action</h2>
            <div class="pitch-choices">
              <For each={props.copy.demos}>
                {(entry, i) => (
                  <button
                    type="button"
                    aria-pressed={entry === demo() ? "true" : "false"}
                    onClick={() => select(i())}
                  >
                    {entry.title}
                    <ArrowUpRight size={18} />
                  </button>
                )}
              </For>
            </div>
          </div>
          <div class="pitch-window" aria-live="polite">
            <div class="pitch-window-title">
              <span aria-hidden="true">● ● ●</span>Sample conversation
            </div>
            <p class="pitch-prompt">{demo().prompt}</p>
            <div class="pitch-speaker">
              <Show when={card()}>{(a) => <Face card={a()} size={48} />}</Show>
              {demo().agent}
            </div>
            <p class="pitch-answer">{demo().response}</p>
          </div>
        </section>
      )}
    </Show>
  )
}
function Proof(props: { copy: Page["showcase"] }) {
  return (
    <Show when={props.copy.testimonials?.length}>
      <section class="pitch-proof" aria-label="Customer testimonials">
        <p class="store-tag">From customers</p>
        <div>
          <For each={props.copy.testimonials}>
            {(review) => (
              <figure>
                <Quote aria-hidden="true" size={28} />
                <blockquote>{review.quote}</blockquote>
                <figcaption>{review.attribution}</figcaption>
              </figure>
            )}
          </For>
        </div>
      </section>
    </Show>
  )
}
function BlockView(props: { block: Block }) {
  const kind = () => props.block.kind
  return (
    <section class="store-section" data-kind={kind()}>
      <Show when={kind() === "agents" || kind() === "connectors"}>
        <p class="store-tag">
          {kind() === "agents" ? "Included agents" : "Works with"}
        </p>
      </Show>
      <h2>{props.block.title}</h2>
      <Show when={kind() === "connectors"}>
        <p>
          Connect your own accounts after setup. Access and subscriptions are
          separate.
        </p>
      </Show>
      <div class="store-cards">
        <For each={props.block.items}>
          {(item, index) => (
            <Show
              when={kind() !== "faq"}
              fallback={
                <details>
                  <summary>
                    {item.title}
                    <Plus size={20} />
                  </summary>
                  <p>{item.description}</p>
                </details>
              }
            >
              <article>
                <Show when={kind() === "agents"}>
                  <div class="pitch-portrait">
                    <Face card={item} size={96} />
                  </div>
                </Show>
                <Show when={kind() === "connectors"}>
                  <ConnectorLogo
                    logoUrl={googleMarks.get(
                      item.title.toLowerCase().replace(/[ _-]/g, "")
                    )}
                    provider={item.title.toLowerCase().replaceAll(" ", "_")}
                    size={34}
                  />
                </Show>
                <Show when={kind() === "steps"}>
                  <span class="store-number">0{index() + 1}</span>
                </Show>
                <Show when={kind() === "examples"}>
                  <MessageSquareText size={23} />
                </Show>
                <Show when={kind() === "benefits"}>
                  <Check size={23} />
                </Show>
                <h3>{item.title}</h3>
                <p>{item.description}</p>
              </article>
            </Show>
          )}
        </For>
      </div>
    </section>
  )
}

export function StorePitch(props: Pick<Page, "showcase" | "spaces">) {
  const copy = () => props.showcase
  const first = (kind: Block["kind"]) =>
    copy().sections?.find((section) => section.kind === kind)?.items[0]
  const agent = () => first("agents")
  const example = () => first("examples")
  const demo = () => copy().demos?.[0]
  const featured = () =>
    copy()
      .sections?.find((s) => s.kind === "agents")
      ?.items.find((a) => a.title === demo()?.agent) ?? agent()
  const count = () => props.spaces.reduce((sum, s) => sum + s.agents, 0)
  return (
    <>
      <header class="store-header">
        <div>
          <Mark name={copy().builtByName} />
          {copy().builtByName}
        </div>
        <span>
          <Layers size={17} />
          Built on Ditto
        </span>
      </header>
      <section class="store-hero">
        <div>
          <Show when={copy().subtitle}>
            <p class="store-tag">{copy().subtitle}</p>
          </Show>
          <h1>{copy().headline}</h1>
          <p class="store-lede">{copy().summary}</p>
          <button type="button" class="store-button" onClick={setup}>
            {copy().ctaLabel || "Get this workspace"} <ArrowRight size={19} />
          </button>
          <Show when={demo()}>
            <button
              type="button"
              class="pitch-watch"
              onClick={() =>
                document.getElementById("pitch-demo")?.scrollIntoView()
              }
            >
              <Play size={16} />
              Explore the demo
            </button>
          </Show>
        </div>
        <div class="store-art">
          <svg
            viewBox="0 0 500 460"
            preserveAspectRatio="xMidYMid slice"
            aria-hidden="true"
          >
            <circle cx="359" cy="113" r="74" fill="#fff7c5" />
            <path
              d="M0 163 Q115 65 270 202 T510 180 V460 H0Z"
              fill="var(--store-accent)"
              opacity=".22"
            />
            <path
              d="M0 299 Q109 324 229 202 T500 132 V460 H0Z"
              fill="var(--store-accent)"
              opacity=".44"
            />
            <path
              d="M0 147 C197 180 215 401 500 259 V460 H0Z"
              fill="var(--store-accent)"
              opacity=".8"
            />
            <path
              d="M0 401 Q110 332 236 345 T500 238 V460 H0Z"
              fill="var(--store-ink)"
            />
          </svg>
          <div class="store-demo">
            <Show when={demo()?.prompt ?? example()?.description}>
              {(item) => <div class="store-bubble">{item()}</div>}
            </Show>
            <div class="store-sample">
              <div>
                <Show when={featured()} fallback={<Sparkles size={22} />}>
                  {(a) => <Face card={a()} size={48} />}
                </Show>
                <strong>{featured()?.title ?? copy().builtByName}</strong>
              </div>
              <p>
                {demo()?.response ??
                  featured()?.description ??
                  copy().highlights[0]?.title ??
                  "A ready-to-use Ditto workspace of your own."}
              </p>
              <div class="store-meta">
                <Layers size={15} />
                {props.spaces.length}{" "}
                {props.spaces.length === 1 ? "Space" : "Spaces"} · {count()}{" "}
                {count() === 1 ? "agent" : "agents"}
              </div>
            </div>
          </div>
        </div>
      </section>
      <ProductDemo copy={copy()} />
      <Show when={copy().highlights.length}>
        <div class="store-highlights">
          <For each={copy().highlights}>
            {(h) => (
              <div>
                <h3>{h.title}</h3>
                <p>{h.description}</p>
              </div>
            )}
          </For>
        </div>
      </Show>
      <For each={copy().sections}>{(block) => <BlockView block={block} />}</For>
      <Proof copy={copy()} />
      <div class="store-end">
        <ArrowDown size={22} />
      </div>
    </>
  )
}
