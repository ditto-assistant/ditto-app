# Branded connectors

A branded connector is a partner app Ditto connects through the partner's own
hosted MCP server (Leadpoet, HighLevel, Granola, Netlify, Wispr Flow). People
always see the partner's app, never a "custom MCP server". It lives in one
place, Settings → Connectors, with the person's other apps: Custom tools (MCP)
lists only servers the person added themselves.

**The app holds no list of partners.** The backend registry
(`backend/pkg/mcp/connectors`, documented in the backend's
`docs/branded-connectors.md`) is the only declaration. A new partner ships to
web, desktop and mobile with a backend deploy, and no app release.

## What the app reads

- `GET /api/v5/branded-connectors` (`useBrandedConnectors`): the catalog the
  Connect apps sheet lists (`useOfficialMcpApps`). Skills settings also uses
  it to name a vendor's bundled skills.
- `connector` on each MCP server row (`MCPServer.connector`), each agent tool
  and connection (`AgentTool.connector`), and each automation tool
  (`AutomationTool.connector` and `toolkit`). The backend fills it from the
  server URL.

## The rule for every surface

If `connector` is present, draw the partner's app: `connector.name`, the logo
from `brandedConnectorLogoURL(connector)` (served by the API; pass it to
`ConnectorLogo`'s `logoUrl` or `AppIcon`'s `url`), and `t(connector.description)`.
Only when it is absent is the thing a custom MCP server.

Surfaces that follow this rule:

| Surface                                                               | Where                                                            |
| --------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Composer picker, desktop popover and phone sheet (offered under Apps) | `lib/mcpServerMentionOption.ts`                                  |
| Composer chip                                                         | `iconUrl` on the picked option                                   |
| Sent-message mention                                                  | `contextMentionPresentation.ts`, via `rememberBrandedMcpServers` |
| Connect apps sheet                                                    | `useOfficialMcpApps.ts`                                          |
| Its manager on Connectors (sign in, on/off, tools, disconnect)        | `BrandedConnectorDialog.tsx`                                     |
| Agent tool picker                                                     | `AgentToolPicker.tsx`                                            |
| Workflow tool matrix and Code Mode reference                          | `automationToolSection`                                          |

Custom tools (MCP) skips every server with a `connector` and says which apps
are on Connectors instead. Anything that lands there for a branded server goes
to its manager through `requestConnectorManager`: a `?reconnect=<id>` link, a
notification's reconnect (its sign-in window is handed over), and a partner's
URL added by hand with Add Server.

A branded server's mention is still an `mcp_server` mention of that server.
`mentionPolicyTarget` keeps restricted agents' filtering keyed on what is sent,
not on how it is drawn.

## Tests and translations

`src/components/connectors/branded-connectors.generated.json` is a copy of the
backend's served catalog. Copy it again whenever the registry changes.

- `brandedConnectors.surfaces.test.tsx`, `BrandedConnectorDialog.test.tsx`,
  `MCPServersTabContent.test.tsx` and `useOfficialMcpApps.test.tsx` render
  every entry in it on every surface (and check that Custom tools (MCP) does
  not list it).
- `scripts/release/prepare-release-i18n.ts` marks each description for
  translation.
- The simulator serves the same catalog without logos.

Do not add a partner's name, slug or logo to app code.
