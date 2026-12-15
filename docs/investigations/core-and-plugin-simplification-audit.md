# Core and plugin simplification audit

This audit records the source behavior before the first changes. It covers `src`, uPlot demos, and their plugins. Paths start at the repository root. The line numbers refer to the original source.

The audit used small inputs and direct calls to source functions. The counts measure work or allocations, not elapsed time. The audit did not examine the test suite. The test recommendations identify assumptions to review, not specific tests to remove.

## First implementation pass

The baseline is `a9b0942d`. Both measurements used Bun 1.5.0 and `bun build src/uPlot.js --target=browser --format=esm --minify`. Node compressed the output with gzip level 9. These numbers describe this direct build, not the release bundle.

| Bytes | Baseline | First pass | Reduction |
| --- | ---: | ---: | ---: |
| Minified ESM | 87,051 | 86,731 | 320 |
| Minified ESM with gzip | 37,403 | 37,288 | 115 |

### Changes and checks

- `src/utils.js` copies option leaves once. `src/uPlot.js` uses shallow copies for temporary scales. Nested scale configuration now has the same identity in the temporary and live scales.
- `src/uPlot.js` defers date templates until a series or axis needs them. Numeric charts compiled zero templates instead of 20. A time chart with default labels still compiled 20.
- `src/opts.js` reuses the decimal tables for log and time increments. All six increment arrays and all 358 initial precision entries matched the baseline.
- With time and points off, the module imports successfully and omits `uPlot.paths.points`. The default build still exports it.
- `src/paths/bars.js` projects only the closest pair in data space. All 3,570 width comparisons matched. A series of eight decreasing gaps required two projections instead of 16.
- `src/utils.js` retains both early exits for disjoint joins. The existing tail loop now handles the forward case. A variant without both shortcuts slowed some disjoint inputs. The original order check also remains.
- `src/opts.js` rounds base-10 log splits independently of cache membership. A custom increment of `0.1 + 0.2` no longer removes the `0.3` endpoint from another chart.
- `src/utils.js` skips full-magnitude calculations for partial log ranges. All 330 log grids and 9,240 log and asinh ranges matched the baseline.

The timing checks ran one at a time on small inputs. They compared source functions, not browser frame times. The median time for 20,000 nested merges fell from 27.76 to 16.22 ms. For 400 dense bar-width scans of 5,000 values, it fell from 31.19 to 21.02 ms. The final base-2 range and split timings were close to the baseline. These checks do not establish performance for every chart.

### Two private cache assertions

A focused `bun test --max-concurrency=1 --only-failures` run covered 40 files. It reported 2,365 passes, 2 failures, 2 skips, and 12 TODOs. The full suite did not run. No tests changed.

Both failures in `test/precision-fixed-dec.mjs` require immediate registration of a custom increment. The missing keys were `0.04` and `4e-7`. The new code registers each increment on first use instead of scanning the entire configuration array. Ten windows per increment produced the same ticks and labels as the baseline. The precision entries after use were 2 and 7 respectively.

The proposed test contract covers the first visible grid, subsequent changes to the selected increment, and isolation between charts. It does not require entries for unused increments. The shared map still retains custom increments after use. A bounded cache remains a separate investigation.

## Second implementation pass: rendering and invalidation

This pass keeps custom increments and the existing order repair in `join()`. It uses the same direct build and compression settings as the first pass.

| Bytes | First pass | Second pass | Change this pass | Change from `a9b0942d` |
| --- | ---: | ---: | ---: | ---: |
| Minified ESM | 86,731 | 86,500 | −231 | −551 |
| Minified ESM with gzip | 37,288 | 37,341 | +53 | −62 |

The main gains come from less work on redraw. This pass does not reduce the compressed size compared with the first pass.

### Changes

- `src/uPlot.js` prepares band groups before the path builders run. Each band supplies its owner once per group update. A resize no longer repeats the owner search for each series. Bars use the first owner band. Lines use the last fill direction and retain both clip directions.
- `src/paths/utils.js` closes filled paths for the linear, stepped, and spline builders. Splines reuse the projected endpoints. Each builder retains its own gap logic.
- `src/paths/monotoneCubic.js` computes each tangent from two adjacent slopes. The interpolator now uses one pass and constant scratch space instead of three passes and three temporary arrays.
- `src/uPlot.js` clears affected extrema in one series pass before range callbacks run. One dirty key needs no extra set. An X update already clears all paths, so it skips the second path reset. Faceted charts skip the aligned X window loop.
- `src/keyed-list.js` updates rows in place for stable keys and order. It skips map lookups, removal checks, and DOM placement checks in this case. A generation counter replaces the pass that marked all previous rows inactive.
- `src/uPlot.js` reuses default point geometry for unfiltered redraws. Changes to size, width, or shape require new geometry. Data, scale, and layout changes invalidate point paths with line paths. Custom builders and filters still run.
- `src/utils.js` uses `nonNullIdxs()` to find the limits of the `isAsc()` sample. The results matched for 21,845 short inputs. The sort fallback remains in place.

### Checks

The checks ran one at a time. The timings below are medians from isolated Node checks, not browser frame times.

| Work | Before | After |
| --- | ---: | ---: |
| Cache invalidation for 5,000 changed X windows, 100 series on one Y scale | 7.00 ms | 2.42 ms |
| Same check with 5 Y scales | 15.39 ms | 4.95 ms |
| Same check with 20 Y scales | 45.50 ms | 13.60 ms |
| 250,000 row updates, 10 stable rows, mock nodes | 9.01 ms | 1.61 ms |
| 250,000 row updates, 100 stable rows, mock nodes | 9.86 ms | 2.36 ms |

