# Glaudex 5.0.0

**Glaudex 5.0 was designed and reviewed by Claude Opus 5.6 and built in Google Antigravity.** Maintained by Jerry Wong · December 25, 2026

Every page has been redrawn, on the Mac and on the phone. What Glaudex counts and how it counts it have not changed.

## New look

- **One color per provider.** The top of the panel is a solid block in the provider's color with the remaining quota in large figures. A window with 10% or less left turns into a white card with red numbers.
- **The same layout everywhere.** Usage, resets and radar share one frame, so the panel keeps its size when you switch provider or range. Details open on top of the page.
- Light and dark appearance, in English, Simplified Chinese and Japanese.

## Charts

- **Quota:** A new tab plots the weekly quota against an even pace and shows whether it lasts until the reset. It replaces the 24-hour curve.
- **7 days:** Wide layered columns, one layer per model, with the legend on the right.
- **30 days:** Squares grow with use. Busiest day, active days and longest streak are listed below.
- **1 year:** One thin bar per week with a moving average.
- **Weekly recap:** Rhythm of the week, peak hours, top model and lowest quota on one page.

## GPT model radar

- Scores for the four tasks appear as a kite chart next to the total.
- Cost and score share one plot. The reasoning levels of the selected model are connected by a line.
- **Best value** and **Fastest** now consider only models that score 125 or more.

## Phone

- The phone has the same pages as the Mac and fits one screen from 360 px wide up, including iPhone home screen mode.
- Percentages, dates and totals match the Mac.

## Before upgrading

Quit the old app and drag the new one into Applications. Existing history and settings carry over. Reload the dashboard on your phone once after updating. Pick the Apple Silicon or Intel DMG in the assets below. Both builds are ad hoc signed and have not been notarized by Apple. The source ZIP and both DMGs are listed in `SHA256SUMS-5.0.0.txt`.

Unit tests and the desktop, phone, settings and native panel tests pass on an Intel Mac. Phone layouts were checked at twelve screen sizes in Chromium. Mobile Safari, physical Apple Silicon hardware and live quota responses for the five added providers were not tested.
