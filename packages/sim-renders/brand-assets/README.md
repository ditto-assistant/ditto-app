# Reviewed brand assets

This folder is empty on purpose.

Real third-party logos, wordmarks and other brand marks go here only after
legal review. Every render works without them: the default
`brandAssets: "none"` uses neutral, fictional styling and no third-party
names or marks.

To add an asset after it has been reviewed:

1. Put the file here (SVG or PNG), named `<service>-<mark>.<ext>`, for example
   `checkout-logo.svg`. Record who reviewed it, when, and under which brand
   guidelines in this README.
2. Register it in `src/brand.ts` (`REVIEWED_BRAND_ASSETS`) as a `data:image/…`
   URI, so the render still makes no network request.
3. A render asked for `brandAssets: "official"` throws
   `BrandAssetsUnavailableError` until its service has a registered asset.

A cut that shows an official render is flagged by `video-engine qa`
(`brandReview`, `needsHumanReview`) so a person reviews it before it ships.

## Reviewed assets

None yet.
