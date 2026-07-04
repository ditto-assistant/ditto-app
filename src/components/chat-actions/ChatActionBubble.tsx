import { Component, Show } from "solid-js"
import {
  ArrowRight,
  Briefcase,
  MessageSquare,
  Settings,
  Sparkles,
  Terminal,
} from "lucide-solid"
import { SettingsInlineTabContent } from "@/components/modals/Settings/Settings"
import { Button } from "@/components/ui/button"
import type { AppAction, OpenSettingsTabAction } from "@/lib/appActions"

interface ChatActionBubbleProps {
  action: AppAction
  onExecute: (action: AppAction) => void
}

const iconForAction = (action: AppAction) => {
  if (action.kind === "open_settings_tab") return <Settings class="h-4 w-4" />
  if (action.kind === "open_surface") {
    switch (action.surface) {
      case "chat":
        return <MessageSquare class="h-4 w-4" />
      case "files":
        return <Briefcase class="h-4 w-4" />
      case "code":
        return <Terminal class="h-4 w-4" />
      case "memories":
        return <Sparkles class="h-4 w-4" />
    }
  }
  return <ArrowRight class="h-4 w-4" />
}

const InlineSettingsContent: Component<{ action: AppAction }> = (props) => {
  const settingsAction = (): OpenSettingsTabAction | null =>
    props.action.kind === "open_settings_tab" ? props.action : null

  return (
    <div
      class="chat-action-inline-modal"
      role="group"
      aria-label={props.action.title}
    >
      <Show when={settingsAction()}>
        {(action) => (
          <SettingsInlineTabContent
            tab={action().tab}
            target={action().target}
          />
        )}
      </Show>
    </div>
  )
}

export const ChatActionBubble: Component<ChatActionBubbleProps> = (props) => {
  const shouldRenderInlineSettings = () =>
    props.action.kind === "open_settings_tab"

  return (
    <article class="chat-action-bubble" aria-label={props.action.title}>
      <div class="chat-action-icon" aria-hidden="true">
        {iconForAction(props.action)}
      </div>
      <div class="chat-action-content">
        <h3 class="chat-action-title">{props.action.title}</h3>
        <p class="chat-action-description">{props.action.description}</p>
        <Show
          when={shouldRenderInlineSettings()}
          fallback={
            <Button
              type="button"
              size="sm"
              class="chat-action-button"
              onClick={() => props.onExecute(props.action)}
            >
              {props.action.cta}
            </Button>
          }
        >
          <InlineSettingsContent action={props.action} />
        </Show>
      </div>
    </article>
  )
}
