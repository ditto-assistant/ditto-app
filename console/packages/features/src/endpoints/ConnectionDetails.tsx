import { KeyRound } from "lucide-solid";
import { Show } from "solid-js";
import { type InferenceEndpoint } from "@heyditto/api-client";
import { Pill, URLLine } from "@heyditto/console-ui";
import { CannotMintNotice } from "./EndpointManagers";

/**
 * The three values an OpenAI-compatible client needs — base URL, model name
 * and a key — as plain copyable lines, first thing on the endpoint.
 *
 * They used to exist only inside code samples behind a "Where do you want
 * this key?" picker that opened on coding agents, and on a phone those
 * samples were clipped mid-URL.
 */
export function ConnectionDetails(props: {
  endpoint: InferenceEndpoint;
  baseUrl: string;
  canMint: boolean;
  onKeys: () => void;
}) {
  return (
    <section class="panel" data-testid="connection-details" aria-labelledby="connection-details">
      <header class="panel-head">
        <div class="stack-sm">
          <h3 id="connection-details">Connection details</h3>
          <p class="tiny muted">
            Any OpenAI-compatible client: set the base URL, send the model name, and authenticate
            with a key.
          </p>
        </div>
      </header>
      <div class="panel-body stack-sm">
        <span class="tiny muted">Base URL</span>
        <URLLine method="BASE" url={props.baseUrl} label="base URL" />
        <span class="tiny muted">Model name</span>
        <URLLine method="MODEL" url={props.endpoint.slug} label="model name" />
        <span class="tiny muted">API key</span>
        <Show when={props.canMint} fallback={<CannotMintNotice endpoint={props.endpoint} />}>
          <div class="cluster" style={{ gap: "10px", "flex-wrap": "wrap" }}>
            <Pill tone="dark" onClick={props.onKeys} data-testid="connection-create-key">
              <KeyRound aria-hidden="true" /> Create a key
            </Pill>
            <span class="tiny muted">
              Keys are shown once, when you create them, in API keys below.
            </span>
          </div>
        </Show>
      </div>
    </section>
  );
}
