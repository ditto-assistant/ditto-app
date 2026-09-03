import { For, Show } from "solid-js"
import { Server } from "lucide-solid"
import AppIcon from "@/components/apps/AppIcon"
import { SiGithub, SiGoogle } from "@/lib/brand-icons"
import type { ComposerContextMention } from "@/lib/contextMentions"

interface ComposerMentionOverlayProps {
  message: string
  mentions: readonly ComposerContextMention[]
  scrollTop: number
}

type Segment = { text: string; mention?: ComposerContextMention }

const splitMessage = (
  message: string,
  mentions: readonly ComposerContextMention[]
): Segment[] => {
  const tokens = mentions
    .map(({ displayToken }) => displayToken)
    .filter((token, index, values) => token && values.indexOf(token) === index)
    .sort((a, b) => b.length - a.length)
  if (tokens.length === 0) return [{ text: message }]

  const escaped = tokens.map((token) =>
    token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  )
  const matcher = new RegExp(`(${escaped.join("|")})`, "g")
  return message
    .split(matcher)
    .filter(Boolean)
    .map((text) => ({
      text,
      mention: mentions.find(({ displayToken }) => displayToken === text),
    }))
}

export function ComposerMentionOverlay(props: ComposerMentionOverlayProps) {
  return (
    <Show when={props.message && props.mentions.length > 0}>
      <div
        aria-hidden="true"
        data-composer-mention-overlay
        class="composer-mention-overlay pointer-events-none absolute inset-0 z-0 min-h-[64px] max-h-[200px] overflow-hidden whitespace-pre-wrap break-words text-base text-foreground md:text-sm"
      >
        <div style={{ transform: `translateY(-${props.scrollTop}px)` }}>
          <For each={splitMessage(props.message, props.mentions)}>
            {(segment) => (
              <Show when={segment.mention} fallback={segment.text}>
                {(mention) => (
                  <span
                    data-composer-mention
                    class="rounded-sm bg-primary/15 text-primary box-decoration-clone"
                  >
                    <span class="relative inline-block">
                      <span class="invisible">@</span>
                      <span class="absolute inset-0 flex items-center justify-center">
                        <Show
                          when={mention().iconKind}
                          fallback={
                            mention().mention.type === "app" ? (
                              <AppIcon
                                url={mention().iconUrl}
                                alt=""
                                class="h-3 w-3 rounded-[3px]"
                              />
                            ) : (
                              <Server class="h-3 w-3" />
                            )
                          }
                        >
                          <Show
                            when={mention().iconUrl}
                            fallback={
                              mention().iconKind === "google" ? (
                                <SiGoogle class="h-3 w-3" aria-hidden="true" />
                              ) : (
                                <SiGithub class="h-3 w-3" aria-hidden="true" />
                              )
                            }
                          >
                            <span class="relative h-3 w-3">
                              <AppIcon
                                url={mention().iconUrl}
                                alt=""
                                class="h-3 w-3 rounded-[3px]"
                              />
                              <SiGithub
                                class="absolute -bottom-px -right-px h-1.5 w-1.5 rounded-full bg-background"
                                aria-hidden="true"
                              />
                            </span>
                          </Show>
                        </Show>
                      </span>
                    </span>
                    {segment.text.slice(1)}
                  </span>
                )}
              </Show>
            )}
          </For>
          {"\u200b"}
        </div>
      </div>
    </Show>
  )
}
