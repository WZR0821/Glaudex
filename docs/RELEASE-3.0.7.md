# Glaudex 3.0.7

Jerry Wong · Developed by Claude Opus 5.5

This development build reduced the bias toward Fable when estimating Cowork activity. The app stores fractional weekly and model-specific samples alongside the integer values used for charts and alerts. For older samples, changes between adjacent integer levels help reconstruct the timing of usage. Sparse periods retain a wider error allowance.

A clear Opus signal on one day allows the weekly estimate to include smaller Opus contributions on other days. The sampling changes carried forward into 3.0.8.

[Original technical record](https://github.com/WZR0821/Glaudex/blob/61793be878d3ffb4c409a06e2ac95dd136603bbb/docs/RELEASE-3.0.7.md) · [Project history](https://github.com/WZR0821/Glaudex/blob/main/docs/DEVELOPMENT-HISTORY.md)
