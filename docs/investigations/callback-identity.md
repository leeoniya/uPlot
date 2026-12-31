# Callback and option identity in `src`

## Scope

A wrapper that forwards all arguments and returns the original result must preserve chart behavior. For stable inputs, a cache can use identity. A cache miss can cost time, but it must not change the chart.

## Outcome

The fixes add no public options. The [follow-up review](#follow-up-decisions) separates the changes from the remaining experiments.

| Area | Decision |
| --- | --- |
| [Gaps](#read-only-gap-contract) | Accept fixed lists and callbacks. Compare replacement intervals by value. Share the empty input. |
| [Isolated points](#isolated-points) | Keep isolated samples visible without a new `points.show` result. Treat the selected indices as read-only. |
| [Scale updates](#lightweight-scale-results) | Separate scheduling from scans. Keep new bounds and asinh statistics in temporary results, not copies of live scales. |
| [Ticks](#tick-aware-ranges-and-custom-splits) | Select automatic bounds before custom splits. Explicit zoom uses ordinary ticks. |
| [Axis sizing](#numbers-reserve-space-callbacks-measure-labels) | Select ticks before size callbacks. Do not restart tick selection from `axisSize()`. |
| [Point colors](#when-to-resolve-point-colors) | Resolve colors after selection. Reuse the inherited stroke for the draw. |
| [Point geometry](#follow-up-retain-only-reusable-point-geometry) | Cache only reusable native geometry. Call wrappers on every selected draw. No public cache flag is necessary. |

**Breaking changes:**

- `series.gaps` callbacks must treat the detected list and each pair as read-only. See [the gap contract](#read-only-gap-contract).
- Linear, stepped and spline paths [resolve gaps before `fillTo`](#resolve-gaps-before-fillto). A gap callback cannot rely on `fillTo` to set state for the same path build.
- `points.show: false` now keeps isolated markers. To hide all markers, use `points: { show: false, filter: null }`. See [isolated points](#isolated-points).
- An explicit `axis.splits` no longer disables `scale.axis`. To keep ordinary ranging, omit `scale.axis`. See [tick-aware ranges and custom splits](#tick-aware-ranges-and-custom-splits).
- `scale.auto` controls implicit updates only. To disable scans, use `scan: false`. For a fixed asinh threshold, use `asinh: 1`. For ordinary bounds, omit `scale.axis`.
- In ordinary `scan()` and `range()` callbacks, `this` now refers to the [live scale](#lightweight-scale-results). Use local variables for temporary results.
- Horizontal `axis.size` callbacks receive formatted labels instead of `null`. For a fixed height, use a number instead of a callback.
- Treat [native path results](#read-only-native-paths) as read-only. To add geometry, copy the path with `new Path2D(path)` first.
- Point builders must not modify `filtIdxs`. A custom `points.filter` must accept `undefined` from `points.show` as well as booleans.
- [Point colors](#when-to-resolve-point-colors) resolve after selection. The default point outline reuses the resolved series stroke. Use `series.stroke(u, i)` to evaluate current inputs between draws.

These examples now work without a special option:

```js
const axis = {
    size: (u, values, i) => uPlot.axisSize(u, values, i) + 10,
    splits: (...args) => uPlot.numSplits(...args),
};

const series = {
    gaps: (u, si, i0, i1, gaps) => gaps,
};
```

The size callback adds 10 CSS pixels to the measured height. The splitter preserves ordinal labels in a padded viewport. The gap callback preserves isolated samples. A copy of the same intervals gives the same result.

## Baseline observations

The probes used `scripts/instrument.mjs` and `src/uPlot.js`. Each pair used the same data and options. For callbacks that the constructor normalizes, an `init` hook replaced `f` with `(...args) => f(...args)`.

| Original location | Identity check | Result before the changes |
| --- | --- | --- |
| `src/uPlot.js:1090` | Horizontal `size` matched the built-in callback by identity | The wrapper ran before tick selection. `labelHeight()` threw `axis._values is not iterable`. |
| `src/helpers.js:227–228` | Numeric, time, asinh and exponent-log splitters | A numeric axis of 100 CSS pixels with `space: 0.5` produced 101 ticks directly and 201 through a wrapper. |
| `src/helpers.js:258` | Ordinal `splits == numAxisSplits` | For `[-0.5, 2.5]`, the wrapper produced fractional indices and four blank labels instead of three categories. |
| `src/uPlot.js:1654` | `scanAuto` or `scanCached` on aligned X | For log X data `[-2, 0, 2, 10]`, the wrapper passed `[2, 10]` to `range()` instead of `[-2, 10]`. The `scanAuto` wrapper also called `auto()`. |
| `src/uPlot.js:428,1825` | `scanNone` and `asinhScale` | The wrapped threshold callback used the cached magnitude `2` instead of the custom scan result `7`. A wrapper around the disabled scanner caused a data scan. |
| `src/paths/utils.js:162` | `gaps === defaultGaps` | A callback that returned the input gaps removed both isolated markers and both fill strips. It also changed the linear path algorithm. |
| `src/opts.js:785` | `points.show === seriesPointsShow` | A wrapper removed both isolated markers but kept the fill strips. |
| `src/uPlot.js:2026` | `stroke === retNull` | With a red fill, an omitted stroke gave points a red outline. A callback that returned `null` removed it. |
| `src/utils.js`, `src/helpers.js`, `src/uPlot.js` | Local constructors and `instanceof` | A foreign `{minAbs: 5}` caused `wsc.scan is not a function`. Local type checks also missed foreign typed arrays and path maps. |

### Related differences without reference comparisons

- `initAxis()` disabled tick-aware ranges for explicit increments, splits or vertical spacing. Even `splits: uPlot.numSplits` changed one Y range from `[0, 40]` to `[8, 36]`.
- `initScale()` selected a fixed asinh threshold for `auto: false`. With `scan: true`, `auto: () => false` selected the data magnitude instead.
- A numeric axis size supplies a layout hint. A vertical size callback reserves 50 CSS pixels for provisional horizontal tick selection.

## Original caches and internal references

| Location | Purpose and constraint |
| --- | --- |
| `src/uPlot.js`, `drawSeriesPart()` | Only the shared point builder reused unfiltered geometry. A new `uPlot.paths.points()` instance rebuilt it. Custom builders can draw directly. |
| `src/paths/utils.js`, `needsFill()` and `fillPath()` | A dynamic paint callback can change on a cached redraw. An omitted paint needs no such geometry. A null fill callback also caused an extra `fillTo()` call. |
| `src/paths/disp.js`, `setData()` | The cache uses series indices and descriptor references. The same data tuple retained red after a mutation. A new outer array produced blue. See [display data](../paths-disp.md). |
| `src/uPlot.js`, `setCtxStroke()` | An in-place change to `dash` did not call `setLineDash()` again. A replacement array did. |
| `src/paths/disp.js`, canvas style caches | Paint groups distinguish gradient and pattern objects. The canvas cache skips repeated style assignments. |
| `src/axis.js`, `measureAxisLabels()` | One layout can reuse the same label array and font. The next layout clears the reference. |
| `src/legend-dom-template.js`, `src/keyed-list.js` | Series identity preserves labels, marker metadata, focus and event targets across insertion and deletion. |

The internal rounding and bar readers select private algorithms. For different references, join compares array contents. Copy-on-write data containers, queued commits, scale requests, DOM ownership and synchronization also use identity. None of these checks distinguish equivalent public callbacks.

## Changes

### Layout and ticks

If any active horizontal axis has a size callback, layout selects all horizontal ticks at the provisional width before it calls any size callback. With fixed horizontal heights, layout measures vertical widths first. `axisSize()` only measures the selected labels. A wrapper can add space without a nested call to tick selection.

`findIncr()` uses a minimum target of one CSS pixel for all splitters. The `incrs` callback still receives the original target. This limit applies to increment selection, not to the length of a custom tick array.

`numAxisSplits()` limits forced ordinal ticks to visible indices. A custom splitter still receives the original viewport with its fractional bounds.

### Scale scans

All independent scales use the cached scanner by default, except for range arrays with two fixed bounds. The scheduler consults `auto()` for implicit updates. The scanner never repeats that decision. Two explicit bounds still bypass the range scan.

Tick-aware layout retains the scanner result by reference. A custom scanner can [reuse an unchanged tuple](callback-ownership-audit.md).

The scanner preserves raw X endpoints. For aligned log X data `[-2, 0, 2, 10]`, both the default scanner and its wrapper pass `[-2, 10]` to `range()`. Explicit `uPlot.scan()` calls on that scale now return the same extrema. Other log scans still exclude nonpositive values.

The scale records `scan: false` before normalization. All asinh threshold callbacks can read the same completed scan results, even through two-argument wrappers. A result of `null` selects `1`. Only a missing result can require another scan. The core releases the temporary results before the `setScale` hooks. The live scale keeps the cutoff.

### Rendering

- The gap refiner returns its input or a replacement. The builder compares replacement intervals by value before it splits the stroke. Unchanged intervals preserve isolated markers and fill strips. No callback identity check or snapshot is necessary.
- [Dense linear paths](#dense-linear-paths) use one envelope per output column. The builder no longer stores two indices for each possible stroke break. It [skips X reads and reuses projected Y coordinates](#adaptive-x-probes-and-y-coordinate-reuse).
- The default point filter keeps isolated markers for any `false` result. It uses the indices from the line path, not the identity of `points.show`.
- A nullish point stroke now uses the series fill. A point width of zero disables the outline.
- Separate native point builders can reuse the same per-series geometry. [Filtered paths](callback-ownership-audit.md#k4-filtered-point-paths) can use the same cache. `each`, `disp` and immediate painting bypass it.

### Objects from another JavaScript realm

`isObj()` uses prototype depth instead of a local constructor. The copy helper uses `ArrayBuffer.isView()` and `slice()` for typed arrays. The renderer uses `forEach` to distinguish path maps from `Path2D`.

## Follow-up decisions

### Changes after `bf24281c`

1. **Determine eligibility once.** A derived scale and its parent require ordinary ranging. `initScale()` clears the parent’s `_policyY` before the child inherits it. Only the designated axis sets `_axisY`. This removes the `Object.values(scales).some(...)` search for each candidate axis.
2. **Remove the redundant fill check.** `initSeriesPaths()` always supplies a callable `series.fill`. The line builder only needs to distinguish an omitted fill from a configured one. A band can also require a fill.
3. **Reuse the empty gap input.** `lineBuilder()` passes `EMPTY_ARR` to the refiner when the stroke detects no gaps. The module freezes that array once. A callback cannot change the shared input for other series or charts. Nonempty inputs remain read-only by contract, without a freeze per interval.
4. **Align the point and paint types with the renderer.** `points.filter` receives the result of `points.show`, including `undefined`. Series and point paint callbacks can return `null` or `undefined`. The builder receives read-only indices. A filter returns a new list for a new selection.

**Compatibility:** Without a designated axis, the private `_axisY` flag can be unset instead of `false`. The log heatmap test was the only failure in the first full run. It now verifies that tick-aware ranging is inactive and compares the actual ticks with the native log splitter.

**Why the indices matter:** The default filter returns the isolated indices from the line path. A custom builder called `pop()` on `[0, 2, 4]`. On `redraw(false)`, it received `[0, 2]` without a data change. To edit the selection, copy the indices first. The renderer needs no defensive copy per draw.

**Cache disposal:** `resetPaths()` clears both the series and point paths, even for a series without a line. `clearCache()`, `clearCache({ paths: true })`, `cache.paths: false` and `destroy()` all use this reset. A data-only clear preserves both paths. The [cache tests](../../test/cache.mjs) cover a full point path that survives a filtered draw. After disposal, the next full draw builds a new fill and clip.

### Lightweight scale results

`setScales()` no longer copies each scale and its options. Each calculation needs only `min`, `max` and, for asinh scans, `_scanAbs`. Two explicit bounds already supply a complete result. Each scanner returns complete extrema, so the core no longer initializes bounds to `Infinity` and `-Infinity`.

**Why keep a separate result?** All `scan()` and `range()` callbacks see the previous bounds on the live scales. A derived scale receives the new parent bounds as arguments before the core publishes them. The [regression test](../../test/scale-scan.mjs) zooms X and changes the parent minimum from `9` to `19`. The derived callback receives `19` while `u.scales.y.min` still holds `9`.

**Compatibility:** uPlot calls `scan()` and `range()` on the live scale, like `auto()` and `asinh()`. For ordinary functions, `this === u.scales[key]`. The first Y scan sees `null` instead of `Infinity` for `this.min`. A write to `this` now changes the live scale. Local variables keep temporary values private. Arrow functions retain their lexical `this`.

**Allocation per automatic X reset.** The probe compared the minified bundle at `683bbb48` with the new bundle in Node 26.15.1. It used three samples per series, a mock canvas, hidden axes and `drawOrder: []`. Each run alternated the bundle order for five warmup pairs and nine measured pairs. The table shows median JavaScript bytes per reset from V8 `total_allocated_bytes`.

| Y scales | Resets per batch | `683bbb48` | Lightweight results | `683bbb48`, no JIT | Lightweight results, no JIT |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 200 | 3,542 | 3,003 | 4,016 | 3,887 |
| 25 | 50 | 44,993 | 38,486 | 60,819 | 55,639 |

With 25 Y scales, the median fell by 14% with the default engine and 9% with `--jitless`. The single-scale samples overlap too much for a reliable estimate. This probe did not measure browser rendering time.

### Deferred: axis spacing and tick-aware ranging

**Experiment only.** Explicit vertical `axis.space` still selects ordinary ranging. The spacing defaults and `ramp` did not change. This decision only affects fully automatic range requests.

**Why 9 versus 19 ticks?** Both plots specify `scales.y.axis: 1` and `axes[1].space: 30`. The current code selects ordinary ranging. The experiment selects tick-aware ranging. The comparison changes the algorithm, not the value of `space`.

#### Which policy runs?

The table assumes an otherwise eligible numeric scale and the default numeric splitter. An explicit `space` can be a number or a callback.

| Options | Current behavior | Experiment with existing defaults |
| --- | --- | --- |
| No `scale.axis`, or explicit scale bounds | Ordinary | Ordinary |
| `scale.axis`, horizontal axis | Tick-aware, uses `axis.space` | Same |
| `scale.axis`, vertical axis, omitted `space` | Tick-aware, uses 50px | Same |
| `scale.axis`, vertical axis, explicit `space` | Ordinary, even for `space: 50` | Tick-aware, uses `axis.space` |

**Keep the distinct defaults.** Horizontal labels usually need more room than vertical labels. The X template sets `space: 50` and the Y template sets `space: 30`. Axis index selects the template, not physical orientation. A rotated Y axis can inherit 30px. The 50px target for automatic vertical ranges is a separate override in `calcTicks()`.

#### What does spacing control?

- **Ordinary:** The scale selects its bounds first. `axis.space` receives the display bounds. `findIncr()` rejects increments below the requested pixel spacing at the selection dimension. It does not use `ramp` or `exact`.
- **Tick-aware:** `rangeYCount()` uses spacing to calculate a target interval count. `rangeY()` then selects bounds and an increment together. A spacing callback receives raw extrema and the plot dimension. `axesCalc()` uses the resulting increment and actual spacing without a second call to `axis.space`.

For a positive plot dimension, `src/rangeY.js` computes the target as follows:

```js
let target = dim / space;
target += Math.exp(-target / 3);
let count = Math.max(1, Math.round(1 + (target - 1) * ramp));
```

`ramp: 0` requests one interval. `ramp: 1` uses the corrected target. With `exact: false`, the selected grid can have more or fewer intervals. With `exact: true`, the grid must fit the requested count and the range limits. The default splitter includes both endpoints, so 18 intervals give 19 ticks. The final spacing does not feed back into the calculation.

#### The 525px comparison

The fixture in `test/range-y-chart-poc.mjs` uses Y data `[13, 24, 51, 38, 87, 65, 42, 72]`. Both plots have bounds `[5, 95]`, `ramp: 1` and `exact: false`.

| Policy | Selection at 525px | Default ticks |
| --- | --- | --- |
| Current, ordinary | Step 5 gives `525 × 5 / 90 = 29.17px`. This misses the 30px minimum. Step 10 gives 58.33px. | 9: `10, 20, …, 90` |
| Experimental, tick-aware | `525 / 30 = 17.5`. The corrected target rounds to 18 intervals. Step 5 fits all 18. | 19: `5, 10, …, 95` |

The difference is not unique to 525px. A sweep of integer heights gave these counts for the same data:

| Plot height (CSS pixels) | Ordinary ticks | Tick-aware ticks |
| --- | ---: | ---: |
| 300–434 | 9 | 11 |
| 435–539 | 9 | 19 |
| 540–650 | 19 | 19 |

Firefox showed the same series geometry at 525px. The test hides the series and sets zero padding, which clips the two endpoint labels. A second rendering restored the line and added 12px above and below the plot. Both plots kept 525px of data height.

**Open decisions:** Does explicit vertical `space` select ordinary ranging or supply a target to `rangeYCount()`? Separately, does an omitted value retain the vertical 50px override or use the axis template? Neither experiment changes ordinary increment selection.


#### Layout and compatibility experiments

**Layout stays single-pass.** `updateLayout()` establishes the plot height before `calcTicks(1)` selects the vertical range. Then `sizeAxes(1)` measures the labels. Different ticks can change the measured width, but that width does not trigger a second pass. Horizontal auto-size still uses the provisional width.

The probe covered both data modes, fixed and automatic horizontal sizes, and three vertical spacing settings. Each combination ran at construction, zoom, reset and resize. All 48 layouts selected ticks once per axis and measured the vertical axis once. The baseline and both vertical spacing variants gave the same call counts.

**Compatibility tests:** Temporary source copies used `npm test -- --no-coverage --workers=1` and 89 integration tests for D3 alignment, heatmap aggregation, heatmap loading and stacked series. The table counts failures, not skips or TODOs.

All four experiments honored explicit vertical `space` during tick-aware ranging. Only the defaults differed.

| Default when `space` is absent | Core and plugin failures | Integration failures |
| --- | ---: | ---: |
| Keep existing defaults, including 50px for vertical tick-aware ranges | 2 | 0 |
| Use 50px for all tick-aware ranges only | 2 | 0 |
| Use the ordinary axis defaults, including 30px for Y | 135 | 5 |
| Use 50px for all axes, including ordinary Y | 200 | 0 |

#### Review with all defaults intact

Only one test case failed, once per data mode. In `test/range-y-chart-poc.mjs`, `custom axis space` expects `space: 30` to disable tick-aware ranging. It compares the plot with a control that omits `scale.axis`. Both plots use the raw extrema `[13, 87]`.

| CSS height | Current, explicit `30` (same as ordinary control) | Experiment, `30` or `() => 30` | Omitted in both versions, or explicit `50` in the experiment |
| ---: | --- | --- | --- |
| 413 | `[5, 95]`, 9 ticks | `[0, 100]`, 11 ticks | `[0, 100]`, 11 ticks |
| 40 | `[5, 95]`, no ticks | `[0, 100]`, 3 ticks | `[0, 100]`, 3 ticks |
| 525 | `[5, 95]`, 9 ticks | `[5, 95]`, 19 ticks | `[0, 100]`, 11 ticks |

At 413px, the test detects the change in ranging but cannot distinguish the two targets. At 525px, the tick count distinguishes all three cases. Omitted `space` and explicit `30` still differ during automatic ranging, not during explicit zoom.

In a temporary copy, two positive tests replaced the fallback checks. Both modes gave identical bounds and ticks for the literal and callback. The callback ran once per layout with raw extrema and final CSS height. Explicit zoom passed `[17, 77]` instead. Reset restored the raw extrema. Empty data skipped the callback.

With those tests, `npm test -- --no-coverage --workers=1` reported 4,962 passes, 0 failures, 18 skips and 12 TODOs. All 89 selected integration tests passed. The production code and tests still use the original spacing contract.

With the existing defaults, no tested demo changed. The candlestick overlay sets vertical `space: 20`, but its custom range function already selects ordinary ranging. Horizontal bars set their own numeric spacing.

#### What changes without the vertical 50px override?

This alternative also keeps the two templates. It uses their values for automatic ranges as well as ordinary ranges. The seeded aligned demo changed its left range from `[0, 180]` to `[10, 170]` and from 10 to 17 ticks. The D3 comparison and heatmap drag limits still call `rangeY()` with its 50px default. Autosize, soft limits, stacked bars and candlestick output also changed.

A second run changed only the test helpers that calculate expected ranges and counts to use 30px for Y. This resolved 94 of the 135 core and plugin failures. No new tests failed. The remaining 41 were:

| First failure after the test helper change | Tests |
| --- | ---: |
| Fixed expectations for bounds, ticks or interval counts | 21 |
| Plot recordings | 7 |
| Scale notifications or follow-up draws | 7 |
| Exact grids incompatible with hard limits | 2 |
| The old `space: 30` fallback check | 2 |
| Decimal labels and soft bounds in demos | 2 |

At 400px, the 30px target requests 13 intervals. No built-in increment divides `[0, 80]` into 13 equal intervals. With `exact: true`, the ranger returns no range. The 50px target requests eight intervals of 10. With the 50px default, an explicit 30px target can still expose this constraint.

Six tests expected a Y notification after X zoom. The Y bounds stayed at `[0, 140]`, so no notification ran. In another test, two hooks requested resizes in separate renders instead of the same render. This caused three draws instead of two, not an extra layout pass within a draw.

**Other defaults tested:** A shared 50px tick-aware default also passed the demo checks, but changed horizontal Y axes without explicit spacing. At 400px with `exact: true` and data `[13, 87]`, a rotated Y axis changed from `[0, 130]` to `[0, 160]`. A global 50px default changed 198 plot recordings across 191 snapshot tests.

#### Failure breakdown

These results use the original tests, before the changes to the test helpers. Each test counts once, by its first failing assertion. A snapshot test can cover several plots. If any plot changed geometry, the test counts under geometry, not under axes only.

| Failure | Keep defaults or 50px for tick-aware only | Ordinary defaults (30px Y) | Global 50px |
| --- | ---: | ---: | ---: |
| Computed scale bounds | 2 | 99 | 2 |
| Tick positions, count, increment or labels | 0 | 24 | 6 |
| Scale hook did not fire | 0 | 5 | 0 |
| Synced selection position | 0 | 0 | 1 |
| Snapshot: axes only | 0 | 1 | 150 |
| Snapshot: plot or series geometry | 0 | 6 | 41 |
| Configured option value | 0 | 0 | 0 |
| **Core and plugin total** | **2** | **135** | **200** |

The five additional integration failures with 30px Y compared three scale domains and two tick arrays. No failure concerned a configured option value. Tests read computed fields such as `_splits`, `_values`, `_found` and `_rangeY`. All 13 failed `_rangeY` comparisons included a different minimum or maximum.

**Initial failure at 413px:** `assertOrdinary()` compares bounds before ticks. Both instances returned `30` from `axis.space()`. In both modes, the experiment increased the tick count from 9 to 11. The `100` label increased the measured axis width from 27 to 33 CSS pixels. The plot width fell from 673 to 667 CSS pixels. The tests use mock text measurements.

**Snapshots:** The baseline matched all 316 recordings in 294 tests. The probe separated `drawAxesGrid()` from other canvas commands and compared scale bounds, `bbox` and paths across draws.

- **Ordinary defaults:** Seven tests covered 14 changed plots. Two plots changed only axes. For the other 12, seven changed bounds only, three changed `bbox` only and two changed both. All 12 changed mark coordinates.
- **Global 50px:** Of 198 changed plots, 155 changed only axes. The other 43 changed `bbox` and mark coordinates. None changed scale bounds.

**Other effects:** With 30px Y, two exact grids with hard limits returned null bounds. Five hook tests expected a Y change after X zoom. At 30px, Y stayed at `[0, 140]`, so no Y `setScale` hook ran. At 50px, Y changed from `[0, 160]` to `[0, 80]`.

With global 50px, the two charts in issue #1055 kept the same X bounds. Different Y-label widths produced plot widths of 1,210 and 1,222 CSS pixels. The selection offsets differed by 2.4 pixels, above the one-pixel tolerance.

### Remaining paint comparisons

`lineBuilder()` and `fillPath()` compare the normalized fill and stroke with `retNull`. An omitted fill needs no contour. An omitted stroke lets a fill own the contour unless a lower band needs it. A callback that returns `null` can still paint on `redraw(false)`. The [contour tests](../../test/isolated-samples.mjs) cover both cases.

Wrapping an omitted fill still creates fill geometry and calls `fillTo()` once instead of zero times. The wrapper can change its result on the next draw. Two flags recorded at initialization added 31 minified bytes and 12 gzip-9 bytes. They also missed a real fill callback that an `init` hook installed later. Keep the comparisons unless the paint contract changes.

### Other decisions

- **Treat `axis.incrs` as a separate feature.** Explicit increments still select ordinary ranging. Unlike `splits`, they constrain the grid that `rangeY()` uses to choose bounds. Removing the eligibility check alone ignores the supplied increments.
- **Keep numeric axis size hints.** A number gives layout an exact width in advance. A callback can depend on labels that layout selects later. The provisional width remains 50 CSS pixels for each such vertical axis.
- **Do not infer a threshold from `auto`.** A fully fixed range array or `scan: false` still defaults to `1`.
- **Keep stable series and facet references.** See the [cache decision](#cache-decision).
- **Performance:** The [50-gap build cost](#resolve-gaps-before-fillto) remains unexplained. The [stroke reset](#per-series-work-and-cache-hits) cost less than 1 µs for 500 entries in the Chrome stress cases. Neither result justifies a new execution path.

## Cache decision

The series and facet caches retain object keys where the inputs stay stable for the life of the plot. The audit found no simple replacement that reduces the number of object references without extra bookkeeping or bundle growth.

- The display cache already uses a series index. Multiple descriptors can share a series and a scale. A scale name alone cannot distinguish them.
- Legend indices shift on insertion and deletion. Series references keep each row, label and event target with the correct series.
- `setData()` with the same outer array retains cached display values. A new outer array invalidates them. A new `dash` array also forces the canvas to use the new pattern.

## Verification

The baseline was `eee269fe`. Rolldown 1.5.1 from `package-lock.json` reproduced its minified bundle byte for byte. The measurements use `dist/uPlot.iife.min.js` and Node `gzipSync` at level 9.

| Stage | Minified bytes | gzip-9 bytes |
| --- | ---: | ---: |
| Baseline | 77,784 | 33,934 |
| First fix | 77,923 | 34,051 |
| Flat snapshot | 78,103 | 34,118 |
| Read-only gaps | 77,960 | 34,057 |
| Isolated points | 77,919 | 34,019 |
| Custom splits | 77,789 | 33,992 |
| Dense envelope | 77,880 | 34,022 |
| X/Y optimizations | 77,940 | 34,057 |
| Gaps before `fillTo` | 77,803 | 33,974 |
| Scale scheduling, thresholds and ownership | 77,691 | 33,927 |
| Select ticks before size callbacks (`4023ed1f`) | 77,646 | 33,910 |
| Point colors and reusable geometry (`bf24281c`) | 77,984 | 33,969 |
| Eligibility, fill check and shared frozen gap input (`683bbb48`) | 77,944 | 33,955 |
| Lightweight scale results | 77,886 | 33,932 |
| Change from `683bbb48` | −58 | −23 |
| **Change from `eee269fe`** | **+102** | **−2** |

With lightweight scale results, all 826 focused tests passed. `npm test -- --workers=1 --no-coverage --reporter spec` reported 4,992 passes, 0 failures, 18 skips and 12 existing DST TODOs. All 294 snapshot tests across 32 demos passed without changes to the recordings. TypeScript 5.9.3 passed all four strict consumer tests.

The new scale test covers callback receivers, the previous bounds, the new parent bounds and the lifetime of `_scanAbs`. The measurements that follow compare specific stages. They do not all use the same baseline.

## Runtime cost of the first fix

The first fix copied each interval for custom `series.gaps` callbacks. The built-in callback skipped the copy. The tests found no consistent slowdown for default redraws.

### Firefox measurements

Two headless Firefox 162.0.1 sessions compared the minified bundles from `eee269fe` and the first fix. The second session reversed the load order. After warmup, the benchmark alternated the execution order for 30 paired batches in total. The table compares median times per operation. The last column counts pairs in which the revised bundle took longer.

The linear plots used 50,000 samples, a 1,200 × 400 canvas, DPR 1 and no axes, cursor or legend. Each gap was one `null` sample at a regular interval. The path benchmark called the builder directly. The redraw benchmark ran `u.redraw(true)` inside `u.batch()` and read one canvas pixel. It includes canvas work but excludes screen presentation.

| Operation | Baseline (ms) | Revised (ms) | Change | Slower pairs |
| --- | ---: | ---: | ---: | ---: |
| Redraw, default, no gaps | 0.991 | 0.984 | −1% | 15/30 |
| Redraw, default, 5,000 gaps | 3.623 | 3.580 | −1% | 18/30 |
| Build, return all 500 gaps unchanged | 0.564 | 0.623 | +10% | 30/30 |
| Build, return all 5,000 gaps unchanged | 0.865 | 2.152 | +149% | 30/30 |
| Redraw, return all 5,000 gaps unchanged | 11.245 | 4.180 | −63% | 0/30 |
| Build, extend the last of 5,000 gaps by one pixel | 0.883 | 1.281 | +45% | 30/30 |
| Redraw, extend the last of 5,000 gaps by one pixel | 10.685 | 11.050 | +3% | 21/30 |
| Redraw, return `[]` for 5,000 gaps | 1.537 | 2.059 | +34% | 29/30 |
| `redraw(false)`, explicit `uPlot.paths.points()`, 1,500 points | 2.361 | 1.720 | −27% | 3/30 |

The first fix allowed a custom callback to edit an interval in place. The builder copied the intervals and recorded possible stroke cuts before it knew the result. Even a callback that returned `[]` paid both costs. In a separate 24-pair run, that redraw took 25% longer. The canvas alpha checksum matched the baseline.

With the first fix, unchanged gaps split the linear stroke like the default. The extra runs cost more to build, but Firefox painted them faster without the clip. The revised alpha checksum matched the default, not the old callback output. With 1,000 gaps between 1,001 isolated samples, the old callback produced a blank canvas. The revised filled plot took 12.04 ms, close to the revised default of 11.99 ms.

Stepped and spline paths also paid for the copy. With 10,000 samples and 1,000 unchanged gaps, median build time rose by 10% and 6%, respectively.

Linear, log and asinh `setData()` updates with 100,000 samples showed no consistent slowdown. Neither did axis layout, resize or cached redraws with 100 series. Construction times varied too much to resolve small differences. Node runs with canvas mocks showed a possible small cost for default paths with 500 gaps. Firefox did not reproduce it.

### Allocation cost

Node 26.15.1 measured `v8.getHeapStatistics().total_allocated_bytes` with non-recording canvas mocks. These estimates cover JavaScript allocation, not retained memory or native canvas storage.

- With 5,000 gaps and one changed endpoint, allocation rose from about 0.53 MB to 1.19 MB per build. The default builder did not show this increase.
- The temporary `_horizTicks` function added an allocation per layout. The measured increase was about 0.1 KB per layout. The [layout follow-up](#numbers-reserve-space-callbacks-measure-labels) removed that function.

## Intermediate optimization: flat snapshot

Before the read-only contract, `refineGaps()` in `src/paths/utils.js` saved the original coordinates in one flat array. The callback received the detected intervals, not a deep copy. The snapshot belonged to one call.

`src/paths/linear.js` requested the comparison before a possible stroke split. Without that request, only isolated samples or a band required the comparison. An edge without isolated samples can still mask a strip on the opposite edge. A nonzero `alignGaps` disables both splitting and isolated samples.

### Measurements after optimization

The next table compares the optimization with the first fix, not with `eee269fe`. Firefox times use the median percentage change within 32 pairs across two sessions with opposite load orders. Node allocation estimates use 12 pairs. Negative numbers mean less time or allocation.

| Path build | Firefox time | Node allocation |
| --- | ---: | ---: |
| Linear, 5,000 gaps, unchanged | −11% | −29% |
| Linear, 5,000 gaps, edit the last endpoint | −21% | −26% |
| Linear, 5,000 gaps, return `[]` | −16% | −26% |
| Linear, 5,000 gaps, `alignGaps: 1`, unchanged | −23% | −40% |
| Stepped, 1,000 gaps, unchanged | −7% | −47% |
| Spline, 1,000 gaps, unchanged | −4% | −24% |

For one edited endpoint, allocation fell from 1.19 MB to 0.88 MB per build. The full redraw took 1% less time. The canvas alpha checksums matched the first fix for all redraw cases. The optimization added 180 minified bytes and 67 gzip bytes.

Short batches suggested a slowdown for default redraws with 5,000 gaps. Two longer runs did not reproduce it. Across 52 pairs, the median difference was +0.1% with 5,000 gaps and +1.6% without gaps.

**Cost at this stage:** The linear builder still recorded possible stroke cuts before the callback ran. In a separate 28-pair comparison with `eee269fe`, an edited endpoint cost 17% more time to build. A callback that returned `[]` cost 17% more time to redraw. Unchanged gaps took 66% less time to redraw because they no longer required the clip. If the only goal is to connect all samples, `spanGaps: true` already skips gap detection and the callback. Point callbacks then receive `null` instead of `[]`.

## Read-only gap contract

`initSeriesPaths()` now normalizes `series.gaps` with `fnOrSelf()`. Before this change, `gaps: [[1, 3]]` threw `series.gaps is not a function`. A literal array now replaces the detected gaps exactly like a callback that returns the array. The coordinates are fixed canvas pixels. A callback can calculate new coordinates after zoom or resize.

`refineGaps()` calls the configured refiner once, even for an empty input. `spanGaps: true` bypasses it. If the result is the input, no comparison is necessary. Otherwise, the builder compares lengths and endpoints where the result can affect the geometry. Equal replacements preserve stroke splits and isolated samples. No snapshot or `defaultGaps` identity check remains. The [dense envelope change](#dense-linear-paths) also removes the provisional cuts.

**Migration:** The list and its pairs are read-only, including in point callbacks. TypeScript enforces this contract. JavaScript does not freeze every pair on each draw. An in-place edit can now leave the stroke and clip inconsistent. A callback must return a new list and replace each changed pair. `uPlot.addGap()` still needs a mutable destination because it can edit the last pair.

[`demos/missing-data.js`](../../demos/missing-data.js) builds additional gaps in a separate list. It returns the input when there are no additions. Otherwise it sorts `nullGaps.concat(addlGaps)`, not the input. The demo test supplies a frozen list with a frozen pair.

### Measurements without the snapshot

Both bundles used the same callbacks. The endpoint replacement copied the outer list with `slice()` and replaced the last pair. The comparison used 28 paired Firefox batches and 14 paired Node allocation samples. Canvas alpha checksums matched the flat-snapshot version for all redraw cases.

| 5,000 linear gaps | Firefox build time | Firefox redraw time | Node allocation per build |
| --- | ---: | ---: | ---: |
| Return the input | −4% | −6% | −13% |
| Replace the last endpoint | −3% | −1% | −9% |
| Return `[]` | −2% | −13% | −8% |

The table shows the median percentage change within pairs. Small time differences varied between runs. With 25,000 gaps, both the unchanged and replacement cases took about 9% less time to build. The bundle shrank by 143 minified bytes and 61 gzip bytes relative to the flat snapshot.

## Dense linear paths

**Decision:** Restore the `1.6.32` rule for dense strokes. Each output column has one vertical envelope. For example, `[10, 20, null, 90, 100]` in one column draws a continuous stroke from 10 to 100. The interior `null` does not reset the extrema. Sparse paths still break at each run of `null` values.

**Why keep breaks between columns?** In [#1109](https://github.com/leeoniya/uPlot/issues/1109), a clip hid the middle of a steep connector but left thin tails on a thick stroke. Commit `2bc4a707` separated the runs, even within a column. The new builder keeps the break for a leading or trailing `null` or a column of `null` values. It starts the next run with `moveTo()`, so the canvas never draws the connector.

**What counts as a column?** The X scan still uses `u.posToVal(accX + dir, ...)` to skip projections. A column can include samples whose X coordinates round to different pixels. In one regression case, the stroke stays in column 0 and the callback receives `[0, 1]`. Gap coordinates and isolated sample indices still come from the original samples.

### How the builder decides

Before the callback changes, `series.gaps === defaultGaps` told the builder in advance that the intervals could not change. The first identity fix stored two indices per gap in `cuts` in case the callback preserved the intervals. A callback that returned `[]` paid for the entire array and discarded it.

The linear builder decides once at the first gap. `resolveGaps()` collects the intervals and isolated indices. It calls `refineGaps()` before the first possible stroke break. Equal intervals permit separate runs. A change to the intervals selects a continuous stroke with the requested clip. Bands, facets, nonzero `alignGaps` and `undefined` neighbors of a gap retain the clip path.

`scanBucket()` keeps the first, minimum, maximum and last valid values. Only the edges of the column determine whether to start or end a run. The builder stores fill corners only for runs that need them. It needs no cut array, shared buffer or extra full data scan.

`test/issue-demos.mjs` covers both original #1109 examples. `test/dense-linear.mjs` covers leading and trailing gaps with a 3 px stroke and fill. It also covers interior gaps, isolated indices, reversed X and vertical plots.

### Allocation per linear path build

The reference is the 77,789-byte custom splits build, not `eee269fe`. Node measured JavaScript allocations with V8 and canvas mocks. The table shows median bytes per build and the median percentage change within six pairs. Allocation fell in every pair. This probe does not measure retained memory or native canvas storage.

| Case | Saved patch | Dense envelope | Paired change |
| --- | ---: | ---: | ---: |
| 5,000 gaps, default | 816,521 B | 552,873 B | −32.4% |
| 5,000 gaps, replace the last endpoint | 889,495 B | 560,747 B | −37.2% |
| 5,000 gaps, return `[]` | 818,606 B | 526,712 B | −35.9% |
| 25,000 gaps, replace the last endpoint | 4,970,270 B | 3,527,668 B | −28.9% |

The envelope change adds 91 minified bytes and 30 gzip bytes to the saved patch.

### Firefox build time for dense paths

Two short headless sessions compared the same bundles with 50,000 samples on a 1,200 × 400 canvas. The second session reversed the load order. Each session measured eight pairs after warmup. The percentages show the median change within pairs. Negative numbers mean less time to build the path. These measurements exclude painting.

| Case | Session A | Session B | All pairs | Slower pairs |
| --- | ---: | ---: | ---: | ---: |
| No gaps | +18.9% | +1.4% | +6.9% | 9/16 |
| 50 gaps, default | +0.9% | +30.8% | +11.6% | 9/16 |
| 5,000 gaps, default | −61.2% | −67.1% | −62.9% | 0/16 |
| 5,000 gaps, replace the last endpoint | −9.6% | −14.4% | −11.4% | 4/16 |
| 5,000 gaps, return `[]` | −3.6% | −2.5% | −2.5% | 7/16 |

The default path with 5,000 gaps took less time in every pair. It also draws fewer segments because the new envelope spans interior gaps. The other two 5,000-gap cases already used a continuous stroke. The no-gap and 50-gap results varied too much to rule out a regression on this VM.

### Follow-up: no gaps and 50 gaps in Firefox and Chrome

This comparison uses the saved callback patch and the dense envelope bundle. Both cases use 50,000 samples on a 1,200 × 400 canvas. The 50-gap case has one `null` every 1,000 samples. The benchmark measures path construction without painting.

Each browser ran two sessions with 24 pairs per case after warmup. Only one browser ran at a time. Each session started at least 30 seconds after the previous browser closed. The benchmark alternated the execution order within each session. Session B reversed both the bundle load order and the case order.

The table shows median changes within pairs. A positive value means that the envelope took longer. The last column counts pairs in which the envelope took longer.

| Browser | Gaps | Session A | Session B | All pairs | Time per build, change | Slower pairs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Firefox 162.0.1 | 0 | +17.7% | +1.5% | +3.7% | +19.3 µs | 28/48 |
| Firefox 162.0.1 | 50 | +7.9% | −1.7% | +3.8% | +20.6 µs | 27/48 |
| Chrome Headless Shell 159.0.8154.112 | 0 | +1.1% | +2.9% | +1.8% | +3.6 µs | 26/48 |
| Chrome Headless Shell 159.0.8154.112 | 50 | −2.8% | −4.8% | −3.9% | −15.4 µs | 15/48 |

Firefox did not consistently reproduce the earlier +6.9% and +11.6% estimates. A small slowdown remains possible. Chrome showed little change without gaps and took less time with 50 gaps in both sessions.

As a separate calculation, each pair and the next pair in reverse order form one group. The median changes for 0 and 50 gaps were +3.2% and +1.4% in Firefox and −0.3% and −2.9% in Chrome. These groups use the same samples, not additional runs.

### Adaptive X probes and Y coordinate reuse

Before the callback order change, the rebuilt minified bundle matched this prototype byte for byte.

- **X:** For ascending aligned data, the builder probes near the expected end of each column. The probe distance is `floor(span / xDim) - 1` samples. For distances of at least eight, the builder tries this probe and then uses steps of eight. Each jump requires an X value below the existing column limit. The final walk still finds the exact boundary. Uneven spacing does not invalidate the result.
- **Y:** The builder projects the entry and exit values once and reuses their pixel coordinates for equal extrema. A flat column needs only the entry projection. The builder still compares rounded coordinates before it emits each segment. This assumes that a scale transform returns the same coordinate for the same input. Custom transforms can receive fewer calls and a different call order.

The regular fixture has 50,000 samples and 1,200 canvas pixels along X. The probe counted indexed X reads and calls to the Y projection. It compared the optimized builder with the first envelope implementation.

| Gaps | X reads | Y projections |
| ---: | ---: | ---: |
| 0 | 15,199 → 4,399 | 4,734 → 2,481 |
| 50 | 15,932 → 4,886 | 4,734 → 2,481 |

The two optimizations add 60 minified bytes and 35 gzip-9 bytes to the first envelope bundle. They need no new cache, array or public option. The existing extrema scan and gap policy stay intact.

**Timing:** Each browser ran two sessions of 20 rounds in opposite orders. A third session of 24 rounds compared only the optimized builder and the two references. Each round rotated the execution order. The browsers ran one at a time with at least 30 seconds between sessions. The table shows the median percentage change within pairs for path construction only. The last column counts rounds in which the optimized builder took less time than both references.

| Browser | Gaps | vs. saved callback patch | vs. first envelope | Faster than both |
| --- | ---: | ---: | ---: | ---: |
| Firefox 162 | 0 | −6.9% | −7.0% | 39/64 |
| Firefox 162 | 50 | −8.1% | −10.5% | 37/64 |
| Chrome Headless Shell 159 | 0 | −6.6% | −8.1% | 46/64 |
| Chrome Headless Shell 159 | 50 | −5.4% | −3.2% | 42/64 |

**Limits:** In the first Firefox session without gaps, the optimized builder took 13.9% longer than the first envelope implementation. The other two took 8.4% and 10.0% less time. A separate fixture used uneven X spacing, rapidly changing Y values and 50 gaps. Across 40 pairs, the median change against the first envelope was +1.3% in Firefox and −1.9% in Chrome. The results favor regular data with few interior extrema. They do not establish a general redraw improvement.

**Other trials:** Independent min/max comparisons and an early test for a leading `null` gave no consistent additional benefit. The early test also added one Y read per column without gaps.

**Verification:** The prototype passed 277 focused tests, including both #1109 examples. In 1,132 fixture cases and 900 randomized cases, it matched the first envelope for paths, gap lists, isolated indices and gap callback counts. A new `test/dense-linear.mjs` case places the probe exactly on the next column boundary. It covers uneven X spacing, both orders of the endpoint extrema and a flat column.

### Resolve gaps before `fillTo`

The comparison uses the previous bundle with adaptive X probes and Y coordinate reuse.

**Problem:** The previous linear builder called `gaps` first only when it needed the result to decide whether to split the stroke. Otherwise, `fillTo` ran first. Stepped and spline paths also called `fillTo` first. The data could change this order even with the same callbacks.

**Rule:** For a nonempty path build, the callbacks that apply to that series run in this order: `gaps → fillTo → points.show → points.filter`. The order does not specify when each X or Y projection runs. It also does not force the builder to scan for gaps before it draws the first segment.

- A refiner can add gaps to an empty list. A window with no valid samples builds no path and calls neither `gaps` nor `fillTo`.
- `spanGaps: true` still bypasses gap detection and `gaps`. A path that needs no fill still skips `fillTo`.
- On a cached redraw with reusable paths, only the two point callbacks run again from this sequence.

**Implementation:** `resolveGaps()` collects the intervals and isolated indices and calls the refiner once. It returns whether a linear stroke can split. Linear paths still ask at the first affected column or null sample. Stepped and spline paths record the first null index so the gap scan can skip the earlier samples. The stepped builder supplies its offsets before refinement. The scanner applies them as it records each pair, not in a second loop over the list.

`lineBuilder()` handles the empty gap list, the clip and the fill in one place. Each builder supplies its fill endpoints. Linear paths also supply the corners for earlier runs. This removes `splitGaps()`, `needsFill()`, the temporary `line.gaps` and `line.joined` fields, and three separate calls to `fillPath()`. The common code still needs the detected intervals and the read-only comparison. It adds no full data scan or public option.

| Variant | Minified | gzip-9 | Change vs. previous bundle |
| --- | ---: | ---: | ---: |
| Previous bundle | 77,940 B | 34,057 B | — |
| Resolve gaps separately in each builder | 77,924 B | 34,049 B | −16 / −8 B |
| Share fill construction and keep the separate stepped adjustment | 77,899 B | 34,046 B | −41 / −11 B |
| **Adopted:** Share fill construction and apply stepped offsets during detection | 77,803 B | 33,974 B | −137 / −83 B |

The last version removes 15 net source lines. Its complete bundle is 19 minified bytes and 40 gzip-9 bytes larger than `eee269fe`.

**Path construction time:** Two sessions per browser measured 14 pairs each. Two additional sessions measured 18 pairs each for the first three cases. The second session in each comparison reversed the bundle and case order. Only one browser ran at a time, with at least 30 seconds between sessions. The table shows median changes within pairs. Positive numbers mean more time. Counts show how often the candidate took longer. The times exclude painting.

| Case | Firefox 162 | Slower pairs | Chrome Headless Shell 159 | Slower pairs |
| --- | ---: | ---: | ---: | ---: |
| Dense linear, no gaps | −3.4% | 30/64 | −1.5% | 28/64 |
| Dense linear, 50 gaps | +3.7% | 37/64 | +3.7% | 44/64 |
| Dense linear, 5,000 gaps, fill | −2.4% | 30/64 | −0.4% | 31/64 |
| Sparse linear, no gaps, fill | +2.4% | 15/28 | −7.3% | 9/28 |
| Stepped, 1,000 gaps, fill | −1.8% | 14/28 | +1.5% | 15/28 |
| Spline, 1,000 gaps, fill | −5.2% | 8/28 | −0.1% | 14/28 |

**Remaining cost:** The 50-gap case took about 15 µs longer per build in Chrome and 21 µs longer in Firefox. All four Chrome sessions showed an increase (+6.6%, +3.2%, +3.6%, +3.7%). Firefox varied from −5.0% to +16.0%. The linear probe counted the same X reads, Y reads and Y projections as the previous bundle. These results do not isolate the cause. Local storage for fill corners did not consistently improve the filled case.

**Verification:** The rebuilt minified bundle matches the benchmarked version byte for byte. All 298 focused tests passed, including both #1109 cases. All three new order tests failed on the previous code and passed with the new order.

The order tests cover paths with and without gaps, stepped offsets, the intervals that point callbacks receive and cached redraws. A separate comparison covered 4,200 combinations of builders, modes, directions, alignment, gaps and band flags. All produced the same path commands, intervals and isolated indices as the previous bundle. The new code followed the specified order in all cases. The callbacks in this comparison did not share mutable state. Callbacks that depend on the old order can produce different output.

## Isolated points

A sample with no line segment can disappear without a marker. The default filter now keeps these samples for a literal `false`, a callback result of `false` and automatic thinning. A result of `true` draws all markers once. A callback that draws its own markers returns `undefined` to avoid duplicate markers. No new `null` result is necessary.

`initSeriesPaths()` supplies the same filter for aligned and faceted series. Aligned series retain automatic spacing. Faceted series default to `false`, so only isolated samples get markers by default. Linear, stepped and spline paths supply the indices. A nonzero `alignGaps` or a change to the gap intervals disables this selection. Samples connected across gaps are not isolated.

**Migration:** To suppress all markers, use `points: { show: false, filter: null }`. A custom `points.filter` still controls the selection. Neither override changes area or band fills.

The filter reuses `paths._isolated` without a new array or data scan. The change removes the `points._thinned` reset and the write in the automatic visibility callback. Plots that previously hid isolated markers now pay the cost to draw them. The bundle shrank by 41 minified bytes and 38 gzip bytes relative to the read-only gap version.

## Tick-aware ranges and custom splits

`_policyY` holds a supported numeric policy. `_axisY` records eligibility. `_rawY` holds the extrema only while tick-aware ranging is active. The `auto` option controls scheduling, not eligibility. A resize can reuse the extrema without a new scan.

| Request on an eligible scale | Bounds | Ticks |
| --- | --- | --- |
| Initial automatic range or `setRange('y', null, null)` | Tick-aware | Tick-aware |
| One explicit bound | Ordinary calculation for the other bound | Ordinary |
| Lock or pan of an automatic range | Exact, no range scan | Retain the increment at the same span and axis length |
| Initial explicit bounds or a change in span | Exact, no range scan | Ordinary |

Both data modes gave the same result with `auto: false`, `axis: 1`, `ramp: 0` and a 400px plot height. The initial ticks were `[0, 100]`. A Y zoom to `[23, 67]` kept those exact bounds and selected ticks from 25 to 65 in steps of 5. The zoom required no scan. The ticks matched a control without `scale.axis`, including after resize. A reset to two null bounds restored `[0, 100]`.

For eligible scales, `scale.axis` identifies the axis that determines the automatic bounds and increment. The designated splitter then receives the bounds, increment, spacing and `forceMin: true`. The default splitter, `uPlot.numSplits`, a wrapper and a fixed tick array all leave the range policy intact. A custom splitter can replace the ticks, even on a one-interval grid. `axis.exact` controls the automatic grid, not the length of the returned array.

`initAxis()` no longer checks `axis.splits` for eligibility. `axesCalc()` uses the retained increment only on the designated axis. At the original bounds, it passes `forceMin: true`. After a pan, it passes `forceMin: false` so the ticks do not move with the viewport. This removes `getIncrSpace()` and the one-interval bypass. All valid grids use the same call to `axis.splits`. Empty and unsupported ranges still produce no ticks.

**Precision:** On `[-0.1, 0.2]`, the span is `0.30000000000000004`. Addition gives `0.20000000000000004`, which exceeds the upper bound. With `forceMin: true` and an increment equal to the span, `uPlot.numSplits` returns the endpoints directly. The D3 comparison demo and the range tests no longer need their own one-interval branches.

**Migration:** To retain ordinary ranging with explicit splits, omit `scale.axis`. No demo needed this migration. The bar plugin sets category splits on a different axis. The heatmap plugin already wraps the splitter after `initAxis()`.

`test/range-y-chart-poc.mjs` compares default, direct, wrapped and fixed splits across resizes in both modes. `test/range-y-mode2.mjs` checks a custom horizontal splitter across explicit bounds and reset. `test/precision-fixed-dec.mjs` covers the rounding example. The bundle shrank by 130 minified bytes and 27 gzip bytes relative to the isolated point version.


## Review of the other changes in PR 1174

The review compared [PR 1174](https://github.com/leeoniya/uPlot/pull/1174) at `14539779` with `eee269fe`. The probes used `scripts/instrument.mjs`. The initial prototypes used in-memory source changes. The review did not measure runtime.

### Two new dependencies on callback order

**Asinh thresholds.** At `14539779`, `scanRange()` wrote the scanner's `minAbs` to the live scale. `setScales()` cleared each result immediately after that scale's `asinh()` call. A callback on another scale saw the result before that call but not after it.

The probe used two scales, `a` and `b`. The scanner for `a` populated the series caches with `uPlot.scan(..., true)` and returned `7` instead of the cached magnitude `2`. The threshold callback for `b` returned `u.scales.a.asinh(u, 'a')`.

| Scale order | `a` in all builds | `b` before the PR | `b` in the PR | `b` in the prototype |
| --- | ---: | ---: | ---: | ---: |
| `a`, `b` | 7 | 2 | 2 | 7 |
| `b`, `a` | 7 | 2 | 7 | 7 |

**Adopted:** Each scale has a [temporary result](#lightweight-scale-results) for `_scanAbs`. The default asinh helper reads it through `self._asinhScales` while the core resolves thresholds. A `finally` block removes that reference before the `setScale` hooks, even if a callback throws. No third callback argument is necessary. Outside this phase, the default helper uses the cached magnitude `2`, not the last applied threshold.

**Horizontal sizes.** At `14539779`, the first call to the built-in size callback published a provisional width and selected horizontal ticks. An earlier horizontal size callback saw the previous width, or zero on the first layout. A later one saw the provisional width. Both received `null` for `values`.

The probe used a 400px chart, no padding and a vertical size callback that returned 80px. The provisional width was 350px and the final width was 320px. A custom horizontal size callback returned `u.bbox.width > 300 ? 30 : 50`. The opposite horizontal axis used the built-in size callback. Before the PR, both axis orders gave a plot height of 193px. In the PR, the height was 173px with the custom callback first and 193px with the automatic callback first.

| Single-pass experiment | Result |
| --- | --- |
| Select ticks early for any horizontal size callback | Removed `_horizTicks`, but changed callback order in `test/axis-autosize.mjs`. In `test/range-y-horizontal.mjs`, two DPR cases went from 9 intervals over `[0, 180]` to 8 over `[0, 160]`. |
| Publish the width hint before horizontal size callbacks, but select ticks on demand | Both axis orders gave 193px. The tested ranges stayed intact. In `test/layout.mjs:751`, a vertical callback saw 480px instead of the previous 0px. With both scale fixes, the prototype passed 429 of 430 tests. |

**Decision: remove reentrant tick selection.** The width-only prototype still lets the built-in size callback start tick selection. To remove that call, layout needs to know whether to select horizontal ticks before it calls any horizontal size function. A numeric size supplies an exact height. A function can request label measurements, even through a wrapper.

The simplest single-pass rule treats every horizontal size function as label-dependent. Numeric and default horizontal heights still permit vertical measurement first. This rule removes `self._horizTicks` without a new public option. But `size: () => 50` can then select a different grid from `size: 50`. The difference matters most when vertical widths depend on labels. Neither experiment changed `axis.space` or `ramp`.

After the scale fixes, an isolated build with this rule saved 20 minified bytes and 14 gzip bytes. The experiment kept the `null` argument for horizontal size callbacks. It passed 258 of 277 focused tests. These are the first failed assertions, not necessarily all effects:

- 15 tests stopped at a callback-order assertion. These include 14 uses of `layoutCheck()` and one separate autosize test.
- Two tests saw 402px instead of 427px in the horizontal `space()` callback. Both had already verified the same final 427px plot width.
- Two tests at different pixel ratios saw 8 intervals over `[0, 160]` instead of 9 over `[0, 180]`.

#### Numbers reserve space, callbacks measure labels

**Adopted.** Both orientations use the same `size(self, values, axisIdx)` contract. `values` contains the formatted labels, or `[]` for no ticks. A hidden or inactive axis does not affect the order.

- **Only fixed horizontal heights:** Layout reserves those heights, selects vertical ticks and measures vertical widths. Then it selects horizontal ticks at the remaining width. The default horizontal height is still 50 CSS pixels.
- **Any horizontal size callback:** Layout selects all horizontal ticks before the first size callback. It uses the specified numeric vertical widths and reserves 50 CSS pixels for each dynamic vertical width. It measures horizontal heights before it selects vertical ticks. The final width does not trigger another selection.

`axisSize()` only measures labels. It no longer calls back into layout. Both orders of the 400px example gave a height of 193px. A separate probe covered 48 layouts across both axis orders, two pixel ratios, fixed heights, direct calls, wrappers and resizes. The original code made 24 formatter calls inside size wrappers. The prototype made none. Each active axis still formatted its ticks once per layout.

The prototype stores the early-selection flag at axis initialization. It saved 45 minified bytes and 17 gzip bytes relative to the local scale fixes. It passed 253 of 277 unmodified tests. A separate diagnostic run recorded assertion failures without stopping the tests. It compared 1,704 completed layouts across the same seven files. Only five tests changed the recorded plot output:

| Case | Input to horizontal tick selection | Result |
| --- | --- | --- |
| Ordinary ticks in `test/layout.mjs` | 500px → 480px | 11 ticks → 6 on `[0, 100]`. The 10-unit step gives 48px instead of the required 50px. The next step is 20. |
| `test/range-y-horizontal.mjs`, 28px category axis | 844px → 822px | 9 intervals on `[0, 180]` → 8 on `[0, 160]` at both pixel ratios. |
| Same tests with a 244px category axis | 628px → 822px | 6 intervals on `[0, 120]` → 8 on `[0, 160]`. The actual category width no longer affects tick selection. |
| Two `test/layout.mjs` cases with `values === null` | Labels instead of `null` | The test helper returned its sentinel height of 999px. Only these two tests changed the final plot rectangle. |

The first three rows also changed with the `null` argument intact. The earlier tick selection caused those changes. The last row shows a separate compatibility cost of passing labels. Of the 24 failing tests, 19 kept the same plot rectangle, padding, axis sizes and positions, ranges, ticks, labels and rotation.

**Migration probe:** The intended horizontal heights were constant in all five tests. One callback computed 44px from a 16px font plus 28px. With numeric heights in those cases, all 361 layouts in the two affected files matched the original plot output. This comparison covered the recorded output, not the original callback assertions.

**Implementation:** `initAxis()` records whether the configured size is a horizontal callback before normalization. `updateLayout()` checks only active axes. A wrapper can call `axisSize()` without a special declaration. No callback identity check, temporary closure or public opt-out is necessary.

The 24 initial failures came from test fixtures, not demo recordings. The fixed-height tests now use numbers and retain their original ranges and geometry. Callback tests cover both axis orders, resizes, hidden and inactive axes, empty selections and `null` entries. All 288 focused tests passed, including the instrumented canvas tests. All 294 snapshot tests across 32 demos passed without changes to the recordings.

#### Bar chart compatibility

[The bar chart plugin](../../demos/lib/barChartPlugin.js#L286-L324) works without changes under the new contract. It uses `uPlot.axisSize` on the bottom axis. For vertical bars, this is the category X axis. The plugin selects and formats categories and supplies the rotation angle. Core uses the selected labels and angle to calculate the height. After vertical measurement, core adjusts left and right padding for label overhang without another tick selection.

For horizontal bars, the bottom axis is numeric Y. Both implementations select its ticks before they measure the left category axis. The plugin does not support rotation in this orientation.

All 300 tests passed on both implementations. The comparison covered `test/plugins/bar-chart-plugin.mjs`, the bar cases in `test/plugins/demo-migrations.mjs` and issue #1079. All 798 recorded layouts matched, including 114 with rotated labels. The comparison used instrumented canvas measurements, not browser screenshots. It covered plot geometry, padding, axis sizes and positions, ranges, ticks, labels, rotation and cached widths.

The [rotation test](../../test/plugins/bar-chart-plugin.mjs#L3046-L3073) used a 480 × 400 chart with a 12px inset. At −45°, both versions reserved 109px for X and 51px on the right. At +45°, both reserved 109px for X and 13px on the left. The left Y axis absorbs most of the overhang.

Only callers that override the bottom `size` callback need to review the new argument and selection order. A fixed height can use a number. A wrapper can add space to `uPlot.axisSize(self, values, axisIdx)` without a new option.

### Existing problems in the same code paths

**Ownership of scanner results.** Ordinary ranges consume the two extrema immediately. At `14539779`, tick-aware ranges kept the scanner's array in `sc._rawY` until a later layout. The scanner contract did not prohibit reuse of that array.

Two scales returned `[2, 7]` and `[120, 170]` through the same array. Both displayed `[100, 180]` instead of `[0, 8]` and `[100, 180]`. After a change to the array and a resize, both displayed `[750, 950]` without another scan. This occurred before and after the PR.

**[Superseded by the callback ownership decision](callback-ownership-audit.md):** The original fix copied both extrema into `sc._rawY` on each tick-aware scan. The current contract excludes the shared, mutable tuple in this example.

**Automatic updates and scans.** `setScales()` calls `auto()` to schedule an implicit update. At `14539779`, the default Y scanner `scanAuto()` asked again after the X window changed. A callback that reads `u.series[0].idxs[0] === 0` returned `true` for `[0, 4]` and `false` for `[1, 3]` in one zoom. The range callback received `[null, null]` instead of `[20, 40]`. This does not require a stateful callback. Two policy calls do not mean two data scans.

The [#648 demo](../../demos/issues/issue-648-auto-reset-vs-zoom.html) uses `auto: (u, viaAutoScaleX) => viaAutoScaleX`. With this policy, an X zoom correctly kept the Y bounds in both builds. A subsequent explicit `setRange('y', null, null)` cleared Y in both modes. With `scan: true`, the same request gave `[18, 42]` in mode 1 and `[6, 54]` in mode 2.

The literal `auto: false` also affected two other decisions. With `scan: true` and data `[2, 7, 8]`, the literal and `auto: () => false` gave different results:

| Options | Literal `false` | Callback that returns `false` |
| --- | --- | --- |
| Linear Y with `axis: 1` | Ordinary bounds `[1.4, 8.6]` | Tick-aware bounds `[0, 10]` |
| Asinh Y | Fixed threshold `1` | Adaptive threshold `2` |

**Adopted:** `auto` schedules implicit updates only. `scan` supplies extrema for requested calculations. `scale.axis` selects the grid and `asinh` selects the threshold. This removes `scanAuto()`, the aligned-X scanner exception and the two literal `auto: false` exceptions. A fully specified static range still defaults to `scan: false` and a threshold of `1`. Two explicit bounds still bypass the range scan.

The first prototype passed 564 of 568 focused tests. The four failures identified these compatibility costs:

- `test/scale-scan.mjs`: `auto: false` alone no longer prevents the initial data scan. For no scan, specify `scan: false`.
- `test/asinh-scan.mjs`: in both modes, `auto: false` with a scan cutoff selected `3` instead of `1`. For a fixed threshold, specify `asinh: 1`.
- `test/ready.mjs`: the initial calculation no longer calls `auto()` through the default scanner. The old test expected that call before `ready`.

For ordinary bounds instead of tick-aware bounds, omit `scale.axis`. Two additional cases in `test/range-y-chart-poc.mjs` now verify grid selection independently of the scheduling policy.

`demos/stream-data.html` and `demos/schottky-spectrum/schottky-waterfall.js` use static arrays for fixed ranges. The waterfall X range depends on `maxHistory`, so its callback uses `scan: false`.

**Point paints and geometry.** Both builds called the inherited stroke callback twice. Both also rebuilt point paths for a wrapper on `redraw(false)`. The [point review](#point-paint-and-geometry-review) tests these two behaviors separately.

### Prototype size and verification

Rolldown 1.5.1 reproduced the PR bundle byte for byte. Each row shows the difference from 77,803 minified bytes and 33,974 gzip-9 bytes. The combined rows use separate builds.

| Prototype | Minified bytes | Gzip-9 bytes |
| --- | ---: | ---: |
| Share scan results throughout the threshold phase | +35 | +20 |
| Copy two extrema for tick-aware layout | +10 | +10 |
| Both scale fixes | +45 | +24 |
| Select ticks early for every horizontal size callback | −20 | −11 |
| Publish the width hint but select ticks on demand | +78 | +33 |
| Separate `auto` from scans, grid selection and thresholds | −142 | −64 |
| Both scale fixes plus the `auto` proposal | −97 | −45 |

The two scale fixes together passed 430 tests across `callback-identity`, `asinh-scan`, `asinh`, `axis-autosize`, `range-y-chart-poc`, `range-y-mode2`, `range-y-horizontal` and `layout`. Separate probes covered both scale orders, both axis orders, reuse of a scanner result, resize and explicit Y resets. These were focused tests, not a full suite or a browser benchmark.

**Scale changes only:** The code groups the static range defaults and releases the temporary results in `finally`. Relative to `14539779`, the bundle shrank by 112 minified bytes and 47 gzip bytes. All 663 focused tests passed, including the scan-cost tests. The full core and plugin suite and both strict TypeScript consumer tests passed.

**Scale and layout changes:** The rebuilt bundle matches the early-selection prototype in size. It saves another 45 minified bytes and 17 gzip bytes. The total savings relative to `14539779` are 157 minified bytes and 64 gzip bytes. The full suite and all four strict TypeScript consumer tests passed.

## Point paint and geometry review

**Status: implemented.** The renderer resolves point colors after selection. The native point builder owns its geometry cache. The prototypes used `4023ed1f` from PR 1174 and the instrumented canvas. The bundle baseline was 77,646 minified bytes and 33,910 gzip-9 bytes. See the [combined results](#point-rendering-results).

### Rejected alternative: limit stroke reuse to point paint resolution

At `4023ed1f`, `initSeriesPaths()` copied `s.stroke` to the default `points.stroke`. `drawSeries()` called both, even with `points.show: false`. Cursor markers also use the resolved point colors.

With the legend and cursor off, the probe returned red and blue on alternate calls. The first draw and two calls to `redraw(false)` produced three red lines with blue markers. Both prototypes called the series callback once per draw instead. The line and markers changed together: red, blue, red.

| Default `points.stroke(u, i)` | Minified bytes | Gzip-9 bytes | Result |
| --- | ---: | ---: | --- |
| Use `s._stroke` after the first draw | +86 | +20 | A direct call can return the previous color. The result can depend on series order. |
| Use `s._stroke` only while the core resolves point colors for series `i` | +120 | +30 | Direct calls outside that step still evaluate `s.stroke(u, i)`. Both series orders agree. |

**Why the extra scope matters:** Series A changed from red to blue. Series B used `u.series[a].points.stroke(u, a)` as its own point stroke. With the first prototype, B saw blue after A and red before A. The scoped prototype and the original code gave B blue in both orders. The probe used a stable color for each draw, not an alternating callback.

The scoped prototype used `self._paintIdx` to identify the current series. The [adopted resolver](#share-the-series-stroke-without-_paintidx) avoids that temporary state and resolves each visible series stroke once per draw.

- A two-argument wrapper around the default inherits the resolved series stroke.
- An explicit `points.stroke` runs separately, even if both options use the same function.
- A `null` or `undefined` point stroke still falls back to the series fill, not the series stroke.
- The legend can request a color before the first draw. The probe preserved the initial legend color for visible and hidden series at line widths 0 and 2. Legend calls do not count as canvas draws.
- The custom cursor in [`line-paths.js`](../../demos/line-paths.js#L150) can still call the normalized point stroke directly.

**Verification:** The scoped prototype passed 989 focused tests, including the stack cost tests. A separate probe covered 180 draws across both data modes, marker visibility, explicit and inherited strokes, wrappers and nullish results. These checks measured calls and output, not browser time.

Of 294 demo tests, 291 passed. Only `gradients` snapshots `0-0`, `0-1` and `0-2` differed. Each lost one duplicate `strokeStyle` assignment because the markers reused the same gradient object. After removal of that assignment from each expected log in memory, the complete records matched. No recordings changed on disk.

### When to resolve point colors

At `4023ed1f`, the renderer resolved point colors before it built the series path. It did not yet know which points to draw. Even with the legend and cursor off, disabled and density-hidden markers each cost a second call to the inherited series stroke. Explicit point stroke and fill callbacks each ran once per draw instead.

**Adopted:** [`drawSeriesPart()`](../../src/uPlot.js#L1991-L2009) calls `points.show` and `points.filter` first. A point builder call or a cursor marker requires one set of point colors per draw. The default filter can select isolated samples even with `show: false`. A shared cursor marker can represent any visible series. Custom cursor callbacks can wrap the defaults, so the renderer cannot infer independence from callback identity.

| Case | Explicit point stroke and fill calls per draw, each |
| --- | ---: |
| No canvas markers and no cursor marker element | 0 |
| Visible, isolated or filtered canvas markers | 1 |
| Cursor marker element, even without canvas markers | 1 |

The [default cursor colors](../../src/opts.js#L370-L378) read the results without another call on each move. The legend resolves its own colors separately. The table excludes direct calls from user code.

**Why not wait for the first hover?** A point fill returned blue at cursor index 0 and red elsewhere. With a cache that starts on first hover, a first visit to index 0 made both indices blue. A first visit to index 2 made both red. Resolution at draw time gave red in both orders. With `cache.paths: false`, the series path can also disappear before the first hover.

#### Where the point builder runs

[`uPlot.paths.points(opts)`](../../dist/uPlot.d.ts#L1122-L1123) is a factory. It returns a builder and draws nothing. The [documented example](../paths-disp.md#L201-L230) creates the builder once and calls it from a `series.points.paths` wrapper. The [scatter plugin](../../demos/lib/scatterPlugin.js#L93-L100) does the same. These calls need point colors before the builder runs.

[`points.show`](../README.md#L147) also permits custom drawing on `u.ctx` with an `undefined` return. It does not promise resolved point colors at that stage. One probe created a `batch: false` builder once, then called the returned function from `points.show`. The original code supplied colors only because it resolved them early. The prototype did not. The [point builder contract](../paths-disp.md#L164-L166) also specifies `series.points.paths`, not `series.paths`.

**Adopted:** `series.points.paths` and its wrappers receive resolved point colors. An earlier call to the native builder has no such guarantee. Custom drawing in `points.show` can use explicit canvas styles. The private `points._stroke` and `points._fill` fields are not inputs to selection.

#### Share the series stroke without `_paintIdx`

The renderer clears the cached stroke and point colors for each Y series before `drawClear`. A visible series resolves its stroke on the first request. The line and the default point stroke reuse that result. A separate `points.stroke` callback still runs independently. A nullish point stroke still uses the series fill.

A reset in `drawSeries()` came too late for `drawClear`. A reset alone also let an earlier series request a later series' color twice. With a shared resolver, an alternating callback ran once in either series order. The reader, line and markers all had the same color.

**Contract choice:** Between draws, the default `points.stroke(u, i)` for a drawn series returns its last resolved stroke. A direct call to `series.stroke(u, i)` still evaluates the current input. Hidden series do not reuse the cached stroke. The scoped alternative preserves fresh direct calls but needs temporary state. Removing the callable default broke the wrapper test and cursor movement in all eight `line-paths` examples. The initial snapshots alone missed that error.

| Prototype relative to `4023ed1f` | Minified bytes | Gzip-9 bytes |
| --- | ---: | ---: |
| Change the point color schedule only | +13 | +5 |
| Schedule plus shared stroke and reset before `drawClear` | +223 | +54 |
| Also let an immediate builder request colors before point selection | +314 | +96 |

**Verification:** The shared resolver without the early builder workaround passed 1,281 tests, with one skip and three `gradients` snapshot differences. Each expected log had one extra duplicate `strokeStyle` assignment. The full records matched after removal of that assignment in memory. The separate probe covered 216 marker draws in both data modes. The reset adds one pass over the series, not the samples. These checks did not measure browser time.

### Point geometry and wrapper calls

At `4023ed1f`, `drawSeriesPart()` reused unfiltered paths from the shared plain builder while size, width and shape matched. A forwarding wrapper cost another build but produced the same geometry. The core cannot infer what the wrapper will do on the next draw.

Each probe drew three samples, then called `redraw(false)` twice. The table shows the effects across all three draws.

| Alternative | Minified bytes | Gzip-9 bytes | Result |
| --- | ---: | ---: | --- |
| Reuse the returned path inside the native builder | +37 | −7 | The wrapper ran three times. One new rectangle per call left 1, 2, then 3 rectangles instead of one per draw. |
| Skip the outer callback when the previous result has matching geometry metadata | 0 | −10 | The wrapper ran once. A request for 3, 2, then 1 markers drew 3 each time. A replacement path on the second draw never appeared. |
| Mark the native builder with a private `_cache` flag | −3 | −18 | The forwarding wrapper still rebuilt paths. The flag replaced the comparison but did not improve reuse. |

The first alternative passed all 182 focused tests despite the extra rectangles. The second failed 11 of 182 tests. All 11 failures were wrapper call counts in [`test/band-drawing.mjs`](../../test/band-drawing.mjs#L352). The subset and replacement probes also showed incorrect geometry. The `each` probe still made nine calls in all three alternatives.

**Decision:** The [read-only contract](#read-only-native-paths) lets wrappers reuse native geometry without a `cacheable` option. A returned path cannot tell the renderer whether it can skip the next callback. The renderer always calls the wrapper for a selected draw.

### Read-only native paths

A `Path2D` stores geometry, not a reference to a canvas. Another context can paint the same path. The coordinates still depend on the data, scales, plot rectangle and pixel ratio. Point builders with `disp` or `batch: false` paint directly on `u.ctx` and return `null`.

**Adopted:** Callers must treat native builder results and their paths as read-only. A builder can return the same geometry on a later call. A wrapper can copy a path with `new Path2D(path)` before it adds geometry. A shallow copy of the result alone still shares its paths. The [plain point builder](../../src/paths/points.js#L163-L168) also shares one path between fill and stroke for outlined points.

I found no demo or documentation that relies on edits to native point paths. The [scatter plugin](../../demos/lib/scatterPlugin.js#L83-L100) forwards the result unchanged. It still needs its `each` callback on every draw.

**A copy exposed a second problem.** A wrapper copied the native fill, added one rectangle and returned `{ ...paths, fill, stroke: fill }`. The spread also copied the cache metadata. The first prototype read the previous wrapper result as its native input. The three draws produced 1, 2 and 3 rectangles despite the copy.

**Implementation:** For each selected point draw, the core calls `points.paths` and paints its result directly. Only the native builder stores [reusable geometry](#follow-up-retain-only-reusable-point-geometry) in `points._paths`. A wrapper can return a different path without changing the cache. This removes the function comparison and the shared factory singleton. It needs no second cache slot.

The builder reuses plain, unfiltered geometry for the same index bounds, size, width and shape. Existing invalidation covers data, scales, layout and pixel ratio. A forwarding wrapper ran three times and reused the geometry twice. The copy probe drew one rectangle each time. The subset, replacement and `each` probes also gave the expected results.

**Verification:** Relative to `4023ed1f`, the geometry prototype alone added 47 minified bytes and saved 2 gzip-9 bytes. The focused suite passed 1,024 tests, with two skips and no failures. All 294 demo tests matched the recordings. These results exclude the separate stroke proposal and do not measure browser time.

### Point rendering results

The combined implementation keeps the [cache lookup](../../src/paths/points.js#L172-L192) outside the function that creates the `orient()` callback. This avoids a closure allocation on a cache hit. The reset before `drawClear` skips writes for series without a resolved stroke. The reset still visits each series, not each sample.

| Build | Minified bytes | Gzip-9 bytes |
| --- | ---: | ---: |
| PR `4023ed1f` | 77,646 | 33,910 |
| First combined implementation | 77,921 | 33,953 |
| Combined implementation before the cache follow-up | 77,965 | 33,980 |
| Reusable geometry only | 77,984 | 33,969 |
| Change from PR | +338 | +59 |

A Node 26.15.1 probe used a mock canvas and 500 series with eight cached markers each. It measured V8 allocation over batches of 100 calls to `redraw(false)`. The first combined implementation allocated 82 KB per redraw. The PR and the combined version before the cache follow-up both allocated about 66 KB. This comparison excludes native canvas memory.

**Verification at `bf24281c`:** The core and plugin suites passed 4,987 tests, with 18 skips, 12 existing DST TODOs and no failures. All four strict TypeScript consumer tests passed. All 294 demo tests passed. The earlier color change removed one redundant `strokeStyle` assignment from each of three `gradients` recordings. The cache follow-up changed no recordings.

#### Browser measurements

These measurements compare `4023ed1f` with the 77,965-byte build. The [cache follow-up](#follow-up-retain-only-reusable-point-geometry) has separate Firefox results.

Firefox 162.0.1 and Chrome Headless Shell 159.0.8154.112 ran separately on the same VM. Each session used both minified bundles and alternated their order in each pair. Sessions had at least 30 seconds between them. The canvas measured 1,200 × 400 pixels at DPR 1, without axes or a legend.

The rendering cases used 10,000 input samples. The point-only chart used circles with a diameter of 3 pixels and no outline. Each timed redraw included `getImageData(0, 0, 1, 1)` to force painting. Full canvas RGBA hashes matched outside the timed region. Each case had six warmup pairs and 12 measured pairs in each of two sessions. The second session reversed the case and bundle order.

Each percentage is the median of the paired time changes from `4023ed1f`, not a ratio of two independent medians. Negative values mean less time. The counts show how often the new bundle took longer.

| Canvas case | Firefox | Slower pairs | Chrome | Slower pairs |
| --- | ---: | ---: | ---: | ---: |
| Rebuild 10,000 points | −7.6% | 10/24 | +4.6% | 14/24 |
| Cached `redraw(false)` | −3.9% | 9/24 | +0.2% | 13/24 |
| Cached redraw through a forwarding wrapper | −14.5% | 7/24 | −18.4% | 1/24 |
| Redraw with `each` | −2.9% | 11/24 | +3.7% | 14/24 |
| Immediate paint with `batch: false` | −2.5% | 8/24 | −0.8% | 10/24 |
| Filter selects 5,000 points | 0.0% | 12/24 | +2.5% | 13/24 |
| Dense line, automatic marker suppression | +6.4% | 13/24 | −3.4% | 11/24 |
| Line with 5,000 isolated points | −4.5% | 11/24 | +0.7% | 12/24 |

The wrapper still ran on each redraw, but it reused the native geometry. Both sessions in both browsers showed this gain. The rebuild results changed sign between sessions in both browsers. Chrome measured +6.9% and −0.3%. Firefox measured −12.5% and +1.2%. The VM noise prevents a conclusion about small changes in either direction.

#### Per-series work and cache hits

The stress cases used 18 pairs per browser. Chrome also ran a second set of 18 pairs for the cached point and marker scheduling cases. The candidate for that set matched the 77,965-byte bundle byte for byte. The chart used eight samples per series unless the table specifies another count.

| Case | Firefox | Chrome |
| --- | ---: | ---: |
| Build 10,000 points without canvas paint | −4.3% | −4.8% |
| Cached points, 100 series × 100 samples, with readback | +4.0% | −0.7% |
| Cached points, 500 series, with readback | −7.0% | +2.2% |
| Cached lines, 100 series × 256 samples, with readback | +5.6% | +4.2% |
| 500 visible series, no paths or markers | −8.2% | −15.9% |
| 500 visible series, cursor markers only | −5.4% | −9.0% |
| 499 hidden series, one visible series without a path | +0.3% | +13.4% |
| 500 series, empty `drawOrder` | +8.4% | +137.7% |

**Cost of the reset:** Chrome took 6.75 → 7.63 µs with 499 hidden series, and 0.64 → 1.52 µs with an empty `drawOrder`. The reset still visits 500 entries in both cases. It added less than 1 µs to each median. With all 500 series visible, the inherited stroke callback ran 500 times instead of 1,000. The saved calls outweighed the reset in both Chrome scheduling cases.

**Why readback matters:** An earlier Chrome run without readback suggested a 17.4% regression for 500 cached point series. With the 77,965-byte build, the two runs without readback disagreed (+13.1% and −22.7%). With readback, the same runs gave −0.4% and +3.5%. The measurements do not establish a repeatable slowdown in completed point draws.

Cursor movement with 100 series invoked no series stroke callbacks in either build. Chrome took longer in 10 of 18 pairs (+11.1% median). Firefox took longer in four of 18 pairs (−31.7%). The cursor update code did not change. These results do not establish a common effect across browsers.

### Follow-up: retain only reusable point geometry

This section describes `bf24281c`. The later [filtered point cache](callback-ownership-audit.md#k4-filtered-point-paths) supersedes the filter bypass below.

The minified bundle at `bf24281c` matched the measured prototype byte for byte. The comparison starts with the combined implementation (77,965 minified bytes and 33,980 gzip-9 bytes), not `4023ed1f`.

Previously, the native builder stored every single-path result in `points._paths`. A filtered build or a build with `each` set `_lo: null` to prevent reuse. This kept the path and its clip alive even though the next draw needed new geometry.

The [cache wrapper](../../src/paths/points.js#L172-L192) now controls both lookup and storage. The builder returns only `stroke`, `fill`, `clip` and `flags` for a single path. The wrapper stores the five keys on `points` after a successful build. Cache invalidation still clears only `_paths`. Without a path, the keys have no effect.

- `batch: false` and `disp` still paint directly and return `null`.
- An `each` callback bypasses the wrapper. A filter array, even an empty one, bypasses both lookup and storage.
- Only unfiltered, single-path builds without `each` enter the cache. The wrapper checks both index bounds, size, outline width and shape.

**Retention tradeoff:** A filtered draw leaves any earlier reusable path intact. A sequence of 10,000 → 1 → 10,000 markers needed two builds instead of three. The middle draw retained the 10,000-marker path, not the one-marker result. Clearing the previous entry on each filtered draw released it but required three builds. The usual data, scale, layout, pixel ratio and explicit cache resets still apply.

For a chart that only drew filtered or isolated points, the probe found no retained point path instead of a path with 5,000 markers. For `each`, the same change removed a retained 10,000-marker path. All 30,000 calls to `each` still ran across three draws. These counts describe cache references, not native memory in bytes.

| Storage policy | Minified change | Gzip-9 change |
| --- | ---: | ---: |
| Bypass filtered draws but keep keys on all results | +3 B | −2 B |
| Add keys only to reusable results after construction | +19 B | −4 B |
| Keep keys on `points` and preserve the previous reusable path | +19 B | −11 B |
| Keep keys on `points` and evict the previous path on a filtered draw | +27 B | −5 B |

In two Node 26.15.1 runs with a mock canvas, the new version saved about 40 bytes per unfiltered rebuild. Cache hits allocated less than one byte per call on average in both versions. The five keys stay on the point options after the first cacheable build.

**Test impact:** Four existing tests assumed the cache held the last painted geometry. `test/cache.mjs` and `test/callback-identity.mjs` read a previous unfiltered path. Two rotated mode-2 cases in `test/cursor-points.mjs` read an empty cache because their filter selected every index. The tests now inspect the canvas fills separately from cache reuse. A new test changes the filter from all indices to none and verifies that neither draw populates the cache. At `bf24281c`, all 95 tests in these three files passed.

**Firefox check:** Two short sessions used the previous rendering setup, with reversed order and a 31-second break. The table shows the median paired change for 10,000 input points. The alternating case timed a 5,000-point filtered draw and the next full draw together. Canvas hashes matched for both states.

| Case | Paired time change | Slower pairs |
| --- | ---: | ---: |
| Cached full draw | +2.3% | 14/24 |
| Filter selects 5,000 points | +4.9% | 13/24 |
| `each` | −3.9% | 11/24 |
| Alternate filtered and full draws | −13.0% | 5/24 |

Only the alternating case showed a clear gain in both sessions (−15.3% and −10.9%). The other differences were inconclusive. This follow-up did not run Chrome.
