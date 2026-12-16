# Icon credits

The built-in image generation tool created and refined this icon from screenshots of the Codex and Claude desktop icons supplied by the user. The exact image model version was undisclosed.

The master file is [icon-source.png](../assets/icon-source.png). Run `npm run build:icons` to produce the macOS ICNS file, PNG sizes and the opaque mobile icon. The master retains transparent edges. The mobile version uses a white background to avoid black corners on the iOS Home Screen.

## Original prompt

> Use case: logo-brand. Create one finished macOS application icon for Codex Menu Meter, a joint Codex and Claude usage meter. Reference is the user-provided image: Codex is a softly sculpted blue violet lobed cloud bearing a white terminal >_ mark; Claude is an orange tile with a white irregular radial starburst. Fuse these into ONE coherent sculptural emblem, not two side-by-side tiles: a compact blue-violet cloud in the center-left seamlessly joined to a warm coral-orange radial sunburst on the right, with an unmistakable crisp white >_ terminal glyph integrated across the center. White pearl rounded-square macOS tile, subtle dimensional bevel, refined soft studio lighting, calm clean Apple desktop visual quality. Emblem large and legible at 32 px, simple silhouette, minimal soft shading, no tiny details, no words, no numbers, no watermark, no mockup desktop or surrounding UI. Square 1024x1024 composition. Tile occupies about 88% of canvas, centered with equal padding. True transparent exterior outside tile; retain the white tile itself.

## Refinement prompt

> Edit this icon. Preserve the exact beautiful central blue violet cloud merging into orange Claude starburst, white >_ terminal glyph, pearl white rounded tile, proportions and lighting. Change ONLY the alpha silhouette: eliminate every stray white pixel, ragged outline, fleck and texture outside the tile. Make the rounded-square exterior perfectly smooth and crisp, with clean antialiasing and no debris. Exterior fully transparent. Keep equal generous transparent padding around all four sides; tile fits entirely inside the square image. This is a production macOS icon, not a mockup.
