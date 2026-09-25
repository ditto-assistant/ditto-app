# Stable V2 staging Code QA fixture

The durable Ditto-side identity is `staging-v2-code-qa@preview-test.heyditto.ai`
(`preview-staging-v2-code-qa`). Its reserved domain is rejected by the
production backend. The fixture has an empty test graph, a free plan with a
small test balance,
V2 access, and one conversational Ditto named **Staging Code QA**. It does **not**
have or need a GitHub connection for the public-repository smoke test.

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

## Repository-scoped test without OAuth

Use the disposable public repository
[`ditto-assistant/ditto-code-qa-fixture`](https://github.com/ditto-assistant/ditto-code-qa-fixture).
Its `fixture.json` deliberately contains no secrets and has `demo_counter: 7`.
The read-only task should report that value and show a clean `git status`.

In the stable V2 **Tasks** screen at
`https://v2.heyditto.ai/files/tasks?apiBase=staging-api`, choose **New Task**,
paste the public repository URL into the optional **Repository** field, and
run this read-only prompt:

```text
Read fixture.json and report the demo_counter value. Run git status --short and
say whether the checkout is clean. Do not modify files, commit, push, or install
dependencies.
```

The direct URL path clones this public repository without a GitHub OAuth
connection. This was verified with the staging-only account on both a wide
viewport and 390 px. Confirm that the activity shows repository cloning and
`pi starting`, then `demo_counter = 7` and an empty `git status --short`.
Send a PONG message to **Staging Code QA** at both widths as a separate check.
Record backend/frontend SHAs, first-event and completion times, and the exact
stable V2 URL in the QA issue. The no-repo and production-backed checks are
separate; neither substitutes for this staging repository test.

The GitHub OAuth picker is not exercised by this public-URL fixture. If that
integration needs a separate staging test, use a dedicated GitHub QA identity
invited to **this repository only** as a read-only collaborator, then authorize
that identity; never link a production account, copy a stored OAuth token from
a snapshot, or install the app on Omar's production repositories just to test
the picker.
