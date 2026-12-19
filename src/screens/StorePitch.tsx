import { For, Show } from "solid-js"
import {
  ArrowDown,
  ArrowRight,
  Check,
  Layers,
  MessageSquareText,
  Plus,
  Sparkles,
} from "lucide-solid"
import type { z } from "zod"
import type { storePageSchema } from "@/api/partnerStorefront"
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
                  <Mark name={item.title} />
                </Show>
                <Show when={kind() === "connectors"}>
                  <ConnectorLogo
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
            <Show when={example()}>
              {(item) => <div class="store-bubble">{item().description}</div>}
            </Show>
            <div class="store-sample">
              <div>
                <Show when={agent()} fallback={<Sparkles size={22} />}>
                  {(a) => <Mark name={a().title} />}
                </Show>
                <strong>{agent()?.title ?? copy().builtByName}</strong>
              </div>
              <p>
                {agent()?.description ??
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
      <div class="store-end">
        <ArrowDown size={22} />
      </div>
    </>
  )
}
