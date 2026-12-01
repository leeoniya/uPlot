# Heatmap preparation: column offsets, rows, and counts

**`setFrame()` builds the cell index once. Redraw and hover reuse it.** The [plugin](../../demos/lib/heatmapPlugin.js) takes the declared grid and `[null, [xs, ys, counts]]`. Each entry describes an occupied cell with a finite positive count. X increases between runs of equal anchors. Y increases strictly within each run. The plugin trusts this order.

`setFrame()` invalidates the hit, compiles both axes, and prepares rows, offsets, and any required count extrema. It then calls `plot.setData(frame.data)` once with the original data. A change to axis labels or the active log mask can request layout in the same commit. The plugin updates the color scale and calls `onPrepare` **after** data installation and before paint. The [frame-update tests](../../test/plugins/heatmap-frame-updates.mjs) distinguish a synchronous data update from the subsequent draw.

## Column offsets

[Grid compilation](../../demos/lib/heatmapGrid.js) writes the shared edges from metadata without a cell scan. `starts` has `x.count + 1` slots in one reusable JavaScript array. Column `c` owns the source interval `[starts[c], starts[c + 1])`. Equal offsets mean an empty column.

For each occupied column, [`heatmapRunEnd`](../../demos/lib/heatmapFrame.js) doubles its probe distance, then bisects the bracket. A run of `k` cells needs `O(log(k + 1))` X reads. `starts.fill(start, nextCol, col + 1)` writes one offset for the occupied column and each preceding empty column since the last run. The final `starts.fill(n, nextCol)` writes the cell count through the end slot. The fills cover disjoint ranges: exactly `x.count + 1` writes, with no array allocation per run.

For example, two cells in column 1 and one in column 3 of a five-column grid give `[0, 0, 2, 2, 3, 3]`. An explicitly empty frame keeps its declared grid and has zero in every offset slot.

## Row IDs

| Path | Work per frame |
| --- | --- |
| Borrow `ys` | `grid.y.ordinal` identifies ranks on a unit grid. A numeric unit grid also qualifies with an integer start, an integer typed Y column, and no factor or zero bucket. The plugin reads `ys[i] - grid.y.start` as the row and never writes to `ys`. Categories and [`ge` buckets](../../demos/lib/heatmapBuckets.js) use zero-based ranks. `le` buckets use one-based ranks. |
| Map `ys` | Other columns need one read per occupied Y anchor. Arithmetic grids without a zero bucket calculate each row directly. The other grids use a numeric `Map` to calculate the index once per distinct anchor. The plugin writes one four-byte ID per cell into `rowBuffer`. |

On growth, `rowBuffer` gets `max(n, 2 * oldCapacity)` entries without a copy of the old IDs. A smaller or borrowed frame does not release that capacity. The map retains its entries until the next `setFrame()` or destruction. Neither paint nor hover reads the map.

Only `onPrepare` needs the occupied Y bounds. The [cells demo](../../demos/heatmap-cells.js) supplies this callback only for numeric histograms on a linear Y scale. With the callback, the offset loop reads the first and last row ID of each run, even for a one-cell run. Borrowed rows cost two source Y reads per run, or zero without the callback. Mapped rows use the buffer for both endpoints. An empty frame reports null bounds.

Hover searches the projected edges and the sorted rows of a candidate column. It needs neither counts nor a per-cell spatial index. For a valid source index, `cellAt(i)` searches `starts`, reads one row and one count, and returns `{x0, x1, y0, y1, count}`. These are data-space bounds, not input anchors. On a time axis, both X bounds use Unix milliseconds.

## Count scan

Two fixed domain endpoints skip inference. A static one-color palette also skips inference without `onColorScale`. A palette getter can return more colors on redraw, so it still needs missing endpoints. A scale getter alone does not make a static one-color palette need a scan.

During inference the plugin reads each count once and compares it with both extrema. Mapped rows include this work in the Y pass. Borrowed rows use a separate count pass. A fixed endpoint limits the inferred endpoint. For example, `[null, 10]` resolves to `[10, 10]` for counts all above 10. An empty frame uses the fixed endpoint or zero for a missing endpoint.

`setFrame()` sees in-place edits. Redraw can use changed counts for paint without another domain scan. These read budgets exclude core work and callbacks such as a call to `cellAt(i)`. The [plugin tests](../../test/plugins/heatmap-plugin.mjs) cover run lengths around powers of two, buffer reuse, and color changes. The 64-cell case rejects column-sized argument lists to `Math.min` and `Math.max` during adaptation and preparation. It measures no throughput.

