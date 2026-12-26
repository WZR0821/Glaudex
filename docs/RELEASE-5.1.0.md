# Glaudex 5.1.0

**Glaudex 5.1 was designed and reviewed by Claude Opus 5.6 and built by GPT-6.3 Astra.** Maintained by Jerry Wong · December 26, 2026

Charts respond to touch and pointer, the phone page fills the screen, and Settings has a new layout. What Glaudex counts and how it counts it have not changed.

## Charts

- Switching between 7 days, 30 days and 1 year rearranges the same days instead of redrawing the page.
- Point at a model in the legend to single it out. Click to keep it selected.
- Quota percentages roll to their new value.
- **Pace preview:** On the weekly quota chart, drag the current point to the right to see how much would be left after a few more hours at the recent pace. It appears once there is enough recent activity to measure.

## Phone

- The page fills the screen in home screen mode, without the empty band at the bottom.
- Swipe the page to change range and the colored area to change provider. Hold a chart and slide to read single days. Pull down to refresh, and drag a detail sheet down to close it.
- Landscape scrolls as one page.
- Totals of 10 billion tokens and more are shown correctly in Chinese and Japanese. 5.0.0 could drop trailing zeros and show 10 billion as 100 million.
- The cost in the summary row is no longer cut off on narrow phones.

## Settings

- The first page shows whether anything needs attention, such as a signed-out provider, a missing key or a failed save, and takes you to it.
- Optional providers, appearance and phone access can be switched on the first page. Everything else is grouped into five pages behind it.
- Alert thresholds are drawn on a quota bar with a preview of the notification.
- Replacing the phone key now asks for confirmation, because the phone has to scan the code again.

## Before upgrading

Quit the old app and drag the new one into Applications. Existing history and settings carry over. Reload the dashboard on your phone once after updating. Pick the Apple Silicon or Intel DMG in the assets below. Both builds are ad hoc signed and have not been notarized by Apple. The source ZIP and both DMGs are listed in `SHA256SUMS-5.1.0.txt`.

Unit tests and the desktop, phone, settings and native panel tests pass on an Intel Mac. Phone gestures and layouts were checked with emulated touch in Chromium. Mobile Safari, Android, VoiceOver, physical Apple Silicon hardware and live quota responses for the five added providers were not tested.
