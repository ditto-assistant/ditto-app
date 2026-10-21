# Connector setup and management links

Canonical GroupMe URL: **https://app.heyditto.ai/connections/apps?connect=groupme**

Use `/connections/apps?connect=<catalog-id>` for native connectors and Composio toolkits. The identifier is
its stable native app/connector id or Composio toolkit slug, never its display
name, connection id, or another person's account id. Lowercase ids are canonical;
existing hyphen/underscore toolkit aliases remain supported.

The existing `/settings/apps?connect=<catalog-id>` alias remains supported and
normalizes to `/connections/apps` after sign-in.

The URL selects the existing Apps & services entry and opens its normal setup
or management surface after the feature flags and connector catalog load. GroupMe
uses the unified personal OAuth account dialog for both chats and agent tools.
Connecting still requires the person's action and normal provider authorization.
Existing feature, billing, account ownership and provider gates continue to apply.

Signed-out and unverified visitors go through sign-in with the full destination
preserved. Existing onboarding retains that destination as well. Reload keeps
the requested connector open; closing its dialog removes only `connect`, replacing
the history entry. Back and Forward follow the URL, including links to another
connector while Apps & services is already mounted. A direct visit has no invented
previous app page; closing leaves the person on Apps & services.

Malformed identifiers show a link correction message. Unknown, coming-soon or
account-unavailable entries show an unavailable message. Lookup failures retain
the request and offer retry. No link automatically starts OAuth or changes a
connection. A disabled integration can expose its existing management surface
when the ordinary catalog permits that, but gains no additional permissions.

This is the routing/selection contract for DITTO-1141, independent of directory
information architecture and the closed Settings shortcut PR #3391. The route
is a stable handoff target for directory UX and developer prerequisite flows.
Production use still requires this frontend change to be merged and deployed.
