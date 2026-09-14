# Depot CI trial

These workflows run on Depot CI, not Depot GitHub Actions runners.
The GitHub CI workflow remains available through manual dispatch for rollback. Deployment workflows
remain on GitHub so a trial cannot publish or deploy twice.

Run the same checks against an uncommitted working tree:

```sh
depot ci run --org 4q2czr6whg --workflow .depot/workflows/ci.yml
```

Use `--job <job-id>` for a targeted iteration. Small jobs use 2 CPU / 8 GB;
medium jobs use 4 CPU / 16 GB; backend Go-heavy jobs use 8 CPU / 32 GB.
Existing scripts and check behavior are retained. No production secrets are
needed for these validation workflows.

Required GitHub check: `Depot CI / app-required`, posted by Depot Code Access
(App 219785). It retains the same fail-closed dependency gate as GitHub CI.
