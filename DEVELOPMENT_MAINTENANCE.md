# Maintaining Glaudex

The application is an Electron menu bar utility for macOS. It has an isolated renderer, a settings window, a read-only phone dashboard, a native floating panel module and an optional Swift Touch Bar helper. See the [user guide](README.md) and [adapter guide](docs/LOCAL-HARNESSES.md). The [3.x engineering record](https://github.com/WZR0821/Glaudex/blob/61793be878d3ffb4c409a06e2ac95dd136603bbb/DEVELOPMENT_MAINTENANCE.md) preserves the original implementation notes, migration history and retired cloud procedures.

## Development environment

Use Node 24 and npm. Install Xcode command line tools with Swift on a Mac. Run `npm ci`, then `npm run build:native`. Run `npm start` to launch Electron. The compiled native files are ignored by Git. Rebuild both if a native interface changes.

Use an isolated user data directory to avoid writing to a regular installation. This only isolates Glaudex state. The app can still read local client credentials, settings and sessions. Use the synthetic QA scripts for screenshots and isolated browser tests.

~~~sh
WORK=$(mktemp -d)
CMM_USER_DATA_DIR="$WORK" CMM_DISABLE_TOUCHBAR=1 npm start
~~~

## Code map

| Area | Files and responsibilities |
| --- | --- |
| App lifecycle | `src/main.js` owns settings, refresh jobs, notifications, provider selection, IPC, the tray, phone service and native process lifecycle. `src/preload.js` exposes the allowed calls. |
| Providers | `src/provider-config.js` defines IDs, labels, capabilities and defaults. `src/providers/` handles the additional clients, their usage responses and credential discovery. |
| Local parsing | `src/transcript-reader.js` tracks file identities, offsets and partial lines. `src/core/codex-scan.js` parses large rollouts in workers. `src/core/zstd-frames.js` walks independent compressed frames. |
| Attribution | `src/core/harness-router.js` normalizes model IDs. `src/activity-windows.js`, `src/usage-recap.js`, `src/codex-breakdown.js` and `src/cowork-estimate.js` aggregate usage and estimates. |
| Archive | `src/daily-store.js` normalizes and merges source records. `src/history-backfill.js` tracks signatures, retry state and coverage. `src/model-pricing.js` handles price tiers. |
| Presentation | `src/renderer.js` and `src/settings.js` render the desktop. Both load `src/mobile/ui.css` and draw every chart with `src/mobile/charts.js`. Settings adds `src/settings.css`. `src/mobile/chart-interactions.js` holds the chart transitions, legend focus and pace preview shared with the phone, and `src/mobile/phone-gestures.js` the touch gestures. They also share card, pace, model color and date-range helpers under `src/mobile/`. |
| Native | `native/` contains the Swift Touch Bar process and the AppKit window module. The packaged app loads them from Resources. |
| Remote viewing | `src/mobile-server.js` handles loopback requests, session cookies, sanitized summaries and events. `src/tailscale.js` handles Tailscale status. `cloud/` contains the paused encrypted sync backend. |

## Data flow and invariants

1. The main process schedules each provider’s account and activity jobs separately. Concurrent calls share in-flight work. An account failure must leave measured activity accessible. Preserve missing or unknown counters as such. A reported zero remains a valid value.
2. Parse usage without persisting prompts. A source key must survive file compression and a moving activity window. A shared client can emit more than one model family. Partition records before deriving project totals or aggregating daily statistics.
3. Recent activity covers thirty local calendar days. Codex can publish a partial view marked with scan progress. The background pass collects older sources and records failed reads for retry. The archive retains up to 800 days for comparisons. Views display up to 366 days.
4. The archive stores token components per source, model and pricing tier. Merge compatible components by maximum per source. Avoid adding overlapping tiers. Historic estimates must remain distinct from measured usage. Never reconstruct missing project-level details from aggregate records.
5. Usage samples are kept for thirty days. The older part of the series is compacted. A gap is valid while the app was closed. Record a sample before rebuilding windows that use it. Scoped windows must filter local activity consistently. An unavailable source is not a full quota: keep the last reading with its time, and mark it with `heldAt` or `stale` so it stays out of samples and alerts. `src/usage-memory.js` stores last readings and per-account samples. `settleQuota` in `src/antigravity.js` handles the placeholder that Google returns while Antigravity is closed.
6. During an upgrade, preserve the original Keychain service names and the migration from Codex Menu Meter. Serialize writes through `src/core/storage.js`. Keep credentials out of renderer state, CLI arguments, diagnostics and public fixtures. Debug snapshots can contain private activity and must stay local.

## Adding a provider

Declare its capabilities, defaults, display name and key sources. Add fixtures for an empty account, partial data, invalid credentials, unknown model rates, duplicate events and a real-looking local record without customer data. Register its family in the shared model helpers. Check that its account windows mean what the labels say. Only expose account percentages that have an explicit denominator.

Exercise selection, settings, tray fallback, the phone payload, range changes, reset reminders and error handling. Check localization in English, Japanese and Simplified Chinese. Test the provider disabled as well as enabled. Check the source identity across repeated scans and upgrades.

## QA and release

~~~sh
npm run lint
npm test
npm audit --omit=dev
TZ=America/Los_Angeles node --test test/harness.test.js test/codex-breakdown.test.js
node scripts/make-demo-state.js > /tmp/glaudex-demo.json
npm run qa:desktop
npm run qa:settings
CMM_QA_APPEARANCE=dark CMM_QA_ROUTES=1 npm run qa:settings
npm run qa:mobile -- /tmp/glaudex-demo.json
npm run qa:panel
~~~

The panel is 406 × 584 px and stays hidden until the renderer reports its height through `markPanelReady`. The row under the chart sits at 513 px for every provider and range. On the phone it touches the navigation bar at every supported size. The QA scripts check both, along with clipped text in the quota cards. `test/rework-regressions.test.js` opens real windows. It is skipped without Electron or outside macOS, and it can fail when the machine is overloaded, so run it apart from the QA suites.

The settings suite intentionally simulates a failed write and checks that retry retains intervening changes. Mobile QA uses Chromium touch events. The native test checks two presentations of the same panel and its current Space. These tests complement separate checks on Safari, physical hardware and real accounts.

Update the package and lockfile versions, mobile asset query strings and footer. Build both disk images. The build uses temporary staging outside Documents to avoid Finder metadata altering strict signature checks. Set `GLAUDEX_ARTIFACT_DIR` to a new directory to preserve previous builds.

~~~sh
npm run build:apple-silicon-dmg
npm run build:intel-dmg
bash scripts/smoke-test.sh dist/mac/Glaudex.app
~~~

On Apple Silicon use `dist/mac-arm64/Glaudex.app` for the smoke test. The first usable preview, complete recent window and complete history are measured separately. A successful run requires ready history and a live process after the final delay. Empty histories are valid in CI.

Verify each image with `hdiutil verify`. Mount read-only, verify the bundle with `codesign --verify --deep --strict` and inspect its version. Verify the architecture of the executable and both helpers with `lipo -archs`. Build the public source ZIP from the same Git tree, compute SHA-256 for the three downloads and verify the manifest. Publish the stable semantic version tag only after the release assets are complete. The update checker reads the latest public release at WZR0821/Glaudex.

## Network and operational limits

The phone server listens on loopback. Remote viewing uses Tailscale Serve with the Mac online. Keep previous cloud pairing data intact. Version 4 disables the cloud sync feature flag. Building or releasing the app does not require deploying a Worker. Never include private dashboard links, user-specific Worker URLs, debug snapshots or the private handoff package in release assets.
