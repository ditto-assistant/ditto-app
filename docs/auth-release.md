# Build a standalone auth release

`.github/workflows/auth-release.yml` is a manual artifact build on `main`. Choose a full reviewed commit from `main`, or leave the input blank for the workflow's main head. It installs the frozen lockfile, builds only `apps/auth`, and uploads `auth-release-<commit>-<run-id>`. It uses the existing public Firebase browser configuration and has no deployment credential, cloud identity or SSH access. Running it does not change a host, DNS, ingress or backend routing.

Download the tarball, `.sha256` and `.json` manifest from that successful run. The infrastructure repository's dedicated `ansible/playbooks/auth-runtime.yml` and [runtime runbook](https://github.com/ditto-assistant/infra/blob/main/docs/auth-runtime.md) own the reviewed host installation, candidate health, activation and rollback. This manual route is deliberate: the infra repository token cannot read private app artifacts across repositories, and this work does not add a cross-repository secret or expand a CI identity.

For an existing downloaded preview artifact, preserve its real CI provider and identifiers rather than inventing a GitHub run ID. The helper accepts both Depot and GitHub provenance:

```sh
python3 scripts/auth/package-release.py \
  --auth-root /absolute/path/downloaded/apps/auth \
  --output /absolute/path/auth-release.tar.gz \
  --source-commit bc7573c76b507657426eb3b9be53bda6d57895aa \
  --ci-provider depot --run-id 0c7pflsszn \
  --workflow-id jsb0k51324 --job-id pjl4r2wp19 \
  --artifact-id 01a1a89c-4b8f-774b-8914-8f2d91de8e4c \
  --source-archive-sha256 5064df6e656c2817b7d58393f42cc3f0231aa019722b544282be00d7aed10cfe
```

The helper reads only `dist/client`, `dist/server` and the auth package metadata, and adds `build.json`. It excludes environment files, hidden metadata and source maps. It emits a canonical tarball with deterministic ordering, timestamps and permissions, plus its SHA256 and source manifest. The archive is self-contained and requires the pinned Node runtime, not `node_modules` or a host-side package install. The operator still verifies the reviewed commit, successful job, artifact identity and digest; the metadata is not a cryptographic attestation from the CI provider.

The authorized-domain baseline includes `auth.heyditto.ai`. Applying it uses the existing Firebase domain synchronization process. No Firebase SDK auth-domain, provider callback or production API-key policy migration is implied.
