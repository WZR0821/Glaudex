# Codex Menu Meter 1.0.1

Jerry Wong · Developed by Claude Fable 5.2 and GPT6 Astra

This update fixes the panel disappearing behind a full-screen application or opening on the wrong Space.

- On macOS 13 and later, the AppKit panel explicitly joins other applications. It reapplies its floating behavior and level after presentation and keyboard focus.
- Recovery runs at 120, 300 and 650 milliseconds after opening. Closing, destroying or reopening the panel cancels pending recovery attempts.
- The toggle distinguishes a visible window on another Space from a panel on the current Space.

The release was checked on an Intel Mac using a native full-screen test window, including the first open and a second presentation. Both CPU architectures were built. Physical Apple Silicon and multi-display configurations were still unverified.

## Downloads

[Source ZIP](https://github.com/WZR0821/Glaudex/releases/download/v1.0.1/Codex-Menu-Meter-1.0.1-Source.zip) · [Apple Silicon](https://github.com/WZR0821/Glaudex/releases/download/v1.0.1/Codex-Menu-Meter-macOS26-AppleSilicon-1.0.1.dmg) · [Intel](https://github.com/WZR0821/Glaudex/releases/download/v1.0.1/Codex-Menu-Meter-macOS26-Intel-1.0.1.dmg) · [SHA-256 checksums](https://github.com/WZR0821/Glaudex/releases/download/v1.0.1/SHA256SUMS-1.0.1.txt)

Quit the running app, open the DMG for your processor and drag the app into Applications. These historical builds use ad hoc signatures and have not been notarized by Apple. For current setup instructions, see the [latest release](https://github.com/WZR0821/Glaudex/releases/latest).

[Original technical record](https://github.com/WZR0821/Glaudex/blob/61793be878d3ffb4c409a06e2ac95dd136603bbb/docs/RELEASE-1.0.1.md) · [Project history](https://github.com/WZR0821/Glaudex/blob/main/docs/DEVELOPMENT-HISTORY.md)
