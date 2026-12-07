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
| Map `ys` | Other columns need one read per occupied Y anchor. Arithmetic grids without a zero bucket calculate each row directly. The other grids first probe up to eight subsequent row IDs. An exact match with a source anchor from this frame gives the row ID. On a miss, a numeric `Map` limits the index calculation to once per distinct anchor. The plugin writes one four-byte ID per cell into `rowBuffer`. |

On growth, `rowBuffer` gets `max(n, 2 * oldCapacity)` entries without a copy of the old IDs. A smaller or borrowed frame does not release that capacity. The map and the anchor table exist only during nonlinear row mapping. The table has one slot per Y edge, even for a sparsely occupied grid. Neither paint nor hover needs either lookup structure.

Only `onPrepare` needs the occupied Y bounds. The [cells demo](../../demos/heatmap-cells.js) supplies this callback only for numeric histograms on a linear Y scale. With the callback, the offset loop reads the first and last row ID of each run, even for a one-cell run. Borrowed rows cost two source Y reads per run, or zero without the callback. Mapped rows use the buffer for both endpoints. An empty frame reports null bounds.

Hover searches the projected edges and the sorted rows of a candidate column. It needs neither counts nor a per-cell spatial index. For a valid source index, `cellAt(i)` searches `starts`, reads one row and one count, and returns `{x0, x1, y0, y1, count}`. These are data-space bounds, not input anchors. On a time axis, both X bounds use Unix milliseconds.

## Count scan

Two fixed domain endpoints skip inference. A static one-color palette also skips inference without `onColorScale`. A palette getter can return more colors on redraw, so it still needs missing endpoints. A scale getter alone does not make a static one-color palette need a scan.

During inference the plugin reads each count once and compares it with both extrema. Mapped arithmetic rows include this work in the Y pass. Borrowed rows and mapped nonlinear rows use a separate count pass. A fixed endpoint limits the inferred endpoint. For example, `[null, 10]` resolves to `[10, 10]` for counts all above 10. An empty frame uses the fixed endpoint or zero for a missing endpoint.

`setFrame()` sees in-place edits. Redraw can use changed counts for paint without another domain scan. These read budgets exclude core work and callbacks such as a call to `cellAt(i)`. The [plugin tests](../../test/plugins/heatmap-plugin.mjs) cover run lengths around powers of two, buffer reuse, and color changes. The 64-cell case rejects column-sized argument lists to `Math.min` and `Math.max` during adaptation and preparation. It measures no throughput.

## Historical evidence and the current harness

Commit `59f29c2d` recorded a Chrome comparison against the **positional** plugin at `b708302d`. Conditional extrema reduced the isolated count scan from 0.731 to 0.281 ms (medians). Both medians for update plus draw were 26.75 ms. Plain objects lost to `Map` for fractional row keys. Predicting the next row lost on the fixture that omitted every other cell. None of these numbers measures the current sparse renderer. Conditional extrema already exist, and borrowed ranks bypass `Map` entirely.

The current [Chrome runner](../../scripts/bench-heatmap-chrome.mjs) times [whole operations](../../scripts/bench-heatmap-loops.mjs), not those loop variants:

- Preparation uses a bound mock plot without paint. The cases are positive geometric rows, borrowed `Uint16Array` ranks, every other cell, and mirrored signed rows. All four use `onPrepare`, 24 colors, and an inferred domain.
- Redraw and update plus draw use the positive frame on a mounted plot. The harness checks an initial occupied hit and the number of prepares and draws. It does not time fixture adaptation, force pixel readback, or measure presentation.
- A full run uses five warm-up rounds and 21 timed rounds per stage. The CPU profile covers 240 positive-frame preparations only. `--quick` uses 64 columns and one timed round without a profile.

`node scripts/bench-heatmap-chrome.mjs working` measures the working tree. Adding `baseline` compares different frame APIs and whole renderers, not one loop change. The runner writes samples under `.cache/heatmap-loops/`. `CHROME_BIN` selects a local binary. Without it, the runner can download Chrome on a cache miss.

## Shared `setFrame()` cost on `heatmap-blit`

The five-update production trace put about 9.4 ms in the uPlot `refreshFrame` callback for either painter. That callback includes more than row mapping. A separate Node CPU profile of `5fdf227c92` attributed 814 samples to `rowIds.get(anchor)`, the largest count for a line in `setFrame()`.

The new loop takes advantage of ascending rows within each column. It probes actual source anchors, not reconstructed geometric edges. A column reset, an unknown anchor, or a large gap uses the same exact lookup as before. Each call starts with an empty map and a new anchor table. No result depends on the previous frame.

