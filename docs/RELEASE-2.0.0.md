# Codex Menu Meter 2.0.0

Jerry Wong · Developed by Claude Fable 5.2 and GPT6 Astra

Codex Menu Meter now reads compressed Codex archives and keeps daily totals locally. The initial scan runs in the background. On the maintainer’s Intel Mac it took about 88 seconds to reconstruct history from the available files.

- Explore one year of activity, a weekly recap, comparisons with the previous period and hourly detail for individual days. Recent local records provide project and model breakdowns.
- Open quota details for the top two projects and the combined remainder. Their shares are estimated from equivalent API costs. The result can differ from account usage on other devices.
- Receive reminders three days and one day before a reset credit expires and ahead of the weekly reset. Check for new releases, refresh reference prices from LiteLLM and copy diagnostics.
- Kimi and GLM keys moved to macOS Keychain. Cache hit rates use color thresholds at 97% and 93%. Expanded details keep the panel width stable.

The packaged app was exercised against local logs and quota samples. Hourly totals were checked against the respective daily totals. The Apple Silicon build was not run on hardware.

The original release passed 136 automated tests.

## Downloads

[Source ZIP](https://github.com/WZR0821/Glaudex/releases/download/v2.0.0/Codex-Menu-Meter-2.0.0-Source.zip) · [Apple Silicon](https://github.com/WZR0821/Glaudex/releases/download/v2.0.0/Codex-Menu-Meter-macOS26-AppleSilicon-2.0.0.dmg) · [Intel](https://github.com/WZR0821/Glaudex/releases/download/v2.0.0/Codex-Menu-Meter-macOS26-Intel-2.0.0.dmg) · [SHA-256 checksums](https://github.com/WZR0821/Glaudex/releases/download/v2.0.0/SHA256SUMS-2.0.0.txt)

Quit the running app, open the DMG for your processor and drag the app into Applications. These historical builds use ad hoc signatures and have not been notarized by Apple. For current setup instructions, see the [latest release](https://github.com/WZR0821/Glaudex/releases/latest).

[Original technical record](https://github.com/WZR0821/Glaudex/blob/61793be878d3ffb4c409a06e2ac95dd136603bbb/docs/RELEASE-2.0.0.md) · [Project history](https://github.com/WZR0821/Glaudex/blob/main/docs/DEVELOPMENT-HISTORY.md)
