import { createFileRoute } from "@tanstack/solid-router";
import { Show } from "solid-js";
import { useWorkspace } from "@heyditto/console-core";
import {
  OrgProviderKeysPanel,
  PersonalProviderKeysPanel,
  useCompanyList,
} from "@heyditto/console-features";
import { Notice, PageHeader, Section } from "@heyditto/console-ui";

export const Route = createFileRoute("/keys")({ component: KeysPage });

/** Provider keys: the organization's vault in an org context, your own keys otherwise. */
function KeysPage() {
  const workspace = useWorkspace();
  const companies = useCompanyList();
  const company = () => workspace.activeCompany();
  return (
    <div class="page">
      <PageHeader
        kicker="02 · Provider keys"
        title={company() ? `${company()!.name} keys` : "Your provider keys"}
        description={
          company()
            ? "Every org-owned endpoint routes through these keys. Add them directly, or share a copy of one of your own personal keys; members only ever see the provider and the last four characters."
            : "Bring your own OpenRouter, OpenAI, Anthropic, Google or gateway keys. Personal endpoints use them, and you can share a copy with any organization you manage."
        }
      />
      <Show
        when={company()}
        fallback={
          <Section number="01" title="Personal keys">
            <PersonalProviderKeysPanel companies={companies()} />
          </Section>
        }
      >
        {(active) => (
          <>
            <Show when={active().kind === "personal"}>
              <Notice title="This is your personal organization">
                Its endpoints use your personal keys. Switch to a team organization to manage a
                shared vault.
              </Notice>
            </Show>
            <Section number="01" title="Organization vault">
              <OrgProviderKeysPanel
                companyId={active().id}
                companyName={active().name || `@${active().slug}`}
                allowPersonalShare
              />
            </Section>
          </>
        )}
      </Show>
    </div>
  );
}