The scale checks included cache invalidation before and after a change to X. They excluded data scans and axis layout. The row checks counted zero `nextSibling` reads instead of 250,000.

On a chart with 1,000 samples, ten calls to `redraw(false)` made zero horizontal projections and ten custom point builder calls. One full rebuild made 3,000 horizontal projections across both lines and the default points.

A shared gap helper added a second orientation step or required 12 arguments. Short paths with gaps slowed in the isolated check. The final code keeps gap clipping local. Timings for linear and stepped paths varied in both directions.

The single-pass spline matched all control points and endpoints for 391,680 segments across 3,084 inputs. The inputs included reversed axes and equal X coordinates. The mixed timing check favored the new code in three of four cases. For 200 builds of a 1,000-sample spline with gaps, it took 8.14 ms instead of 7.18 ms. Two separate-process checks of that case gave 5.21 and 5.00 ms, versus 6.95 and 7.12 ms before. These checks used mock paths, not a browser canvas.

The focused Bun run covered 35 files: 1,966 passes, 4 skips, and no failures. After the final spline change, all 328 tests in the four affected files passed again. The full suite did not run. The two earlier custom increment assertions were outside this run.

The band test now checks one owner read per group update and none on resize. The destruction test uses a fixed range to retain hidden point paths until destruction. The cache tests cover redraws, size changes, and changes to a filter array.

## Third implementation pass: decimal precision for labels

The two tests for immediate registration of unused custom increments and their helper were removed after the second pass. All 92 affected tests passed. Custom increments still work. `fixedDec` still records their precision on first use.

`uPlot.numDec()` and numeric axis labels now ignore small arithmetic errors. For example, `[0, 0.3 - 0.2, 0.2, 0.1 + 0.2]` gives `0.0`, `0.1`, `0.2`, and `0.3`. If two visible ticks differ by only a few floating-point steps, `numDec()` retains enough precision to distinguish them. It skips filtered ticks.

In `src/utils.js`, `guessDec()` uses powers of ten and a relative tolerance of twice `Number.EPSILON`. Most decimal grids need no string conversion to find the precision. `numDec()` reuses the current precision when the tick fits and the power of ten is exact.

For scaled values of `1e8` or more, or precision beyond 33 places, `guessDec()` falls back to `exactDec()`. This function counts decimal places in the shortest decimal representation. Grid increments and forced minima still use this rule, so the display tolerance does not move ticks.

| Bytes | Second pass | Third pass | Change this pass | Change from `a9b0942d` |
| --- | ---: | ---: | ---: | ---: |
| Minified ESM | 86,500 | 86,754 | +254 | −297 |
| Minified ESM with gzip | 37,341 | 37,461 | +120 | +58 |

### Checks

The Node checks ran one at a time on arrays of 11 values. Each time is the median of seven runs after six warmups. The comparison used the previous precision loop with `exactDec()`. The times exclude browser layout and drawing.

| Input | 10,000 `numDec()` calls, before → after | 3,000 label arrays, before → after |
| --- | ---: | ---: |
| Integers | 0.39 → 0.39 ms | 1.89 → 1.64 ms |
| Step `0.25` | 7.30 → 1.21 ms | 6.39 → 4.55 ms |
| Step `0.00025` | 3.66 → 1.48 ms | 4.16 → 3.34 ms |
| Step `2.5e-10` | 7.55 → 1.69 ms | 8.28 → 6.56 ms |
| Step `2.5e-32` | 7.40 → 4.70 ms | 13.70 → 13.50 ms |
| Raw floating-point values | 3.78 → 3.09 ms | 6.95 → 7.36 ms |

Precision detection took less time on decimal grids. Label formatting took more time for raw floating-point values. This pass trades bundle size for cleaner labels and faster precision detection.

All 49,445 pairs of adjacent floating-point values produced distinct labels. Reversal of 1,928,355 mixed-precision pairs did not change the decimal count. All 344 focused tests in 11 files passed. The full suite did not run.

## Fourth implementation pass: Y ranges and time ticks

This pass removes duplicate searches and tick loops. It keeps the same build and compression settings as the first pass.

| Bytes | Third pass | After Y ranges | After time ticks | Change this pass | Change from `a9b0942d` |
| --- | ---: | ---: | ---: | ---: | ---: |
| Minified ESM | 86,754 | 86,522 | 86,386 | −368 | −665 |
| Minified ESM with gzip | 37,461 | 37,409 | 37,375 | −86 | −28 |

### Y ranges

`src/rangeY.js` uses `closestIdx()` instead of a second binary search. The search still includes the increment immediately below the target to allow for decimal rounding. Exact and approximate interval counts now share the code that rounds the bounds outward. A fixed endpoint still determines the opposite endpoint for an exact count.

All 2,048 starting indices and 90,000 range results matched the previous code. The range comparisons included hard and soft limits, flat data, three axis sizes, and both count modes. All 493 tests in 11 files passed.

### Time ticks

`src/opts.js` uses one loop for multi-hour, daily, monthly, and yearly ticks. Hourly and finer ticks keep a separate loop without calendar corrections. With `nice.dst` off, multi-hour ticks no longer call `tzDate()` for each candidate after the initial alignment. A custom callback can observe fewer calls.

