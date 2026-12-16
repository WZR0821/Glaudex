# Glaudex 4.0.0

**Glaudex 4.0 was developed by GPT-6.3 Astra.** Maintained by Jerry Wong · December 16, 2026

Glaudex now tracks eight providers in one macOS menu bar panel. Open **Settings → Providers** to enable Kimi Code, DeepSeek Harness, GLM Coding, Qwen Code or MiniMax. Your existing GPT, Claude and Google settings carry forward.

## Local activity across clients

- View daily tokens, projects, a seven-day chart, a thirty-day calendar, annual history and weekly recaps for each provider. Add manual reset reminders on the Resets tab.
- Track models used through Claude Code, Codex and OpenCode under the corresponding provider. Existing daily archives are regrouped by model while retaining their source identities.
- Kimi reads turn-level records and skips session totals. DeepSeek handles versioned session files, compressed frames and SQLite call records. Qwen shows local request counts and links to the console.
- See a DeepSeek balance with paid and promotional funds. Set an optional monthly budget in CNY or USD. Budget percentages are local estimates. Missing prices can prevent an estimate.
- Check Coding Plan limits for Kimi and GLM and M Plan limits for MiniMax. Account availability depends on the key, plan and region.

## Fixes and upgrades

Codex shows recent activity while worker threads process large archives. The panel identifies scans in progress. GPT combines Chat and Work in one row and separates Codex models. Claude model-specific views exclude unrelated totals. The update also fixes stale report handling, missing numeric fields, calendar boundaries, overlapping archive price tiers, interrupted settings saves, reconnect controls and mobile service restarts.

The desktop and mobile provider strips scroll when space is tight. Chart controls keep keyboard focus. The main process writes credentials without placing passwords in command-line arguments and uses atomic file replacement for persisted state.

## Before upgrading

**Remote viewing now uses Tailscale.** Cloudflare uploads are paused. Existing pairing information is retained. Previous cloud and LAN links need to be replaced. Keep the Mac online and use the QR code in Settings to open the new dashboard.

Quit the old app and drag the new one into Applications. Pick the Apple Silicon or Intel DMG in the assets below. Both builds are ad hoc signed and have not been notarized by Apple. The source ZIP and both DMGs are listed in `SHA256SUMS-4.0.0.txt`.

The new adapters were tested with fixtures. Live quota responses, physical Apple Silicon hardware, Touch Bar hardware and mobile Safari were not covered by this release test. See the [setup guide](https://github.com/WZR0821/Glaudex/blob/v4.0.0/docs/LOCAL-HARNESSES.md) for supported formats and limitations.
