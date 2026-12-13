import { createFileRoute } from "@tanstack/solid-router";
import { createSignal, For, Show } from "solid-js";
import { accountAPI, graphAPI, queryKeys } from "@heyditto/api-client";
import { createQuery, createRetainedQuery, useAuth } from "@heyditto/console-core";
import {
  EnterpriseAuthPanel,
  GraphAccessPanel,
  MCPRequestsPanel,
  RoleLegend,
} from "@heyditto/console-features";
import { LoadingRows, Notice, Section, Select } from "@heyditto/console-ui";
import { useOrg } from "./orgs.$companyId";

export const Route = createFileRoute("/orgs/$companyId/access")({ component: AccessPage });

function AccessPage() {
  const org = useOrg();
  const auth = useAuth();
  const graphs = createQuery(() => ({
    queryKey: queryKeys.companyGraphs(org.companyId()),
    queryFn: () => graphAPI.listForCompany(org.companyId()),
  }));
  const retainedGraphs = createRetainedQuery({
    query: graphs,
    scope: () => `${auth.user()?.userID ?? ""}:${org.companyId()}`,
  });
  const graphList = () => retainedGraphs.data() ?? [];
  // Claude auto-connect ships dark (DITTO-2405): the section appears only when
  // the backend's enterprise_managed_auth flag is on for this account.
  const features = createQuery(() => ({
    queryKey: [...queryKeys.features, auth.user()?.userID ?? ""],
    queryFn: () => accountAPI.features(),
  }));
  const retainedFeatures = createRetainedQuery({
    query: features,
    scope: () => auth.user()?.userID ?? "",
  });
  const enterpriseAuthOn = () => retainedFeatures.data()?.enterprise_managed_auth === true;
  const [selected, setSelected] = createSignal("");
  const current = () =>
    graphList().find((g) => g.appID === selected())?.appID ||
    graphList().find((g) => g.isMain)?.appID ||
    graphList()[0]?.appID ||
    "";
  return (
    <Show when={org.company()}>
      {(company) => (
        <>
          <Section
            number="01"
            title="Roles"
            description="One vocabulary everywhere: owner, admin, member/editor, viewer."
          >
            <div class="panel">
              <div class="panel-body">
                <RoleLegend />
              </div>
            </div>
          </Section>
          <Section
            number="02"
            title="Space grants"
            description="Who can reach each space beyond organization membership: people, other organizations and agents."
          >
            <Show when={retainedGraphs.isReady()} fallback={<LoadingRows rows={1} />}>
              <Show
                when={graphList().length > 0}
                fallback={
                  <Notice title="No Spaces yet">
                    Create a space first; its grants appear here.
                  </Notice>
                }
              >
                <div class="stack">
                  <label class="field" style={{ "max-width": "420px" }}>
                    <span>Space</span>
                    <Select
                      value={current()}
                      onChange={(event) => setSelected(event.currentTarget.value)}
                      options={graphList().map((g) => ({
                        value: g.appID,
                        label: `${g.name}${g.isMain ? " · main" : ""}${g.role ? ` · ${g.role}` : ""}`,
                      }))}
                    />
                  </label>
                  <Show when={current()} keyed>
                    {(appId) => (
                      <div class="panel">
                        <div class="panel-body">
                          <GraphAccessPanel
                            appId={appId}
                            companies={org.companies()}
                            companyId={company().id}
                            companyName={company().name}
                          />
                        </div>
                      </div>
                    )}
                  </Show>
                </div>
              </Show>
            </Show>
          </Section>
          <Show when={org.canManage()}>
            <Section
              number="03"
              title="MCP connection requests"
              description="Members asking to connect an MCP server to organization Spaces. Approve to grant, deny to decline, or remove an approved connection later."
            >
              <MCPRequestsPanel company={company()} />
            </Section>
            <Show when={enterpriseAuthOn()}>
              <Section
                number="04"
                title="Claude auto-connect"
                description="Let members connect Ditto in Claude Team or Enterprise without the consent screen, by trusting your identity provider's or Claude's issuer (Enterprise Managed Auth)."
              >
                <EnterpriseAuthPanel company={company()} />
              </Section>
            </Show>
          </Show>
          <For each={[]}>{() => null}</For>
        </>
      )}
    </Show>
  );
}