All 10,300 tick arrays matched the previous code. The comparisons covered seconds and milliseconds, all built-in time increments, and all four combinations of `nice.first` and `nice.dst`. The time zones included the host zone, Chicago, Santiago, Lord Howe, and Kathmandu. Nine test files reported 315 passes, 12 TODOs, and no failures. The full suite did not run.

### Timing checks

The isolated Node checks ran one at a time. The table gives median times for the default range policy and native dates. These times exclude chart layout and drawing.

| Work | Before | After |
| --- | ---: | ---: |
| 10,000 approximate Y ranges | 4.20 ms | 3.84 ms |
| 10,000 exact Y ranges | 4.33 ms | 4.35 ms |
| 3,000 one-minute grids | 1.19 ms | 1.16 ms |
| 3,000 six-hour grids, `nice.dst` on | 4.23 ms | 4.00 ms |
| 3,000 six-hour grids, `nice.dst` off | 3.87 ms | 0.96 ms |
| 3,000 daily grids | 4.65 ms | 4.56 ms |
| 3,000 monthly grids | 10.58 ms | 10.87 ms |

For the six-hour grids without DST correction, `tzDate()` calls fell from 44,995 to 3,000. The monthly times varied in both directions. A separate check of 5,000 monthly grids took 18.91 ms before and 18.69 ms after for timestamps in seconds.

### Alternatives not adopted

- A cached `Intl.NumberFormat` took 12.34 ms for 30,000 legend values. The existing formatter took 6.07 ms. For integer ticks, the times were 9.11 ms and 1.44 ms respectively.
- A single arithmetic midpoint in `closestIdx()` took 7.49 ms for 50,000 ordered queries on 50,000 values. The existing bitwise path took 3.90 ms. The large-index fallback remains in place.

## Fifth implementation pass: display, dates, caches, and scans

The direct Bun build lost 677 minified bytes and 95 bytes with gzip. The table gives cumulative sizes in the order of the changes. Each delta compares the row with the preceding row.

| Change | Minified ESM (bytes) | Delta | Gzip (bytes) | Delta |
| --- | ---: | ---: | ---: | ---: |
| Fourth pass | 86,386 | — | 37,375 | — |
| Display colors | 86,234 | −152 | 37,312 | −63 |
| Legend and tooltip | 85,956 | −278 | 37,273 | −39 |
| Date getters | 85,744 | −212 | 37,291 | +18 |
| Display cache | 85,728 | −16 | 37,294 | +3 |
| Scale scans | 85,709 | −19 | 37,280 | −14 |
| Change from `a9b0942d` | | −1,342 | | −123 |

### Changes

- `src/paths/disp.js` and `src/paths/points.js` use one color lookup for immediate and batched drawing. Each batch remembers the group for each palette index after its first use. The map still merges duplicate colors and preserves paint order. The extra array holds references to groups, not copies of paths.
- The legend and tooltip share defaults in `src/opts.js` and initialization in `src/uPlot.js`. Each view still owns its values. The statistics table gets its column names from the first row snapshot instead of a second copy. `src/legend-dom-template.js` applies layout classes on column changes instead of each hover update. The mount callback can still add classes.
- `src/fmtDate.js` defines seven `DateZoned` methods from one table. Each method retains its native local and UTC getters and its offsets in the formatted timestamp. The table saves minified bytes but adds 18 compressed bytes. Date timings varied by zone. This change does not establish a general speedup.
- `src/uPlot.js` now drops one chart-level array of display caches on data replacement, series insertion, series removal, or data disposal. `cacheDisp()` allocates a `WeakMap` only for a series that needs one. Reuse of the same data object still preserves display values. Path and data disposal remain independent.
- `src/utils.js` removes the unused sort argument from `getMinMaxAsinh()`. `src/uPlot.js` reads the sort hint only for an ordinary scan and shares the cache writes for facets and series. Both the cutoff and the public scan results remain unchanged.

### Checks

The isolated Node checks ran one at a time. The table gives median times. The point checks used mock canvas operations. The eviction check measured only the display cache reset, not `setData()` or garbage collection.

| Work | Before | After |
| --- | ---: | ---: |
| 500,000 batched group lookups, 12 colors | 8.33 ms | 5.28 ms |
| 500,000 batched group lookups, 256 colors | 10.22 ms | 5.96 ms |
| 200,000 immediate points, one color | 4.57 ms | 4.71 ms |
| 200,000 immediate points, indexed palette | 6.25 ms | 5.44 ms |
| 200,000 immediate points, per-point colors | 6.27 ms | 5.74 ms |
| 20,000 display cache resets, 100 series | 0.97 ms | 0.10 ms |
| 20,000 display cache resets, 1,000 series | 12.56 ms | 0.10 ms |
| 5,000 cached linear scans, 100 aligned series | 7.37 ms | 7.27 ms |
| 5,000 cached asinh scans, 100 aligned series | 13.19 ms | 10.99 ms |
| 5,000 cached asinh scans, 100 faceted series | 16.87 ms | 15.41 ms |

An earlier scan variant compared facet objects to identify the shared X series. Cached linear scans took more time. The final version keeps the numeric series index. Other scan timings varied in both directions.

All 117,000 date comparisons matched across 13,000 date instances. The checks included copies and changes between named zones and UTC.

The display tests now inspect the chart-level cache. The asinh utility tests no longer repeat the same inputs for three unused sort hints. The public scan tests still cover the sort hints. The focused Bun run reported 1,825 passes, 2 skips, 12 TODOs, and no failures in 32 files. The full suite did not run.

