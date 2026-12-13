import { createSignal, For, Show } from "solid-js";
import { createMutation } from "@tanstack/solid-query";
import {
  authTypeLabel,
  connectionIsUsable,
  connectionStatusLabel,
  type MCPConnection,
  mcpConnectionAPI,
  queryKeys,
  transportLabel,
} from "@heyditto/api-client";
import { runOAuthPopup, useQuery } from "@heyditto/console-core";
import {
  Chip,
  confirm,
  EmptyState,
  errorMessage,
  IconButton,
  LoadingRows,
  Notice,
  Pill,
  QueryView,
  Row,
  Rows,
  Switch,
  toast,
  KeyedFor,
} from "@heyditto/console-ui";
import { Link2, Trash2 } from "lucide-solid";
import { useInvalidate } from "../hooks";
import { MCPConnectWizard } from "./MCPConnectWizard";

/**
 * The organization's MCP connections.
 *
 * Deliberately the same shape as the provider-key vault next door, because it
 * is the same idea: something the organization owns, that a manager
 * administers, and that the organization's endpoints use. A member reads it —
 * knowing which tool servers your organization's endpoints can reach is part of
 * knowing what they do — and only a manager changes it.
 */
export function MCPConnectionsPanel(props: { companyId: string; companyName: string }) {
  const invalidate = useInvalidate();
  const [connecting, setConnecting] = createSignal(false);

  const connections = useQuery(() => ({
    queryKey: queryKeys.mcpConnections(props.companyId),
    queryFn: () => mcpConnectionAPI.list(props.companyId),
    enabled: !!props.companyId,
  }));

  const refresh = () => invalidate(queryKeys.mcpConnections(props.companyId));

  const setEnabled = createMutation(() => ({
    mutationFn: (input: { id: string; enabled: boolean }) =>
      mcpConnectionAPI.update(props.companyId, input.id, { enabled: input.enabled }),
    onSuccess: () => void refresh(),
    onError: (cause: unknown) => toast.error(errorMessage(cause)),
  }));

  const remove = createMutation(() => ({
    mutationFn: (id: string) => mcpConnectionAPI.remove(props.companyId, id),
    onSuccess: () => {
      toast.success("Connection removed");
      void refresh();
    },
    onError: (cause: unknown) => toast.error(errorMessage(cause)),
  }));

  const reauthorize = createMutation(() => ({
    mutationFn: (id: string) =>
      runOAuthPopup({
        name: "ditto-mcp-oauth",
        authorizationURL: () => mcpConnectionAPI.startOAuth(props.companyId, id),
      }),
    onSuccess: (outcome) => {
      void refresh();
      if (outcome.status === "blocked") {
        toast.error("Your browser blocked the popup. Allow popups for this site and try again.");
        return;
      }
      if (outcome.status === "failed") toast.error(outcome.message);
    },
    onError: (cause: unknown) => toast.error(errorMessage(cause)),
  }));

  const confirmRemove = (connection: MCPConnection): void => {
    void confirm({
      title: `Remove ${connection.name}?`,
      danger: true,
      confirmLabel: "Remove connection",
      body: (
        <p>
          Endpoints that selected its tools keep the selection and simply stop being able to call
          them. Nothing on {connection.name} itself is changed or deleted.
        </p>
      ),
      onConfirm: () => remove.mutateAsync(connection.id),
    });
  };

  return (
    <Show
      when={!connecting()}
      fallback={
        <MCPConnectWizard
          companyId={props.companyId}
          companyName={props.companyName}
          onCancel={() => setConnecting(false)}
          onDone={() => {
            setConnecting(false);
            void refresh();
          }}
        />
      }
    >
      <QueryView
        query={connections}
        scope={() => props.companyId}
        loading={<LoadingRows rows={3} />}
      >
        {(data) => (
          <div class="stack-sm">
            <Show when={!data().canManage}>
              <Notice title="Read-only">
                An owner or admin of {props.companyName} can add or change these connections.
              </Notice>
            </Show>

            <Show
              when={data().connections.length > 0}
              fallback={
                <EmptyState
                  icon={<Link2 />}
                  title="No tool servers connected"
                  description="Connect an MCP server and this organization's endpoints can call its tools — with anything destructive held for approval."
                  action={
                    <Show when={data().canManage}>
                      <Pill onClick={() => setConnecting(true)} data-testid="connect-mcp-server">
                        Connect a server
                      </Pill>
                    </Show>
                  }
                />
              }
            >
              <Rows>
                <KeyedFor each={data().connections} by={(connection) => connection.id}>
                  {(connection) => (
                    <Row
                      icon={<Link2 aria-hidden="true" />}
                      title={connection().name}
                      subtitle={connection().config.url}
                      trail={
                        <div class="cluster">
                          <Chip tone={connectionIsUsable(connection()) ? "green" : "coral"} dot>
                            {connectionStatusLabel(connection())}
                          </Chip>
                          <Chip>{transportLabel(connection().transport)}</Chip>
                          <Chip>{authTypeLabel(connection().config.authType)}</Chip>
                          {/* The prefix is what an endpoint's tool selection is
                              keyed on, so it is worth showing: it explains why a
                              tool is called `linear__create_issue`. */}
                          <Show when={connection().prefix}>
                            <Chip title="Tools from this connection are named with this prefix">
                              {connection().prefix}__
                            </Chip>
                          </Show>
                          <Show when={data().canManage}>
                            <Show when={connection().oauthStatus === "expired"}>
                              <Pill
                                size="sm"
                                onClick={() => reauthorize.mutate(connection().id)}
                                busy={reauthorize.isPending}
                              >
                                Reconnect
                              </Pill>
                            </Show>
                            <Show when={connection().oauthStatus === "not_connected"}>
                              <Pill
                                size="sm"
                                onClick={() => reauthorize.mutate(connection().id)}
                                busy={reauthorize.isPending}
                              >
                                Sign in
                              </Pill>
                            </Show>
                            <Switch
                              checked={connection().enabled}
                              label="Enabled"
                              onChange={(enabled) =>
                                setEnabled.mutate({ id: connection().id, enabled })
                              }
                            />
                            <IconButton
                              label={`Remove ${connection().name}`}
                              danger
                              onClick={() => confirmRemove(connection())}
                            >
                              <Trash2 aria-hidden="true" />
                            </IconButton>
                          </Show>
                        </div>
                      }
                    />
                  )}
                </KeyedFor>
              </Rows>
              <Show when={data().canManage}>
                <div class="cluster">
                  <Pill onClick={() => setConnecting(true)} data-testid="connect-mcp-server">
                    Connect another server
                  </Pill>
                </div>
              </Show>
            </Show>
          </div>
        )}
      </QueryView>
    </Show>
  );
}
