import { createSignal, Show } from "solid-js";
import { type InferenceEndpoint } from "@heyditto/api-client";
import { Segmented } from "@heyditto/console-ui";
import { EndpointModelsSeen } from "./EndpointModelsSeen";
import { EndpointHealth } from "./EndpointHealth";
import { EndpointSavings } from "./EndpointSavings";
import { EndpointProviders } from "./EndpointProviders";
import { EndpointSessions } from "./EndpointSessions";
import { EndpointSubagents } from "./EndpointSubagents";
import { EndpointTraffic } from "./EndpointTraffic";
import { PlaceLink } from "./endpointNav";
import {
  DEFAULT_ACTIVITY_VIEW,
  type EndpointActivityView,
  ENDPOINT_ACTIVITY_VIEWS,
} from "./endpointTabs";

const VIEW_LABELS: Record<EndpointActivityView, string> = {
  summary: "Savings & health",
  sessions: "Sessions & traces",
  traffic: "Traffic",
  subagents: "Sub-agents",
  providers: "Providers",
  models: "Models seen",
};

/**
 * What this endpoint has actually done: its recorded sessions and their
 * traces, its traffic by archetype and by sub-agent, the provider behaviour
 * behind them, and the models that arrived.
 *
 * Only reports. The routes these views used to carry pickers for live under
 * Behavior › Model & routing, and each view links to the control that shapes
 * what it shows — a report is where someone notices they want to change
 * something, so the way there is beside it, but a second copy of the control
 * is a second place to look for it.
 *
 * A segmented control rather than nested tabs, so the level is visible. The
 * view is in the URL (`?tab=activity&view=traffic`) when the detail shell
 * passes `view`; on its own, `initialView` seeds local state.
 */
export function EndpointActivity(props: {
  endpoint: InferenceEndpoint;
  view?: EndpointActivityView;
  onViewChange?: (view: EndpointActivityView) => void;
  initialView?: EndpointActivityView;
}) {
  const [local, setLocal] = createSignal<EndpointActivityView>(
    props.initialView ?? DEFAULT_ACTIVITY_VIEW,
  );
  const view = () => props.view ?? local();
  const setView = (next: EndpointActivityView) => {
    setLocal(next);
    props.onViewChange?.(next);
  };
  return (
    <div class="stack">
      <Segmented
        label="Activity view"
        value={view()}
        onChange={setView}
        options={ENDPOINT_ACTIVITY_VIEWS.map((value) => ({ value, label: VIEW_LABELS[value] }))}
      />
      <Show when={view() === "summary"}>
        <EndpointSavings endpoint={props.endpoint} />
        <EndpointHealth endpoint={props.endpoint} />
      </Show>
      <Show when={view() === "sessions"}>
        <p class="place-links tiny muted">
          <PlaceLink to={{ tab: "access", section: "privacy" }} data-testid="link-recording">
            What is recorded: Access & spend › Data & recording
          </PlaceLink>
        </p>
        <EndpointSessions endpoint={props.endpoint} />
      </Show>
      <Show when={view() === "traffic"}>
        <p class="place-links tiny muted">
          <PlaceLink
            to={{ tab: "behavior", section: "model" }}
            anchor="endpoint-settings-requests"
            data-testid="link-background-routes"
          >
            Change these routes: Behavior › Model & routing
          </PlaceLink>
        </p>
        <EndpointTraffic endpoint={props.endpoint} canManage={false} variant="activity" />
      </Show>
      <Show when={view() === "subagents"}>
        <p class="place-links tiny muted">
          <PlaceLink
            to={{ tab: "behavior", section: "model" }}
            anchor="endpoint-settings-subagents"
            data-testid="link-subagent-routes"
          >
            Change sub-agent routes: Behavior › Model & routing
          </PlaceLink>
        </p>
        <EndpointSubagents endpoint={props.endpoint} canManage={false} readOnly />
      </Show>
      <Show when={view() === "providers"}>
        <p class="place-links tiny muted">
          <PlaceLink to={{ tab: "access", section: "budget" }} data-testid="link-billing-keys">
            Which keys pay: Access & spend › Budget & billing
          </PlaceLink>
        </p>
        <EndpointProviders endpoint={props.endpoint} />
      </Show>
      <Show when={view() === "models"}>
        <p class="place-links tiny muted">
          <PlaceLink
            to={{ tab: "behavior", section: "model" }}
            anchor="endpoint-settings-model"
            data-testid="link-model-aliases"
          >
            Default model and aliases: Behavior › Model & routing
          </PlaceLink>
        </p>
        <EndpointModelsSeen endpoint={props.endpoint} />
      </Show>
    </div>
  );
}