## Historical evidence and the current harness

Commit `59f29c2d` recorded a Chrome comparison against the **positional** plugin at `b708302d`. Conditional extrema reduced the isolated count scan from 0.731 to 0.281 ms (medians). Both medians for update plus draw were 26.75 ms. Plain objects lost to `Map` for fractional row keys. Predicting the next row lost on the fixture that omitted every other cell. None of these numbers measures the current sparse renderer. Conditional extrema already exist, and borrowed ranks bypass `Map` entirely.

The current [Chrome runner](../../scripts/bench-heatmap-chrome.mjs) times [whole operations](../../scripts/bench-heatmap-loops.mjs), not those loop variants:

- Preparation uses a bound mock plot without paint. The cases are positive geometric rows, borrowed `Uint16Array` ranks, every other cell, and mirrored signed rows. All four use `onPrepare`, 24 colors, and an inferred domain.
- Redraw and update plus draw use the positive frame on a mounted plot. The harness checks an initial occupied hit and the number of prepares and draws. It does not time fixture adaptation, force pixel readback, or measure presentation.
- A full run uses five warm-up rounds and 21 timed rounds per stage. The CPU profile covers 240 positive-frame preparations only. `--quick` uses 64 columns and one timed round without a profile.

`node scripts/bench-heatmap-chrome.mjs working` measures the working tree. Adding `baseline` compares different frame APIs and whole renderers, not one loop change. The runner writes samples under `.cache/heatmap-loops/`. `CHROME_BIN` selects a local binary. Without it, the runner can download Chrome on a cache miss.

## Remaining preparation work

**One repeated X read is worth isolating.** `cols.index(xs[start])` reads the anchor that `heatmapRunEnd(xs, start)` immediately reads again. Passing that anchor to the helper can save one indexed read per occupied run, not one per cell. A change to the shared helper must keep its two-argument form for adapter callers. Short runs offer the most reads to save relative to frame size. A JavaScript engine can make the repeated read cheap on ordinary arrays.

For a paired comparison, hold occupancy fixed and vary run length from one cell to hundreds. Include empty columns and lengths around powers of two. Check offsets through `cellAt()` and hover before timing. Count source reads separately from uninstrumented preparation time. Compare the candidate with the unchanged sparse renderer, not `b708302d`.

| Earlier proposal | Assessment |
| --- | --- |
| Replace `starts.fill()` with indexed writes. | This changes call overhead, not allocation or total writes. Keep the bulk fill for gaps unless whole-frame measurements on short runs justify a special case. |
| Clear `rowIds` earlier. | This can shorten retention after a nonlinear frame, not reduce peak map size or release `rowBuffer`. A retained-heap comparison needs many distinct rows and an idle plot after preparation. |
| Skip unused thresholds or legend stops. | `compileGridAxis()` computes both thresholds per frame. The plugin retains the Y threshold before `plot.setData()` and exposes it as `heatmap.asinhThreshold`. The demo reads it for the asinh scale without `onPrepare`. The optional `onPrepare` callback receives the same value after `plot.setData()`. The [color helper](../../demos/lib/heatmapColorLut.js) builds stops on a change to the palette identity, scale, or domain, even without `onColorScale`. Neither calculation runs per cell during paint. |
| Change the adapter run heuristic or small allocations. | The [cell adapter](../../demos/lib/heatmapFrameAdapters.js) uses `n >= 8 * x.bins`. Empty X bins count toward the threshold. Long runs separated by wide gaps can miss this path. A separate run count adds work. `anchorSpacing` processes a bounded sample. `commonUnit` processes fields, not cells. None is a renderer-loop change. |

For a separate count-domain comparison, use `node scripts/bench-heatmap-minmax.mjs`. Its [producer scans](../../scripts/bench-heatmap-minmax.mjs) compare arithmetic implementations. Its plugin stages compare inferred and supplied domains during preparation and update plus draw on a checksum canvas. They do not compare two renderer loops or measure rasterization. The [paint audit](heatmap-hot-path-audit.md#serial-validation) lists the focused tests and serial workloads. The focused plugin and frame-update tests passed on this checkout. The historical timings above were not rerun.
