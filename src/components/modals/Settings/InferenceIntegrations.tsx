import { Check, ClipboardCopy } from "lucide-solid"
import { type Component, createMemo, createSignal, For, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { msg, T, useT } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import { cn } from "@/lib/utils"

export type IntegrationID =
  | "cline"
  | "cursor"
  | "claude-code"
  | "codex"
  | "vercel"
  | "openai"
  | "curl"

interface IntegrationSnippet {
  id: IntegrationID
  label: string
  /** Breadcrumb shown above the snippet, e.g. "VS Code → Cline settings". */
  path?: string
  /** Optional caveat rendered under the snippet. */
  note?: string
  lines: (
    baseUrl: string,
    apiRoot: string,
    model: string,
    key: string
  ) => string[]
}

const INTEGRATIONS: IntegrationSnippet[] = [
  {
    id: "cline",
    label: "Cline",
    path: "VS Code → Cline settings → OpenAI Compatible",
    lines: (baseUrl, _root, model, key) => [
      `API Provider     OpenAI Compatible`,
      `Base URL         ${baseUrl}`,
      `API Key          ${key}`,
      `Model            ${model}`,
    ],
  },
  {
    id: "cursor",
    label: "Cursor",
    path: "Cursor → Settings → Models → OpenAI API key",
    lines: (baseUrl, _root, model, key) => [
      `OpenAI API Key          ${key}`,
      `Override base URL       ${baseUrl}`,
      `Custom model            ${model}`,
    ],
  },
  {
    id: "claude-code",
    label: "Claude Code",
    path: "Terminal → ANTHROPIC_BASE_URL points at the Ditto Messages route",
    lines: (_baseUrl, root, _model, key) => [
      `export ANTHROPIC_BASE_URL=${root}`,
      `export ANTHROPIC_API_KEY=${key}`,
      `claude`,
    ],
  },
  {
    id: "codex",
    label: "Codex CLI",
    path: "~/.codex/config.toml, then export the key and run codex",
    lines: (baseUrl, _root, model, key) => [
      `# ~/.codex/config.toml`,
      `model = "${model}"`,
      `model_provider = "ditto"`,
      ``,
      `[model_providers.ditto]`,
      `name = "Ditto"`,
      `base_url = "${baseUrl}"`,
      `env_key = "DITTO_API_KEY"`,
      `wire_api = "chat"`,
      ``,
      `# shell`,
      `export DITTO_API_KEY=${key}`,
      `codex`,
    ],
  },
  {
    id: "vercel",
    label: "Vercel AI SDK",
    lines: (baseUrl, _root, model, key) => [
      `import { createOpenAI } from "@ai-sdk/openai"`,
      `import { streamText } from "ai"`,
      ``,
      `const ditto = createOpenAI({ baseURL: "${baseUrl}", apiKey: "${key}" })`,
      `const result = streamText({`,
      `  model: ditto.chat("${model}"),`,
      `  prompt: "What was I working on last week?",`,
      `})`,
    ],
  },
  {
    id: "openai",
    label: "OpenAI SDK",
    lines: (baseUrl, _root, model, key) => [
      `from openai import OpenAI`,
      ``,
      `client = OpenAI(base_url="${baseUrl}", api_key="${key}")`,
      `reply = client.chat.completions.create(`,
      `    model="${model}",`,
      `    messages=[{"role": "user", "content": "What was I working on last week?"}],`,
      `)`,
      `print(reply.choices[0].message.content)`,
    ],
  },
  {
    id: "curl",
    label: "curl",
    lines: (baseUrl, _root, model, key) => [
      `curl ${baseUrl}/chat/completions \\`,
      `  -H "Authorization: Bearer ${key}" \\`,
      `  -H "Content-Type: application/json" \\`,
      `  -d '{"model":"${model}","stream":true,"messages":[{"role":"user","content":"What was I working on last week?"}]}'`,
    ],
  },
]

/** Copy-to-clipboard text for a snippet. */
export const KEY_PLACEHOLDER = "<paste your endpoint key>"

export function integrationText(
  id: IntegrationID,
  baseUrl: string,
  model: string,
  key: string = KEY_PLACEHOLDER
): string {
  const snippet = INTEGRATIONS.find((s) => s.id === id) ?? INTEGRATIONS[0]
  return snippet.lines(baseUrl, apiRootOf(baseUrl), model, key).join("\n")
}

/** "https://api.heyditto.ai/v1" → "https://api.heyditto.ai". */
export function apiRootOf(baseUrl: string): string {
  return baseUrl.replace(/\/v1\/?$/, "")
}

/**
 * Easy integrations: point Cline, Cursor, Claude Code, the Vercel AI SDK, the
 * OpenAI SDK or curl at the Ditto gateway. One base URL, no rewrites.
 */
const InferenceIntegrations: Component<{
  baseUrl: string
  model: string
  /** Plaintext key to embed; falls back to a placeholder. */
  apiKey?: string
}> = (props) => {
  const t = useT()
  const [active, setActive] = createSignal<IntegrationID>("cline")
  const [copied, setCopied] = createSignal(false)
  const snippet = createMemo(
    () => INTEGRATIONS.find((s) => s.id === active()) ?? INTEGRATIONS[0]
  )
  const lines = createMemo(() =>
    snippet().lines(
      props.baseUrl,
      apiRootOf(props.baseUrl),
      props.model,
      props.apiKey || KEY_PLACEHOLDER
    )
  )

  const copy = async () => {
    if (!(await copyTextToClipboard(lines().join("\n")))) return
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div class="space-y-2">
      <div>
        <h4 class="text-sm font-medium">
          <T>Easy integrations</T>
        </h4>
        <p class="text-xs text-muted-foreground">
          <Show
            when={props.apiKey}
            fallback={
              <T>
                Snippets use a placeholder because keys are only shown once.
                Create a new key to get a copy-paste-ready snippet.
              </T>
            }
          >
            <T>
              Your new key is filled in below. Point Cline, Cursor, Claude Code,
              Codex, or your AI SDK at the Ditto gateway. One base URL. No
              rewrites.
            </T>
          </Show>
        </p>
      </div>
      <div class="overflow-hidden rounded-lg border border-border/60 bg-card">
        <div class="flex items-center justify-between gap-2 border-b border-border/60 px-2 py-1.5">
          <div class="flex flex-wrap gap-1" role="tablist">
            <For each={INTEGRATIONS}>
              {(s) => (
                <button
                  type="button"
                  role="tab"
                  aria-selected={active() === s.id}
                  class={cn(
                    "rounded-full px-3 py-1 font-mono text-[11px] uppercase tracking-wide transition-colors",
                    active() === s.id
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                  onClick={() => setActive(s.id)}
                >
                  {s.label}
                </button>
              )}
            </For>
          </div>
          <Button
            variant="outline"
            size="sm"
            class="h-7 shrink-0"
            onClick={copy}
            aria-label={t(msg("Copy snippet"))}
          >
            <Show
              when={copied()}
              fallback={<ClipboardCopy class="h-3.5 w-3.5" />}
            >
              <Check class="h-3.5 w-3.5 text-green-500" />
            </Show>
            <span class="ml-1 text-xs">
              <T>Copy</T>
            </span>
          </Button>
        </div>
        <Show when={snippet().path}>
          {(path) => (
            <p class="border-b border-border/60 px-4 py-1.5 font-mono text-[10px] uppercase tracking-wide text-muted-foreground">
              {path()}
            </p>
          )}
        </Show>
        <pre class="overflow-x-auto px-2 py-3 font-mono text-[11px] leading-relaxed">
          <For each={lines()}>
            {(line, i) => (
              <div class="flex">
                <span class="w-8 shrink-0 select-none pr-2 text-right text-muted-foreground/60">
                  {i() + 1}
                </span>
                <span class="whitespace-pre-wrap break-all">{line}</span>
              </div>
            )}
          </For>
        </pre>
        <Show when={snippet().note}>
          {(note) => (
            <p class="border-t border-border/60 px-4 py-2 text-xs text-muted-foreground">
              {note()}
            </p>
          )}
        </Show>
      </div>
    </div>
  )
}

export default InferenceIntegrations
