# Callback and option identity in `src`

## Scope

A wrapper that forwards all arguments and returns the original result must preserve chart behavior. For stable inputs, a cache can use identity. A cache miss can cost time, but it must not change the chart.

## Outcome

Four of the five recommendations are complete. The fixes add no public options.

| Recommendation | Decision |
| --- | --- |
| [Make gap inputs read-only](#read-only-gap-contract) | Implemented for the list and each pair. |
| [Keep isolated points visible](#isolated-points) | Implemented without a new `points.show` result. |
| [Select bounds before custom splits](#tick-aware-ranges-and-custom-splits) | Implemented in both plot modes. |
| [Let custom point builders declare cacheability](#deferred-proposal-point-cache-option-for-custom-builders) | Deferred until a custom builder needs it. |
| [Honor the declared `series.gaps` type](#read-only-gap-contract) | Implemented. Fixed arrays now work like callbacks that return them. |

**Deferred:** [Axis spacing and tick-aware ranging](#deferred-axis-spacing-and-tick-aware-ranging). The split changes do not change which ranging policy `axis.space` selects.

**Breaking changes:**

- `series.gaps` callbacks must treat the detected list and each pair as read-only. See [the gap contract](#read-only-gap-contract).
- Linear, stepped and spline paths [resolve gaps before `fillTo`](#resolve-gaps-before-fillto). A gap callback cannot rely on `fillTo` to set state for the same path build.
- `points.show: false` now keeps isolated markers. To hide all markers, use `points: { show: false, filter: null }`. See [isolated points](#isolated-points).
- An explicit `axis.splits` no longer disables `scale.axis`. To keep ordinary ranging, omit `scale.axis`. See [tick-aware ranges and custom splits](#tick-aware-ranges-and-custom-splits).

These examples now work without a special option:

```js
const axis = {
    size: (u, values, i) => uPlot.autoAxisSize(u, values, i) + 10,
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
| `src/uPlot.js:1090` | Horizontal `size === autoAxisSize` | The wrapper ran before tick selection. `labelHeight()` threw `axis._values is not iterable`. |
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
- `initScale()` selects a fixed asinh threshold for `auto: false`. With `scan: true`, `auto: () => false` selected the data magnitude instead.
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

The first call to `autoAxisSize()` during horizontal sizing requests horizontal ticks at the provisional width. All horizontal axes reuse that selection. A wrapper can add space to the result. Without that request, layout still measures vertical axes first. A preceding horizontal size callback can now run before tick selection.

`findIncr()` uses a minimum target of one CSS pixel for all splitters. The `incrs` callback still receives the original target. This limit applies to increment selection, not to the length of a custom tick array.

`numAxisSplits()` limits forced ordinal ticks to visible indices. A custom splitter still receives the original viewport with its fractional bounds.

### Scale scans

Aligned X uses the cached scanner by default. For a missing X bound, the range calculation calls the selected scanner once. A wrapper around the default scanner no longer causes an extra call to `auto()`. Two explicit bounds still bypass the scan.

The scanner preserves raw X endpoints. For aligned log X data `[-2, 0, 2, 10]`, both the default scanner and its wrapper pass `[-2, 10]` to `range()`. Explicit `uPlot.scan()` calls on that scale now return the same extrema. Other log scans still exclude nonpositive values.

The scale records `scan: false` before normalization. The default asinh callback reads the current scan result, even through a two-argument wrapper. A result of `null` selects `1`. Only a missing result can require another scan. The core clears the result after the callback and retains the separate cutoff.

### Rendering

- The gap refiner returns its input or a replacement. The builder compares replacement intervals by value before it splits the stroke. Unchanged intervals preserve isolated markers and fill strips. No callback identity check or snapshot is necessary.
- [Dense linear paths](#dense-linear-paths) use one envelope per output column. The builder no longer stores two indices for each possible stroke break. It [skips X reads and reuses projected Y coordinates](#adaptive-x-probes-and-y-coordinate-reuse).
- The default point filter keeps isolated markers for any `false` result. It uses the indices from the line path, not the identity of `points.show`.
- A nullish point stroke now uses the series fill. A point width of zero disables the outline.
- Plain point builders share one function and the same geometry cache. Builders with `each`, display data or immediate painting still run on each draw.

### Objects from another JavaScript realm

`isObj()` uses prototype depth instead of a local constructor. The copy helper uses `ArrayBuffer.isView()` and `slice()` for typed arrays. The renderer uses `forEach` to distinguish path maps from `Path2D`.

## Follow-up decisions

### Deferred: axis spacing and tick-aware ranging

**Status: experiment only.** The callback fixes remove the `axis.splits` restriction, not the vertical `axis.space` restriction. The existing `custom axis space` tests still apply. Revisit spacing separately after the callback changes.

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

**Local files:** `.cache/axis-spacing-preview/` contains `test.png`, `line.png` and the unapplied `explicit-space.patch`. The patch keeps the existing defaults and includes the two replacement tests. These files are outside version control.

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

### Other decisions

- **Investigate `axis.incrs` separately.** Explicit increments still select ordinary ranging. Unlike `splits`, they constrain the grid that `rangeY()` uses to choose bounds. Removing the eligibility check alone would ignore the supplied increments.
- **Consider internal paint flags.** `lineBuilder()` and `fillPath()` compare `series.fill` and `series.stroke` with `retNull` to avoid unnecessary geometry. Initialization could record whether each paint was supplied before callback normalization. Compare the extra per-series state and bundle cost before replacing the checks. A callback that returns `null` can still paint on `redraw(false)`, so a dynamic fill can require an extra `fillTo()` call.
- **Keep numeric axis size hints.** A number gives layout an exact width in advance. A callback can depend on labels that layout selects later. The provisional width remains 50 CSS pixels for each such vertical axis.
- **Keep static `auto: false` distinct.** It sets the default asinh threshold to `1`. An `auto` callback can change on each reset. Its first result cannot establish a permanent threshold policy.
- **Keep stable series and facet references.** See the [cache decision](#cache-decision).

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
| **Total change** | **+19 (+0.02%)** | **+40 (+0.12%)** |

`test/callback-identity.mjs` covers splitters, scans, point outlines, point caching and cross-realm objects. The layout, dense line, band, isolated sample and utility tests cover the other cases.

`node scripts/test.mjs --no-coverage --workers=1 'test/*.mjs' 'test/plugins/*.mjs'` reported 4,969 passes, 0 failures, 18 skips and 12 TODOs. The cases cover fixed arrays, equal replacements, fractional endpoints, reversed X, gap alignment, empty input, bands and the missing-data demo. `test/isolated-samples.mjs` covers both plot modes, sparse and dense lines, cached redraws, resize, custom markers and filter overrides. TypeScript 5.9.3 passed the strict consumer tests, including `test/gaps-types.ts`.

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

Unchanged gaps now split the linear stroke like the default. The extra runs cost more to build, but Firefox painted them faster without the clip. The revised alpha checksum matched the default, not the old callback output. With 1,000 gaps between 1,001 isolated samples, the old callback produced a blank canvas. The revised filled plot took 12.04 ms, close to the revised default of 11.99 ms.

Stepped and spline paths also pay for the copy. With 10,000 samples and 1,000 unchanged gaps, median build time rose by 10% and 6%, respectively.

Linear, log and asinh `setData()` updates with 100,000 samples showed no consistent slowdown. Neither did axis layout, resize or cached redraws with 100 series. Construction times varied too much to resolve small differences. Node runs with canvas mocks showed a possible small cost for default paths with 500 gaps. Firefox did not reproduce it.

### Allocation cost

Node 26.15.1 measured `v8.getHeapStatistics().total_allocated_bytes` with non-recording canvas mocks. These estimates cover JavaScript allocation, not retained memory or native canvas storage.

- With 5,000 gaps and one changed endpoint, allocation rose from about 0.53 MB to 1.19 MB per build. The default builder did not show this increase.
- The temporary `_horizTicks` function adds an allocation per layout. The measured increase was about 0.1 KB per layout.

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

The comparison uses the saved callback patch, not `eee269fe`, as the reference. Node measured JavaScript allocations with V8 and canvas mocks. The table shows median bytes per build and the median percentage change within six pairs. Allocation fell in every pair. This probe does not measure retained memory or native canvas storage.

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

**Implemented** in `src/paths/linear.js`. Before the callback order change, the rebuilt minified bundle matched this prototype byte for byte. The saved `callback-identity.patch` predates both the envelope and these optimizations.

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

**Implemented** in the three line builders and `src/paths/utils.js`. The comparison uses the previous bundle with adaptive X probes and Y coordinate reuse. The saved `callback-identity.patch` predates these changes.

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

For eligible scales, `scale.axis` identifies the axis that determines the automatic bounds and increment. The designated splitter then receives the bounds, increment, spacing and `forceMin: true`. The default splitter, `uPlot.numSplits`, a wrapper and a fixed tick array all leave the range policy intact. A custom splitter can replace the ticks, even on a one-interval grid. `axis.exact` controls the automatic grid, not the length of the returned array.

`initAxis()` no longer checks `axis.splits` for eligibility. `axesCalc()` now checks once whether this axis owns the active range. It uses that decision for both increment selection and `forceMin`. This removes `getIncrSpace()` and the one-interval bypass. All valid grids use the same call to `axis.splits`. Empty and unsupported ranges still produce no ticks.

**Precision:** On `[-0.1, 0.2]`, the span is `0.30000000000000004`. Addition gives `0.20000000000000004`, which exceeds the upper bound. With `forceMin: true` and an increment equal to the span, `uPlot.numSplits` returns the endpoints directly. The D3 comparison demo and the range tests no longer need their own one-interval branches.

**Migration:** To retain ordinary ranging with explicit splits, omit `scale.axis`. No demo needed this migration. The bar plugin sets category splits on a different axis. The heatmap plugin already wraps the splitter after `initAxis()`.

`test/range-y-chart-poc.mjs` compares default, direct, wrapped and fixed splits across resizes in both modes. `test/range-y-mode2.mjs` checks a custom horizontal splitter across explicit bounds and reset. `test/precision-fixed-dec.mjs` covers the rounding example. The bundle shrank by 130 minified bytes and 27 gzip bytes relative to the isolated point version.

## Deferred proposal: point cache option for custom builders

`drawSeriesPart()` caches unfiltered geometry only when `p.paths === pointsPath`. Plain `uPlot.paths.points()` builders share that function. A wrapper can draw directly or run other code on each repaint, so the core still calls it.

A possible `cacheable: true` on returned point paths can certify that the core can skip the entire builder on `redraw(false)`. Only unfiltered geometry with unchanged inputs qualifies. A wrapper with side effects must remove the flag. Immediate painting, `each` and dynamic display data still require a call. A non-null path alone cannot certify purity.

**Decision:** Defer this option until a custom builder needs it. The benefit for wrappers alone does not justify a public contract for callback side effects and cache invalidation.