## Sixth implementation pass: cursor, scales, caches, and plugins

The direct Bun build of `src/uPlot.js` lost 310 minified bytes and 107 bytes with gzip. Since `a9b0942d`, the core lost 1,652 minified bytes and 230 bytes with gzip.

Each row compares the result with `ef7eb1ec`. Node used gzip level 9. The bar and scatter builds exclude imports. The zoom build exports both plugins and includes `zoom-ranges.js` once. The plugins are separate from the core.

| Build | Minified before | Minified after | Delta | Gzip before | Gzip after | Delta |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Core | 85,709 | 85,399 | −310 | 37,280 | 37,173 | −107 |
| Bar | 6,532 | 6,440 | −92 | 2,844 | 2,881 | +37 |
| Scatter | 2,256 | 2,324 | +68 | 1,244 | 1,277 | +33 |
| Mouse and touch zoom | 21,752 | 11,584 | −10,168 | 5,443 | 4,173 | −1,270 |

### Core changes

- `src/uPlot.js` projects each centered marker once for CSS visibility and canvas alignment. Only custom markers need stored bounds. A callback can reuse one mutable box, so the cursor copies the bounds of each candidate that takes the lead.
- Focus bias compares magnitudes on the same side of zero. Consecutive candidates on the same Y scale share the inverse projection, except for custom transforms. In mode 2, distance and bias now use the same facet scale. The series itself can lack a `scale` key.
- `src/opts.js` uses `String(v)` instead of `toExponential()` for splits beyond 32 decimal places. The exponent defaults to zero. All 16,200 comparisons matched, including subnormal values and custom increments. The change keeps the full precision range.
- `clearDataCache()` reuses the functions that create empty columns and facet arrays. Each column still gets a distinct array. The functions preserve the shapes of both chart data and `opts.data`.

### Plugin changes

- `demos/lib/barChartPlugin.js` reuses offset arrays by visible group slot. It still computes geometry on every draw. The four setters share two validation functions and retain their exception types and messages.
- `demos/lib/scatterPlugin.js` waits for the first painted point before it allocates or resets the index. A redraw with the same item count reuses Flatbush storage. An empty draw discards the old index. Partial draws still need padding because Flatbush requires an exact count before insertion.
- The two spectrum zoom plugins share range snapshots, scroll updates, reset, and automatic range control. Each plugin keeps its own state. Touch gestures project each axis once at the start and reuse the output ranges. Pan limits preserve the span on screen. Pinch limits apply in data units.

### Measurements

The isolated Node checks ran one at a time. The cursor and zoom checks used mock DOM or chart operations. The scatter check measured index work, not point rendering. These times do not measure complete browser frames.

| Work | Before | After |
| --- | ---: | ---: |
| 2,500 cursor moves, 100 series | 11.27 ms | 9.66 ms |
| Same index | 6.36 ms | 4.90 ms |
| Custom bounds | 16.42 ms | 11.68 ms |
| One marker with focus | 9.91 ms | 7.63 ms |
| 3,000 split arrays, increment `2.5e-32` | 7.24 ms | 6.28 ms |
| 3,000 split arrays, increment `1e-310` | 6.09 ms | 5.15 ms |
| 3,000 split arrays, increment `.25` | 0.86 ms | 0.85 ms |
| 3,000 data resets, 101 aligned series | 1.61 ms | 1.52 ms |
| 3,000 data resets, 101 faceted series | 6.10 ms | 5.86 ms |
| 5,000 bar layouts, 20 categories × 5 groups | 5.81 ms | 3.91 ms |
| 2,000 bar layouts, 200 categories × 8 groups | 13.88 ms | 7.33 ms |
| 100 bar layouts, 2,500 categories × 20 groups | 23.30 ms | 6.73 ms |
| 20,000 linear pinch moves | 4.04 ms | 3.40 ms |
| 20,000 linear pan moves | 4.80 ms | 3.11 ms |
| 20,000 logarithmic pinch moves | 7.78 ms | 4.35 ms |
| 20,000 logarithmic pan moves | 6.60 ms | 4.20 ms |
| First dense scatter index, 100,000 points | 5.75 ms | 6.43 ms |
| Same first draw plus one hover query | 21.23 ms | 21.44 ms |
| Eight dense index redraws | 23.61 ms | 15.02 ms |
| Eight index redraws, 10% of points visible | 18.62 ms | 7.73 ms |
| Eight index redraws, no points visible | 17.59 ms | 0.01 ms |

The cursor checks preceded the correction to the facet scale key. The aligned bias check reduced inverse projections from 183,750 to 2,500. Time stayed almost the same at 9.57 and 9.60 ms.

All 12,992 zoom endpoints matched within `1e-10 * max(1, abs(old))`. The checks included linear scales, timestamps, and logarithmic scales with bases 2 and 10.

### Alternatives not adopted

A compact scatter index stored each painted rectangle before insertion. It cut the cost of sparse queries but increased retained memory from 4.22 MB to 8.23 MB for 100,000 visible points. In that comparison, the first dense build took 12.06 ms instead of 5.00 ms. Typed buffers still needed 7.03 MB. The final version retained 4.22 MB in the same dense case.

The first shared zoom version created range objects on each move. Linear pinch time rose from 5.07 to 12.62 ms in that check. The final version reuses the ranges for the whole gesture.

