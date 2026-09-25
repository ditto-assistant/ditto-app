# Stable V2 staging Code QA fixture

The durable Ditto-side identity is `staging-v2-code-qa@preview-test.heyditto.ai`
(`preview-staging-v2-code-qa`). Its reserved domain is rejected by the
production backend. The fixture has an empty test graph, a free plan with a
small test balance,
V2 access, and one conversational Ditto named **Staging Code QA**. It does **not**
have a GitHub connection by default.

## Seed or reset after a staging database refresh

Run the private-repository workflow **Seed staging V2 Code QA** on `main`:

```sh
gh workflow run staging-v2-code-qa.yml -R ditto-assistant/ditto-app --ref main
```

The workflow verifies that canonical staging is serving the guarded preview
account roster, recreates or refreshes the Firebase identity using the existing
`PREVIEW_TEST_ACCOUNT_SECRET`, provisions its plan and V2 access against
`https://staging-api.heyditto.ai`, then creates the test chat Ditto if missing.
It can be rerun after every snapshot restore. No production database or user is
changed. Do not run the generic preview-account `destroy` command against this
scope; a reset is another `seed` run.

The password is kept out of workflow logs and the job summary. A successful
run uploads a private, seven-day `staging-v2-code-qa-login` artifact containing
the login. Repository Actions readers can retrieve it with `gh run download`
using that run's ID. Do not paste its password into an issue or PR comment.

Open the **stable V2 UI** with the staging backend selected on the first load:

```text
https://v2.heyditto.ai/login?apiBase=staging-api
```

Verify the V2 shell before testing. The account is intentionally not signed in
to production, even though the frontend origin is the stable V2 site.

## Repository-scoped test

Use the disposable public repository
[`ditto-assistant/ditto-code-qa-fixture`](https://github.com/ditto-assistant/ditto-code-qa-fixture).
Its `fixture.json` deliberately contains no secrets and has `demo_counter: 7`.
The read-only task should report that value and show a clean `git status`.

The GitHub connection is a separate manual OAuth authorization. Use a dedicated
GitHub QA identity invited as a read-only collaborator to **this repository
only**, so the current `/user/repos` picker can find it. Authorize the Ditto
GitHub app for that QA identity, with no other repository access. Never link a
production account, copy a stored OAuth token from a snapshot, or install the
app on Omar's production repositories just to make this fixture pass. After a
staging database refresh, reconnect the dedicated GitHub QA identity if the
snapshot reset removed its link.

Once connected, run a read-only repository-scoped Pi task, check a clean repo
status, and send a PONG message to **Staging Code QA** on both a wide viewport
and 390 px. Record backend/frontend SHAs, first-event and completion times,
and the exact stable V2 URL in the QA issue. The no-repo and production-backed
checks are separate; neither substitutes for this staging-connected check.
