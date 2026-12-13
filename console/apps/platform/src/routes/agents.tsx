import { createFileRoute } from "@tanstack/solid-router";
import { getAPIBase, useWorkspace } from "@heyditto/console-core";
import {
  AgentAccountsPanel,
  ChatAgentsPanel,
  IntegrationsGuide,
  MCPKeysLink,
  ServiceAccountsPanel,
} from "@heyditto/console-features";
import { PageHeader, Section } from "@heyditto/console-ui";

export const Route = createFileRoute("/agents")({ component: AgentsPage });

function AgentsPage() {
  const mcpURL = `${getAPIBase()}/mcp`;
  const workspace = useWorkspace();
  return (
    <div class="page">
      <PageHeader
        kicker="04 · Connect"
        title="Agents & keys"
        description="Everything that writes into your Ditto from outside: coding agents over MCP, first-class agents with their own threads, and claimed agent accounts."
      />
      <div class="grid-2">
        <Section
          number="01"
          title="MCP keys"
          description="Your personal keys for Codex, Claude Code, Cursor and any MCP client live in the Ditto app."
        >
          <MCPKeysLink mcpURL={mcpURL} />
        </Section>
        <Section
          number="02"
          title="Client setup"
          description="Paste one block and your agent remembers across sessions."
        >
          <IntegrationsGuide mcpURL={mcpURL} />
        </Section>
      </div>
      <Section
        number="03"
        title="Agents"
        description="First-class agents own threads. Attach connections so credentials write into the right agent."
      >
        <ChatAgentsPanel />
      </Section>
      <Section
        number="04"
        title="Agent accounts"
        description="Separate Ditto identities claimed by an agent harness. Pause, restrict or revoke them here."
      >
        <AgentAccountsPanel />
      </Section>
      <Section
        number="05"
        title="Service accounts"
        description="Non-human identities your automations act as. Mint Router keys as one so CI and server spend is attributed to the job, not to you."
      >
        <ServiceAccountsPanel
          companyId={workspace.companyId()}
          contextLabel={workspace.activeCompany()?.name ?? "your personal balance"}
          canManage={workspace.canManage()}
        />
      </Section>
    </div>
  );
}