### Checks and separate finding

The scatter tests compare painted bounds and hover results across draws. They no longer require a fresh index object or hits on placeholder rectangles. New tests cover mutable marker bounds, faceted bias, zoom gestures, dependent scales, scroll freeze, and reset.

The focused Bun run reported 850 passes, 5 skips, and no failures in 20 files. The full suite did not run.

A separate issue also occurred with the original mouse plugin. During a live X update, a dependent scale can request an automatic range without its manual parent. `setScales()` then reads `base.min` from an absent parent in `wipScales`. The zoom tests use `auto: () => false` on the dependent scale so that only its parent controls it. This pass does not change the scale scheduler.

## Seventh implementation pass: scales, legend, bars, and cursor markers

The direct Bun build of `src/uPlot.js` lost 369 minified bytes and 70 bytes with gzip. Since `a9b0942d`, the core lost 2,021 minified bytes and 300 bytes with gzip. Node used gzip level 9.

| Core ESM | Before (`a23118e7`) | After | Delta |
| --- | ---: | ---: | ---: |
| Minified | 85,399 | 85,030 | −369 |
| Gzip | 37,173 | 37,103 | −70 |

### Changes

1. **Dependent scales.** Only the parent schedules a dependent scale. This fixes the crash from the sixth pass. An X update no longer requests a dependent Y range without its manual parent. The waterfall zoom test no longer needs `auto: () => false` on the dependent scale.
2. **Scale transforms.** `scaleBound()` transforms both bounds. Point projection keeps its own function for each distribution. Only sample values need the log clamp for nonpositive numbers.
3. **Aligned series.** Each chart now stores one X window for all aligned series. Previously, a series with a manual Y range kept stale indices after an X zoom. New series now see the current window immediately. The core no longer copies indices to each series. The `series[i].idxs` arrays now reference the same pair within the chart. A direct write affects all aligned series. The demos only read these indices. Mode 2 does not use this pair.
4. **Legend updates.** A stable selection no longer repeats the membership check for each cursor marker. Series insertion and removal still refresh membership because the same index can refer to a different marker. The legend template places X in the header or before the sortable Y rows. Each update now uses `legend.order` directly.
5. **Bar spacing.** Each bar series caches the closest eligible pair of X values across the full domain. Each draw projects the pair at the current scale and size. An `undefined` Y value marks an alignment gap. A `null` value still contributes to spacing. `setData()` clears the pair even for the same arrays. Custom offsets still need a scan on each draw because their values can change.
6. **Temporary scale state.** With two explicit bounds, `setScales()` reuses the pending request instead of copying the scale. Automatic and partial ranges keep a full copy because callbacks can read other scale properties through `this`.
7. **Cursor markers.** Each marker stores its position, visibility, dimensions, colors, and optional bounds. This replaces three global `WeakMap` objects and a separate array of boxes. The cursor creates a transform string only for new coordinates. It compares fill and stroke separately. A shared marker needs only one slot. The cursor still copies custom bounds because callbacks can reuse a mutable box.

### Measurements

All measurements ran serially. The isolated Node checks excluded browser rendering. The scale checks included path resets, fixed scan results, and no-op hooks. Each scale result is the median of five runs after two warmups.

| Work in Node | Before | After |
| --- | ---: | ---: |
| 5,000 X updates, one fixed-Y series | 1.71 ms | 0.99 ms |
| 5,000 X updates, 100 fixed-Y series | 8.54 ms | 2.35 ms |
| 5,000 X updates, 1,000 fixed-Y series | 78.77 ms | 18.20 ms |
| 5,000 X updates, 100 series on one automatic Y scale | 14.11 ms | 4.32 ms |
| 5,000 Y-only updates, 100 series | 13.64 ms | 2.71 ms |
| 5,000 Y-only updates, 1,000 series | 127.15 ms | 27.08 ms |
| 10,000 stable filtered selections, 100 series | 13.64 ms | 5.72 ms |
| 10,000 selections with membership changes, 100 series | 49.92 ms | 49.20 ms |
| 20,000 bar layouts, 20 values, cache reset each time | 8.64 ms | 8.63 ms |
| 20,000 bar layouts, 20 values, same data | 9.60 ms | 7.25 ms |
| 250 bar layouts, 20,000 values, cache reset each time | 25.54 ms | 15.57 ms |
| 250 bar layouts, 20,000 values, same data | 27.57 ms | 0.83 ms |
| 250 bar layouts, 20,000 explicit array offsets | 29.13 ms | 24.78 ms |

The large bar checks drew 100 values and used mock canvas operations. The accumulated geometry matched. The time for 500,000 point projections differed by at most 0.03 ms across linear, log, asinh, and custom scales.

The cursor comparison used Bun charts and the test DOM. Each chart had 100 series. The final overlay markup matched in all five cases. These measurements preceded the last changes to cursor positioning, the shared X window, and the legend template. They do not measure browser frame times.

| 500 cursor moves | Before | After |
| --- | ---: | ---: |
| Moving index | 351.44 ms | 322.38 ms |
| Same index | 3.95 ms | 3.46 ms |
| Custom bounds that change on each move | 1,636.57 ms | 1,532.98 ms |
| One shared marker | 11.29 ms | 8.31 ms |
| Stable filtered selection | 15.48 ms | 4.82 ms |

### Alternatives not adopted

