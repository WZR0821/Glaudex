# Glaudex 4.1.0

**Glaudex 4.1 was developed by Claude Opus 5.6.** Maintained by Jerry Wong · December 25, 2026

Closing Antigravity no longer turns its quota into 100%. Glaudex now keeps the last real numbers in this and several similar cases. This release also includes the changes from 4.0.1 to 4.0.4, which were never published.

## Quotas stay after an app closes

- **Antigravity:** While Antigravity is closed, Google's API returns "100% left" with no reset time and leaves out the Gemini group. Glaudex treated that as real. It now keeps the last reading from the running app, shows when it was taken, and refills each window at its own reset time. If there is no earlier reading, the panel says Antigravity is not running.
- **Usage curve:** False 100% readings from earlier versions are removed from the Antigravity curve where a later reset time proves them wrong. Kept readings are not added to the curve and do not trigger alerts.
- **Restarting Glaudex:** The last quota for GPT, Claude, Kimi, GLM and MiniMax appears at launch with its time, including when you are offline. It is shown only for the same account and is hidden if you are signed out.
- **Switching accounts:** The GPT and Claude quota curves are stored per account. They used to be erased on every switch.
- **Reset cards:** One failed request no longer hides Codex reset cards that are still valid.
- Readings from an earlier day show the date.

## GPT chats

- Regular chats no longer turn into tokens. OpenAI reports no usage for them, so Glaudex shows how many there were and nothing else.
- Cloud usage has one name everywhere, **Chats · Work**. The separate Chat model is gone from charts, tooltips, unpriced totals and the weekly recap.
- When several conversations get a new update time within seconds, for example after archiving, they no longer count as chats on that day.
- Cloud Work usage is split at local midnight and included in the weekly recap. Chat counts, cloud estimates and Cowork history are kept per account.

## Other fixes

- Quota and local log fixes for Kimi, DeepSeek, GLM, Qwen and MiniMax.

## Before upgrading

Quit the old app and drag the new one into Applications. Existing history and settings carry over. Pick the Apple Silicon or Intel DMG in the assets below. Both builds are ad hoc signed and have not been notarized by Apple. The source ZIP and both DMGs are listed in `SHA256SUMS-4.1.0.txt`.

Unit tests and the desktop, phone and settings interface tests pass. The Antigravity fix was checked on an Intel Mac with a real account while Antigravity was closed, and again offline after a restart. Live quota responses for the five added providers, physical Apple Silicon hardware and mobile Safari were not tested.
