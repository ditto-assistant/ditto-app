# Phase 1 review decisions and validation boundary

Jira: DITTO-623

Romanee requested completion-only Phase 1: all associated GitHub issues must be explicitly closed as completed. This differs from Peyton's earlier deployed and available requirement and is explicitly presented for product review. Release tracing remains Phase 2 in DITTO-1155, DITTO-1156 and DITTO-1157. Staff decisions and drafts remain protected.

Romanee requested hourly reconciliation around the clock on October 20. This removes the previous overnight pause. A change just after a tick can wait almost an hour, plus queue delay, up to two minutes of bounded execution and up to one minute of foreground cache refresh. More than 180 due issues can require additional hourly runs. This does not meet the earlier fifteen minute target and needs Peyton's review. No production scheduler has been activated or changed.

The previous hand assembled package could apply successfully while corrupting JSON fixture contents. Regenerated patches use native Git diff, then are applied to separate clean checkouts. Every delivered fixture must parse and affected tests must pass in those fresh applications. Prior packages and fixtures remain preserved for audit.

The successful October 20 soak used 17 real backend minutes and sixteen real minute app intervals with fake GitHub data, retained PostgreSQL and controlled River dispatch boundaries. It did not exercise production authentication, deployed handlers or a full production hourly cycle. Fresh patch regressions are separate validation and are recorded in the PR. No spending, merge, deployment or production activation is authorized.
