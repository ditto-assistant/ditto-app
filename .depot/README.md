# Depot CI

## Temporary validation pause

DITTO-843 pauses automatic CI and overnight validation on this stack base.
Definitions are retained as `.yml.disabled` for deliberate restoration; local
checks and test source remain available. Follow the [canonical pause guide](https://github.com/ditto-assistant/backend/blob/main/docs/ci-cost-pause.md)
for local validation and restoration. Do not routinely replace the paused graph
with Depot preflights.

Preview, release, migration-numbering and cleanup workflows remain active where
present. Use focused preflights only for an active workflow changed by the task,
after inspecting its side effects. A preflight does not establish a published-head
check or deployment result.
