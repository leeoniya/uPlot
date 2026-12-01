# Heatmap hot-path audit

**Zoom reduces cell visits, not edge projections.** The [uPlot heatmap plugin](../../demos/lib/heatmapPlugin.js) still projects the full grid on each active draw. The working-tree probes below count operations, not elapsed time. The [preparation audit](heatmap-plugin-loops.md) covers `setFrame()`. The [data-pass inventory](heatmap-data-passes.md) covers the adapters.

## What one draw does

`draw()` reads the gap option once and invalidates the previous hover hit. Only a visible series with occupied cells enters `projectGrid()`. It projects each compiled X and Y edge, even for empty bins. A zero marker can require an additional projection of zero. The plugin clips the projected edges to the plot and shares them between paint and hover.

The gap decision uses the full span of each intersecting regular bin, not the clipped sliver. It excludes the spacers beside a zero marker. A fully visible marker with positive height can limit the gap. The requested gap must leave positive dimensions and at least 90% of the area from the minimum width and height. Otherwise the effective gap is zero. Each axis can then snap independently to device pixels without rounding away subpixel bins or crossing an expanded marker.

`draw()` measures each raw row height between the final projected edges, before the gap inset. The first and last rows with positive raw height define the visible row interval. If the interval is nonempty, the loop checks the width of every X bin. It skips narrow or empty columns before it reads their cells. If the interval excludes part of the grid, the loop checks the corresponding run endpoint. Only a clipped end needs a binary search.

In the same row loop, `draw()` stores the paint height in `paintHeights[row]` for reuse across columns. At zero gap, the paint height equals the raw height. At positive gap, the loop subtracts the vertical gap, or half that gap for a leading zero marker. A clipped row can remain in the visible interval but have no positive paint height.

| Effective gap | Rectangles in one column |
| --- | --- |
| Zero | Consecutive drawable rows with the same palette index share a rectangle. A missing row, a collapsed row, or another index breaks the run. The loop reads the top edge once per rectangle. |
| Positive | Each cell with positive inset dimensions gets one rectangle. The inset stays fractional. The bottom of a leading zero marker stays flush. The plugin uses no gap clip path. |

Paint skips count reads for a one-color palette or equal domain endpoints. Otherwise each drawable cell reads its current count once, even inside a merged run. The [color lookup](../../demos/lib/heatmapColorLut.js) needs no per-cell color buffer. Each active draw creates one `Path2D` per palette entry before it selects colors. It fills every path in palette order, even an empty path. It clears each slot after the fill and reuses only the array.

Hover searches the full cell, not the inset rectangle. For a drawable cell at positive gap, the hover outline uses the inset width and the stored paint height. A clipped cell too small for its inset can still have a hit and a full-cell outline. At a shared edge the later occupied source cell wins. An empty neighbor does not hide an earlier hit. The [paint and hover tests](../../test/plugins/heatmap-plugin.mjs) check these rules, fractional pixel ratios, and the outline under a stationary cursor.

The [zoom test](../../test/plugins/heatmap-frame-updates.mjs#L237-L255) specifies four visible rows out of 1,024 borrowed ranks. It requires fewer than 40 Y reads per redraw. It expects one merged rectangle at zero gap and four rectangles at a 0.5 CSS-pixel gap. This is a read budget and a geometry check, not a timing.

## Draw operation counts

The probe used [`generatedFixture(2569)`](../../scripts/bench-heatmap-frames.mjs): seed 1, `xGapProbability: 0.02`, 246,053 occupied cells, and 169 Y bins. For this run, the fixture expressed X in seconds before frame preparation. The probe counted draw operations, not timestamp conversions.

The plot area was 1,000 × 560 at device pixel ratio (DPR) 1. It used linear X, log₂ Y, 24 linear colors, and a requested gap of 0.25 CSS pixels. The zoom covered X edge indices 1024.375–1184.375 and Y edge indices 67.02–146.02. Fractional Y indices represent distances in log space.

| View | Effective gap | X / Y projections | Count reads for paint | Rectangles | Fills |
| --- | ---: | ---: | ---: | ---: | ---: |
| Full grid | 0 | 2,570 / 170 | 246,053 | 79,458 | 24 |
| Zoom | 0.25 px | 2,570 / 170 | 11,339 | 11,339 | 24 |

The probe ran on Node 26.13.1 with `bindPreparation` and a mock plot. A proxy counted indexed reads of the count column. After `setFrame`, the probe reset all counters and called `plugin.hooks.draw` once per view with the cursor outside the plot. It counted `valToPos` by axis, `Path2D.rect`, and `ctx.fill`. It did not measure layout, rasterization, or time to screen. The [Chrome workload](../../scripts/bench-heatmap-loops.mjs) does not reproduce this zoom or collect these counters.

An earlier Chrome pixel comparison explains why fewer rectangles alone do not justify a clip path. A row clip reduced the zoom to 3,337 fill rectangles but changed 44,284 of 560,000 pixels relative to individual insets. The control with no effective gap had no pixel differences. These are historical results, not a speed or pixel comparison for the current tree (local trace `heatmap-xy-clips.nR87rZg5/result-1796028188831.json`, arm A versus the row clip).

## Paint changes worth measuring

| Candidate | Work it can remove | Tradeoff and validation |
| --- | --- | --- |
| Move the X inset outside the positive-gap row loop. | `left + gapX / 2` and `width - gapX` are constant within a column. | No rectangle or fill disappears. Compare redraw time at the active zoom against the unchanged renderer. Check fractional edges, the leading zero marker, and pixel equality. Use the suppressed gap as a control. |
| Bound the X column loop after projection. | The zoom spans parts of 161 columns out of 2,569. Searches on the final X pixels can skip columns collapsed at either plot boundary. | The searches add work at full extent and save no projections. Keep partially visible columns and the existing width check. Compare a deep X zoom with the full grid. Check repeated boundary pixels, empty columns, and hover at both plot edges. |

Neither candidate has a measured speedup here. Clipped Y searches, top-edge reuse, and path release already exist. Lazy path creation is not an equivalent cleanup: the tests explicitly require fresh paths and fills for all palette entries. A color cache keyed only by frame identity also conflicts with redraws after in-place count edits.

## Serial validation

1. Run `node scripts/test.mjs --workers=1 --no-coverage test/plugins/heatmap-plugin.mjs test/plugins/heatmap-frame-updates.mjs` from the repository root.
2. Run `node scripts/bench-heatmap-chrome.mjs working` for the existing full-view redraw and update workloads.
3. For either paint candidate, compare the unchanged and candidate renderers at both views in the table. This comparison needs a separate workload.
4. Record rectangle counts and per-color geometry outside the timer. Compare pixel output and hover IDs at DPR 1 and 1.25.
5. Report redraw submission and full-canvas readback separately. Neither measures time to screen presentation.

The [snap harness](../../scripts/bench-heatmap-snap.mjs) includes readback, but requests zero gap in both views. Its positional baseline and sparse renderer differ by more than snapping. It does not isolate either candidate.
