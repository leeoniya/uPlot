# Axis bookkeeping: final assessment

A typical visible axis with a DOM element now has **14 private properties**, down from **17** at `12a86ee6`. The old code also used `_timed`, `_mark`, and `_emphFont` on axes with emphasis. The new code uses the same fields with or without emphasis.

## Optimization status

| Completed work | Result |
|---|---|
| [Axis properties](#removed-or-renamed-properties) | Layout derives the title position and shares one array of canvas offsets. [The size hint](#why-_sizehint-stays) preserves numeric reservations after normalization. |
| [Widths and emphasis](#widths-and-emphasis) | Width lookup uses formatted values directly. Emphasis uses splits, not formatted text. All axis fonts use the same tuple format. |
| [Increment reuse](#increment-reuse) | For static options, fixed bounds and most constant-span pans reuse `_found` at the same axis length. |
| [Split reuse](#split-reuse) | Equal inputs skip split generation. Equal splits and increments skip emphasis and unfiltered formatting. |
| [Numeric pans](#numeric-pans) | The numeric splitter reuses `_splits` until either edge crosses a tick. |
| [Time-axis pans](#time-axis-pans) | Ticks from one millisecond through calendar years share a split cache. For intervals longer than one hour, a cache hit needs one zone conversion. |
| Axis object shapes | `makeAxisOpts()` reserves `emph` and `logExp`. In V8, the tested visible axes with DOM elements shared one shape instead of three. |

### Increment reuse

Before normalization, `initAxis()` checks whether `space` or `incrs` is a function. If either option is a function, [`axesCalc()`](../../src/helpers.js) still calls both functions and `findIncr()` for each ordinary selection. Otherwise, it can reuse the previous `_found` pair and skip all three calls.

Reuse requires the same axis length at tick selection, not the final plot length after overflow padding. The bounds must match, with one exception for pans:

- The span must match exactly. Exponent axes need a new selection because equal data spans can have different exponent spans.
- The half-ULP precision limit must be less than one CSS pixel in both ranges. `findIncr()` requires at least one pixel between ticks. Near large values, a pan can exclude a small increment or make it valid again.

Grid selection and failed selection clear the cached length. A forced refresh clears `_splits`, which also prevents increment reuse. On non-ordinal charts, `setData()` clears `key.force` for custom split functions. It retains the bounds for increment selection.

### Sine-stream measurements

The [3,600-point sine stream](../../demos/sine-stream.html) uses static `space` and `incrs` options on both axes. Y has fixed bounds. X advances five minutes per frame at a constant span. Both axes retain their lengths.

| Work over 288 updates in UTC | `1b96e124` | `5abfc16e` | Increment reuse |
|---|---:|---:|---:|
| `findIncr()` calls | — | 576 | 0 |
| New `_found` pairs | — | 576 | 0 |
| X split arrays generated | 288 | 4 | 4 |
| Y split arrays generated | 288 | 0 | 0 |
| `tzDate()` callbacks | 2,080 | 332 | 332 |

The replay used a fixed clock and seeded data. The initial and compact versions matched `5abfc16e` on every update for increments, spacing, splits, values, and emphasis.

| Bundle size relative to `5abfc16e` | Initial version | Compact version |
|---|---:|---:|
| Minified | +187 bytes | +94 bytes |
| Minified with gzip at level 9 | +93 bytes | +71 bytes |

The compact version shares reads of `_space` and `_splits` and uses shorter private keys. It keeps the precision checks for both ranges.

**The allocation reduction was consistent. The full demo showed no consistent CPU improvement.** The browser measurements below compare the initial version with `5abfc16e`. Headless Chrome 159 ran three warmup pairs and 12 timed pairs in alternating order per run. The demo ran updates back to back, without the animation delay. A separate loop advanced X by 300 seconds and called `axesCalc()` for both axes without drawing.

| Median main-thread CPU time per batch | `5abfc16e` | Increment reuse |
|---|---:|---:|
| Demo, 576 updates | 224.59 ms | 224.79 ms |
| Demo, 288 updates | 137.49 ms | 134.01 ms |
| Both axes only, 150,000 updates, first run | 52.15 ms | 45.27 ms |
| Both axes only, 150,000 updates, second run | 50.53 ms | 48.50 ms |

In the isolated loop, the median paired CPU savings were 46 and 15 ns per update. Separate traces estimated allocations from heap growth plus bytes reclaimed by garbage collection. The median paired reduction was 70 and 76 bytes per update. Median minor collections per 150,000 updates fell from 57.5 and 58 to 47 in both runs.

### Split and value reductions

The values commit (`1b96e124`) added 133 minified bytes. Split reuse (`5abfc16e`) added 522. The next pass started with the compact increment cache in place.

| Change | Minified bytes saved |
|---|---:|
| Share one time tick loop and simplify the stamp fallback and emphasis checks in `src/opts.js` | 69 |
| Use the previous width count and the values passed to `axisSize()` in `src/axis.js` | 26 |
| Reuse the values reference and split count in `src/helpers.js` | 7 |
| Limit the width lookup to values from the previous layout in `src/axis.js` | 14 |
| **Total** | **116** |

This pass reduced the minified bundle from 79,481 to 79,365 bytes. It saved 28 bytes with gzip at level 9. With increment reuse included, the bundle is 22 bytes smaller than `5abfc16e` before compression and 43 bytes larger after gzip.

A loop over six date getters saved another 55 bytes. In Node 26, several local-date batches of 24 labels took 10–17% longer. The formatter still calls the getters directly.

### Other performance candidates

| Candidate | What to investigate |
|---|---|
| Shared `DateZoned` instances | [The remaining TODO](../../src/helpers.js) concerns split generation, emphasis, and formatting. Measure frames with new ticks, since most pans already skip emphasis and formatting. |

### Bookkeeping review

| Item | Assessment |
|---|---|
| `splitKeys` | Increment selection shares the split bounds. Only `dim` is new. `-1` disables reuse, `0` means no valid selection, and a positive value stores the axis length. |
| `_log` | Keep for now. In the [earlier trial](instance-props-since-1.6.32.md#source-alternatives), the code to derive the function during layout added 51 minified bytes. |
| `_found` | Revisit the name only. [Tick selection](#tick-selection) needs both the increment and the actual spacing. |
| `_el` | Test whether an unconditional slot lets visible axes with and without DOM elements share a shape. |
| Hidden axes | Compare the cost of initializing unused fields with the benefit of one fewer shape. |

## Current properties

| Property | Purpose | Decision |
|---|---|---|
| `_show` | Combines `axis.show` with the availability of a scale range. | Keep |
| `_sizeHint` | Determines the provisional size and whether horizontal ticks must come first. | Keep |
| `_size` | Stores the final axis size in CSS pixels, without the title. | Keep |
| `_pos` | Gives the axis position in CSS pixels for the canvas and DOM. | Keep |
| `_el` | References the optional axis DOM element. | Keep |
| `_log` | Supplies `log2` or `log10` for increment selection and splits in exponent space. | Keep for now |
| `_space` | Stores the requested minimum tick spacing or the grid spacing in CSS pixels. | Keep |
| `_found` | Stores the selected `[increment, spacing]` for the title and line filters. | Keep the pair. Revisit the name. |
| `_splits` | Gives tick coordinates in scale units, or indices on ordinal axes. | Keep |
| `_values` | Stores formatted values by split index. A hidden value is `null`. | Keep |
| `_rotate` | Gives measurement, overflow, and drawing the same angle without another callback. | Keep |
| `_emphs` | If no split has emphasis, the value is `null`. Otherwise, the array holds one boolean per split. | Keep |
| `_valueWidths` | Stores measured widths in CSS pixels for axis size, padding, and the bar plugin. | Keep |
| `_prevValues` | References the previous values until layout measures or discards the cached widths. | Keep |

## Why `_sizeHint` stays

In [src/uPlot.js](../../src/uPlot.js), `initAxis()` determines the hint before it normalizes `axis.size`. Layout never needs `isFn(axis.size)` to distinguish a fixed size from a callback.

| Size before normalization | `_sizeHint` | Effect on layout |
|---|---|---|
| Fixed size `n` (zero is valid) | `n` | Layout knows the size before tick selection. |
| Vertical size callback | `50` | Layout reserves 50 CSS pixels for early horizontal tick selection. |
| Horizontal size callback | `null` | Layout selects horizontal ticks before it calls any size callback. |

A fixed size of 50 and a vertical callback need the same reservation. A fixed size of zero and a horizontal callback need different behavior. The previous `_size` cannot replace the hint because tick selection must not depend on resize history.

Without the hint, the proposed alternative keeps `axis.size` as a number or function. `updateLayout()` then needs a type check for early tick selection. `sizeAxes()` needs type checks for both the reservation and the final size. With normalization, the final calculation stays unconditional: `ceil(axis.size(self, axis._values, i))`.

## Removed or renamed properties

| Previous property | Replacement |
|---|---|
| `_lpos` | `drawAxesGrid()` derives the title position from `_pos`, `_size`, and the axis direction. |
| `_offs` | All axes in a chart share one private `canOffs` array. |
| `_labelValues` | `_prevValues` tracks whether cached widths still refer to the previous layout. |
| `_textKeys` | Width lookup compares formatted values directly. It needs no text copy or font prefix. |
| `_labelWidths` | `_valueWidths` uses the same terminology as `_values`. |
| `_emphFont` | `axis.emph.font` uses the same font tuple as `axis.font` and `axis.labelFont`. |
| `_timed` | `initAxis()` selects the formatter once. Emphasis no longer depends on that choice. |
| `_mark` | `axesCalc()` classifies splits directly, without a callback closure per axis. |
| `_marks` | `_emphs` holds the result. `axis.emph` holds the options. |

## Split reuse

[`axesCalc()`](../../src/helpers.js) checks the inputs to `splits` after increment selection. Each axis has one entry in the chart’s private `splitKeys` array. It stores the selection length, previous bounds, `forceMin`, the asinh threshold, and whether the axis has a custom split generator. `_found` and `_space` already supply the previous increment and spacing. `_splits` holds the only copy of the result.

| Change | Work on the next layout |
|---|---|
| No change to split inputs | Reuse `_splits` without a call to `splits` or a comparison of individual ticks. |
| Only the minimum or actual pixel spacing changes | Run custom split generators. The built-in generators use the selected increment, not pixel spacing. |
| Bounds, `forceMin`, or asinh threshold change | Run the split generator. If the increment matches, compare the ticks only if the generator returns a different array. |
| Selected increment changes | Generate splits and update emphasis and values, even for identical ticks. |
| `setData()` on a non-ordinal chart | Run custom split generators because they can read the data. |
| `redraw(false, true)` or ordinal `setData()` | Discard the previous splits and update emphasis and values. |

### Numeric pans

For the same increment, the built-in numeric splitter calculates the first tick as usual. If it matches the previous first tick, the splitter checks the upper bound. The last tick must remain visible, and the next tick must stay outside the viewport. The splitter rounds that next tick exactly as it does in the loop. For example, a maximum of `0.3` must include the tick after `0.2` at an increment of `0.1`.

If the first tick exceeds the maximum, the splitter can also reuse an empty array. Forced grids and the separate decimal-unit loop for more than 32 decimal places still generate fresh ticks. Direct calls to `uPlot.numSplits()` do not use the layout cache.

A replay moved a 600-pixel viewport by one pixel per update for 600 updates. The viewport spanned 10 increments. For both `10` and `0.1`, the splitter reused the array on all 580 updates with unchanged ticks, up from zero at `7e83912f`. Every result matched a fresh call to `uPlot.numSplits()`.

The first version added 194 minified bytes, or 73 bytes with gzip at level 9. The compact version shares the alignment check and uses the first tick as the loop variable. It adds 138 minified bytes, or 59 bytes with gzip at level 9.

### Time-axis pans

Each built-in [time split generator](../../src/opts.js) tracks the alignment and two excluded ticks. A pan can leave the first tick unchanged but add a tick at the other end. The generator checks both limits against the actual ticks, not the nominal increment. For example, the next midnight can be 23 or 25 hours away.

The generator compares the increment, the estimated start of the period, and the offset within that period. For increments from one millisecond through one hour, it resolves midnight first to align the initial tick. Longer increments need only `tzDate(scaleMin)` until a cache miss. Sub-millisecond increments still use the numeric generator.

If the alignment matches and neither edge crosses a tick, the generator returns `_splits`. Layout then skips the comparison of individual ticks. An explicit refresh clears `_splits` and prevents reuse.

A replay compared 8,160 updates across 17 increments, both timestamp units, and four zones: UTC, New York, Lord Howe, and Kathmandu. The split arrays and formatted values matched on every update. The number of updates that reused the split array rose from 1,114 to 3,130.

## Widths and emphasis

If the splits and increment match, layout skips `emph.show` and, on unfiltered axes, `values`. Pixel spacing can change independently, so rotation and sizing still run.

Label filters still run before `values` on each layout. The [candlestick demo](../../demos/candlestick.js) filters volume ticks by the visible maximum. Log filters depend on pixel spacing. Neither result follows from the splits and increment alone.

[Axis measurement](../../src/axis.js) reuses widths with the formatted values, even with `emph.font`. When the formatter runs again, only axes without an active `emph.font` reuse widths for matching values. A pixel ratio change invalidates the widths. Axis size and overflow padding share the measurements. After layout, `_prevValues` is `null`.

The first measurement and a pixel ratio change need no temporary `Map`. If a value moves to another tick during a pan, the lookup can reuse its previous width. The lookup excludes new measurements. If two categories truncate to the same new text, each tick gets a separate measurement. The [bar chart demo tests](../../test/plugins/bar-chart-plugin-demo.mjs) check the width of each tick and reuse across layouts.

For new ticks, `axesCalc()` resolves ordinal values, then classifies each split before it filters or formats values. Measurement, text, ticks, and grid lines share `_emphs`. Automatic emphasis selects zero on numeric axes. On time axes, the [tick increment](../../src/opts.js) determines the calendar boundary. For example, two-hour ticks emphasize midnight, and two-month ticks emphasize January 1.

The following counts cover 240 updates per chart with automatic emphasis in `America/New_York`. The 24-hour window used two-hour ticks. The seven-day window used 12-hour ticks. Each X pan started at a plot width of 936 CSS pixels.

| Update (CSS pixels per frame) | Window | Frames that reused X splits | `tzDate()` callbacks before split reuse | `tzDate()` callbacks after split reuse |
|---|---|---:|---:|---:|
| Pan X by 2 | 24 hours | 227 | 3,924 | 746 |
| Pan X by 10 | 24 hours | 203 | 4,500 | 1,658 |
| Pan X by 2 | 7 days | 231 | 4,334 | 638 |
| Pan Y by 2 | 24 hours | 240 | 3,600 | 0 |
| Increase width by 1 | 24 hours | 240 | 3,600 | 0 |

The baseline already reuses emphasis and values. Without that optimization, the first X pan took 9,372 calls to `tzDate()`.

## Tick selection

`_space` and `_found[1]` can differ. For example, a minimum of 50 CSS pixels can produce `_found = [20, 86]`: 20 scale units between ticks and 86 CSS pixels. The [heatmap plugin](../../demos/lib/heatmapPlugin.js) reads `_space`. The [aligned-axis demo](../../demos/axis-range-aligned.js) reads `_found[0]`.