- A guard skipped index copies for an unchanged X window. One shared pair also removes the copies on zoom and the special case for automatic X ranges.
- An optional X prefix in `createKeyedList()` slowed lists without an X row. The template now owns the fixed X row and the time header.
- A generic reader for all bar positions slowed small data replacements. Array positions use direct reads. Unary and indexed positions retain their specialized readers.
- `Object.create(sc)` increased the time for 10,000 updates with eight automatic Y scales from 21.98 to 29.55 ms. Smaller records omitted properties that callbacks can read.

### Checks

New cases cover manual Y ranges, series insertion, data replacement, stable marker membership, and bar spacing after zoom and in-place edits. The final focused Bun run reported 1,946 passes, 4 skips, and no failures in 32 files. The full suite did not run.

## Eighth implementation pass: cursor, point visibility, and legend

The direct Bun build of `src/uPlot.js` lost 612 minified bytes and 101 bytes with gzip. Since `a9b0942d`, the core lost 2,633 minified bytes and 401 bytes with gzip. Node used gzip level 9.

| Core ESM | Before (`bef46a56`) | After | Delta |
| --- | ---: | ---: | ---: |
| Minified | 85,030 | 84,418 | −612 |
| Gzip | 37,103 | 37,002 | −101 |

### Changes

1. **Cursor data.** The cursor compares the selected indices instead of reading both Y values from the current data. The old reads did not preserve a previous sample. A repeated `NaN` no longer forces a legend update at the same index. The cursor also no longer detects a write to that sample inside `dataIdx()`.
2. **Point visibility.** The default mode 1 callback projects the two visible X endpoints once per draw. Each series still uses its own `points.space`. The chart stores one number, not an array of projections. Mode 2 and the path builders do not use this value.
3. **Cursor markers.** The cursor reads Y for focus, distance tracking, or a shared marker. Marker creation and updates use the same size function. Custom style and bounds callbacks still run. A callback can change the bounds without a change to the index.
4. **Legend and tooltip.** One flat array holds the previous column values for all series. A change to the series list resets this array before its next use. The tooltip uses the blank record for column names. It still copies the values because the stats callback can reuse the same record. The ordinary legend retains the original column record. This avoided a slowdown for callbacks that reuse a numeric record.
5. **Drag and hover.** The cursor uses the chart orientation to map X and Y to the screen. Drag thresholds use raw movement. The selection uses the coordinates from `cursor.move()`. One search handles both directions across a gap. The default hover path skips the callback for an absent distance limit.
6. **Data updates.** Data replacement and stack changes use the same cursor and legend flags. A chart with both stats and a tooltip requests one commit for those views.

### Measurements

The Node checks ran serially with a test DOM and a mock canvas. These times exclude browser painting. Each row shows the median of seven runs after two warmups. The hover checks used 100 series without cursor markers. The legend checks used 100 series and a filter that selected one row.

| Work in Node | Before | After |
| --- | ---: | ---: |
| 1,800 cached redraws, 100 series with default points | 41.60 ms | 31.49 ms |
| 180 cached redraws, 1,000 series with default points | 43.17 ms | 33.73 ms |
| 2,300 cursor moves, default hover | 33.73 ms | 28.49 ms |
| 2,300 cursor moves across gaps | 48.28 ms | 43.16 ms |
| 2,300 cursor moves, fixed distance limit | 37.05 ms | 33.63 ms |
| 2,300 cursor moves across gaps, callback distance limit | 54.68 ms | 51.43 ms |
| 1,200 legend updates, scalar values | 9.85 ms | 4.92 ms |
| 1,200 legend updates, reused records with numbers and text | 7.55 ms | 6.81 ms |
| 1,200 tooltip updates, reused records with numbers and text | 41.62 ms | 39.47 ms |

Chart creation order affected the redraw times, even with two copies of the original code. The 1,000-series result reversed in one run with the new chart first. The projection counts did not vary. For 1,000 series, the count fell from 2,000 to 2 per draw. One series still needed 2 projections. With points off, both versions needed none. The marker timings varied too much to establish a general speed increase.

### Alternatives not adopted

- **Path invalidation.** A flag reduced the path resets per series from two to one for `setData()`. It added 79 minified bytes. Longer runs in both orders showed little difference. Scale callbacks can also repopulate extrema between resets, so the core still resets extrema separately.
- **Scale index.** A lazy index added 190 minified bytes. For 1,000 aligned series on 20 Y scales, 201 cached scan passes fell from 25.61 to 5.65 ms. One Y scale showed no gain. Series insertion and removal need index invalidation. Direct changes to series or facet scale keys can leave stale entries. A single loop for both modes also slowed some data updates. The core still reads scale membership directly.
- **Marker callbacks.** A guard for the three default style callbacks cost 107 minified bytes. A general guard can suppress custom callbacks for series without a visible marker.

### Checks

All 14,028 hover comparisons matched the original indices across gaps, bias settings, distance limits, axis directions, and orientations. New tests cover point spacing after resize and zoom, and a variable hover limit across a gap. The focused Bun run reported 1,859 passes, 1 skip, and no failures in 33 files. The full suite did not run.

## Order of work

1. Start with smaller changes that preserve chart output and remove work.
2. Compare the minified and compressed sizes after each group of changes.
3. Run narrow checks for the affected behavior, one group at a time.
4. Separate changes to public behavior from changes to internal implementation.
5. If a test fails, identify the intended behavior before changing the test.

## First candidates

### Keep custom increments out of the shared precision table

`src/utils.js:405–414,476–518`, `src/opts.js:624–629,725`, `src/uPlot.js:1519–1523`

