## Summary

- add dialog semantics, focus trapping, and focus restoration to the shared custom `Modal` shell
- port `CameraModal` into `modal-root` and give it a named modal context with keyboard focus containment
- label the model quick-peek bottom sheet so screen readers announce the dialog and close control correctly

## Testing

- `bun typecheck`
- `bun run build` *(fails in this container due existing dependency resolution issues in `@solidjs/router` / `@tanstack/query-persist-client-core`, unrelated to this change)*