The [preparation probe](../../scripts/bench-heatmap-prepare.mjs) ran on the VM with Node 26.13.1. Each case ran alone in a fresh process with 20 warmups and 40 timed updates. Each update used fresh containers, the original numeric columns, a 24-color palette getter, and an inferred domain. The mock plot installed the data without a draw. Time is the median per update. Allocation is the change in V8 `total_allocated_bytes` over the batch, divided by 40. It is not retained memory, backing-store size, or bytes reclaimed by GC.

| Fixture | Cells | Before → after (ms) | Before → after (KiB allocated per update) |
| --- | ---: | ---: | ---: |
| Positive geometric, production shape | 246,053 | 4.94 → 2.07 | 3,833 → 180 |
| Every other cell | 123,027 | 2.65 → 1.28 | 1,959 → 182 |
| Signed geometric with a zero bucket | 494,622 | 10.48 → 4.55 | 7,644 → 332 |
| Borrowed `Uint16Array` ranks | 246,053 | 0.42 → 0.47 | 57 → 52 |

**Result:** preparation took 58% less time and allocated 95% fewer V8 heap bytes on the positive fixture. The borrowed-rank control had no timing gain. The [bundle size check](heatmap-raster-size.mjs) measured a cost, not a size reduction:

| Public entry | Extra minified bytes | Extra gzip-9 bytes | Extra Brotli-11 bytes |
| --- | ---: | ---: | ---: |
| Path2D | 144 | 74 | 75 |
| Raster | 144 | 83 | 75 |
| Both | 145 | 73 | 31 |

To reproduce the isolated case, run `node --max-old-space-size=512 scripts/bench-heatmap-prepare.mjs positive`. The other cases are `sparse`, `signed`, and `borrowed`. To compare revisions, use the same probe and Node binary for both.

There was no cached Chrome binary on this VM. These measurements do not establish a change in browser GC frequency, display latency, or GPU work. The commands below apply to the two-renderer checkout. On the current checkout, use `--arms uplot` to measure the same bitmap painter.

```sh
node scripts/bench-heatmap-raster.mjs --workload setData --arms path,raster --rounds 5 --samples 5 --dpr 1
node scripts/bench-heatmap-raster.mjs --workload setData --arms path,raster --rounds 5 --samples 1 --dpr 1 --trace
```

Compare untraced scripting time first. In the traces, compare `refreshFrame` separately from `queuedCommit`. Compare the minor GC counts and reclaimed bytes over the same five-update window.

## Remaining preparation work

**One repeated X read is worth isolating.** `cols.index(xs[start])` reads the anchor that `heatmapRunEnd(xs, start)` immediately reads again. Passing that anchor to the helper can save one indexed read per occupied run, not one per cell. A change to the shared helper must keep its two-argument form for adapter callers. Short runs offer the most reads to save relative to frame size. A JavaScript engine can make the repeated read cheap on ordinary arrays.

For a paired comparison, hold occupancy fixed and vary run length from one cell to hundreds. Include empty columns and lengths around powers of two. Check offsets through `cellAt()` and hover before timing. Count source reads separately from uninstrumented preparation time. Compare the candidate with the unchanged sparse renderer, not `b708302d`.

| Earlier proposal | Assessment |
| --- | --- |
| Replace `starts.fill()` with indexed writes. | This changes call overhead, not allocation or total writes. Keep the bulk fill for gaps unless whole-frame measurements on short runs justify a special case. |
| Clear `rowIds` earlier. | The frame-local map now becomes unreachable after row mapping. This does not release `rowBuffer`. |
| Skip unused thresholds or legend stops. | `compileGridAxis()` computes both thresholds per frame. The plugin retains the Y threshold before `plot.setData()` and exposes it as `heatmap.asinhThreshold`. The demo reads it for the asinh scale without `onPrepare`. The optional `onPrepare` callback receives the same value after `plot.setData()`. The [color helper](../../demos/lib/heatmapColorLut.js) builds stops on a change to the palette identity, scale, or domain, even without `onColorScale`. Neither calculation runs per cell during paint. |
| Change the adapter run heuristic or small allocations. | The [cell adapter](../../demos/lib/heatmapFrameAdapters.js) uses `n >= 8 * x.bins`. Empty X bins count toward the threshold. Long runs separated by wide gaps can miss this path. A separate run count adds work. `anchorSpacing` processes a bounded sample. `commonUnit` processes fields, not cells. None is a renderer-loop change. |

For a separate count-domain comparison, use `node scripts/bench-heatmap-minmax.mjs`. Its [producer scans](../../scripts/bench-heatmap-minmax.mjs) compare arithmetic implementations. Its plugin stages compare inferred and supplied domains during preparation and update plus draw on a checksum canvas. They do not compare two renderer loops or measure rasterization. The [paint audit](heatmap-hot-path-audit.md#serial-validation) lists the focused tests and serial workloads. The focused plugin and frame-update tests passed on this checkout. The historical timings above were not rerun.