`fixedDec` stores the decimal precision of predefined increments. Custom increments also enter the same map. The log split generator uses map membership to decide whether a split needs a rounding correction.

A base-10 log axis from `0.1` to `0.3` first returned `[0.1, 0.2, 0.3]`. A numeric split calculation then used `0.1 + 0.2` as its increment. The same log axis next returned `[0.1, 0.2]`. The map grew from 358 to 368 entries after ten distinct custom increments.

The proposed lookup is `fixedDec.get(incr) ?? guessDec(incr)`. Only the predefined tables need to populate the map. The in-memory change preserved the log endpoint and ordinary eighth-step splits. Custom increments can require repeated precision calculations, so they need a separate performance check.

### Make feature switches effective

`src/feats.js`, `src/opts.js:301–302`, `src/uPlot.js:4299–4312`

With `FEAT_TIME` off, the module tries to destructure `false`. The import fails with `TypeError: boolean false is not iterable`. An empty array in the disabled branch fixes the import.

With `FEAT_POINTS` off, `uPlot.paths.points` still keeps the builder in the bundle. A conditional export removes that reference. This changes the public exports of a custom build, not the default build. Both changes passed an in-memory import check together.

### Remove redundant copies

`src/utils.js:556–610`, `src/uPlot.js:450,1807–1937`

`assign()` copies a subtree before the recursive merge copies its properties again. A direct recursive merge can retain copies at the leaves. Shared input and output references need a separate check. The `__proto__` exclusions must remain.

`setScales()` copies the entire scale before it changes `min`, `max`, and `_minAbs`. A representative scale with a tick policy produced six new containers. A shallow copy can also remove `fastIsObj` and the predicate parameter of `copy()`. A callback that mutates nested configuration through `this` can observe the difference.

### Defer time formatting and avoid duplicate increment tables

`src/uPlot.js:734–739,1388–1392,1536–1550`, `src/opts.js:59–68,150–160,305,318–322`, `src/fmtDate.js:126–143`

Each chart compiles 20 default date templates, even for numeric scales without visible axes. Numeric sparklines and scatter plots do not need them. The axis and series defaults can initialize separately on first use. Custom `fmtDate` callbacks can observe changes in call order or count.

All 192 entries of `log10ExpIncrs` also occur in `numIncrs`. Only the exponent mode needs the separate selection. The cost of a second generation pass merits comparison with a filter or lazy initialization.

## Rendering work

| Location | Observation | Candidate change | Constraint |
| --- | --- | --- | --- |
| `src/paths/utils.js:65–97`, `src/paths/bars.js:83`, `src/uPlot.js:1994–2032` | Each line builder scans every band. Bars search for the first originating band. | Compute fill directions, clip masks, and first bands before path construction in the existing band pass. | Preserve the first matching bar band, the last line fill direction, and both clip directions. |
| `src/uPlot.js:2079–2093` | `redraw(false)` rebuilds point geometry despite `points._paths`. | Cache ordinary built-in point paths. | Custom builders can draw immediately or collect hover geometry. Filters can change independently. |
| `src/paths/bars.js:9–33,99–123` | Each new minimum X gap requires two projections during a full scan. | Project only the winning pair. Consider a data-space cache for linear scales. | A zoom must not change the spacing policy. An `undefined` Y value differs from `null`. |
| `src/uPlot.js:1788–1805,2553–2587,2782–2794` | Each dirty scale can cause another traversal of every series. | Use one traversal and the set of dirty scales. | All relevant extrema must reset before cross-scale callbacks run. |
| `src/keyed-list.js:21–66`, `src/legend-dom.js:34–56` | Value-only updates repeat key lookup, removal checks, and DOM order checks. | Update existing rows directly for stable keys and order. | Sorting, filtering, and dynamic series still need reconciliation. |
| `src/uPlot.js:3473–3581` | Some marker positions and styles never reach a visible marker. | Separate hit selection from marker placement. | Custom bounds can change without an index change. Focus callbacks also need coordinates. |

For a stack of `N` series, the line builders read `N × (N - 1)` bands. Direct counts gave 56 reads for eight series and 992 for 32. A shared pass can reduce relationship discovery to `O(series + bands)`. This estimate excludes path drawing.

## Bundle candidates

The table shows approximate source sizes before minification. These are not independent savings. Some features share dependencies, and the estimates exclude much of their integration in `src/uPlot.js`.

| Source area | Raw size |
| --- | ---: |
| Date formatting and time-axis setup | 14.8 KB |
| Legend DOM, keyed list, tooltip, and element helper | 13.1 KB |
| Bars path builder | 7.5 KB |
| Tick-aware Y range | 6.4 KB |
| Data join | 5.7 KB |
| Points path builder | 5.7 KB |
| Display facets | 3.2 KB |
| Decimal formatter | 1.5 KB |
| Cache clearing and eviction | 1.0 KB |
| Numeric splits beyond 32 decimal places | 685 B |

Possible separate build switches cover tooltips, stacking, tick-aware Y ranges, display facets, asinh scales, and synchronization. The range algorithm already has a separate module in `src/rangeY.js`. Each additional switch increases the number of build combinations.

`fmtNumDec()` in `src/utils.js:299–349` implements decimal rounding, grouping, padding, and special values. A cached `Intl.NumberFormat` can reduce source size. High-series-count legends need a performance comparison before a replacement. The output must retain the intended rounding behavior.

