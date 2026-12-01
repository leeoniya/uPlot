# Heatmap color lookup tables

The [heatmap plugin](../../demos/lib/heatmapPlugin.js) paints each drawable cell with one palette color. The [color helper](../../demos/lib/heatmapColorLut.js) prepares the count lookup and the legend stops for the selected scale. Cells use discrete indices. The legend shows a continuous gradient between palette colors. Neither the counts nor the X and Y coordinates change.

## Definitions and existing exact modes

`N` is the number of CSS colors in the nonempty palette, in low-to-high order. The default palette is `['steelblue']`. The last index is `n = N - 1`. The helper expects finite, ordered domain endpoints. For one color or equal endpoints, it returns index zero and places the first color at both ends of the legend.

For multiple colors and distinct endpoints, the lookup clamps counts at or outside the domain to indices `0` and `n`. An interior count has normalized position `x = (count - min) / (max - min)`. The linear and root formulas require a finite span `max - min` and a finite multiplier `M / (max - min)`. The helper does not check these conditions.

| Scale | Target index | Lookup and multiplier numerator `M` |
| --- | --- | --- |
| `linear` (default) | `round(n * x)` | Direct arithmetic, `M = n`. No table. |
| `sqrt`, 2–32 colors | `round(n * sqrt(x))` | Flat byte table, `M = (2*n)^2` intervals. |
| `cbrt`, 2–32 colors | `round(n * cbrt(x))` | Shared 64-entry blocks, `M = (2*n)^3` intervals. |
| `sqrt` or `cbrt`, more than 32 colors | Same root formula | Direct root calculation, `M = 1`. No table. |

A root table lookup uses the grid index `floor((count - min) * (M / (max - min)))`. For a root of degree `p`, the transition from color `k` to `k + 1` occurs at grid index `(2*k + 1)^p`. Odd squares and odd cubes put every transition on an integer boundary. The root tables are exact in real arithmetic. Floating-point expressions can disagree near a boundary.

The square-root table needs at most 3,845 bytes and one table read per interior lookup. The larger cube-root grid uses a block directory instead. The helper caches the most recent table for each root scale by palette length. A new domain changes the multiplier, not the root table.

## Log scale: resolution and error

For multiple colors and a nonconstant domain, `log` requires `0 < min < max`. The direct index is `round(n * log(count / min) / L)`, where `L = log(max / min)`.

For valid arithmetic, `logApproxLut` returns a table only for 11–32 colors and at most `2**24` intervals. Outside either limit it returns `null`, and `prepareHeatmapColorScale` uses direct logarithms. The [cells demo](../../demos/heatmap-cells.html) offers 11–32 colors, with 24 as the default. The [aggregation demo](../../demos/heatmap-aggregation.js) uses nine colors, so its nonconstant log scale always uses direct logarithms.

Log transitions generally fall between grid points. The first two transitions have the smallest spacing in normalized count units. The helper uses that spacing `g` to choose the interval count `M`:

```text
a   = L / n
t_k = expm1(a * (k + 0.5)) / expm1(L)     (transition from k to k + 1)
g   = exp(a / 2) * expm1(a) / expm1(L)
B   = 4 * n^2
M   = 4 * B * max(1, ceil(1 / g / B))
```

The table starts color `k + 1` at index `ceil(M * t_k)`. The lookup uses the color at the left endpoint of the bin that contains `x`. In real arithmetic, `M * g >= 4`, so no bin spans two transitions. The table gives the ideal log index or one index lower. Each mismatch interval covers less than `1 / M` of the count range.

This bound limits the index error, not the fraction of cells that differ. Repeated counts can all fall in one mismatch interval.

Floating-point rounding can move either lookup across a transition. The real-arithmetic argument does not prove a one-sided bound for every floating-point input.

## Shared block storage

The cube-root and log tables use a byte directory with `ceil((M + 1) / 64)` entries. Each entry identifies a 64-byte block. All solid blocks of one color share an ID. Each mixed block contains at least one transition. Thus, at most `N` solid blocks and `N - 1` mixed blocks suffice.

During construction, the helper uses a transition list, solid-block IDs, and a scratch array of `(2*N - 1) * 64` bytes. It copies the used bytes into the final block array. It never allocates a flat `M + 1` table for these scales.

At 32 colors, the blocks need at most 4,032 bytes. The log interval limit caps its directory at 262,145 bytes and keeps bitwise indices in range. These are storage bounds for the typed arrays, not measurements of heap use. An interior lookup reads one block ID and one color byte. It needs no root, logarithm, correction loop, or allocation.

## Count domain and legend

