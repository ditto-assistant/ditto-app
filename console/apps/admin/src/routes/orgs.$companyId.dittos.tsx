import { createFileRoute } from "@tanstack/solid-router";
import { Show } from "solid-js";
import { CompanyDittos, useNavigateTo } from "@heyditto/console-features";
import { Section } from "@heyditto/console-ui";
import { useOrg } from "./orgs.$companyId";

type DittosSearch = {
  /** Pre-filled search text. */
  q?: string;
  /** Opens "New space" with this parent selected: `root` or an app id. */
  create?: string;
};

export const Route = createFileRoute("/orgs/$companyId/dittos")({
  component: DittosPage,
  validateSearch: (search: Record<string, unknown>): DittosSearch => ({
    q: typeof search.q === "string" && search.q ? search.q : undefined,
    create: typeof search.create === "string" && search.create ? search.create : undefined,
  }),
});

function DittosPage() {
  const org = useOrg();
  const search = Route.useSearch();
  const navigate = useNavigateTo();
  return (
    <Show when={org.company()}>
      {(company) => (
        <Section
          number="01"
          title="Spaces"
          description="The knowledge spaces this organization owns or has been granted, grouped by the app or space that owns them. Members inherit access by role; each space can also carry its own grants, scoped keys and ownership."
        >
          <CompanyDittos
            room="admin"
            company={company()}
            companies={org.companies()}
            canManage={org.canManage()}
            initialQuery={search().q}
            initialCreateParent={search().create}
            hrefFor={(g) => `/orgs/${company().id}/dittos/${g.appID}`}
            onOpen={(g) => navigate(`/orgs/${company().id}/dittos/${g.appID}`)}
          />
        </Section>
      )}
    </Show>
  );
}
