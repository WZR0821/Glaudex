# Glaudex 3.0.2

Jerry Wong · Developed by Claude Opus 5.5

This maintenance release addresses fourteen audit findings and includes Claude Cowork activity.

- Local Cowork sessions are read alongside Claude Code. Estimates for cloud activity are stored separately from local records.
- Daily history tracks session sources, retains totals when old logs disappear and counts new sessions independently. Backfill can retry failed files.
- Missing quota percentages retain the most recent valid value with its timestamp. Price changes and unknown models receive explicit treatment in cost displays.
- The Details control stays visible. Equal daily totals share the same heat level. The busiest day uses the deepest shade and month boundaries have labels.
- Settings use the Glaudex name. Migration checks on a copy of the maintainer’s archive found no reduction in recorded daily totals.

The original release passed 202 automated tests.

## Downloads

[Source ZIP](https://github.com/WZR0821/Glaudex/releases/download/v3.0.2/Glaudex-3.0.2-Source.zip) · [Apple Silicon](https://github.com/WZR0821/Glaudex/releases/download/v3.0.2/Glaudex-macOS26-AppleSilicon-3.0.2.dmg) · [Intel](https://github.com/WZR0821/Glaudex/releases/download/v3.0.2/Glaudex-macOS26-Intel-3.0.2.dmg) · [SHA-256 checksums](https://github.com/WZR0821/Glaudex/releases/download/v3.0.2/SHA256SUMS-3.0.2.txt)

Quit the running app, open the DMG for your processor and drag the app into Applications. These historical builds use ad hoc signatures and have not been notarized by Apple. For current setup instructions, see the [latest release](https://github.com/WZR0821/Glaudex/releases/latest).

[Original technical record](https://github.com/WZR0821/Glaudex/blob/61793be878d3ffb4c409a06e2ac95dd136603bbb/docs/RELEASE-3.0.2.md) · [Project history](https://github.com/WZR0821/Glaudex/blob/main/docs/DEVELOPMENT-HISTORY.md)
