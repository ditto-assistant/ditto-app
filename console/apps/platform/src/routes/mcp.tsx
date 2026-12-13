import { createFileRoute } from "@tanstack/solid-router";
import { Show } from "solid-js";
import { useWorkspace } from "@heyditto/console-core";
import { MCPConnectionsPanel } from "@heyditto/console-features";
import { Notice, PageHeader, Section } from "@heyditto/console-ui";

export const Route = createFileRoute("/mcp")({ component: MCPPage });

/**
 * Tool servers an organization owns.
 *
 * Personal connections are not managed here on purpose: they belong to a person
 * and live in the Ditto app, alongside everything else that is theirs. A
 * console manages what an organization owns.
 */
function MCPPage() {
  const workspace = useWorkspace();
  const company = () => workspace.activeCompany();
  return (
    <div class="page">
      <PageHeader
        kicker="03 · Tool servers"
        title={company() ? `${company()!.name} tool servers` : "Tool servers"}
        description="Connect an MCP server once and any of this organization's endpoints can call its tools. Anything the server marks as destructive is held for an owner or admin instead of running."
      />
      <Show
        when={company()}
        fallback={
          <Notice title="Pick an organization">
            Tool servers belong to an organization. Switch to one above, or connect a server just
            for yourself in the Ditto app under Settings → Agent tools.
          </Notice>
        }
      >
        {(active) => (
          <Section number="01" title="Connections">
            <MCPConnectionsPanel
              companyId={active().id}
              companyName={active().name || `@${active().slug}`}
            />
          </Section>
        )}
      </Show>
    </div>
  );
}