`colorDomain` defaults to `[null, null]`. A plot with `null` initial data does not prepare a scale or call `onColorScale`. `setFrame()` infers missing endpoints from finite, positive counts across the frame, not just the visible cells. Two fixed endpoints need no [count scan](heatmap-plugin-loops.md#count-scan). A fixed one-color palette also skips the scan unless `onColorScale` needs the domain. A palette getter can return more colors later, so it still needs the scan for missing endpoints.

A fixed endpoint limits the inferred endpoint so the domain cannot reverse. For example, `[null, 10]` resolves to `[10, 10]` for an empty frame or a frame with all counts at least 10. An empty frame with no fixed endpoints resolves to `[0, 0]`. The [frame-update tests](../../test/plugins/heatmap-frame-updates.mjs) distinguish an empty frame from a plot with no frame.

`updateColors` compares the palette array by identity, the scale by name, and both resolved endpoints by value. A match skips preparation and the callback. On redraw, palette and scale getters can change the selection without another count scan. A palette change needs a new array. A new palette of the same length can reuse a root table, but the plugin prepares the log lookup again.

Paint reads the current count for each drawable cell in a nonconstant multicolor domain. It does not store a color index per cell. After an in-place count edit, a redraw still uses the previous domain. `setFrame()` updates the inferred endpoints.

`onColorScale({min, max, scale, stops})` reports the first prepared scale and subsequent changes to its cache key. Each stop is `[offset, color]`, where `offset` is a fraction of the **linear count range**. For palette fraction `t = i / n`, the offsets are `t` (linear), `t^2` (square root), `t^3` (cube root), and `expm1(L * t) / expm1(L)` (log). These positions use the ideal transform, not the table bins.

For example, with three colors on a log domain of `[1, 100]`, the middle color represents count 10. Its stop lies at `9 / 99` of the legend width, not halfway across. The [cells demo](../../demos/heatmap-cells.js) uses these stops in a CSS gradient and labels the endpoints. The gradient blends between stops. The stops mark palette colors, not boundaries between discrete cell colors.

## Fixture results and historical measurements

The [fixture notes](../../demos/lib/heatmapCellsData.md) report 246,053 cells for `seed: 1` and `xGapProbability: 0.02`. For that fixture, the [24-color log test](../../test/plugins/heatmap-color-lut.mjs) expects 8,464 intervals and 2,053 bytes for the retained directory and blocks. It expects exactly four cells one index below the direct log result and no other mismatches. That test passed during this audit. The numbers describe this fixture, not a worst-case error rate.

The earlier investigation (revision `c0603350` of this file) reported 50,834 mismatches for a 14-color prototype at both 4× and 16× density. The old lookup timings compared two prototypes. One used a correction loop that the current helper does not use. Those timings do not measure the current helper, scale preparation, or browser paint.

## Numeric limits

These finite domains expose two failures in the current `prepareHeatmapColorScale`. The probe used Node 26.13.1 and 24 colors. It called `lookup(count)` and checked each `stops` offset with `Number.isFinite`.

| Domain and interior count | Observed result | Cause |
| --- | --- | --- |
| `[1e-300, 1e300]`, count `1` | Log returned `undefined`. All 24 legend offsets were `NaN`. | `max / min` overflows. The interval count is `NaN`, so the `> 2**24` guard does not select the fallback. Direct log uses the same ratio. |
| `[1e-310, 2e-310]`, count `1.5e-310` | Linear returned `Infinity`, square root returned `undefined`, and cube root and log both returned `0`. All legend offsets were finite. | The precomputed lookup multiplier overflows even though `max / min` is only 2. |
| `[1, 2]`, count `1.5` (control) | Linear, square root, cube root, and log returned `12`, `16`, `18`, and `13`. | Approximately the same relative count position as the tiny domain, without multiplier overflow. |

These extreme domains are outside the intended range. No arithmetic change is planned. If support is needed, add regression tests for interior colors and legend offsets first. Endpoint tests alone exercise the clamps. For a nonfinite multiplier, calculate the normalized fraction before multiplying by the number of intervals. For an overflowing log ratio, both the lookup and the inverse legend transform need a stable calculation. A table-size guard alone cannot fix the direct path. Check that the normal fixture keeps its existing index-error bound and storage size.

## Optional preparation work

- **Unused legend stops.** `prepareHeatmapColorScale` constructs stops even without an `onColorScale` callback. This cost occurs on a change to the cache key, not per cell. Before a change to skip unused stops, measure scale preparation separately from lookup and paint.

## Sources for serial checks

The [color tests](../../test/plugins/heatmap-color-lut.mjs) cover root boundaries, table reuse, log blocks, and direct fallbacks. They compare log indices near transitions on three sampled domains for each palette size from 11 through 32. The [plugin tests](../../test/plugins/heatmap-plugin.mjs) cover domain changes and callbacks. The [cells demo tests](../../test/plugins/heatmap-cells-demo.mjs) cover legend labels and palette changes.

The [root benchmark](../../scripts/bench-heatmap-color-blocks.mjs) compares the prepared root lookups with reference tables. The [log benchmark](../../scripts/bench-heatmap-log-blocks.mjs) has a `--verify-only` mode for the density comparisons. The color, plugin, and demo tests passed during this audit. No new timing is reported.
