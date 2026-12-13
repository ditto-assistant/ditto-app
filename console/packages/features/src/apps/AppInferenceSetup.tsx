import { createSignal, Show } from "solid-js";
import { inferenceAPI } from "@heyditto/api-client";
import { Checkbox, CodeBlock, Notice } from "@heyditto/console-ui";
import { useAuthScopedQuery } from "../hooks";
import { createQuery } from "@heyditto/console-core";

/** OAuth scope guidance: the user approves billing in Ditto's consent screen. */
export function AppInferenceSetup() {
  const [spending, setSpending] = createSignal(false);
  const gateway = createQuery(() => ({
    queryKey: ["app-inference-gateway"],
    queryFn: () => inferenceAPI.list(),
    enabled: spending(),
  }));
  const gatewayData = useAuthScopedQuery(gateway, () => "inference-gateway");
  return (
    <div class="panel soft">
      <div class="panel-head">
        <h3>Inference paid by the signed-in user</h3>
      </div>
      <div class="panel-body stack">
        <p class="small muted">
          Your app can use a user's Ditto credits after they approve a daily spending limit. Add the
          scope below to your existing OAuth authorization request. This is a setup example;
          enabling it here does not grant access or change billing.
        </p>
        <Checkbox
          checked={spending()}
          onChange={setSpending}
          label="Request permission to spend Ditto credits"
          hint="The user chooses whether to approve credits:spend and sets their daily limit in Ditto."
        />
        <CodeBlock
          title="OAuth scope parameter"
          code={spending() ? "openid profile email credits:spend" : "openid profile email"}
        />
        <Show when={spending()}>
          <p class="small muted">
            Exchange the authorization code using your existing OAuth flow, then send the user's
            access token as the Bearer token. Your app must be registered and enabled. Revoking the
            grant stops access. This permission does not include memory access.
          </p>
          <Show when={gatewayData.data()?.baseUrl}>
            {(base) => (
              <CodeBlock
                title="Chat completion with the user's access token"
                code={`curl ${base()}/chat/completions \\\n  -H "Authorization: Bearer $DITTO_USER_ACCESS_TOKEN" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"openai/gpt-5.6-luna","messages":[{"role":"user","content":"Hello"}],"max_tokens":256}'`}
              />
            )}
          </Show>
          <Show when={gatewayData.error()}>
            <Notice tone="coral" title="Could not load the inference gateway">
              Reload this page to get the gateway URL for this environment.
            </Notice>
          </Show>
          <p class="tiny muted">
            The same access token works with /v1/messages, /v1/responses and /v1/models. Start with
            text requests and an explicit output limit. Unsupported inputs or models without pricing
            are rejected before inference.
          </p>
        </Show>
      </div>
    </div>
  );
}
