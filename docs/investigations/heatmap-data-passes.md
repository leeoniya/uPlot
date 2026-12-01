# Heatmap data passes and allocations

The adapter and renderer keep one entry per occupied cell. Point aggregation is the exception: it counts points in a dense grid before it emits sparse columns. The pass inventory below comes from source inspection. The [read probe](#adapter-measurement) measures indexed reads on the current adapter, not elapsed time.

## Frame contract

[`HeatmapFrame.types.ts`](../../demos/lib/HeatmapFrame.types.ts) defines `HeatmapFrame` and `GridAxis`. The [plugin guide](../../demos/lib/heatmapPlugin.md#renderer-contract) documents `setFrame(frame)`. The renderer takes only `grid` and `data`. Both `adaptHeatmapFrame()` and `aggregateHeatmap()` supply them directly.

- `data` is `[null, [xs, ys, counts]]`. The columns have equal lengths. Anchors must be finite. Counts must be finite and positive. Fractions are valid.
- Equal X anchors form a run. X increases between runs. Y increases strictly within each run. The renderer trusts this order. It does not sort or validate the cells.
- Each axis gives the first source anchor, bin count, alignment, and spacing (`step` or `factor`). Empty source bins count toward `bins`. Display spacers do not.
- The adapters supply `grid.x.time`. A hand-built frame can omit it. On a time axis, the source timestamps, frame anchors, and X bounds use Unix milliseconds.

## Frame adapters

The timing tables in this section predate native millisecond X. The [read probe](#adapter-measurement) measures the current adapter separately.

**Y scale availability.** On a dataset cache miss or a raw `setFrame()` update, the [cells demo](../../demos/heatmap-cells.js) calls `inferHeatmapGrid(source, true)` independently of adaptation. The demo needs to know which scales the source supports even for an ordinal view. Inference reads coordinates and field metadata, not counts or series values. It emits no cells. A cache hit reuses the prepared grid and cells. With only a prepared frame, the demo uses `frame.grid.y` and cannot adapt the data again.

Both switches between ordinal and numeric Y use the raw `setFrame()` path. Each switch adapts the source once. A switch between numeric scales reuses the cells. For `y = numericY ?? currentY`, numeric Y requires `!y.ordinal`. The [log check](../../demos/lib/heatmapPlugin.md#log-display-eligibility), `canLog(y)`, takes O(1) time and scans neither cells nor bucket labels.

**Cost of checking distinct upper bounds.** The [Y progression benchmark](../../scripts/bench-heatmap-ymax-progression.mjs) builds `new Set(yMaxValues)`, deletes `null`, and sorts the finite values numerically. It checks every adjacent difference or ratio with relative tolerance `1e-7`. Each operation ran separately on Node 26.13.1 and an AMD Ryzen 7 PRO 5850U. Times exclude input generation and file reads.

| Input | Cells | Distinct finite upper bounds | Set, sort, check: median / p95 | Earlier adapter: median |
| --- | ---: | ---: | ---: | ---: |
| Synthetic demo, seed 1, 2% gaps | 246,053 | 169 | 5.66 / 5.85 ms | 1.51 ms |
| OTel NHCB | 109 | 6 | 1.29 / 1.58 µs | 9.39 µs |
| NHCB without the open upper interval | 93 | 6 | 1.04 / 1.34 µs | 8.51 µs |
| NHCB without either open interval | 77 | 5 | 0.88 / 1.38 µs | 7.29 µs |
| Same finite intervals, with shared edge `10000` changed to `12000` | 77 | 5 | 0.88 / 1.13 µs | 11.97 µs |

The adapter accepts the factor-10 NHCB grid without open intervals. It uses ordinal ranks for the irregular control. The Set check is not part of adaptation. Sorted upper bounds alone cannot distinguish a missing regular bin from a wider observed bin. For example, the pairs `(1, 2]`, `(2, 4]`, `(8, 16]` fit a factor-2 grid despite the gap in their upper bounds.

The sparse cell adapter samples pairs, so it can miss a finite edge between probes. For example, start with 512 adjacent unit bins from 0 to 512. Moving the shared edge `14` to `14.25` still gives a numeric step of 1. Strict validation needs both bounds of each observed interval, not a null sentinel.

**Alternatives to a Set insertion for every cell.** A second run compared three ways to collect the same 169 finite upper bounds. Times include allocation, collection, and the same progression check. The ordered list advances a cursor through known bounds and inserts new bounds in place. It falls back to `Set` if scans and shifts exceed the input length. The cached Set checks an 8 KiB numeric cache before each insertion. A cache collision causes another insertion, not a lost edge.

| Method | Synthetic median / p95 | OTel NHCB median |
| --- | ---: | ---: |
| Set and sort | 5.20 / 5.63 ms | 1.31 µs |
| Ordered list | 3.08 / 3.40 ms | 0.83 µs |
| Cached Set and sort | 2.35 / 2.76 ms | 3.49 µs |

The first pair scan handled only finite positive geometric grids. On the synthetic data it took 2.41 ms median, including its edge table but excluding grid inference.

**Shared inference versus direct pair checks.** The command `node scripts/bench-heatmap-ymax-progression.mjs --pairs` compares grid inference, full adaptation, and two pair checks. `inferHeatmapGrid(source, true)` returns both axes without reading counts or emitting cells. The benchmark compares its full grid with the adapter result before timing. Neither pair check uses a Set or sorts source values.

- **Raw pairs:** The first finite pair supplies a candidate width and ratio. The scan checks both the width and the grid position of each finite interval. An open interval must have a finite edge on the grid and cannot overlap a finite bin. This prototype covers arithmetic and positive geometric runs, not signed geometric joins or zero markers.
- **Candidate validation:** The adapter supplies a numeric grid. The check compiles its edges and compares each source pair with adjacent edges, within relative tolerance `1e-7`. An open source label permits an infinite outer edge. Empty intervening bins do not affect the check.

| Input | Grid inference alone | Numeric adapter alone | Raw pairs | Candidate validation | Adapter + validation |
| --- | ---: | ---: | ---: | ---: | ---: |
| Synthetic, 246,053 cells | 0.35 ms | 3.61 ms | 6.46 ms | 3.01 ms | 7.13 ms |
| OTel NHCB, 109 cells | 6.75 µs | 13.43 µs | 2.60 µs | 1.45 µs | 14.38 µs |
| NHCB without the open upper interval, 93 cells | 5.65 µs | 10.47 µs | 2.51 µs | 1.21 µs | 13.07 µs |
| NHCB without either open interval, 77 cells | 6.16 µs | 8.00 µs | 2.21 µs | 0.99 µs | 8.78 µs |
| NHCB with the moved finite edge, 77 cells | 9.47 µs | 12.94 µs | 0.12 µs | No numeric candidate | — |
| 512 unit bins with shared edge `500` moved to `500.25` | 4.11 µs | 8.35 µs | 3.49 µs | 13.83 µs | 22.09 µs |

These are medians of 51 warm batches on Node 26.13.1 and an AMD Ryzen 7 PRO 5850U. Each combined call runs `adaptHeatmapFrame(source, true)` and then checks the raw pairs against that result. It excludes rendering and any ordinal rebuild after rejection. Both pair checks rejected the moved edge in the 512-bin control. Both the helper and the adapter inferred a unit step because their sample missed the moved edge. The production adapter does not run these checks.

**Geometry before filtering.** The [cell adapter](../../demos/lib/heatmapFrameAdapters.js) determines both axes before it checks occupancy. A zero-count end bin can set an outer edge. A missing source bin gives no evidence of extent beyond the outermost supplied bins.

`inferAxis` uses the first and last X anchors for the extent. If the source length is at least `8 * x.bins`, `extrema` uses X-run endpoints for Y. Otherwise it visits every Y anchor. Signed pairs without an interval also need anchors near zero. The run path can search inside a run for those anchors.

`field.config.interval` skips spacing probes, not extent discovery or open-end checks. Without an interval, `sampleIndices` selects up to 32 positions. Inference also uses extrema and nearby distinct anchors. The sample is not a validation pass. A null first lower edge in a paired column skips the extrema search and goes directly to `ranked`.

On fallback, `ranked` collects distinct anchors and paired edges into a map. It visits one entry per X run or every Y cell. Zero-count cells also contribute distinct values. X keeps source order. [`orderYLevels`](../../demos/lib/heatmapFrame.js) sorts the distinct Y levels only after it finds a decrease. Grid-only inference still needs these ordered values for labels. Only full adaptation assigns ranks to the values and builds the lookup function for cell anchors.

**Cell output.** `positiveCells` checks `count > 0` at every source index. This is an occupancy check, not a finiteness check.

| Input | Count reads | Output columns |
| --- | ---: | --- |
| All `n` counts positive | `n` | Borrows each unchanged column independently. Writes a new column only for anchors that change. |
| First omitted count after `p` positive entries | `n + p` | Copies the prefix into three arrays, then appends later positive cells. Each later positive count needs only one read. |

A time axis needs no conversion. With all-positive counts, the adapter reuses the source timestamp column. For ordinal X on the all-positive long-run path, it looks up one rank per run and writes that rank into each output slot. With omissions, it writes only the retained anchors and counts.

**Dense histogram rows.** `inferHeatmapGrid` and `adaptHeatmapFrame` require `schema.meta.type: 'heatmap-rows'` to select the histogram row adapter. Only histograms with `le` or `ge` bucket labels qualify. The first field supplies the shared X column. The remaining fields list all buckets in sequence, even empty buckets.

Dense histogram inference uses every boundary, not a sample of cells. Y field intervals do not supply or override the spacing. The [row adapter rules](../../demos/lib/heatmapPlugin.md#automatic-adapter) determine whether a numeric request returns one numeric bin per field or ordinal ranks.

**Categorical frames.** These frames omit `schema.meta.type`. Inference reads the shared X column and uses the remaining field names as centered Y labels. It does not infer bucket spacing from those names.

**Time series.** For series in separate frames, the caller aligns the timestamps and merges the series before the adapter call. The `timeseries-wide` frame has one shared time column. Each series has one field and one value column. The field names label centered Y categories in field order.

`inferHeatmapGrid(source, preferNumericY = false)` builds both axes from the X column and field metadata. It skips the value columns and does not allocate numeric row anchors for emission.

`adaptHeatmapFrame` takes the same single frame and optional boolean. It builds the geometry once. `rowsFromColumns` reads one count per source slot, even for an empty slot. It appends positive values to three arrays in column order. On a time axis, emission reads the source timestamp once per occupied column and writes it unchanged for each positive value.

**Histogram coordinates.** Ordinal `ge` histograms use zero-based lower-edge ranks. Ordinal `le` histograms use one-based upper-edge ranks. In either representation, the Y grid keeps the source edge strings, not one interval string per cell.

On a labeled arithmetic grid, log display can clip the first lower edge without changing the source anchors or edge strings.

`adaptHeatmapFrame(source, true)` returns one frame: numeric where supported, otherwise ordinal. The row adapter writes the selected Y anchors directly into the output. It does not emit ordinal cells first and then convert them. For paired cell inputs, the adapter can borrow unchanged columns under the rules in the table. The adapter does not retain another representation. A representation change requires another call on the original source.

## Point aggregation

The [demo](../../demos/heatmap-aggregation.js) calls `getSampleBounds` once per new sample. This reads each coordinate once. Grid changes reuse those bounds. Without the bounds argument, [`aggregateHeatmap`](../../demos/lib/heatmapAggregation.js) repeats the extent scans. The function expects nonempty, finite coordinate columns of equal length and a positive span on each axis.

1. The binning loop reads each X/Y pair once. It increments a dense `Uint32` count and tracks the number of occupied bins.
2. `emitCells` computes `ny` lower Y anchors. It reads all `nx * ny` dense counts in column order, even for sparse output.
3. It writes Y and count for each occupied bin. One `fill` per occupied X column writes its upper anchor into every output entry for that column.

The [aggregation tests](../../test/integration/heatmap-aggregation.mjs) check cached bounds, order, exact maxima, and `scratchBytes`. Typed-array scratch costs `4 * nx * ny + 8 * ny` bytes per call. Output costs `20 * occupied` bytes: two `Float64` anchors and one `Uint32` count per bin. These are buffer sizes, not peak heap measurements. They exclude the input and JavaScript objects.

## Frame preparation, draw, and hover

Mounting the [plugin](../../demos/lib/heatmapPlugin.js) does not prepare a frame. Each `setFrame` prepares the supplied frame once, even for a label-only update.

| During preparation | Reads and storage |
| --- | --- |
| Grid and labels | [`compileGridAxis`](../../demos/lib/heatmapGrid.js) writes display edges into two reusable arrays from metadata alone. Ordinal labels need a snapshot comparison and a copy on change. Numeric ticks need only the two endpoint labels to identify open ends. |
| Y rows | The plugin borrows ordinal ranks. It also borrows integer typed anchors on a linear unit grid with an integer start. `rowBase` is the grid start. Other anchors need one Y read per cell and one four-byte row ID. The buffer grows to `max(n, 2 * oldCapacity)` entries and survives smaller frames. Nonlinear mapping also caches one ID per distinct occupied anchor until the next frame or destruction. |
| Count domain | An automatic endpoint needs one read per count, in the row loop or separately for borrowed ranks. Two fixed endpoints skip the scan. A static one-color palette also skips it without `onColorScale`. A palette getter can gain colors on redraw and does not qualify for this exception. |
| X offsets and occupied bounds | `heatmapRunEnd` brackets and bisects each run end. Disjoint fills write exactly `x.count + 1` offsets into one reusable array. This covers empty columns and the final offset. With `onPrepare`, the loop also reads two endpoint row IDs per run. Only borrowed rows need source Y reads for these bounds. |

The cells demo supplies `onPrepare` only for numeric histograms on a linear Y scale. It uses the occupied upper Y bound to limit the automatic range. Other views skip the endpoint reads for occupied bounds.

`setFrame()` stores the threshold from the compiled Y grid before `plot.setData()` runs. The threshold is the smallest nonzero absolute edge of a regular Y bin, or `1` without such an edge. The demo reads `heatmap.asinhThreshold` for its asinh scale without `onPrepare` or an occupied-row scan.

The plugin calls `plot.setData(frame.data)` once. [Mode 2](../../src/uPlot.js) retains that object and its columns. A label or log-tick change can request layout in the same commit. Color and preparation callbacks see the new data before paint. Default plugin range scans return prepared bounds. Custom scans, core adaptive asinh, and callbacks can add reads outside preparation. The [frame-update tests](../../test/plugins/heatmap-frame-updates.mjs) distinguish synchronous preparation from the subsequent paint.

An active draw requires occupied cells and a visible series. It projects every compiled edge and snaps edges where the grid permits. Rows with positive projected height before the gap define the visible row interval. If that interval is nonempty, the plugin checks every X bin. Within each drawable column, it uses the interval to skip clipped run ends.

The plugin stores one paint height per row after it subtracts the effective vertical gap. Only cells with positive paint height can produce a rectangle. Paint reads one count per drawable cell, except for a solid palette or equal domain endpoints. Redraw does not recompute the count domain.

Each active draw creates and fills one `Path2D` per palette entry, even an unused entry. Without an effective gap, adjacent rows of the same color share a rectangle within a column. A positive gap gives each drawable cell its own rectangle. The plugin clears each path reference after the fill and reuses the path array.

Hover searches projected edges and sorted rows, not counts. The plugin caches the hit or miss at identical pixel coordinates until the next draw or frame. For a valid index, `cellAt(i)` searches the offsets and returns bounds with one count read. The [cells demo](../../demos/heatmap-cells.js) calls it for a changed hit. Numeric histogram hover searches the source edge labels, not the occupied cells. See the [row and offset inventory](heatmap-plugin-loops.md) and the [paint audit](heatmap-hot-path-audit.md) for details.

## Adapter measurement

The [adapter benchmark](../../scripts/bench-heatmap-frame-adapters.mjs) compares grid inference and full adaptation in the default representation. These warm medians describe the earlier adapter that converted time X to seconds. They exclude fixture generation and rendering (Node 26.13.1, AMD Ryzen 7 PRO 5850U).

| Source | Grid only | Full adapter |
| --- | ---: | ---: |
| Classic histogram, 14,795 values | 1.9 µs | 125 µs |
| Synthetic histogram, 169 rows × 2,569 timestamps | 9.6 µs | 17.2 ms |
| Synthetic sparse cells, 246,053 pairs | 0.23 ms | 3.11 ms |
| Classic as wide time series | 0.2 µs | 127 µs |


**Current read probe (Node 26.13.1, native millisecond X).** The [fixture](../../demos/lib/heatmapCellsData.js) contains 246,053 source cells in 2,516 X runs. Each row below counts indexed source reads during one `adaptHeatmapFrame` call. The probe uses the default representation. It excludes generation, frame preparation, and paint.

| Input counts | Output cells | X reads | Lower Y reads | Upper Y reads | Count reads | Borrowed columns |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| All positive | 246,053 | 37,664 | 5,069 | 35 | 246,053 | X, lower Y, and counts |
| Last count zero | 246,052 | 283,716 | 251,121 | 35 | 492,105 | None |
| First count zero | 246,052 | 283,716 | 251,121 | 35 | 246,053 | None |

On this all-positive input, only geometry needs X reads. With one omission, compaction reads each of the 246,052 retained X anchors once more. The [renderer benchmark helper](../../scripts/bench-heatmap-frames.mjs) prepares its generated bounds outside renderer timing. This probe uses the source directly.

```sh
node --input-type=module <<'JS'
import { generateHeatmapCells } from './demos/lib/heatmapCellsData.js';
import { adaptHeatmapFrame } from './demos/lib/heatmapFrameAdapters.js';
const [source] = generateHeatmapCells({seed: 1, columns: 2569, xGapProbability: 0.02});
const raw = source.data.values;
const runs = new Set(raw[0]).size;
const reads = raw.map(() => 0);
source.data.values = raw.map((col, j) => new Proxy(col, {get(target, key, receiver) {
  if (typeof key === 'string' && /^\d+$/.test(key)) reads[j]++;
  return Reflect.get(target, key, receiver);
}}));
const frame = adaptHeatmapFrame(source);
const [xs, ys, counts] = frame.data[1];
const [time, lower, , weights] = source.data.values;
console.log({cells: counts.length, runs, reads, borrowed: [xs === time, ys === lower, counts === weights]});
JS
```

The probe reads no entries from the fifth source column, `yLayout`. For the all-positive input, it reports `borrowed: [true, true, true]` for X, Y, and counts. Use unwrapped columns for timings.

## Findings and serial checks

- **Singleton spacing (fixed).** `anchorSpacing` checks the number of distinct sampled anchors before it calculates differences. Without an interval, a lone `xMax` of `5` gives one ordinal bin labeled `5`. With interval `1`, its numeric edges remain `[4, 5]`. The [adapter tests](../../test/integration/heatmap-frame-adapters.mjs) cover both axes and repeated anchors.
- **X reads for Y extent.** The long-run path searches X runs for Y extent discovery. On a time axis, emission does not search those runs again. The threshold uses all X bins, including empty bins. Use two runs with Y anchors `0` through `63`, unit Y spacing, and all counts `1`. Give time X an interval of `1000` ms. Compare run timestamps `[0, 1000]` against `[0, 16000]`. The first input takes the run path (`128 >= 8 * 2`). The second scans Y directly (`128 < 8 * 17`). The difference in X reads comes from geometry, not from timestamp conversion.
- **Late omission.** To reproduce the last two rows of the table, set `raw[3][raw[3].length - 1]` or `raw[3][0]` to zero before wrapping the columns. The sparse-cell timing harness uses all-positive counts. Include a late omission before using its timings to justify a change to prefix copying.

Run these commands one at a time from the repository root:

```sh
node scripts/test.mjs --workers=1 --no-coverage test/integration/heatmap-frame-adapters.mjs test/integration/heatmap-aggregation.mjs test/integration/heatmap-frame.mjs test/plugins/heatmap-frame-updates.mjs test/plugins/heatmap-plugin.mjs
node --expose-gc scripts/bench-heatmap-frame-adapters.mjs
node scripts/bench-heatmap-aggregation.mjs clusters 128 128
node scripts/bench-heatmap-minmax.mjs --quick
```

- **Adapter timing.** The [harness](../../scripts/bench-heatmap-frame-adapters.mjs) reports the first classic call separately from warm p50 and p95. It compares classic `le` rows, synthetic `ge` labels on the classic counts, generated rows, and generated sparse cells. Both classic cases expect 3,494 outputs. To compare ordinal and numeric output, time `adaptHeatmapFrame(classic)` and `adaptHeatmapFrame(classic, true)` separately on the same source. With `--expose-gc`, the heap delta averages eight live results. It does not measure allocation traffic or peak memory.
- **Aggregation timing.** The [harness](../../scripts/bench-heatmap-aggregation.mjs) uses 250,000 points, seed `73`, one warm-up, and six timed calls. Every call includes the extent scans. At `128 × 128`, expect 66,560 scratch bytes. To measure the demo path, repeat with the same points and `getSampleBounds(xs, ys)` outside the timer. Pass those bounds as the fifth argument. Check that both arms return identical columns before comparing medians.
- **Frame timing.** The [min/max harness](../../scripts/bench-heatmap-minmax.mjs) separates a standalone count scan, preparation on a fake plot, and an update with a checksum canvas. It compares automatic and fixed domains on the same frames. The draw timing includes command construction, not rasterization. Use `--reverse` for a second run with the opposite arm order. Record the runtime version and CPU with the results.
