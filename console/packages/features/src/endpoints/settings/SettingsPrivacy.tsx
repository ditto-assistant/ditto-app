import { Show } from "solid-js";
import { Notice, Switch } from "@heyditto/console-ui";
import { useEndpointFlags } from "../useEndpointFlags";
import type { SettingsPanelContext } from "./EndpointSettings";

/**
 * What this endpoint keeps a copy of.
 *
 * These three were loose in the header above the tab strip, which put the
 * privacy switches of every endpoint one stray click from the summary of every
 * endpoint. They are the switches ditto-assistant/backend#2629 was about, and
 * they belong together with a sentence each saying what turning one off
 * actually stops.
 */
export function SettingsPrivacy(props: { context: SettingsPanelContext }) {
  const e = () => props.context.endpoint();
  const flags = useEndpointFlags(e, props.context.onSaved);
  const disabled = props.context.disabled;
  return (
    <div class="stack-sm">
      <p class="tiny muted">Each of these applies as soon as you change it.</p>
      <Switch
        checked={e().recordEnabled}
        disabled={disabled() || flags.writingFlag("recordEnabled")}
        label="Record sessions"
        hint="Keep each session as a thread in your Ditto. Off means the gateway answers and stores nothing about the conversation."
        onChange={(on) => flags.setFlag("recordEnabled", on)}
      />
      <Switch
        checked={e().recordTrace}
        disabled={disabled() || flags.writingFlag("recordTrace")}
        label="Raw traces"
        hint="Per-turn request and response detail, which is what the Activity tab's traces read. Off leaves the session list without them."
        onChange={(on) => flags.setFlag("recordTrace", on)}
      />
      <Switch
        checked={e().recordAttachments}
        disabled={disabled() || flags.writingFlag("recordAttachments")}
        label="Save attachments"
        hint="Store images and files sent through this endpoint alongside the session."
        onChange={(on) => flags.setFlag("recordAttachments", on)}
      />
      <Show when={!e().recordEnabled && (e().recordTrace || e().recordAttachments)}>
        <Notice title="Nothing is being recorded">
          Sessions are off, so traces and attachments have nothing to attach to.
        </Notice>
      </Show>
    </div>
  );
}
