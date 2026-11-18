import type { Component } from "solid-js"
import { BrandIcon, Glyph } from "@/components/shell/Brand"
// The surface itself loads on demand, but its stylesheets stay in the app
// stylesheet, in the surface's import order: they also style shared classes
// (composer frame, jump-to-latest), and moving them would reorder the cascade.
// The skeleton needs them too.
import "@/components/chat-message/ConnectorTranscript.css"
import "./ConnectorChat.css"

/**
 * Loading wireframe for the native connector chat.
 *
 * It carries a placeholder composer footer — including the Thread | Ditto
 * toggle — because that control must never blink out of the surface: the
 * skeleton→loaded swap is the one path that could remove it, and a toggle
 * that appears late also shifts the composer's layout under the user's thumb.
 * Inert and aria-hidden; the real toggle takes over on the next frame.
 */
export const ConnectorChatSkeleton: Component = () => (
  <div class="connector-chat-skeleton-surface" aria-hidden="true">
    <div class="connector-chat-skeleton">
      <div class="is-bar" />
      <div class="is-bar is-own" />
      <div class="is-bar" />
      <div class="is-bar" />
      <div class="is-bar is-own" />
    </div>
    <div class="connector-composer">
      <div class="connector-composer-row">
        <span class="connector-composer-attach" />
        <div class="connector-composer-fieldwrap">
          <div class="connector-mode-toggle">
            <span class="connector-mode-option" aria-pressed="true">
              <BrandIcon name="chat" />
            </span>
            <span class="connector-mode-option">
              <Glyph size={24} />
            </span>
          </div>
          <div class="connector-composer-field" />
        </div>
        <span class="connector-composer-send" />
      </div>
    </div>
  </div>
)
