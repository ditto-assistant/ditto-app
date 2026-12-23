# Apps native reset regression

The current Apps surface keeps settled, same-user query values in effect-owned
signals. Render memos no longer read query `.data` for the mounted native
catalog, legacy Google manager, GitHub manager, invites, or store discovery.

During a transient same-user reset, the last value remains mounted. A settled
empty response replaces it. Authentication loss, user changes, and 401/403
responses clear the retained value before another account can observe it.

Google account rows reconcile by account id and GitHub repository rows reconcile
by repository id. This preserves open native manager controls and the GitHub
repository scroller while a fresh response updates labels and metadata.

Slack and Discord management live on Settings → Connections and are intentionally
outside this Apps-only change.
