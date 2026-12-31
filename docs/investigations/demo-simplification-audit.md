# Demo simplification audit

Scope: `master` at `1d5dd39b` plus the working-tree [hook contract](../README.md#hooks-and-option-callbacks). This audit proposes changes to demos and plugins, not to the core.

**Restoring automatic bounds as explicit bounds locks the scale.** The picture stays the same, but the next visibility or data change can leave stale bounds. The audit found this problem in the legend and waterfall demos.

| Priority | Demo | Result |
| --- | --- | --- |
| Done | Ranger grips | One initial selection write. Both charts reset together. Both handles and the selection body follow the release position. |
| Done | Legend selection | Layout changes preserve X zoom and keep Y automatic. |
| Done | Waterfall zoom | One draw per visibility change. Undo restores manual bounds and recalculates automatic bounds. |
| Done | Waterfall replay | The image scrolls under a fixed zoom. Neither zoom plugin needs a `setData` hook. |
| Keep | Heatmap | The synchronous `setData` hook requests axis layout only for changes to labels or ticks. |
| Done | Issue #764 | A fixed X range sets the initial view and the double-click reset. The chart draws once at startup. |
| Done | X and XY rangers | Native drag sync and one initial selection write. All three rangers use the chart’s pixel ratio. |
| Done | Pixel alignment | Two charts now send four data notifications for two appends, down from 240. |
| Done | Scroll, measurements, fixed ranges | The demos use automatic scroll invalidation, cached paths, and fixed bounds. |

## Rangers

### X and XY

[Zoom ranger](../../demos/zoom-ranger.html#L34) and [XY ranger](../../demos/zoom-ranger-xy.html#L35) use [native drag sync](../../src/uPlot.js#L3428). The X ranger uses `drag: {setRange: false}`. Its detail chart uses the default X drag. Both XY charts retain `y: true`, `dist`, `uni`, and `sync.scales`.

Each demo constructs the fixed-size ranger first. The detail chart reads its initial X bounds in `ready` and calls `uRanger.setSelect({left, width, height}, false)` once. The ranger already has its layout, so no microtask is necessary. All 21 comparisons per demo matched the previous behavior, including drags and resets from either chart.

**Fixed: custom pixel ratios.** All three demos divide the plot height by `uRanger.pxRatio`. The grips demo uses the same ratio for the right edge. With a chart ratio of 2 and a window ratio of 1, the [tests](../../test/zoom-ranger-grips.mjs) now get 33 px instead of 66 px.

### Grips

The [grips demo](../../demos/zoom-ranger-grips.html#L61) now uses the same native drag sync as the X ranger. The old `setSelect` and `setScale` hooks copied bounds between the charts. Together with the deferred `ready` callback, they wrote the initial selection three times. The detail chart now [sets it once](../../demos/zoom-ranger-grips.html#L121). Y-only changes no longer update it.

A double-click on either chart restores the full X range and clears the selection and grips. The [ranger binding](../../demos/zoom-ranger-grips.html#L76) also accepts double-clicks from the selection and its handles. The default handler only accepts events directly on the overlay. The next drag on either chart restores the grips.

Only custom drags of the selection body or handles [update both charts explicitly](../../demos/zoom-ranger-grips.html#L180). A programmatic `setRange()` does not publish a drag. The [demo regression test](../../test/zoom-ranger-grips.mjs) covers rapid grip movement, reset, and subsequent drags from both charts.

**Fixed: lost release position.** The old throttle kept only the first move per frame. Moves of +10 and +30 px followed by release at +40 px produced +10 px. The [drag handler](../../demos/zoom-ranger-grips.html#L154) now applies each new X position immediately. The final position was +40 px. A click or release at the same X position causes no extra update.

## Automatic and manual ranges

### Legend layout changes

[Legend selection](../../demos/legend-selection.js#L222) offers X zoom only. The demo used to restore both X and Y bounds after a layout change. The new chart treated the calculated Y limits as a manual zoom. With only the last server visible, Y stayed at `[1, 1000000]` instead of `[1000, 100000]`.

The demo now restores the X window and series visibility but keeps `y: {distr: 3}` automatic. The [regression test](../../test/legend-selection-demo.mjs#L497) hides all but the last server after reconstruction. It verifies that Y refits without a change to the X window.

### Waterfall zoom

The [mouse and touch plugins](../../demos/schottky-spectrum/zoom-ranges.js#L24) use `setScale()` and `setRange()` without `batch()`. The [zoom test](../../test/plugins/waterfall-zoom.mjs#L119) records no synchronous draw and one queued draw for both axes.

In Firefox 162.0.1, the [linked spectrum](../../demos/schottky-spectrum/schottky-waterfall.js#L466) and waterfall each drew once before the next frame for each range change. The probe used mouse input for drag zoom and undo, and synthetic touch events for pinch, pan, and reset.

Only the [axis editor](../../demos/schottky-spectrum/zoom-plugin.js#L251) needs new bounds in the same event. If an edit is still open, the plugin applies it and waits one microtask before it opens the next editor. The [regression test](../../test/plugins/waterfall-zoom.mjs#L237) changes the minimum from `0` to `10` and reopens the editor before blur.

[Manual bounds](../../dist/uPlot.d.ts#L89) already survive visibility changes. The mouse and touch plugins no longer use `setSeries` hooks to restore the same bounds in separate microtasks.

| Hide series 1 after zoom in the [zoom fixture](../../test/plugins/waterfall-zoom.mjs#L109) | Draws before | Draws now |
| --- | ---: | ---: |
| Mouse plugin | 2 | 1 |
| Mouse and touch plugins | 3 | 1 |

The original probe kept X `[51, 100]` and Y `[4, 64]`. Without a shift to the latest sample, the test keeps the exact drag bounds of X `[50, 99]` and Y `[4, 64]`. The [waterfall panel](../../demos/schottky-spectrum/schottky-waterfall.js#L452) has no legend. These counts describe the plugin fixture, not normal spectrum updates.

**Last undo.** The old code restored calculated bounds as explicit limits. The [waterfall regression test](../../test/plugins/waterfall-zoom.mjs#L78) zooms from 16 bins to `[4, 12]`, undoes the zoom, then appends a 32-bin spectrum. Y now changes to `[0, 32]` instead of staying at `[0, 16]`.

The [history snapshot](../../demos/schottky-spectrum/zoom-ranges.js#L14) reads `_lock` and saves only manual limits on independent scales. [Undo](../../demos/schottky-spectrum/zoom-plugin.js#L149) requests `null, null` for the other independent scales. This preserves a [manual X window](../../test/plugins/waterfall-zoom.mjs#L132) or a [previous touch zoom](../../test/plugins/waterfall-zoom.mjs#L147).

Neither plugin replaces live `range` or `auto` callbacks during a gesture. The [X policy](../../demos/schottky-spectrum/zoom-ranges.js#L2) prevents a full reset on `setData()` during a manual zoom. The waterfall already sets `x.auto: false`. The [touch plugin](../../demos/schottky-spectrum/touch-zoom-plugin.js#L85) tracks the full limits separately from the zoomed view.

### Waterfall replay

The [original CERN demo](https://michi.web.cern.ch/tmp/uPlot/waterfall/schottky-waterfall.js) came from [issue #1141](https://github.com/leeoniya/uPlot/issues/1141). It loaded all 1,000 spectra into a 1,000-column history before replay. Each tick replaced the oldest column. The last index in `data[0]` stayed at `999`.

The `waterfall-demo` branch, the first import (`e2f6948c`), and the [current demo](../../demos/schottky-spectrum/schottky-waterfall.js#L547) use `null` for `data[0]`. None enabled `scrollingFreeze`. That option required an advancing X value in `data[0]`. It could not hold a historical spectrum in place as the columns moved.

We removed `scrollingFreeze`, `freezeThreshold`, and both zoom plugins’ `setData` hooks. The [image buffer](../../demos/schottky-spectrum/schottky-waterfall.js#L504) still advances under a [fixed zoom](../../test/plugins/waterfall-zoom.mjs#L78). The [raster tests](../../test/plugins/waterfall-raster.mjs#L49) cover the pixels at the buffer boundary.

## Same-chart hook calls

The [contract](../README.md#hooks-and-option-callbacks) permits two synchronous layout requests on the same chart. Both reach uPlot before layout in the same commit.

- **Keep: legend measurement.** The regular `legend.mount` callback can measure the legend and call `u.setSize()`. The [first layout and draw](../../test/legend-contracts.mjs#L272) use that size. This exception excludes `tooltip.mount`.
- **Keep: heatmap axes.** In the `setData` hook, [prepare()](../../demos/lib/heatmapPlugin.js#L218) calls `u.redraw(false, true)` for changes to labels, log spacing, log origin, or the zero bucket. Scale bounds can stay the same. Without this request, the axes can show stale ticks. The [frame tests](../../test/plugins/heatmap-frame-updates.mjs#L609) require one draw per update and no layout for count-only changes.

The [cells](../../demos/heatmap-cells.js#L237) and [aggregation](../../demos/heatmap-aggregation.js#L77) demos keep the [documented update sequence](../../demos/lib/heatmapPlugin.md#L23). A prototype exposed a plugin flag to the caller. It passed all 21 frame tests but made the caller responsible for axis layout.

**[Issue #764](../../demos/issues/issue-764-stable-time-ticks.html#L32).** `scales.x.range` sets the January 30 to March 10 view. The [demo test](../../test/issue-demos.mjs#L234) checks that the chart draws once and that a double-click restores this view. The demo omits `bounds: 'initial'` because the [pan plugin](../../demos/lib/panZoomPlugin.js#L32) treats the initial view as the full navigation range. Users can pan past the data.

## Smaller changes

- **[Pixel alignment](../../demos/pixel-align.html#L22).** Both charts call `setData(data, false)` only after an append. The [frame callback](../../demos/pixel-align.html#L70) still calls `setRange('x', now - windowSize, now)` on each chart. Across 120 simulated frames and two appends, the charts kept all 240 range updates and 240 draws. Data notifications fell from 240 to 4. Bounds, visible indices, alignment, and stroke paths matched. Without any `setData()` calls, the indices stayed null.
- **[Measurements](../../demos/measure-datums.html#L44).** Marker edits and clears use `redraw(false)`. Keys `1`, `2`, and `Escape` produced the same markers and delta text. The series reused its path on all three draws.
- **[Scroll sync](../../demos/scroll-sync.html#L63).** The core captures scroll and invalidates `u.rect` without a container handler. After a nested scroll, the next read returned the new top (−35 instead of 10) without an eager geometry read.
- **[Decimation](../../demos/decimation.js#L62) and [reduction accuracy](../../demos/reduction-accuracy.js#L106).** Both demos use `[min, max]` for fixed limits. Two concrete bounds [disable the default scan](../../src/uPlot.js#L617). All 13 focused tests passed after the [options test](../../test/integration/reduction-accuracy.mjs#L39) compared arrays instead of calling functions.
- **Obsolete options.** [Fetch zoom](../../demos/zoom-fetch.html#L51), [log time](../../demos/log-time-axis.js#L325), [bars](../../demos/lib/barChartPlugin.js#L294), and [stream data](../../demos/stream-data.html#L81) now use `cursor.drag.setRange`. Only `cursor.drag.setScale` is deprecated, not the `setScale()` method or the `setScale` hook. The [derived scale](../../demos/dependent-scale.js#L14) converts temperatures without an unused axis `range`. The [missing data demo](../../demos/missing-data.js#L29) no longer includes the commented `setLegend()` hook.

## Cases that need different treatment

- **[Fetch zoom](../../demos/zoom-fetch.html#L36).** Drag and double-click use one asynchronous request handler. The [test](../../test/zoom-fetch.mjs) delays responses and delivers them out of order. Only the latest response updates the chart. The selection stays visible until that response arrives. The handler sets the data and the requested bounds in one draw. `setData()` alone used the sample endpoints instead. Native zoom drew twice. Even a `drag.setRange` callback that returned `null` cleared the selection on release.
- **[Scatter sizing](../../demos/scatter.html#L329).** The chart starts at zero width and height. A `ResizeObserver` reads the [grid-sized `.u-wrap`](../../demos/resize.html#L132), so the plot fits the available space even when the legend wraps.
- **[Combined legends](../../demos/timeseries-discrete.html#L31).** Both charts use `legend.mount` to place their complete legends in one container. A [class on the second X series](../../demos/timeseries-discrete.html#L104) hides the duplicate time row. No timeout or row transfer is necessary.
- **Chart pixels.** [Timeline](../../demos/timeline-discrete.html#L114), [draw hooks](../../demos/draw-hooks.html#L98), [resize](../../demos/update-cursor-select-resize.html#L44), and [touch zoom](../../demos/schottky-spectrum/touch-zoom-plugin.js#L151) use `u.pxRatio`. The timeline no longer needs a window listener. Browser comparison canvases can still need the window ratio.
- **Keep intentional policies.** The [wheel demo](../../demos/zoom-wheel.html#L32) refits Y only on reset. The [heatmap](../../demos/heatmap-cells.js#L428) restores only manual zooms. [Bar distribution](../../demos/lib/barChartPlugin.js#L147) can change geometry without a scale change. Old-build repros [#882](../../demos/issues/issue-882-ranger-selection.html#L11), [#1055](../../demos/issues/issue-1055-synced-selection.html#L31), and [#1063](../../demos/issues/issue-1063-scrollbar-set-scale.html#L22) need their original API calls.

## Evidence and limits

The probes used the demo scripts, current source, Happy DOM, and instrumented or raster canvas contexts. The initial probes applied changes in memory only. The follow-up probes used the updated demos for the rows marked **Done**. Counts describe calls or draws, not browser timings. The unchanged baseline across 16 relevant test files was 568 passes, one skip, and no failures.

In Firefox, the scatter chart drew once at startup and fit a 320 px container after the legend wrapped. Hover on either chart updated both shared legends. Each of the four series toggles affected only its chart. These checks did not cover pointer capture.
