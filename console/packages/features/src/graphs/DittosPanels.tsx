import { createQuery, createRetainedQuery, type ConsoleRoom } from "@heyditto/console-core";
import { createMutation } from "@tanstack/solid-query";
import { createMemo, Show } from "solid-js";
import { atLimit, type Company, graphAPI, queryKeys, usageLabel } from "@heyditto/api-client";
import { LoadingRows, Pill, toast } from "@heyditto/console-ui";
import { useInvalidate, useUsage } from "../hooks";
import { DittoTree } from "./DittoTree";
import type { GraphSummary } from "./GraphCard";
import { companyGraphSummaries, createDittoPayload, personalGraphSummaries } from "./hierarchy";

/**
 * The Spaces an organization owns or has been granted, as a hierarchy with
 * creation at the root or under any Space the organization owns, plus the
 * one-time repair for organizations that predate main spaces.
 */
export function CompanyDittos(props: {
  company: Company;
  companies: Company[];
  canManage: boolean;
  initialQuery?: string;
  initialCreateParent?: string;
  /** Detail page for a space; rows become links when present. */
  hrefFor?: (graph: GraphSummary) => string;
  onOpen?: (graph: GraphSummary) => void;
  /** Which console renders the list; Admin hides Keys. */
  room?: ConsoleRoom;
}) {
  const invalidate = useInvalidate();
  const id = () => props.company.id;
  const graphs = createQuery(() => ({
    queryKey: queryKeys.companyGraphs(id()),
    queryFn: () => graphAPI.listForCompany(id()),
  }));
  const settledGraphs = createRetainedQuery({ query: graphs, scope: id });
  const refresh = () => void invalidate(queryKeys.companyGraphs(id()), queryKeys.entitlements);
  const create = createMutation(() => ({
    mutationFn: (input: { name: string; parentAppID?: string }) =>
      graphAPI.create(createDittoPayload({ ...input, companyId: id() })),
    onSuccess: (graph) => {
      toast.success(`Created ${graph.name}`);
      refresh();
    },
  }));
  const provisionMain = createMutation(() => ({
    mutationFn: () => graphAPI.provisionCompanyMain(id()),
    onSuccess: () => {
      toast.success("Main space provisioned");
      refresh();
    },
  }));
  const summaries = createMemo<GraphSummary[]>(() =>
    companyGraphSummaries(settledGraphs.data() ?? []),
  );
  const hasMain = createMemo(() => summaries().some((g) => g.isMain));

  return (
    <Show when={settledGraphs.isReady()} fallback={<LoadingRows />}>
      <DittoTree
        graphs={summaries()}
        owner={props.company.slug}
        companies={props.companies}
        room={props.room}
        companyId={props.company.id}
        companyName={props.company.name}
        canManage={(g) => props.canManage || g.role === "owner" || g.role === "admin"}
        onChanged={refresh}
        onCreate={props.canManage ? (input) => create.mutateAsync(input) : undefined}
        emptyDescription="Create the first shared space for this organization. Every member gets access according to their role."
        initialQuery={props.initialQuery}
        initialCreateParent={props.initialCreateParent}
        hrefFor={props.hrefFor}
        onOpen={props.onOpen}
        notice={
          <Show when={props.canManage && settledGraphs.isReady() && !hasMain()}>
            <div class="notice amber">
              <div class="body">
                <strong>This organization has no main space.</strong>
                <p>
                  Organizations created before shared memory shipped need a one-time repair so
                  members can use <code>@{props.company.slug}</code>.
                </p>
              </div>
              <div class="act">
                <Pill
                  size="sm"
                  tone="dark"
                  busy={provisionMain.isPending}
                  onClick={() => provisionMain.mutate()}
                >
                  Provision main space
                </Pill>
              </div>
            </div>
          </Show>
        }
      />
    </Show>
  );
}

/**
 * The Spaces a person owns: their main memory, apps with their child Spaces
 * nested, and standalone Spaces. Personal Spaces can be promoted to apps and
 * moved into an organization.
 */
export function PersonalDittos(props: {
  companies: Company[];
  initialQuery?: string;
  initialCreateParent?: string;
  hrefFor?: (graph: GraphSummary) => string;
  onOpen?: (graph: GraphSummary) => void;
}) {
  const invalidate = useInvalidate();
  const usage = useUsage();
  const graphs = createQuery(() => ({ queryKey: queryKeys.graphs, queryFn: graphAPI.listMine }));
  const settledGraphs = createRetainedQuery({ query: graphs, scope: () => "personal" });
  const refresh = () => void invalidate(queryKeys.graphs, queryKeys.entitlements);
  const create = createMutation(() => ({
    mutationFn: (input: { name: string; parentAppID?: string }) =>
      graphAPI.create(createDittoPayload(input)),
    onSuccess: (graph) => {
      toast.success(`Created ${graph.name}`);
      refresh();
    },
  }));
  const handle = createMemo(() => props.companies.find((c) => c.kind === "personal")?.slug ?? "");
  const summaries = createMemo<GraphSummary[]>(() =>
    personalGraphSummaries(settledGraphs.data() ?? [], handle()),
  );

  return (
    <Show when={settledGraphs.isReady()} fallback={<LoadingRows />}>
      <DittoTree
        graphs={summaries()}
        owner={handle()}
        companies={props.companies}
        canManage={() => true}
        allowPromote
        onChanged={refresh}
        onCreate={(input) => create.mutateAsync(input)}
        createBlocked={
          atLimit(usage.graphs()) ? "You've reached your plan's space limit" : undefined
        }
        createHint={
          usageLabel(usage.graphs())
            ? `${usageLabel(usage.graphs())} personal spaces on your plan.`
            : "A separate memory for a project, a client or an agent. Promote it to an app later to give it a developer surface."
        }
        emptyDescription="Create a space to keep a project's memory apart from your main one, or to give an agent its own knowledge."
        initialQuery={props.initialQuery}
        initialCreateParent={props.initialCreateParent}
        hrefFor={props.hrefFor}
        onOpen={props.onOpen}
      />
    </Show>
  );
}
