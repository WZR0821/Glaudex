<img src="assets/icon-source.png" width="88" alt="Glaudex app icon">

# Glaudex

Track coding activity, remaining quota and reset times from the macOS menu bar. Glaudex reads local sessions from eight providers, separates models used through other clients, and lets you check the same dashboard on your phone.

**Glaudex 5.0 was designed and reviewed by Claude Opus 5.6 and built in Google Antigravity.** Maintained by Jerry Wong. [What changed in 5.0](docs/RELEASE-5.0.0.md) · [All releases](https://github.com/WZR0821/Glaudex/releases)

[Download for Apple Silicon](https://github.com/WZR0821/Glaudex/releases/download/v5.0.0/Glaudex-macOS26-AppleSilicon-5.0.0.dmg) · [Download for Intel](https://github.com/WZR0821/Glaudex/releases/download/v5.0.0/Glaudex-macOS26-Intel-5.0.0.dmg) · [SHA-256 checksums](https://github.com/WZR0821/Glaudex/releases/download/v5.0.0/SHA256SUMS-5.0.0.txt)

<p>
  <img src="docs/screenshots/claude-v5.png" width="46%" alt="Claude quota and seven days of activity by model">
  <img src="docs/screenshots/gpt-v5.png" width="46%" alt="GPT weekly quota plotted against an even pace">
</p>
<p>
  <img src="docs/screenshots/radar-v5.png" width="46%" alt="GPT model radar with task scores and cost against score">
  <img src="docs/screenshots/google-v5.png" width="46%" alt="Google quota and 30-day activity in dark mode">
</p>

*Screenshots use simulated usage. Radar scores are public benchmark results. The interface supports English, Simplified Chinese and Japanese.*

## Get started

1. Quit the previous version. Open the DMG for your Mac, drag Glaudex into Applications and launch it. The builds use ad hoc signatures and have not been notarized by Apple. Verify the download before approving it in macOS Privacy & Security.
2. Click the menu bar item or press **Option–Command–U**. Click the gear to open Settings. GPT, Claude and Google are enabled by default. Enable any of the five additional providers you use.
3. Run a session in your coding tool. Glaudex reads locally recorded token usage even when a provider key is unavailable. For account limits, sign in to the corresponding client or configure the provider key in Settings.
4. Switch between the weekly quota, seven days, thirty days, one year and the weekly recap. Select a day to inspect models and projects. A scan indicator marks partial data while older sessions load.

Upgrades reuse your local history and settings. If you still use Codex Menu Meter 2.x, quit it first. Glaudex migrates its Application Support directory and continues to use existing Keychain entries. macOS may ask again for notification and network permissions.

## What each provider shows

| Provider | Local activity | Account information |
| --- | --- | --- |
| GPT / Codex | Rollouts, compressed archives and project totals | Plan, usage windows, reset credits and model radar. Cloud Work usage is estimated. Regular chats are only counted. |
| Claude Code | Local transcripts and Cowork records | Plan windows, model-specific limits and estimated cloud activity |
| Google Antigravity | Local sessions, including models used within Antigravity | Quota groups for Antigravity and GPT/Claude. The last reading stays while the app is closed. |
| Kimi Code | Current and legacy wire logs, including agent sessions | Coding Plan limits when available |
| DeepSeek Harness | JSONL, Zstandard sessions and supported SQLite views | Account balance, paid and promotional funds, optional monthly budget |
| GLM Coding | Recognized models in shared clients or a custom log directory | Time windows and MCP limits when reported |
| Qwen Code | Local token and request counts over five hours and seven days | Link to the Model Studio console. No account quota percentage is inferred. |
| MiniMax | Local mmx sessions and recognized models in shared clients | M Plan usage windows and supported credit packs |

A GLM call made in Claude Code appears under GLM. Known external models are excluded from the original meter even if their destination is hidden. Antigravity retains its own accounting groups. [Local paths, credentials and supported formats](docs/LOCAL-HARNESSES.md)

## Reading the numbers

- **Local tokens** come from usage records. Logs can be incomplete if the client omitted token counts or deleted a session before Glaudex read it. Daily totals and the weekly recap retain archived usage. Project and hourly breakdowns require the underlying records.
- **Chats · Work** combines the cloud usage that OpenAI’s daily report lists outside Codex. Glaudex converts its share into equivalent tokens using that day’s local Codex usage, subtracts Work already measured on this Mac and assigns the rest to local dates. In current reports this covers Work only.
- **Regular chats** are counted, never converted to tokens. OpenAI reports no usage for them, so a day with chats and no other activity shows a dash. The count comes from creation and last-update times in the signed-in account’s desktop catalog at `~/.codex/sqlite/codex.db`. Titles and messages are not read. Updates that touch three or more conversations within seconds are ignored. Glaudex keeps hashed conversation identifiers for up to 800 local days.
- **API cost** estimates what the recorded tokens would cost at reference rates. Billing regions, discounts, subscriptions and model aliases can change the actual charge. Unknown models are flagged as unpriced. A DeepSeek budget uses local calendar months and available cost estimates. It does not change your account limits.
- **Account windows** come from provider responses. Their totals can include activity on other devices. Cloud usage marked ≈ is estimated from quota samples. A quota point represents one percent of a window. The quota tab compares the week with an even pace. Curves have gaps when Glaudex was closed. When a provider cannot be read, the last reading stays with its time. Antigravity reports real quota only while it is running, so Glaudex keeps that reading until each window resets.
- **Resets** include a separate list for reminders you add by hand. Editing one cannot spend an official reset credit. Notifications can cover thresholds, pace, expiration and service incidents.

## Phone access and privacy

Enable the mobile dashboard in Settings. Local mode serves a preview on this Mac. For remote access, connect both devices to the same Tailscale network, choose Tailscale, configure Serve and scan the QR code. Keep the Mac awake and online. Treat the QR code and link as private. Rotate the mobile token if you shared it by accident.

**Migration from 3.x**  Version 4 pauses Cloudflare sync and uploads. Replace previous LAN or cloud links with the Tailscale link. Existing pairing data is retained and the app leaves previously deployed Workers untouched.

Provider credentials stay in the main process. Keys entered in Settings are saved in macOS Keychain. Enabled providers can contact their account services. The app also supports optional webhooks, price updates from LiteLLM and GitHub release checks. Mobile summaries can include project labels, model names, balances and activity times. Review your access settings before sharing them.

## Build and test

Use macOS, Node.js 24, npm and Xcode command line tools with Swift. The lockfile pins Electron and the build tools.

~~~sh
npm ci
npm run build:native
npm start
~~~

~~~sh
npm run lint
npm test
npm run qa:desktop
npm run qa:settings
node scripts/make-demo-state.js > /tmp/glaudex-demo.json
npm run qa:mobile -- /tmp/glaudex-demo.json
npm run qa:panel
npm run build:apple-silicon-dmg
npm run build:intel-dmg
~~~

See the [maintenance guide](DEVELOPMENT_MAINTENANCE.md), [package manifest](PACKAGE_MANIFEST.md) and [development history](docs/DEVELOPMENT-HISTORY.md).

## Compatibility and credits

Foreground switching recognizes supported applications. It cannot identify every shell tab or browser session. Vendor APIs and local formats can change. Google integration uses undocumented interfaces. Testing on this release used an Intel Mac and simulated provider responses for the five additional integrations. Physical Apple Silicon, Touch Bar hardware and mobile Safari still need separate verification.

Glaudex was previously called Codex Menu Meter. Earlier releases retain their original development credits. This independent project is unaffiliated with the listed providers. [MIT license](LICENSE) · [Icon credits](docs/ICON.md)
