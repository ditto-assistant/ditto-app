import { createFileRoute } from "@tanstack/solid-router";
import { Show } from "solid-js";
import { useAuth } from "@heyditto/console-core";
import { DomainsPanel, InviteLinksPanel, MembersPanel } from "@heyditto/console-features";
import { Notice, Section } from "@heyditto/console-ui";
import { useOrg } from "./orgs.$companyId";

export const Route = createFileRoute("/orgs/$companyId/people")({ component: PeoplePage });

function PeoplePage() {
  const org = useOrg();
  const auth = useAuth();
  return (
    <Show when={org.company()}>
      {(company) => (
        <>
          <Show when={!org.isTeam()}>
            <Notice tone="coral" title="Invite people by upgrading to a team">
              Personal organizations have exactly one member. Upgrade from the Overview tab to add
              people, create join links and allow email domains.
            </Notice>
          </Show>
          <Section
            number="01"
            title="Members"
            description="Everyone in the organization and their role. Owners and admins manage; members write; viewers read."
          >
            <MembersPanel company={company()} currentUserEmail={auth.user()?.email ?? ""} />
          </Section>
          <Show when={org.isTeam() && org.canManage()}>
            <Section
              number="02"
              title="Join links"
              description="Shareable links that let people add themselves with a chosen role."
            >
              <InviteLinksPanel company={company()} />
            </Section>
            <Section
              number="03"
              title="Allowed email domains"
              description="People signing in with a verified email at these domains can join on their own."
            >
              <DomainsPanel company={company()} />
            </Section>
          </Show>
        </>
      )}
    </Show>
  );
}
