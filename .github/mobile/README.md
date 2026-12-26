# Mobile production

Mobile production checks each platform at 11:17 UTC daily on main. A manual dispatch defaults to a preview. Play previews open a temporary edit and discard it. Avoid concurrent edits with the same service account. The signed build jobs remain separate.

Set ANDROID_PRODUCTION_ENABLED or IOS_PRODUCTION_ENABLED to true in repository variables to allow that store. Set either to false to pause it. The workflow uses the existing upload credentials. Play requires production release access and Apple requires permission to submit for review. A 403 needs an account permission check. Never paste credentials in logs.

The candidate must have a successful main upload step and matching version and platform tags on main. Its checkout runs billing, reporting and long-press tests without store keys. Only the promotion job uses store credentials. It runs code from the workflow commit and never executes the candidate.

- Play promotes one matching internal bundle to a full rollout in existing countries. It refuses staged releases and asks Play to fail the commit if another review is pending.
- Apple creates a new automatic-release version with inherited listing metadata and en-US release notes. It skips existing drafts and active submissions, including subscription reviews. It only submits its own single app version.
- Check hold warnings and failed runs in Actions. Rejections, missing metadata, expired credentials and interrupted Apple drafts require inspection. Resolve the existing draft or review in the store before retrying. Never cancel a review just to advance the version.

Run the offline checks with `node --test .github/mobile/promote.test.mjs` and `actionlint .github/workflows/mobile-production.yml`. Run `bash .github/mobile/check.sh` in a checkout with dependencies installed.