## Contracts to review separately

### Join inputs

`src/utils.js:647–879`

`isAsc()` samples the X column. It can miss a swapped pair in a 202-element column. The resulting X values started with `[0, 2, 1, 3, 4]`. Duplicate X values within one table also have ambiguous results:

```js
uPlot.join([[[1, 1, 3], [4, 5, 6]], [[2], [7]]]);
// [[1, 1, 2, 3], [undefined, 5, undefined, 6], [undefined, undefined, 7, undefined]]
```

The demos use ordered inputs. A narrower contract can require ascending, unique, non-null X values within each table. The caller then handles sorting and duplicate values. `sortCols()` and `isAsc()` account for about 1.2 KB of source. This change removes existing best-effort behavior. The distinction between real nulls and alignment gaps must remain.

### Cached scan windows

`src/uPlot.js:312–421`

The cache belongs to a series or facet, not to an interval. For Y values `[5, 10, 15, 20]`, the following calls use the same chart:

```js
uPlot.scan(u, 'y', 0, 1, true); // [5, 10]
uPlot.scan(u, 'y', 2, 3, true); // [5, 10]
uPlot.scan(u, 'y', 2, 3);       // [15, 20]
```

One possible contract restricts cached scans to the interval that the chart invalidates. Arbitrary windows then require uncached scans. `demos/zoom-reset-range.js` and `demos/issues/issue-823-full-domain-scan.html` use the cache argument. A test for stale results does not establish intent.

### Asinh statistics

`src/uPlot.js:330–371,423–434,641–648`, `src/utils.js:75–98`

The adaptive threshold needs the smallest qualifying magnitude. A negative cutoff also admits zero, which cannot serve as a divisor. The audit found no demo use of a custom `scan.minAbs` cutoff or a direct read of `series.minAbs`.

Candidates include a nonnegative cutoff, internal statistics, and separate names for the cutoff and aggregate. `getMinMaxAsinh()` ignores its `sorted` parameter. The adaptive behavior itself has a demo.

### Numeric limits

`src/opts.js:634–653`, `src/utils.js:2–21,405–469`

The split algorithm beyond 32 decimal places is reachable. The predefined tables include `2.5e-32` and 21 binary increments with more than 32 decimal places. A smaller precision budget requires compatible increment tables. The non-advancing tick guard prevents an infinite loop.

`closestIdx()` has a separate midpoint formula for indices above `0x7fffffff`. One arithmetic midpoint can support both cases. Binary search runs frequently, so this change needs a timing comparison.

### Data eviction

`src/uPlot.js:506–507,2845–2896`

`cache.data: false` empties columns, retains facet shapes, and clears display caches and stack baselines. The source notes that interactive features can still need this data. A one-shot chart mode can define this lifecycle more clearly. The audit found no direct use of these controls in the demo sample.

## Plugins

These changes affect plugin payloads, not the core bundle.

- `demos/lib/barChartPlugin.js` contains 21 explicit throws. The throw lines alone occupy 1,634 of 12,705 source bytes. The distribution and width setters repeat validation. Structural checks protect stack and series mappings. `demos/lib/barChartPlugin.md:306–308` specifies exception types for invalid arguments.
- `demos/lib/barChartPlugin.js:88–130,390–397` and `demos/lib/barHover.js:167–187` rebuild offsets and clear path caches on every draw. Hover and label geometry depend on path callbacks. Reusable offset arrays offer a smaller first change than a new geometry cache.
- `demos/lib/scatterPlugin.js:49–103,153–164` rebuilds the spatial index on every draw. A compact mapping from inserted geometry to source indices can replace placeholder rectangles. Paint order still determines the winner for equal hits.
- `demos/schottky-spectrum/zoom-plugin.js` and `touch-zoom-plugin.js` duplicate range, reset, auto-range, and scroll state. The two files total about 47 KB. They can share range logic without a common input handler.

## Behavior with demo evidence

| Behavior | Examples under `demos/` |
| --- | --- |
| Empty or missing data | `no-data.js`, `missing-data.js` |
| Nulls, alignment gaps, isolated points, and narrow gaps | `path-gap-clip.js`, `timeline-discrete.html`, `issues/issue-1109-linear-gap.html` |
| Ordered joins | `align-data.html`, `nearest-non-null.js` |
| Partial range resets and custom scans | `zoom-reset-range.js`, `issues/issue-823-full-domain-scan.html` |
| Backend ranges without scans | `issues/issue-1133-dynamic-backend-range.html` |
| Adaptive asinh and small log values | `arcsinh-scales.js`, `log-scales2.js` |
| Fractional pixel ratios and alignment | `pixel-align.html`, `issues/issue-20-export-pxratio.html` |
| Legend selection and separate tooltip statistics | `legend-selection.js`, `legend-tooltip.js` |
| Reversed or rotated axes | `scales-dir-ori.js` |
| Time zones and daylight saving time | `timezones-dst.js` |
| Dynamic series | `add-del-series.html` |
| Overlapping bands and focus | `high-low-bands.js`, `focus-cursor.html` |

## Test review criteria

Tests for visible output and documented API behavior take priority. Missing demo coverage alone does not justify removal. Canvas recovery, prototype protections, and loop termination also matter without a demo.

Tests for private cache contents, temporary object identity, callback counts, or exact error text need evidence of a contract. Data identity can matter to plugin caches. Unsupported inputs need an explicit policy before a test change. A failure count alone does not establish the value of a test.
