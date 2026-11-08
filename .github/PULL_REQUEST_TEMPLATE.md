## Summary

<!-- What problem does this change solve? Link the issue if there is one. -->

## Changes

<!-- Bullet list of the concrete changes. -->

## Testing

<!-- How did you verify it? Include commands, manual steps or screenshots. -->

- [ ] `npm run check`
- [ ] `npm run test`
- [ ] `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`
- [ ] Manually verified in the app (both themes, if UI changed)

## Checklist

- [ ] The change is focused on one concern.
- [ ] Untrusted values are escaped before being inserted as HTML.
- [ ] New filesystem writes reuse the backup-before-write helpers.
- [ ] Pure logic has unit tests.
- [ ] Documentation / CHANGELOG updated when behaviour changes.
- [ ] No generated output (`dist/`, `node_modules/`, `src-tauri/target/`) committed.
