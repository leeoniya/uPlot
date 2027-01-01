# Benchmarks

The benchmarks compare chart libraries, including their data preparation and sampling or decimation choices.
The single-chart benchmarks use Chrome Headless Shell, pinned demo dependencies, and `bench/data.json`.
The separate [dashboard benchmark](#dashboard-benchmark) uses generated data and 20 charts. Its entry point is `bun run bench:dash`.

Unless a section explicitly describes the dashboard, chart configuration and lifecycle details refer to the single-chart workload.

The HTML demos and benchmark import the same `bench/<variant>.mjs` modules.
The [dependency manifest](../bench/demo-dependencies.mjs) defines the variants, dependency pins, execution order, metadata, and restrictions.

The default single-chart suite contains 60 chart variants, including `g2-webgl` and `echarts-gl`.
The `echarts-gl` adapter calculates axis ranges for the GL polylines.
The [candidate inventory](../docs/investigations/benchmark-candidates.md) lists the 13 additions, dependency pins, and exclusions.
Three single-chart renderers require explicit selection: `deckgl-webgpu`, `victory-canvas`, and `visx-canvas`.
For example, `bun run bench --variant deckgl-webgpu --raf` measures the deck.gl WebGPU backend.
The [renderer comparison](../docs/investigations/benchmark-library-expansion.md#single-chart-renderer-comparisons) describes the backends and their limits. Victory Canvas requires `--dpr 1`.
A runtime license key adds the optional LightningChart variant.
No mode runs `idle` automatically. `--variant NAME` selects only that variant.
Explicit `--variant idle` runs a diagnostic. No timing or memory result subtracts idle measurements.

Sampled and renderer variants share their base adapters.

[Google Charts](#why-google-charts-is-standalone-only) exceeds the five-second limit per operation after it fires `ready`.
JSCharting is standalone-only because vendor cleanup retains charts and listeners across samples.

Each module exports `prepData(packed)` and `makeChart(data, host, wait)`.
The harness uses `destroyChart(chart)` for library-specific cleanup where available.
`makeChart` returns a chart or a promise that resolves after the library completes initialization.
Runnable benchmark adapters also export `updateChart(chart, data, host, wait)`.
The benchmark uses `makeChart` for populated initialization, or optional `makeLifecycleChart(data, host, wait)` for retained update state and readiness.
`updateChart` returns either nothing or the same chart. Its promise covers library readiness.

The HTML runner still calls `makeChart(data, host, wait)` once with populated data.
The lifecycle benchmark does not change that demo sequence.

Chart configuration and data preparation have one implementation per library. No HTML parsing or source extraction occurs.
`scripts/bench-demo-sources.mjs` reads the shared files, and the browser imports each selected module directly.
`bench/demo-fixture.mjs` and `bench/demo.css` provide shared hosts, markup, and styles.
`bench/demo-dependencies.mjs` defines central dependency versions and production paths.
Its `demoModuleDependencies` map lists shared adapter imports for the CLI server. No import extraction occurs.
`bench/framework-runtime.mjs` defines the React package and peer pins.
Every HTML demo uses the shared `bench/demo.mjs` to load dependencies and start the demo.
The benchmark loads cached dependencies and calls the shared functions within its measurement lifecycle.

The standalone HTML pages require an HTTP server because they import ES modules.
uPlot uses `dist/uPlot.iife.min.js` and `dist/uPlot.min.css`, not source modules.
The benchmark records SHA-256 hashes of these assets in `runner.sourceSha256`.
If the assets are missing or source changes need a new bundle, run `npm run build` before the benchmark.
The benchmark does not rebuild them automatically.
The demo and benchmark use the default cache policy of each uPlot build.
The benchmark measures path construction and checks that the local build releases series and point paths after each draw.

The other libraries and CDN dependencies use minified production builds.
Flot uses its published `dist/es5/jquery.flot.js` bundle, which is minified despite its filename and includes the time plugin.
This bundle also includes other Flot plugins.
The local Dygraphs date formatter remains demo code, not a third-party library bundle.
Dependency cache filenames include the package path so source and distribution files cannot share a cache entry.
Each runnable chart receives 55,550 rows and three data series: 166,650 input points, at 1920 × 600 CSS pixels.
CPU and RAM share the left percentage axis. TCP Out uses the right MB axis where the library supports independent scales.
Nivo, Observable Plot, and TimeChart use one numeric axis. Their adapters multiply TCP Out by `0.48` in `prepData()` for both input sizes.
This keeps the stroke heights close to those on dual-axis charts. Each library still calculates its own range.
The legends show `TCP Out (MB × 0.48)`. Observable Plot keeps the original MB values for its tooltip.
DPR defaults to 1.

The single-chart and dashboard adapters can specify that each series has unique timestamps in ascending order, as uPlot requires.
They do not declare uniform spacing, identical timestamps across series, or the absence of gaps or NaNs.
Each library selects its own scale bounds, tick positions, and axis sizes where the API supports this.
The adapters do not supply tick lists, tick counts, or bounds from the fixture. The two Y axes use independent ticks where possible.

Some renderers require explicit inputs:

- D3-based renderers and visx construct scales from the current data. ECharts `linesGL` cannot infer bounds from polyline coordinates.
  These adapters compute the required extents inside the timed chart operation.
- Low-level renderers and libraries without automatic axis sizing need space for labels. Unovis requires identical margins for its two overlaid plots.
  ChartGPU needs extra space on the right for the second Y axis. Fixed-width axes can clip labels.
- Lightweight Charts needs a lower minimum bar spacing for `fitContent()` to show all 55,550 rows. Dashboard charts use the native minimum.

The sine-stream demos use a fixed Y range of `[-6, 6]`. The X axes target four or five ticks at local midnight and noon.
uPlot uses a 300-pixel spacing hint. Chart.js, D3, and ECharts use the plot width and that spacing to estimate the tick count.
Chart.js filters hourly ticks before label formatting. D3 uses the number of intervals between labels as its hint.
SwiftPlot 0.25.1 accepts a calendar interval instead of a spacing hint, so the demo requests a tick every 12 hours.

Each sine-stream demo shows the initial 600 samples per series until you select a mode.
**Start stream (new arrays)** creates new data arrays for each update.
**Start stream (reuse buffers)** updates the samples in place.
Select the other button to switch modes without a restart.

The mode controls the data generator, not allocations inside each chart library.
In reuse mode, Chart.js also reuses its point objects. SwiftPlot gets new views of the same buffers to detect changes.

## Pinned dependencies and chart configuration

The tables record pins from `bench/demo-dependencies.mjs`, `bench/framework-runtime.mjs`, and the adapter comments.
Google Charts is an exception: frozen version `52` uses a mutable loader and remote packages.

| Variant | Dependency versions |
| --- | --- |
| `uplot` | Local production assets in `dist/` |
| `uplot-release` | `uplot` 1.6.32, production JS and CSS |
| `swiftplot` | `swiftplot` 0.25.1, production ESM through esm.sh |
| `chartjs` | `chart.js` 4.6.4, `@date-fns/cdn` 4.4.0, `chartjs-adapter-date-fns` 3.0.0 |
| `d3`, `d3-minmax`, `d3-svg`, `d3-svg-minmax` | `d3` 7.9.2 |
| `echarts` | `echarts` 6.1.0 |
| `flot` | `flot` 4.2.6, `jquery` 3.8.0 |
| `dygraphs` | `dygraphs` 2.2.2 |
| `apexcharts`, `apexcharts-sampled` | `apexcharts` 8.10.2, including `dist/features/renderer-canvas.js` |
| `highcharts`, `highcharts-svg` | `highcharts` 13.1.1, including `modules/boost.js` |
| `lightweight` | `lightweight-charts` 5.4.0 |
| `plotly`, `plotly-svg` | `plotly.js-dist-min` 4.4.0 |
| `canvasjs` | `@canvasjs/charts` 3.18.4 |
| `zingchart` | `zingchart` 2.9.16-1 |
| `amcharts`, `amcharts-sampled` | GitHub `amcharts/amcharts5-dist` tag 5.26.0, `index.js` and `xy.js` |
| `bokeh`, `bokeh-canvas` | `@bokeh/bokehjs` 3.10.2, core, GL, and plotting API bundles |
| `d3fc`, `d3fc-canvas` | `d3fc` 15.2.13 and `d3` 7.9.2 |
| `deckgl`, `deckgl-webgpu` | `d3` 7.9.2, then `deck.gl` 10.0.0, `dist.min.js` with both backends |
| `agcharts` | `ag-charts-community` 15.0.0, Community UMD bundle |
| `vega` | `vega` 6.5.0, `build/vega.min.js` |
| `scichart` | `scichart` 6.1.1, `index.min.js` and SIMD/non-SIMD WASM assets |
| `lightningchart` | `@lightningchart/lcjs` 9.1.1, `dist/lcjs.iife.es2019.js` |
| `billboard` | `billboard.js` 4.2.1, packaged D3 bundle and CSS |
| `g2` | `@antv/g2` 5.4.9, Canvas bundle |
| `g2-webgl` | `@antv/g2` 5.4.9, `@antv/g-lite` 2.7.3, `@antv/g-webgl` 2.1.4, production UMD bundles in that order |
| `syncfusion` | `@syncfusion/ej2-charts` 36.1.32 and its global dependencies at 36.1.28, 36.1.30, or 36.1.32 |
| `devextreme`, `devextreme-sampled` | DevExpress 26.2.3, production `dx.viz.js` |
| `jscharting` | `jscharting` 3.4.0, minified `dist/jscharting.js`, reported build `3.4.0.20230215`. Standalone only. |
| `kendo` | `@progress/kendo-ui` 2026.4.1214, `umd/kendo.dataviz.min.js`, with jQuery 4.1.0 |
| `chartgpu` | `chartgpu` 0.4.0, production ESM through esm.sh |
| `anychart`, `anychart-sampled` | `anychart` 9.0.0, core and stock bundles |
| `fusiontime`, `fusiontime-sampled` | `fusioncharts` 4.3.0, core and timeseries bundles |
| `googlecharts` | Frozen `52`, `corechart`, mutable `https://www.gstatic.com/charts/loader.js` |
| `elastic` | `@elastic/charts` 74.4.0 and its light theme, `moment` 2.31.0, `moment-timezone` 0.5.48, `d3-array` 2.12.1 |
| `victory`, `victory-canvas` | `victory` 38.2.1 |
| `recharts` | `recharts` 3.11.3 |
| `muicharts` | `@mui/x-charts` 9.20.0, `LineChart` entry |
| `financialcharts` | `react-financial-charts` 2.0.1, `d3-scale` 4.0.3 |
| `visx` | `@visx/shape`, `@visx/axis`, `@visx/scale`, and `@visx/grid` 4.0.0 |

### Production ESM and remote runtime delivery

The React adapters use production esm.sh entries with exact entry and peer versions, targeting ES2022.
Recharts, MUI, Victory, Nivo, and visx pin React, React DOM, and `react-is` to 19.3.1.
Elastic Charts and React Financial Charts pin those packages to 18.3.1.
MUI also pins `@mui/material` and `@mui/system` to 9.6.0, `@emotion/react` to 11.14.0, and `@emotion/styled` to 11.14.1.

The CLI integration uses `scripts/bench-module-bundle.mjs` and the existing Rolldown/cache path before browser startup and chart timers.
It bundles all module dependencies for a variant together. Separate dependency bundles can duplicate React and break shared hooks or context identity.
The browser imports the resulting local production ESM bundle.
The cache records dependency URLs, source SHA-256 hashes, byte counts, the bundle hash, and the Rolldown version.
Version pins identify requested versions. Source hashes identify captured bytes, not a guarantee that CDN output never changes.
React root creation, component construction, and commits remain inside chart initialization. Dependency loading does not mount a hidden warmup root.

Google Charts loads frozen version `52` and remote `corechart` code through `prepareRuntime()` before chart timers start.
DataTable construction, ingestion, layout, and drawing remain inside initialization.
The loader is mutable, and Google can apply critical fixes to frozen releases.
Network access remains necessary. A cached loader does not make the remote packages fully offline or reproducible.
Recorded dependency hashes do not establish an immutable Google runtime.

### Renderer configuration

LightningChart uses `@lightningchart/lcjs`.
amCharts uses the tagged GitHub browser distribution through jsDelivr, not npm entry points that require a bundler.

The modules use these performance choices:

| Variant | Chart configuration |
| --- | --- |
| `uplot` | Aligned columns, native pixel-level path reduction, and default cache settings. |
| `swiftplot` | `plot()` draws three `line()` marks on Canvas 2D. Each line uses native min/max reduction per device-pixel column. The chart uses the native x tooltip. |
| `d3` | Aligned columns and a canvas line generator, without point objects or external sampling. |
| `d3-minmax` | The same canvas renderer, with streaming min/max reduction at roughly four samples per device pixel. No intermediate sampled arrays. |
| `d3-svg` | The same aligned columns, scales, ticks, and pixel rounding. Three full-data SVG paths, SVG axes/grid, and an SVG cursor. No sampling or Canvas layer. |
| `d3-svg-minmax` | The same SVG renderer, with the shared min/max reducer and density threshold. `d3.path()` receives reduced commands and builds SVG path strings. |
| `chartjs` | Numeric points, `parsing: false`, native min/max sampling, and no animation or point markers. The adapter does not assume identical indices across datasets. |
| `echarts` | One interleaved typed buffer, explicit dimensions, native min/max sampling, and no animation or point markers. |
| `flot` | Native XY pairs and canvas lines. `setupGrid(true)` recalculates the axis ranges after `setData()`. `redrawOverlayInterval: 0` removes the fixed delay before the overlay callback. |
| `dygraphs` | Numeric timestamp rows and `Dygraph.dateTicker`, without per-row Date objects or CSV parsing. |
| `apexcharts` | Native Canvas addon with `dataReducer.enabled: false`. The pinned scalar-line reducer only supports LTTB. |
| `apexcharts-sampled` | The same Canvas addon with native LTTB enabled, `targetPoints: 1920`, and `threshold: 3840`. |
| `highcharts` | Boost with typed data columns. `useGPUTranslations: false` avoids Float32 precision loss for epoch-millisecond timestamps. |
| `lightweight` | Native line conflation (`enableConflation: true`), two automatic axes, and a custom legend with visibility controls and attribution. |
| `plotly` | WebGL `scattergl` line traces with typed arrays. |
| `plotly-svg` | SVG `scatter` line traces with the same typed arrays. Native line simplification keeps its default. |
| `highcharts-svg` | SVG lines with the same typed data columns and `boost.enabled: false`. |
| `canvasjs` | Native canvas line chart, without animation or point markers. |
| `zingchart` | Canvas output in fast mode, without trackers, point markers, or tooltips. Both `sampling-step: 1` and `smart-sampling: false` are necessary to draw every segment. |
| `amcharts` | `groupData: false` disables date grouping. `minDistance: 0` disables distance-based line simplification. `exactLocationX: true` uses original timestamps. |
| `amcharts-sampled` | Native date grouping with `groupCount: 1920`, average values, and `minDistance: 1`. amCharts detects the base interval and chooses the grouping interval. |
| `bokeh` | WebGL lines, Float64 columns, separate automatic y ranges, and no level-of-detail sampling. Canvas fallback causes an error. |
| `bokeh-canvas` | The same full Float64 columns and automatic axes, with `output_backend: 'canvas'`. No WebGL contexts. |
| `d3fc` | WebGL lines and SVG axes. Public `scaleMapper` projects timestamps in double precision before upload. No sampling. |
| `d3fc-canvas` | Native `seriesCanvasLine`, the same SVG axes and cursor, and full Float64 columns. One-physical-pixel lines, with DPR 1 for validation. No sampling. |
| `deckgl` | D3 automatic time and independent y axes, with full-data deck.gl `PathLayer` lines. Scaling occurs inside initialization. No sampling. Explicit WebGL2. |
| `agcharts` | Community Canvas lines, native line aggregation, keyed axes, no point markers, and no Enterprise modules. |
| `vega` | Canvas lines from one wide dataset, independent y scales, and no sampling or fold transform. Native `autosize.resize` refits the axes on replacement. |
| `scichart` | WebGL/WASM lines, Float64 input, native `Auto` resampling (observed MinMax-equivalent), and full native data retention. No axis bands, minor grid lines, or minor ticks. |
| `lightningchart` | Progressive Float64 x data, native zoom-dependent grouping, no automatic sorting, and full input retention. |
| `billboard` | Canvas lines, named columns, native `y`/`y2`, no animation or markers, and `boost.useWorker: false`. |
| `g2` | Canvas lines from wide rows, shared percentage-scale keys, a separate TCP scale key, and `fill: 'none'`. The adapter disables animation for the view, marks, and legend navigator. |
| `g2-webgl` | The same G2 configuration with `G.WebGL.Renderer`, three native GPU path checks, and renderer-owned context capture. |
| `syncfusion` | Canvas lines from a shared chart data source, Date input, native pixel-tolerance reduction, and no animation or markers. |
| `devextreme` | Continuous datetime axis, `aggregation: {enabled: false}`, and `synchronizeMultiAxes: false`. |
| `devextreme-sampled` | Native average aggregation with `aggregationGroupWidth: 1`. The continuous datetime axis and independent value axes remain unchanged. |
| `jscharting` | Standalone only. Ordinary lines, numeric XY pairs, time axis, independent y axes, and no adapter decimator. |
| `kendo` | Canvas `scatterLine`, Date-valued XY pairs, independent y axes, and no transitions or markers. |
| `anychart` | AnyStock, continuous `scatter` time scale, main and scroller grouping disabled, and independent linear y scales. The average mapping remains configured but inactive. |
| `anychart-sampled` | Native grouping defaults with the same average mapping and `scatter` time scale. The visible scroller remains disabled in both variants. |
| `fusiontime` | Specialized timeseries renderer, only one-minute bins, average aggregation, and `multiCanvas: false` for both axes in one plot. |
| `fusiontime-sampled` | Native default calendar bins through omission of `xAxis.binning`. Average aggregation and `multiCanvas: false` remain unchanged. |
| `googlecharts` | Classic `LineChart`, datetime column, native `targetAxisIndex`, and no startup animation or markers. |
| `elastic` | Canvas lines with `point.visible: 'never'` and `animateData: false`. Native M4 reduction keeps the first, minimum, maximum, and last values in each pixel column. |
| `timechart` | Native WebGL line strips, one device pixel wide, instead of triangle strips for thick lines. |
| `c3` | SVG lines with `xSort: false` for chronological input. `tick.fit: false` lets the time scale choose ticks instead of creating an SVG tick for each row. |
| `recharts` | SVG lines, continuous time scale, independent `yAxisId` values, and no animation or markers. |
| `muicharts` | Community SVG `LineChart` with stable axis and series definitions. Updates replace the dataset. No animation or markers. |
| `financialcharts` | Canvas lines, continuous `scaleTime()`, `plotFull: true`, and two native Chart contexts at the same origin. |
| `visx` | Custom SVG composition with native lines, axes, grid, and independent scales. Domain scans and component construction remain inside initialization. |

The standalone `bench/d3-minmax.html` demo and `bun run bench --variant d3-minmax` use the same adapter.
The SVG equivalent is `bench/d3-svg-minmax.html`, also available through `bun run bench --variant d3-svg-minmax`.
Both variants use the same reducer, without intermediate sampled arrays. SVG allocates its output path strings.

The reducer uses sorted timestamps to find each device-pixel column. It checks blocks of eight timestamps, then checks individual timestamps at the column boundary.
It scans every Y value and keeps the first, minimum, maximum, and last values of each run within the column.
Gaps restart the path, even within a column. The reducer projects Y only for vertices it emits.
Full-resolution data remains available for cursor lookup and automatic axis ranges.
Reduction costs belong to chart initialization, updates, and resize, not data preparation. This reduction preserves column extrema, not necessarily identical rasterized pixels.

ApexCharts 8.10.2 does not support `dataReducer.name: 'minmax'`.
Its scalar-line path calls LTTB directly, regardless of a supplied reducer name.
The base demo disables reduction because LTTB can omit one of two opposite extrema in a bucket.
For the base variant, the harness checks that all three parsed series contain 55,550 values after initialization, outside the chart timing window.
The sampled variant enables native LTTB instead. Full input does not imply full processed output.
No custom decimator, manual plot-width estimate, or second initialization pass replaces the native reducer.

The D3, Plotly, and Highcharts SVG wrappers reuse their original adapters through `makeChartWithOptions`.
D3 shares preparation, automatic dual-axis ranges, calendar ticks, and pointer/legend behavior between its Canvas and SVG modes.
SVG path generation and DOM construction remain inside initialization. Cleanup removes listeners and cancels pending cursor frames.
Each pair loads identical vendor bundles, including the disabled Boost module for `highcharts-svg`.
Both modes retain automatic y ranges and full input. Preparation and cleanup use the same functions.
Highcharts Boost also changes data processing and interaction features. This comparison does not isolate only the drawing backend.
The Bokeh Canvas, d3fc Canvas, and G2 WebGL variants are thin wrappers around shared `makeChartWithOptions` functions.
Each pair shares preparation, automatic dual axes, cleanup, and all 55,550 rows across three series. No custom sampling reduces the workload.

Bokeh Canvas loads the same core, GL, and plotting API bundles as Bokeh WebGL to control library-load costs.
The Canvas backend does not create WebGL contexts, despite the loaded GL bundle.
Both Bokeh variants use one native tooltip for all three series. A single hit test identifies the shared timestamp.
d3fc Canvas shares the original SVG axes, cursor, and full Float64 columns. Both modes use one-physical-pixel line widths.

The `deckgl` adapter is a deck.gl+D3 composition, not a complete chart API from deck.gl.
D3 supplies the automatic time scale, calendar ticks, independent percentage and MB scales, SVG axes, grid, legend, and cursor.
Inside `makeChart()`, D3 scales every point in double precision before the adapter passes screen coordinates to three deck.gl `PathLayer` objects.
Each path contains all 55,550 points. Path construction, scaling, and native deck.gl tessellation remain inside initialization, not data preparation.
Neither variant samples the data. Both use the same production bundle and set `deviceProps.type` to prevent backend fallback.
`deckgl` requests `webgl` and checks that Deck uses the canvas's WebGL2 context.
`deckgl-webgpu` requests `webgpu` and enables `PathLayer` antialiasing for one-pixel lines because the WebGPU canvas lacks multisampling.
The metadata records `webgl2` or `webgpu`, `sampling: 'none'`, and `lossy: false`. These labels describe configuration, not measured visual accuracy.


```sh
bun run bench --variant deckgl
# Cache-only browser validation after the dependencies are available:
TEST_DECKGL_BROWSER=1 node scripts/test.mjs --no-coverage test/integration/bench-deckgl-browser.mjs
```

An explicit deck.gl-only run uses Chrome's default backend unless `--vulkan` is supplied.
The default Linux suite still requests Vulkan for every worker because it includes ChartGPU.

G2 WebGL loads production UMD bundles in global order `G2`, `G`, then `G.WebGL`.
Both G2 variants set `fill: 'none'` on each line. Without it, the WebGL renderer triangulates an invisible polygon for each series.
The full-data benchmark exceeded the five-second limit without this setting.
Both adapters await `chart.render()`, `chart.changeData()`, and `chart.changeSize()` on the same chart.

The WebGL adapter requires three native GPU line paths and exposes the renderer-owned context through `getWebGLContexts()` without a probe context.
If neither WebGL2 nor WebGL1 is available, the adapter reports a context creation error instead of waiting for `render()`.
Trace and memory runs check GPU completion, including WebGL2 fences. The rAF pass does not add a fence.

Recharts 3.11.3 considers every timestamp a tick candidate on the continuous time axis.
The default collision check measures thousands of labels on each layout pass.
Both adapters use `interval: 'equidistantPreserveStart'`. Recharts selects the smallest stride that avoids label collisions and keeps the first tick.
This affects only the labels and ticks. The lines retain every point and the original time spacing.
Recharts and MUI Charts measure the axes. Recharts also sizes the legend.

The FusionTime base sets `minute: [1]` and empty arrays for `year`, `month`, `day`, `hour`, `second`, and `millisecond` in `xAxis.binning`.
Average aggregation remains enabled. The current minute-aligned fixture has one observation per bin, so the average does not combine observations.
Multiple observations within a minute can merge and hide peaks. This configuration does not preserve arbitrary sub-minute data.

Both FusionTime variants select their own time range. Calendar bins can extend that range before the first sample.
The sampled variant passes numeric timestamps without `format: '%Q'`.
With `%Q`, FusionTime can reuse the initial timestamp gap as the minimum calendar bin after a data update.

C3 0.7.20 creates 166,650 invisible SVG circles for the full fixture despite `point.show: false`.
Some internal transitions still run for 250 ms despite `transition.duration: 0`.

These configurations do not provide identical rendering or interaction features.
Input retention and disabled reducers do not guarantee preservation of every visible feature.
Other native reduction and grouping can change displayed detail without removing the full input.
Lightweight Charts uses grouped closing values for lines, not a min/max envelope, and can hide peaks at wide zoom levels.
Native sampling can also change automatic ranges.

For example, ECharts 6.1.0 min/max sampling ends the visible time range three minutes early for this fixture at DPR 1.
All 55,550 raw rows remain available. The adapter does not override the range to conceal this behavior.
These results compare the configured demos, not identical drawing algorithms.

### Sampled variants

The five sampled wrappers enable native reduction through shared `makeChartWithOptions` functions.
Each pair shares dependency pins, data preparation, automatic dual axes, and cleanup.
Both variants receive all 55,550 rows across three series. No custom reduction or pre-reduced input replaces the native workload.


| Sampled variant | Native configuration | Sampling label |
| --- | --- | --- |
| `apexcharts-sampled` | `dataReducer: {enabled: true, targetPoints: 1920, threshold: 3840}` selects the pinned scalar-line LTTB path. | `LTTB (1920)` |
| `amcharts-sampled` | `groupData: true`, `groupCount: 1920`, and native grouping intervals. Series use `valueYGrouped: 'average'` and `minDistance: 1`. The configuration omits `exactLocationX`. | `avg+distance` |
| `devextreme-sampled` | `aggregation: {enabled: true, method: 'avg'}` and `argumentAxis.aggregationGroupWidth: 1`. | `avg (1px)` |
| `anychart-sampled` | Native main and scroller grouping defaults, without the base grouping-disable calls. Average mappings and `xScale('scatter')` remain unchanged. The visible scroller stays disabled. | `avg (calendar)` |
| `fusiontime-sampled` | Omission of `xAxis.binning` selects default calendar bins. Average aggregation remains enabled. The base restricts bins to one minute. | `avg (calendar)` |

After data replacement, amCharts can keep the old grouping interval until resize.
The sampled adapter calls `DateAxis.markDirtyValues()` after the first frame. This lets amCharts select the interval for the new range during the update.

LTTB can lose one of two opposite extrema within a bucket. Average aggregation can attenuate or remove peaks.
Grouping and distance-based simplification can also change timestamps and visible detail.
Sampling labels describe configured behavior, not an accuracy guarantee or a measured output count.
Full input retention does not guarantee full native output or visual fidelity.


## Data formats

Each preparation function reads the packed input directly and allocates fresh output.
No adapter rewrites the input, caches prepared data between samples, or removes rows before library initialization.
The [adapter audit](../docs/investigations/benchmark-adapter-overhead.md) lists the findings by library and separates preparation costs from rendering costs.


| Library | Prepared representation | Reason |
| --- | --- | --- |
| uPlot, D3 | Four aligned numeric arrays | Shared timestamps, without point records. |
| SwiftPlot | Four typed columns: `{x, cpu, ram, tcp}` | All three lines share `x` in milliseconds since the Unix epoch. `line()` receives the full columns. |
| Highcharts | Four Float64 columns in three data-table configurations | Boost supports typed columns. All tables share the prepared x column. |
| Plotly | Four Float64 columns | `scattergl` accepts separate x and y arrays. All traces share x. |
| LightningChart | Four Float64 columns | The progressive dataset API accepts typed columns without row objects. |
| Bokeh, d3fc | Four Float64 columns | Bokeh uses `ColumnDataSource`. d3fc uses accessors over the columns. |
| SciChart | Four Float64 columns, with timestamps in seconds | `appendRange()` copies full input into native storage during initialization. |
| AG Charts Community, Vega | One array of `{time, cpu, ram, tcp}` rows | All three series share the wide dataset. Vega copies rows during initialization before tuple ingestion. |
| ECharts | One interleaved Float64 buffer | A supported typed-data path, without row objects. Keyed columns are not necessarily faster. |
| amCharts | One array of `{date, cpu, ram, tcp}` rows | All three series share the prepared records. |
| Dygraphs | Rows of `[timestamp, cpu, ram, tcp]` | The native numeric format avoids Date allocation and date-input conversion copies. |
| Chart.js | Three arrays of `{x, y}` | The skipped-parsing and sampling path needs the internal point format. |
| ApexCharts | Three arrays of `[x, y]` | Native reduction needs explicit x values, unlike scalar series with shared labels. |
| Flot, ZingChart | Three arrays of `[x, y]` | Ordinary supported XY input, without custom ingestion hooks or index-based time spacing. |
| CanvasJS | Three arrays of `{x, y}` | The documented point format, with numeric timestamps rather than Date objects. |
| Lightweight Charts | Three arrays of `{time, value}` | The public `setData()` contract uses point records. |
| Billboard | Four named columns | Native `data.columns` input shares numeric timestamps. |
| G2, Recharts, MUI, React Financial Charts, visx | One array of `{time, cpu, ram, tcp}` rows | Shared wide input with numeric millisecond timestamps. |
| Syncfusion, DevExtreme | Wide rows with Date-valued `time` | Native datetime input. Date allocation remains in preparation. |
| JSCharting | Three arrays of numeric `[x, y]` pairs | Native point input on a continuous time axis. |
| Kendo | Three arrays of `[Date, y]` pairs | `scatterLine` preserves calendar spacing without category aggregation. |
| AnyChart, FusionTime | Rows of `[timestamp, cpu, ram, tcp]` | Native table input. FusionTime copies rows during initialization before DataStore adds row identifiers. |
| Google Charts | Rows of `[Date, cpu, ram, tcp]` | DataTable construction and ingestion remain inside initialization. |

Each four-column Float64 representation contains 1,777,600 bytes of numeric data, excluding wrappers and library allocations.
Columnar preparation does not imply zero-copy initialization.
Highcharts copies columns internally. Plotly converts date-axis data and allocates rendering structures.
Library-owned copies remain part of the measured initialization and memory costs.

The adapters retain automatic y ranges and original timestamp values.
Dygraphs uses its date ticker and date axis formatter with numeric timestamps.

Normal chart and legend construction still creates DOM elements inside initialization.

Interaction features still differ: ZingChart disables trackers and tooltips, while other adapters provide different hover and legend behavior.
Highcharts completion awaits its Boost canvas events, not a guarantee that all deferred hover-tree work has finished.
These limits prevent a claim of identical output or interaction costs across libraries.

### API references

These references describe the supported data formats and configuration:

- [uPlot data contract](../docs/README.md#data-format) and [D3 canvas line generators](https://d3js.org/d3-shape/line#line_context).
- [SwiftPlot large-data guide](https://swiftplot.dev/guides/large-data) and [two-axis example](https://swiftplot.dev/examples/two-y-axes).
- [Chart.js performance](https://www.chartjs.org/docs/latest/general/performance.html) and [sampling requirements](https://www.chartjs.org/docs/latest/configuration/decimation.html).
- [ECharts dataset formats](https://echarts.apache.org/handbook/en/concepts/dataset/) and [6.1.0 typed-data implementation](https://github.com/apache/echarts/blob/6.1.0/src/data/helper/dataProvider.ts).
- [Flot data and axis API](https://www.flotcharts.org/flot/docs/API/) and [Dygraphs native formats](https://dygraphs.com/data.html).
- [ApexCharts canvas renderer](https://apexcharts.com/docs/options/chart/renderer/) and [8.10.2 data-reduction implementation](https://cdn.jsdelivr.net/npm/apexcharts@8.10.2/src/modules/Data.js).
- [Highcharts Boost guidance](https://www.highcharts.com/docs/advanced-chart-features/boost-module) and [Plotly initialization API](https://plotly.com/javascript/plotlyjs-function-reference/).
- [CanvasJS data formats](https://canvasjs.com/docs/charts/basics-of-creating-html5-chart/working-with-data/) and [Lightweight Charts time-scale configuration](https://tradingview.github.io/lightweight-charts/docs/api/interfaces/TimeScaleOptions).
- [amCharts grouping guidance](https://www.amcharts.com/docs/v5/charts/xy-chart/axes/date-axis/#Performance_implications).
- [LightningChart 9 declarations](https://cdn.jsdelivr.net/npm/@lightningchart/lcjs@9.1.1/dist/lcjs.d.ts).

LightningChart runtime validation requires a valid user-supplied key. API checks alone do not establish a successful browser run.

## License and availability limits

Runnable code does not establish permission for every use. The applicable vendor terms remain separate from benchmark configuration.

| Library | Terms relevant to these demos |
| --- | --- |
| ApexCharts | Custom Community, Commercial, and OEM terms, not MIT. The competing-product restriction requires review for use in this repository. |
| Highcharts | Proprietary license terms. |
| CanvasJS | Branded noncommercial or evaluation use. Commercial use requires a license. |
| ZingChart | Branded evaluation distribution. The demo supplies no license keys. |
| amCharts | Linkware terms require the original license and prohibit disabling, hiding, or altering the branding link. The demo leaves the logo, link, and animation unchanged. |
| Lightweight Charts | Apache-2.0 with attribution requirements. The demo retains the attribution logo and adds a TradingView notice and link. |
| Plotly | MIT. |
| AG Charts Community | MIT Community bundle only. No Enterprise modules. |
| Vega | BSD-3-Clause. |
| SciChart | Vendor Community startup or a supplied runtime key. Vendor technical checks and branding remain intact. |
| LightningChart | Vendor-issued runtime key required. Vendor technical checks and branding remain intact. |

The adapters retain vendor technical checks, evaluation notices, and license branding.
Successful browser rendering does not establish license or publication permission for Syncfusion, DevExtreme, JSCharting, Kendo, AnyChart, or FusionTime.
DevExtreme evaluation warnings remain visible. Licensed v26.2 use requires the appropriate vendor runtime key.
The adapters do not remove branding to improve timing or appearance.

The harness retains vendor license enforcement.
Publication remains the user's decision. This documentation states no legal conclusion and claims no vendor agreement or publication permission.

### JSCharting benchmark restriction

The adapter and `bench/JSCharting.html` remain available, with the pinned source `https://cdn.jsdelivr.net/npm/jscharting@3.4.0/dist/jscharting.js`.
Build `3.4.0.20230215` becomes ready correctly, but vendor `destroy()` retains charts and listeners.
The references include a global validate queue, window pointer listeners, and anonymous `beforeprint`/`afterprint` listeners.


`benchmarkRestrictions` blocks repeated samples. The default suite emits an explicit JSCharting skip, and explicit benchmark selection fails.


### LightningChart and SciChart runtime configuration

Do not commit license keys or put them in manifests, reports, or shared command examples.
Supply these environment variables through your local environment or secret manager:

| Variable | Value |
| --- | --- |
| `LIGHTNINGCHART_LICENSE` | Required vendor-issued LightningChart runtime key |
| `LIGHTNINGCHART_LICENSE_INFORMATION` | Optional JSON containing vendor-required license metadata |
| `SCICHART_LICENSE` | Optional SciChart runtime key. Without it, the adapter calls the vendor's `UseCommunityLicense()`. |

With `LIGHTNINGCHART_LICENSE`, the default suite includes LightningChart after the default chart variants.
Without a key, the suite reports an explicit LightningChart skip. Explicit selection without a key fails the availability check.

To select only LightningChart, use:

```sh
npm run bench -- --variant lightningchart
```

The harness supplies the license configuration to the browser through CDP before tracing starts.
The manifest and report JSON contain no supplied license secrets.
Vendor license validation can require network access. A local dependency cache does not guarantee offline operation or prevent vendor network traffic.

For a standalone demo, supply `globalThis.benchmarkLightningChartOptions` before `runDemo('lightningchart')`.
The object requires `license`, with optional `licenseInformation`. There is no fabricated key or automatic Community fallback for LightningChart 9.
SciChart accepts `globalThis.benchmarkSciChartOptions.runtimeLicenseKey`. Its Community path does not bypass vendor validation or branding.

## Dashboard benchmark

From the repository root, run the dashboard benchmark:

```sh
bun run bench:dash
```

The package script selects `--dashboard --gpu`. The default mode combines trace timings and process memory on the same samples.
Bun forwards arguments directly, without an extra `--` separator.

| Command | Purpose |
| --- | --- |
| `bun run bench:dash --trace` | Trace only |
| `bun run bench:dash --present` | Combined mode with update presentation latency |
| `bun run bench:dash --memory` | Process memory only |
| `bun run bench:dash --raf` | Untraced rAF latency only |
| `bun run bench:dash --variant uplot` | Local uPlot only |
| `bun run bench:dash --variant chartjs --dpr 2` | Chart.js only, at DPR 2 |
| `bun run bench:dash --variant idle` | Explicit idle diagnostic only |
| `bun run bench:dash --verbose` | Include trace thread columns in the table |
| `bun run bench:dash --summarize-only` | Recompute the saved combined summary without Chrome |
| `bun run bench:dash --no-vulkan` | Disable automatic Vulkan selection, but retain `--gpu` |

`--trace --memory` explicitly selects combined mode. `--raf` cannot combine with either flag.
`--summarize-only` also accepts the measurement flags and `--verbose`. It uses the saved DPR and rejects `--dpr` and `--variant`.

Combined and memory-only modes require Linux `/proc`.
The existing backend policy applies: Linux suites with ChartGPU automatically request Vulkan for every selected variant.
Focused runs without ChartGPU use the default Chrome backend unless `--vulkan` selects Vulkan explicitly.

The dashboard contains 20 independent charts in four columns and five rows, without gaps.
Each tile measures 480 × 216 CSS pixels. The grid fills the 1920 × 1080 CSS viewport.
Each chart has five same-unit signals on one Y axis and 300 rows per series: 30,000 points across the dashboard.

`bench/dashboard/common.mjs` generates deterministic, independent inputs. It does not use the original packed data.
The lifecycle validates and freezes the canonical frames at fixture load, before session capture and baselines.
In memory modes, the blank checkpoint precedes fixture load.
At DPR 1, the target is a one-pixel line without animation or persistent point markers.
uPlot keeps its default point visibility, so the two endpoints can appear during initialization.
Adapters use native legends where available and small custom legends where necessary.

Every mode uses three warmup sessions and seven measured sessions per variant.
`small-init` creates each chart with the two middle rows of its source data.
`data-update` updates those same charts to 300 rows. There is no resize or hover operation.

Tile operations start as one asynchronous batch, not a sequence of per-chart readiness waits.
Each operation has one shared five-second watchdog for all 20 tiles, including preparation and settling.
Post-update GC/live and final destruction each have a separate five-second budget.

Markers cover the whole dashboard. Host creation belongs to initialization, while input preparation occurs outside chart markers.
Trace `init ms` and `update ms` describe tracked host-thread work for the whole dashboard, not per-chart averages or exclusive CPU time.
With `--present`, trace and combined tables show `present ms` after `update ms`. It measures [presentation latency](#update-presentation-latency) for the whole dashboard.
The `gpu ms` column does not measure hardware GPU execution time. The `jsMs` field describes elapsed readiness, including asynchronous waits.

After three warmups, each `ms` column shows the arithmetic mean of its finite values across seven measured sessions. This rule includes rAF timings.
For trace `init ms` and `update ms`, each session supplies one total for the whole dashboard per operation. Memory columns still use minima.

Deep native-data validation requires explicit `benchmarkLifecycle.validate()` calls in separate diagnostic fixtures.
Neither capture nor preflight calls this method. This separation prevents validation-only allocations from contaminating peak memory.
Capture retains page/grid geometry checks, checks for 20 distinct chart handles, and graphics-health checks.
Trace and memory modes also retain graphics completion checks.

Memory uses the existing `through-update-v1` lifecycle.
Each fresh browser supplies its own settled, post-GC `/blank` checkpoint before library or fixture load.
The blank checkpoint uses the same viewport, DPR, and trace mode as the chart samples.
Adjusted retained and peak memory subtract only this blank checkpoint. Library and fixture overhead remain included.

Peak covers initialization, preparation, and update through the post-update GC/live checkpoint.
All 20 charts and their full prepared inputs remain alive at `live`.
There is no post-update polling phase, cleanup snapshot, or cleanup GC. Normal chart destruction still occurs.
No process reads or forced GC occur after `live`.

The dashboard has 46 chart adapters: 45 default variants plus license-gated LightningChart.
They reuse pinned vendors, native updates, cleanup, readiness helpers, and the existing React helpers where applicable.
The dashboard uses G2 Canvas only. It skips `googlecharts`, `jscharting`, and unlicensed LightningChart.

Highcharts retains native Boost thresholds and uses SVG at 300 rows. Its dashboard metadata records SVG rather than WebGL.

DevExtreme, Syncfusion, and Kendo license banners can obscure charts. The harness does not hide or dismiss these banners.

Reports contain the `dashboard-v1` workload snapshot, including chart count, series count, row count, grid dimensions, and tile size.
All modes reject mixed single-chart/dashboard reports and different dashboard dimensions. Saved summaries use the same checks.
Dashboard reports use separate filenames, as described under [Saved results](#saved-results).

The [dashboard README](../bench/dashboard/README.md) describes adapter constraints, virtual WebGL, and the dashboard protocol.

## Commands

Run the combined trace and process-memory single-chart benchmark:

```sh
npm run bench
```

To measure update presentation latency in combined mode, run `npm run bench -- --present`.
For trace-only capture, run `npm run bench:trace -- --present`.
Memory-only and rAF-only modes do not support `--present`.

To include `main ms` and `gpu ms` in the live table, use:

```sh
npm run bench -- --verbose
```

`--verbose` defaults to false. It changes only the table, not the measurements, full rows, or saved JSON.
The flag applies to live tables and saved summaries. Memory-only and rAF-only tables have no `main ms` or `gpu ms` columns.

For separate measurements, use:

```sh
npm run bench:trace
npm run bench:memory
npm run bench:raf
```

| Command | Measurements |
| --- | --- |
| `bench` | Trace timings and process memory on the same chart samples |
| `bench:trace` | Trace timings, without process polling or forced GC |
| `bench:memory` | Process memory, without tracing |
| `bench:raf` | Untraced next-rAF latency, without process polling or forced GC |

There is no JS-heap benchmark or heap-usage sampling.
The memory modes still use CDP to request GC and identify process roles.
Process memory values come from Linux `/proc/<pid>/smaps_rollup`.

### Browser updates

Before each suite, the runner checks the [Chrome for Testing Stable metadata](https://googlechromelabs.github.io/chrome-for-testing/last-known-good-versions.json).
An unchanged release reuses the cached executable.
For a changed release, the runner removes obsolete browser directories, then downloads and extracts the new Chrome Headless Shell.
The cache is `node_modules/.cache/uplot-bench`. Unrelated cache files remain unchanged.
All workers inherit the same executable for that suite. The legend and Chrome canvas-sprite benchmarks use the same update policy.

A failed Stable lookup stops the run without a stale-cache fallback.
A failed replacement leaves no fallback browser after removal of the old release.
`CHROME_BIN` selects an explicit executable and skips update checks and cache cleanup.
Cache-only integration tests use this override or the newest installed shell. They never download a browser.
Help and saved-summary commands do not check for updates.

To update the browser without a benchmark, run:

```sh
npm run bench -- --install-only
```

Reports retain the actual browser version and launch arguments.
Results from separate runs can use different browser versions. Browser updates can change timing, memory, or graphics behavior.
Historical reproduction scripts under `docs/investigations` retain their original version requirements. Automatic cache cleanup can remove those versions.

### Headless Shell and GPU rendering

The harness retains Headless Shell rather than full Chrome for Testing with `--headless`.
Both use Chromium's Blink, V8, Skia, Viz, ANGLE, and Dawn components. Shell replaces the Chrome browser layer, not these engines.
The smaller shell is suitable for these chart workloads. Shared components do not guarantee identical timing or memory results.

A source review of release `156.0.8078.80` found equivalent default graphics selection on Linux:

- Without `--enable-gpu`, `--use-gl`, or `--use-angle`, both select ANGLE's `swiftshader-webgl` software configuration.
- `--enable-gpu` bypasses that default in both. Hardware availability, drivers, blocklists, and backend selection still determine acceleration.
- `--enable-features=Vulkan` alone does not bypass the software default. The harness also supplies `--enable-gpu` for Vulkan runs.
- Shell creates a compositor without the forced-software setting. Both use Ozone's headless platform on Linux.
- Shell's external frame control is disabled by default. This harness does not enable virtual time or manual frame control.

Full Chrome and Shell differ in browser services, window integration, and field-trial initialization.
Feature trials can change graphics decisions, including GPU rasterization. Matching versions and GPU flags alone does not guarantee matching feature configuration.
Neither headless implementation measures physical display presentation.

`--use-angle=vulkan` selects the ANGLE backend. It is not interchangeable with `--enable-features=Vulkan`.
WebGPU uses Dawn and has its own adapter selection. A GPU process alone does not prove hardware Canvas, WebGL, or WebGPU acceleration.
The reports retain Chrome system information for the observed configuration. Requested backend metadata describes only the request.
No performance comparison supports these source-based conclusions. No browser benchmark ran for this review.

Release sources: [Shell startup](https://github.com/chromium/chromium/blob/156.0.8078.80/headless/lib/headless_content_main_delegate.cc),
[Chrome headless startup](https://github.com/chromium/chromium/blob/156.0.8078.80/chrome/browser/headless/headless_mode_init.cc),
[GL selection](https://github.com/chromium/chromium/blob/156.0.8078.80/ui/gl/gl_implementation.cc),
[Shell compositor](https://github.com/chromium/chromium/blob/156.0.8078.80/headless/lib/browser/headless_window_tree_host.cc),
[Shell field trials](https://github.com/chromium/chromium/blob/156.0.8078.80/headless/lib/browser/headless_field_trials.cc),
[Chrome field trials](https://github.com/chromium/chromium/blob/156.0.8078.80/chrome/browser/metrics/chrome_feature_list_creator.cc).

### Device pixel ratio

To select a different DPR, append `-- --dpr NUMBER`:

```sh
npm run bench -- --dpr 2
```

For the full default suite with Bun, run:

```sh
bun run bench
```

On Linux, the default suite requests Vulkan. Focused runs of `chartgpu`, `vertexa`, `timechart`, `webgl-plot`, `deckgl-webgpu`, and `echarts-gl` also request Vulkan.
The harness adds `--enable-gpu` and `--enable-features=Vulkan` to every selected worker.
Vulkan reports and traces use separate filenames from default-backend results.
Other runs retain Chrome's default backend unless the command overrides it.
ChartGPU still requires hardware WebGPU. Automatic Vulkan selection cannot supply missing GPU access or driver support.

To run only ChartGPU, use:

```sh
bun run bench --variant chartgpu
```

`--vulkan` explicitly requests Vulkan on any platform. `--no-vulkan` disables automatic Vulkan selection without disabling `--gpu`.
These flags cannot be combined. A focused run of another library needs `--vulkan` to match a Linux default-suite run.

### Compare sampled and base variants

For a comparison with the full Linux suite, use `--vulkan` for both variants.
Each command selects only the named variant. These commands do not change the five-second sample budget.

```sh
npm run bench -- --variant apexcharts --vulkan
npm run bench -- --variant apexcharts-sampled --vulkan
npm run bench -- --variant amcharts --vulkan
npm run bench -- --variant amcharts-sampled --vulkan
npm run bench -- --variant devextreme --vulkan
npm run bench -- --variant devextreme-sampled --vulkan
npm run bench -- --variant anychart --vulkan
npm run bench -- --variant anychart-sampled --vulkan
npm run bench -- --variant fusiontime --vulkan
npm run bench -- --variant fusiontime-sampled --vulkan
```

For a comparison with Chrome's default backend, omit `--vulkan` from both commands in a pair.
These sampled pairs do not automatically select Vulkan. Reports from different requested backends are not equivalent comparisons.

## Library scope and progress

The default suite runs the chart variants in `benchmarkVariants` from `bench/demo-dependencies.mjs`.
No mode adds an automatic idle run.

LightningChart follows these libraries when `LIGHTNINGCHART_LICENSE` supplies a runtime key.
Without that key, the suite records an explicit skip rather than an empty benchmark row.
Each variant uses a fresh browser with only its library and required demo dependencies.
Adjusted memory uses each browser's own blank checkpoint and requires no separate idle report.
The main table omits the explicit idle diagnostic.

Each single-chart variant runs one to three warmup sessions.
Each session creates a two-point chart, updates it with the full dataset, then resizes it to 1200×400.
Supported variants then measure ten mouse moves with 50 ms between each acknowledgment and the next move.

The runner adds the operation windows (`windowMs`) and subtracts the 200 ms timer per operation.
For `hover-10`, it also subtracts the nine 50 ms intervals. The result estimates elapsed time, not thread work or CPU time.

If the first estimate is at least 1000 ms, the runner starts measurements after one warmup.
Otherwise, the lower of the first two estimates determines the session counts.
Fast variants get a third warmup for JIT optimization. This warmup does not change the counts or contribute to the measurements.
The JSON field `sessionPlan` records the estimates that determined the counts and the number of warmup and measured sessions.

| Warmup estimate | Warmups | Measured sessions | Pause before the next variant |
| --- | ---: | ---: | ---: |
| Lower of first two below 350 ms | 3 | 7 | None |
| Lower of first two at least 350 ms | 2 | 3 | 1 s |
| First at least 1000 ms | 1 | 2 | 3 s |

The suite also pauses for 3 seconds after a sample timeout. These pauses occur between browsers, outside trace and memory capture.
The pauses reduce sustained load but do not guarantee a constant CPU temperature.
Use the shorter runs for approximate rankings. Fewer sessions give more variable means and fewer chances to observe a low memory value.

Setup, preparation, and teardown each wait for two animation frames without an extra timer.
Each operation retains its full settling interval, graphics completion checks, and timeout.
An interactive terminal shows one table that updates in place after each library finishes.
All implementations of a library stay together in the table.
Trace and combined tables rank each library group by the lowest `update ms` among its implementations, before display rounding.
Each implementation uses its mean update work. Presentation latency does not affect the ranking.
Within each group, implementations appear from fastest to slowest. Failed or unavailable implementations appear last within their group.
rAF tables use `next rAF ms` for both group and implementation order. Memory-only tables retain execution order, with library groups together.
Groups without a finite timing appear last in timed tables. Ties retain execution order, or first-seen order for reports without an execution list.
Saved summaries use the same ordering. Display order does not change execution order or raw report order.
The current progress status appears below the table.
Worker output is captured and shown only on failure, so it cannot interrupt the table.
Redirected output contains plain-text progress and one final table, without cursor-control sequences.
Interactive terminals always receive the incremental table, regardless of their reported width or height.
Oversized tables can leave earlier rows in scrollback because cursor movement cannot erase that region.
After a terminal resize, the display starts a fresh block to avoid erasing unrelated output.
The suite saves partial results after each selected variant.
A failed run keeps its completed results and marks the suite report incomplete.

To select only Chart.js, use:

```sh
npm run bench -- --variant chartjs
```

`benchmarkVariants` in `bench/demo-dependencies.mjs` fixes the single-chart execution order across runs.
Variants run from lowest to highest `init ms + update ms + resize ms` in the reference run.
The sum excludes preparation and hover for all variants. The results table still shows `hover10 ms` for variants that support hover.
This puts lighter variants before sustained heavy workloads, regardless of library grouping. The dashboard uses a separate order.
`benchmarkRestrictions` excludes Google Charts and JSCharting without disabling their standalone demos.
Explicit benchmark selection also rejects these variants and reports the reason.
`chartgpu` is also selectable. `lightningchart` requires a runtime key.

To run the idle diagnostic without a chart variant, use:

```sh
npm run bench -- --variant idle
```

The diagnostic is optional in every mode. It does not supply an offset for memory subtraction.

Default suite reports include the skipped variants and their reasons.

### Why Google Charts is standalone-only

The [standalone demo](../bench/GoogleCharts.html) reports completion at the `ready` event.
After `ready`, Google Charts 52 builds an offscreen HTML table for accessibility on each redraw.
The full dataset produces 55,550 rows and 222,200 data cells.
The [five-second limit](#operation-timeout) includes this work and the browser layout that follows.

A diagnostic run in Chrome Headless Shell 159 used a temporary adapter that kept the same chart for updates and resizes.
Both columns show elapsed time from the start of the chart operation.

| Operation | Time to `ready` | Time through settling |
| --- | ---: | ---: |
| Two-row initialization | 91 ms | 338 ms |
| Full-data update | 1,443 ms | 7,673 ms |
| Resize | 775 ms | 7,649 ms |

With fixed column widths and `white-space: nowrap`, Chrome kept the table in its accessibility tree.
The update and resize still exceeded five seconds.
With `content-visibility: auto` on the offscreen wrapper, the update took 3,490 ms and the resize took 2,353 ms.
However, Chrome omitted the table from its accessibility tree, so the demo does not use this workaround.

### ChartGPU demo and default-suite benchmark

[`bench/ChartGPU.html`](../bench/ChartGPU.html) uses the shared runner and pinned `chartgpu` 0.4.0 production ESM through esm.sh.
The published package exports `version: '1.0.0'`, despite the 0.4.0 dependency pin. Saved dependency provenance identifies the loaded package.
The adapter retains all 55,550 rows in typed columns, with native time and independent percentage/TCP axes.
It uses `sampling: 'none'`, `performance.lod: 'strict'`, no animation, default antialiasing, and one-physical-pixel lines.
Time ticks use native duration steps, not true calendar-month boundaries.

Each chart creates its own WebGPU device during initialization.
Lifecycle updates retain that chart and device. Sessions do not share an adapter-owned device cache.
The adapter submits its first frame in external mode, awaits the submission microtask, then awaits `queue.onSubmittedWorkDone()`.
It then enables automatic rendering for interaction. Cleanup disposes the chart and destroys its owned device.
These completion checks do not measure hardware GPU execution time or establish browser presentation completion.

The benchmark checks every adapter-exposed device queue after settling, with a one-second completion bound inside the five-second sample deadline.
It records per-sample `webgpu` status and rejects device loss, GPU errors, incomplete queues, and failed cleanup.
No probe devices or pixel readbacks enter the benchmark. The rAF mode adds no post-render fence but retains the adapter's initial queue wait.

For the standalone demo, open `bench/ChartGPU.html` through localhost or HTTPS in a hardware-WebGPU-capable browser.
The page downloads the pinned module from esm.sh.

For the cache-only browser smoke, first cache the pinned module:

```sh
node --input-type=module -e 'import {bundleModuleDependencies} from "./scripts/bench-module-bundle.mjs"; import {demoDependencies} from "./bench/demo-dependencies.mjs"; await bundleModuleDependencies(demoDependencies.chartgpu, {cacheDir: ".cache/benchmarks/framework-modules"});'
```

Then run the opt-in test:

```sh
TEST_CHARTGPU_BROWSER=1 node scripts/test.mjs --no-coverage test/integration/bench-chartgpu-browser.mjs
```

For the Vulkan configuration, run:

```sh
TEST_CHARTGPU_BROWSER=1 TEST_CHARTGPU_VULKAN=1 node scripts/test.mjs --no-coverage test/integration/bench-chartgpu-browser.mjs
```

This smoke-test opt-in adds `--enable-features=Vulkan`. The benchmark harness selects Vulkan automatically for Linux runs that include ChartGPU.
Results from different requested backends are not equivalent comparisons.

The test requires the existing cached Chrome. It probes hardware before it loads vendor modules.
With a hardware adapter, it checks fresh 200-row and 55,550-row charts, with a hard five-second limit per sample.
The sample limit includes preparation, GPU completion, and cleanup. The test does not produce ranked benchmark results.

## Timing and memory protocol

### Lifecycle phases

The benchmark measures three operations, plus hover for supported variants. Observable Plot rebuilds its figure during update and resize. Other variants retain the chart.

1. `small-init`: Create the host and chart with the two middle rows of the fixture.
2. `data-update`: Replace that input with the full dataset: 55,550 rows and 166,650 total series points.
3. `resize`: Resize the same chart from 1920×600 to 1200×400, without replacing its data.
4. `hover-10`: Move the mouse over ten distinct datapoints, with CPU, RAM, and TCP Out as alternating targets.

Each session starts with a new small chart. It never shrinks a full chart before measurement.
The update expands both ends of the time range. Y-axis ranges remain automatic and can change during the update.

Initialization and data update call the shared `prepData` function separately. The small and full inputs have different references, lengths, and contents.
Resize and hover retain the full input and record zero data-preparation time.
Hover target preparation includes geometry reads outside its marker window. The `prep ms` column still measures only full-data conversion.
The harness uses the original full fixture without a packed copy or synthetic value changes.
JSON parsing and small-fixture selection occur outside the preparation and chart timers.
The `prep ms` column measures full-data conversion. Small-data preparation remains in the initialization phase's JSON record.
Adapters copy data where necessary to protect caller input from library mutation.

A session retains the chart, framework root, and available graphics resources across operations, except for the Observable Plot rebuild.
Memory-enabled sessions force GC after the settled data update, before resize. No forced GC occurs between initialization and data update.
The update includes buffer growth, geometry allocation, and work that the library defers until it receives substantial data.
This protocol measures small-to-full population, not steady-state full-to-full replacement or direct populated startup.

Each session contains three independent marker windows, or four with hover. Reports retain `phase: 'chart-population'` and `resizeProtocol: 'retained-resize-v1'`.
The `lifecycle.resizeSize` field records `{width: 1200, height: 400}`.
Reports require `hoverProtocol: 'hover-ten-v3'` and store the supported variants in `hover.variants`.
The hover snapshot requires `count: 10` and numeric `intervalMs: 50`.
The report stores each window in `samples[].phases`. The outer sample describes the full-data update and holds memory observations through the post-update `live` checkpoint.
Memory-enabled reports require `memoryProtocol: 'through-update-v1'`.
Timing analyzers expose all operation summaries in `phaseGroups`. Their ordinary `groups` contain update results only.

The HTML demos still construct directly with the full dataset.

Saved reports require `phase: 'chart-population'` and `initProtocol: 'settled-work-v1'`.
Initialization includes chart-specific DOM setup. Trace modes measure initialization work across the full window.
Single-chart reports also require `resizeProtocol: 'retained-resize-v1'` and `hoverProtocol: 'hover-ten-v3'`, including memory-only reports.
Saved summaries require matching hover capability lists and interval snapshots.
The `dashboard-v1` workload uses only `small-init` and `data-update`, without resize or hover protocols.
Trace reports require `accountingProtocol: 'thread-work-gc-v2'`. Memory reports require `memoryProtocol: 'through-update-v1'`.


### Resize adapter contract

Each runnable adapter exports `resizeChart(chart, {width, height}, host, wait)`.
The hook retains the chart and source data. It returns `undefined` or the same chart, directly or through a promise.
A replacement chart causes the benchmark to fail.

The harness changes the host dimensions inside the resize markers, before the adapter call.
The adapter resizes its internal containers, native surfaces, scales, and axes through the library API or retained component state.
Existing title and margin conventions remain unchanged. The browser viewport remains 1920×900.
Fixed sampling targets remain unchanged, but pixel-dependent geometry can change with the width.

Async adapters await a fresh completion signal for the resized chart. Existing SVG paths alone do not establish completion.
FusionTime waits for `resized`, rather than its data-update `renderComplete` event. SciChart waits for a fresh, settled CPU `rendered` event.
React adapters retain the root and await geometry for the new dimensions. ChartGPU waits for command submission and queue completion.
The harness then applies the same settling and graphics completion checks as data updates.

### Hover protocol and adapter contract

In trace modes, `hover10 ms` measures cumulative work for ten mouse moves, not the average cost of one hover.
The hover phase follows resize, so it uses the full dataset at 1200×400.
The pointer starts outside the chart. Chrome receives trusted `Input.dispatchMouseEvent` mouse moves at data-derived coordinates through `scripts/benchmarks-mouse.mjs`.
The benchmark never calls a tooltip API or dispatches synthetic DOM events to bypass normal hit testing.

The ten targets span the time range and cycle through series indices `0, 1, 2`.
One browser binding sends all ten coordinate targets to Node.
Node sends ten `Input.dispatchMouseEvent` calls in order.
After each of the first nine CDP acknowledgments, Node waits 50 ms before the next dispatch.
These nine waits give at least 50 ms between moves. There is no catch-up schedule or wait after the tenth acknowledgment.

After the tenth CDP acknowledgment, Node sends one browser `Runtime.evaluate` completion acknowledgment.
The measured sequence has no per-point renderer timer, renderer acknowledgment, or rAF.

Hover phases still record `hover: {count: 10, intervalMs: 50}` without verification evidence.
No value verification or harness DOM/canvas reads occur in this measured sequence.

The entire sequence uses one marker window.
After the batch completion acknowledgment, the window includes two rAF callbacks, a 200 ms wait, and graphics completion checks.
Trace totals include observed layout, paint, raster, compositor, GPU-process, and GC work within this window.

Batching reduces input-bridge overhead but does not eliminate it. Browser work for the binding, input dispatch, and completion acknowledgment remains in the window.
Node scheduling is outside measured browser threads. Idle spacing does not count as thread work. The benchmark uses no CPU profiling.

rAF wall latency includes at least 450 ms of spacing plus input-bridge and timer overhead.
It excludes the final settling interval and graphics fences.
These completion checks do not establish compositor presentation or coverage of every worker and delayed task.

Supported adapters export `getHoverPlan(chart, input, host)`.
This read-only preparation hook returns ten viewport targets and a diagnostic `verify(target)` function.
Each target contains `x`, `y`, `index`, and `seriesIndex`.
Browser preparation computes the plan and validates target bounds outside the marker window.
Production retains only target coordinates. It neither retains nor calls the verifier.

The separate `verifyHover(plan, ...)` helper supports harness-development diagnostics outside the benchmark.
It checks each target after 50 ms and requires a matching visible tooltip or legend value.
Diagnostic verification never runs during capture or preflight and never prewarms the measured chart.
Successful diagnostic evidence contains the actual `index`, `seriesIndex`, `value`, and `text`.
Production hover phases record the count and interval, not per-point verification evidence.

Pixel rounding can select a nearby source row. Diagnostic adapters permit at most one CSS pixel of horizontal data displacement and record the actual row.
A tooltip container, date header, static legend, or native selection without matching value text does not pass diagnostic verification.
Diagnostic DOM checks include visibility, ancestor visibility, and nonzero geometry.
Chart.js diagnostic verification uses active points, formatted tooltip text, opacity, and dimensions.
No harness value, DOM, canvas, screenshot, or pixel-readback checks occur during measured hover.

The supported set contains 24 chart variants:

| Library | Supported variants | Display |
| --- | --- | --- |
| uPlot | `uplot`, `uplot-release` | Live legend |
| SwiftPlot | `swiftplot` | Native tooltip at the nearest timestamp |
| D3 | `d3`, `d3-minmax`, `d3-svg`, `d3-svg-minmax` | Live legend |
| d3fc | `d3fc`, `d3fc-canvas` | Live legend |
| Deck.gl | `deckgl` | D3-based live legend |
| Chart.js | `chartjs` | Native Canvas tooltip |
| Dygraphs | `dygraphs` | Live legend |
| Highcharts | `highcharts-svg` | Shared tooltip |
| Plotly | `plotly`, `plotly-svg` | Shared-x hover labels |
| Lightweight Charts | `lightweight` | Live legend |
| Bokeh | `bokeh`, `bokeh-canvas` | One shared native tooltip at the nearest timestamp |
| CanvasJS | `canvasjs` | Native tooltip |
| ApexCharts | `apexcharts` | Native shared-x tooltip |
| Billboard | `billboard` | Native grouped tooltip |
| AnyChart | `anychart` | Native union tooltip |
| Recharts | `recharts` | Native axis tooltip |
| DevExtreme | `devextreme` | Native shared tooltip |

The explicit idle diagnostic uses ten mouse moves and the same nine 50 ms waits, but requires no chart values.
Unimplemented variants omit the hover phase and leave the column blank, rather than report zero.
Production target-preparation or input errors fail the session. Diagnostic value failures belong to separate harness-development checks.

Chart.js explicitly selects tooltips along x. Plotly uses shared-x hover so overlapping near-zero series remain reachable.
Unsampled ApexCharts and DevExtreme also use native shared tooltips to keep overlapping series accessible.
Their sampled variants use separate tooltip configurations and remain outside the hover capability list.
Recharts uses a small scale-only component to expose native coordinates. No new per-hover state or custom tooltip component is necessary.
Highcharts SVG builds its first search tree synchronously inside mouse handling and suppresses hover markers that can trigger tracker mouseout.
Highcharts Boost remains unsupported. Its table-backed hover points lack the required y-value and index in the pinned release.
ECharts also remains unsupported: pixel rounding can make another independently sampled series win axis-tooltip selection.
Kendo remains unsupported. Its pinned scatter-line tooltip has a fixed 100 ms delay that cancels nine displays at the 50 ms cadence.
Native shared-tooltip configuration does not change that behavior for this series type.
These exclusions do not mean that the libraries lack hover support.

### Operation timeout

Each operation has a hard five-second budget in trace, memory, combined, and rAF modes.
The budget includes preparation, drawing, settling, completion checks, and process polling.
The first budget also includes host setup and the baseline memory checkpoint.
Post-update GC and the `live` checkpoint share a separate five-second budget before resize. Chart destruction has another five-second budget.
Library downloads, initial page loading, and final trace analysis are outside this budget. They retain separate command and worker limits.

The watchdog runs in Node, outside the renderer. A synchronous JavaScript loop cannot block this watchdog.
On timeout, the worker reports `<library>: timed out after 5s` and exits with code 124.
It kills Chrome and its discovered descendants, closes CDP connections, and skips chart teardown and trace download.
The suite records the timeout, shows `-` in every metric column, and continues with the next library.
Timing tables place timed-out implementations last within their library group. Groups without measured timings appear after groups with measured timings.
Memory-only tables retain execution order, with library groups together.
Library errors also produce `-` rows without stopping later libraries. These include crashes, dependency errors, and missing or invalid worker reports.
The suite exits successfully after every library produces measurements, times out, or fails.
An ordinary error or timeout in an explicit idle diagnostic does not stop the suite.
User cancellation and infrastructure failures still stop the suite.
Infrastructure failures include worker-launch failures, unsafe process cleanup, and suite-report write failures.
The suite does not save the timed-out library's incomplete trace or replace its previous successful trace.

The suite JSON stores timeout details in `timeouts` and other library errors in `failures`.
Both remain separate from successful `reports` and `progress.completed` entries. Error details include the captured worker output when available.
`complete: true` means every selected variant was attempted, not that every library produced measurements.
Saved summaries preserve timeout and failure rows. Failed samples do not contribute to timing or memory statistics.
Linux process-tree discovery uses a non-atomic `/proc` snapshot. Newly created or already-reparented descendants can escape discovery.

The rAF runner sends sample-boundary notifications to the Node watchdog. These notifications are outside the measured chart interval.
The five-second budget resets for each operation and final cleanup. A session is not subject to one shared five-second limit.

### Measurement boundaries

Library loading, raw JSON parsing, and the shared page shell occur outside the chart timers.
Chart-specific DOM creation and insertion occur inside initialization markers.
This includes D3 titles, legends, and canvases, the Chart.js canvas, other chart hosts, and library-created DOM.
`bench/demo-runtime.mjs` downloads WASM bytes before timing. Stable Blob URLs permit normal compiler-cache reuse across samples.
WASM compilation, instantiation, and native ingestion initially occur inside chart initialization, subject to normal browser and vendor cache reuse.
The benchmark does not force repeated compilation through artificial cache busting.
Each populated operation times the actual demo preparation function separately from chart work.
uPlot uses its own shared preparation function, with timestamps in seconds and the default time scale.
Lightweight Charts and SciChart also use timestamps in seconds.
Syncfusion, DevExtreme, Kendo, and Google Charts prepare Date values.
The other adapters prepare numeric millisecond timestamps. Financial Charts passes them directly to its time scale.
The benchmark does not convert uPlot data to milliseconds or override its chart configuration.
Small initialization includes host setup, configuration construction, chart construction with two points per series, async library completion, and the initial microtask commit.
Data operations include the native update call, any ingestion work, and adapter readiness.
Resize includes the host-size change, native resize call, geometry changes, and adapter readiness.
The `jsMs` field measures elapsed readiness time for its operation, including async waits. It does not measure exclusive JavaScript CPU time.
Trace `init ms` instead uses total tracked thread work through the end of the initialization window, after settling and graphics completion checks.
The readiness interval remains available in JSON. Chart validation occurs outside both timers.
The `hover-ten-v3` protocol keeps hover value verification in separate harness-development diagnostics, outside capture and preflight.
The measured sequence performs no per-point verification or harness DOM/canvas reads.

Async completion follows each module's library-specific promise or event.
Highcharts also waits for Boost hover-point processing. amCharts waits for an idle render loop after `frameended`.
An idle amCharts render loop does not exclude future frames. The vendor's delayed logo animation can overlap a later measurement.
LightningChart waits for `renderframe` without pending async rendering.
Bokeh awaits `Plotting.show()` and document idle. AG Charts awaits `waitForUpdate()`. Vega awaits `runAsync()`.
SciChart awaits `renderInstructionsCompleted` with no invalidation or animation. d3fc submits its initial draw synchronously and calls `gl.flush()`.
Billboard awaits `onrendered`, G2 awaits `render()`, Syncfusion awaits `loaded`, and DevExtreme awaits `onDone`.
The standalone JSCharting adapter awaits its chart-ready callback.
Kendo awaits `render`. Its pinned source completes initial Canvas drawing synchronously before this event.

AnyChart awaits `chartDraw`, FusionTime awaits `renderComplete`, and Google Charts awaits `ready`.
The React helper creates and commits roots through `flushSync` inside initialization.
Recharts, MUI, and visx await three complete SVG line paths. Financial Charts checks its committed Canvas chart and full `plotData` length.
These library signals do not establish GPU completion or presentation. Trace and memory modes add the completion checks described next.

The rAF mode aligns chart start with an animation-frame callback.
`raf1Ms` ends at the first rAF callback requested after the operation reaches readiness.
Async operations can span earlier frames, so this callback is not necessarily the next frame after chart start.
`postJsRaf1Ms` measures only the interval from readiness to that callback.
The rAF mode remains uninstrumented by the WebGL observer, completion checks, and context-info queries.

Each chart window starts at its operation call and ends after settling and the graphics completion checks.
It includes deferred rendering but excludes data preparation, forced GC, and teardown.
Settling uses two animation frames and a 200 ms wait. This wait alone is a heuristic, not a completion guarantee.

Trace and memory modes run WebGL completion checks after library readiness and settling, after `js-end` but before the sample `end` marker.
WebGL2 uses async fences: `fenceSync()`, `flush()`, and timer-based `clientWaitSync()` polling with zero timeout.
WebGL1 uses blocking `gl.finish()`. The fence timeout cannot interrupt a blocking GL call, so the browser watchdog remains necessary.
The benchmark skips per-context renderer and version queries, including `WEBGL_debug_renderer_info`. New reports omit `webgl.contexts[].contextInfo`.
Chrome supplies browser-level GPU information through `SystemInfo.getInfo` before capture. Standalone WebGL probes can still request per-context strings.

`scripts/bench-webgl.mjs` observes current-realm `HTMLCanvasElement` and `OffscreenCanvas` context acquisition.
The observer retains observed contexts until session cleanup. Later operations fence those contexts even without another `getContext()` call.
Adapter `getWebGLContexts()` hooks also expose reused contexts.
A small chart can defer full-size allocations or renderer selection until the full-data update.
Workers and other realms remain outside this coverage unless they install their own observer.
Completion covers only commands before each fence or finish call, not later draws or compositor presentation.
No observed context is not proof that a library performed no GPU work.

Completion checks occur after constructor readiness but inside the chart window. Their tracked work contributes to trace `init ms` for initialization.
Thread-wall totals include blocking finish waits, fence submission, and polling.
This overhead can change scheduling. Neither these totals nor completion latency measures hardware GPU busy time.

The default trace enables `blink.user_timing`, `disabled-by-default-devtools.timeline`, `disabled-by-default-v8.gc`, and `cppgc`.
These categories supply sample markers, thread tasks, raster tasks, GPU tasks, and collector scopes.
Only `--present` adds the `benchmark` category. Its frame events link renderer commits to Chrome compositor presentation feedback.
The trace does not request CPU sampling, system tracing, stacks, screenshots, or the broad `cc`, `gpu`, and `viz` categories.
Chrome can still emit events that share an enabled category. The analyzer matches frames after capture, without issuing a browser command per frame.
The main-thread total includes style, layout, and paint work, but the trace omits their separate breakdown.
The JSON field `styleLayoutPaintMs` is therefore unavailable (`null`), not zero.
Browser upgrades require another event-coverage check.

The `thread-work-gc-v2` accounting protocol adds selected background V8 and Blink/C++ collector scopes.
The allowlist in `scripts/bench-trace-policy.mjs` excludes unpark scopes, synchronization scopes, and generic worker wrappers.
Selection covers workers in the chart renderer and GPU processes, not unrelated renderers or browser UI threads.
Per-thread interval unions remove overlaps between nested collectors, raster tasks, and GPU tasks.
Main-thread GC already belongs to main-thread task totals.

JSON includes `backgroundGcMs` and `gcAddedThreadWorkMs` for each phase.
The first field measures selected collector intervals. The second measures their addition to the total after overlap removal.
Both fields are `null` without valid relevant recorded scopes.
A zero `backgroundGcMs` means relevant scopes exist in the trace but do not overlap this window.
A zero `gcAddedThreadWorkMs` means available background GC adds no duration after overlap removal.
Neither zero proves that no collection occurred.
GC has no separate table column. GC additions affect initialization work, `update ms`, `resize ms`, and `hover10 ms`.
Collection during a phase can reclaim allocations from earlier phases. Temporal overlap does not establish allocation ownership.
Collector wall durations can include preemption and internal waits. They do not measure exclusive CPU usage.

Capture and analysis metadata record `accountingProtocol` separately from `initProtocol`.
Trace analysis and saved summaries require `accountingProtocol: 'thread-work-gc-v2'` metadata.

Memory modes already record a settled, post-GC `/blank` checkpoint in each fresh browser, before library or fixture load.
The checkpoint uses the same viewport, DPR, and trace mode as that browser's chart samples.
Combined mode starts tracing before this checkpoint. Memory-only mode leaves tracing off.
The loaded-library/raw-data checkpoint follows fixture load, before warmups.
These checkpoints are single observations, not round aggregates.
If a blank read is incomplete, the runner retries it before library load, with at most five total attempts.
Each attempt includes two animation frames, a 200 ms wait, and forced GC.
The first complete read supplies the baseline, not the smallest value. `blank.attempts` retains all attempts and their diagnostics.
If every attempt fails, adjusted memory remains unavailable. The table warning includes the final failure reason.
Loaded checkpoints and measured observations do not retry. A retry at those boundaries could change the measured workload.

Each memory sample then has this sequence:

1. Establish session state without a chart host and allow previous rendering to settle.
2. Force JS GC and record the process-memory baseline.
3. Prepare the two-point input while process polling runs.
4. Create the chart-specific host and small chart while process polling runs.
5. Prepare the full input while process polling runs.
6. Record the prepared snapshot without forced GC.
7. Update the retained chart with the full input while process polling runs.
8. After the data update settles and graphics completion checks finish, force JS GC.
9. Record retained process memory at the `live` checkpoint. End memory collection.
10. Resize the retained chart to 1200×400 without process polling or memory observations.
11. For supported variants, hover ten datapoints without process polling or memory observations.
12. Destroy the chart and release input references as usual.
13. Allow rendering to settle without cleanup GC or a cleanup memory observation.

Each chart operation retains its full settling interval and graphics completion checks. Memory collection does not shorten any timing phase.
Within each session, forced GC occurs only at baseline and after the settled data update.
No forced GC occurs between initialization and data update. Trace-only and rAF modes request no memory GC.
The prepared snapshot includes the small chart and temporary allocations.
Consequently, the `dataDelta` field also includes small initialization. It does not isolate preparation from chart initialization.

The retained checkpoint includes the live chart and full prepared input at the original 1920×600 size, before resize or tooltip interaction.
Process polling covers only preparation, small initialization, and data update.
Peak memory includes the baseline, initialization, preparation, update, and post-update `live` checkpoint.
It excludes resize, hover preparation, hover execution, and teardown.
No process polling, memory observations, or cleanup GC occur after `live`. Normal chart destruction still runs.

GC does not force native allocators or graphics caches to return pages to the operating system.

The combined mode records a trace during the memory checkpoints and chart samples.
Tracing starts before the blank-page checkpoint.
The post-update forced GC occurs before resize, outside all timing windows. It can still affect later combined-mode timings.
Trace buffers can grow during memory collection, and process polling also affects the workload.
Combined results therefore describe an instrumented run, not independent timing and footprint measurements.
The separate commands provide measurements without the other instrumentation.

## Output table

All measurement modes start with `variant`, `version`, `context`, `sampling`, and `lossy`, followed by the measurements.
These columns describe the configuration, primary-series backend, and potential sampling loss. They are not performance measurements.
The `variant` column repeats the compact library name instead of renderer or sampling suffixes.
For example, `bokeh` and `bokeh-canvas` both display as `bokeh`, with separate context values.
The `version` column shows the chart package version, not the version of a helper or renderer plug-in.
Both uPlot builds show `uplot` in the `variant` column. The `version` column shows `master` for the local build and the pinned release number for `uplot-release`.
`benchmarkLibraryName()` defines the known library groups. Unknown variant names remain unchanged.
CLI selection, filenames, progress, warnings, and JSON retain full variant IDs.

`benchmarkMetadata` in `bench/demo-dependencies.mjs` defines the metadata.
Per-variant reports save a snapshot in `runner.benchmark`. Suite reports save snapshots in `variantMetadata`.
Saved summaries require the recorded `sampling`, `context`, and `lossy` snapshots. They do not substitute values from the manifest.
For older reports without a version snapshot, the table uses the recorded dependencies or the Vertexa bundle filename.
If the report lacks version information, the table shows `unavailable`.

A blank sampling cell means no configured reduction. Reports retain `sampling: 'none'` to distinguish this from missing metadata.
A blank cell does not guarantee visual fidelity or the absence of internal processing.
The labels also cover existing native reduction:

| Sampling label | Configuration |
| --- | --- |
| `minmax` | uPlot, SwiftPlot, and Elastic Charts reduce paths by pixel column. Chart.js and ECharts use native min/max sampling. SciChart uses `Auto` resampling (observed MinMax-equivalent). |
| `pixel-distance` | Highcharts Boost reduction. |
| `pixel-tolerance` | Syncfusion line reduction. |
| `conflation` | Lightweight Charts line conflation. |
| `simplify` | Plotly SVG line simplification. |
| `aggregation` | AG Charts native line aggregation. |
| `grouping` | LightningChart native zoom-dependent grouping. |
| `avg (1min)` | FusionTime base average aggregation with one-minute bins. |

The [sampled variants](#sampled-variants) have separate labels for LTTB, average aggregation, and distance-based simplification.
Labels do not guarantee accuracy, peak preservation, or identical algorithms across libraries.

The `lossy` column indicates potential loss or attenuation of extrema from the configured reduction:

- `*`: LTTB, averaging, closing-value conflation, distance/tolerance reduction, or line simplification can remove or attenuate extrema.
- Blank: no configured reduction, or a verified bucket-extrema-preserving strategy such as min/max.
- `?`: unverified classification, recorded as `lossy: null`.

A blank marker does not promise identical pixels, exact timing, or preservation of every oscillation within a bucket.
AG Charts line aggregation retains first/last and min/max indices per bucket, so it uses the same exemption as min/max.
SciChart still uses `EResamplingMode.Auto`. Native-output tests found exact agreement with explicit `MinMax` across the pinned workload and adversarial matrix.
It therefore receives the min/max exemption and a blank marker. This evidence does not prove that `Auto` always selects `MinMax`.
The [accuracy investigation](../docs/investigations/benchmark-library-expansion.md#scichart-reduction-accuracy) records the cases, output counts, and limitations.
LightningChart grouping remains `?`. Its source suggests min/max selection, but final-bucket preservation needs licensed runtime confirmation.
FusionTime's one-minute average bins receive `*` because multiple observations in one minute can merge.
The current fixture has one observation per minute, so this marker does not claim observed loss in that fixture.
Reports store `lossy` as `true`, `false`, or `null`. Saved summaries preserve the recorded classification rather than infer one from the current manifest.

`context` means the primary-series backend, not axes, support probes, or export canvases.
`webgl` means WebGL1 exactly. `webgl2` is a distinct value, not an alias.
Static `svg`, `2d`, `webgl`, `webgl2`, and `webgpu` labels describe configured backends, not measured hardware acceleration.
SciChart records `webgl2` for both workloads, including failures, timeouts, and rAF runs without context capture.
A support GL context cannot turn a Canvas or SVG series into a WebGL series.

LightningChart and G2 WebGL have conditional context labels from measured GL evidence, excluding warmups.
Missing or ambiguous evidence produces `unavailable`. This rule also applies to rAF reports, which do not capture GL contexts.
Measured context evidence resolves conditional labels only with the required metadata snapshot. It does not replace missing report metadata.

By default, the combined table shows these measurements in this order:


- `prep ms`: Preparation of the full dataset.
- `init ms`: Total tracked thread work for host setup and two-point chart initialization, including deferred rendering and graphics completion checks.
- `update ms`: Total tracked thread work for the full-data update and rendering, including deferred work and graphics completion checks.
- `peak MB`: Blank-adjusted sampled peak browser-tree PSS through the post-update `live` checkpoint.
- `retained MB`: Blank-adjusted retained browser-tree PSS at that checkpoint, before resize or tooltip interaction.
- `resize ms`: Total tracked thread work for resize, including host sizing, deferred work, and graphics completion checks.
- `hover10 ms`: Cumulative tracked thread work for ten mouse moves, including deferred work and graphics completion checks.

With `--present`, trace and combined tables add `present ms` after `update ms`. This column shows [update presentation latency](#update-presentation-latency).

With `--verbose`, current trace and combined tables also show these columns between `init ms` and `update ms`:

- `main ms`: Renderer main-thread work in the update window.
- `gpu ms`: GPU-process main-thread work in the update window.

The flag does not remove metrics from full rows or JSON. It does not change sorting, aggregation, warnings, or capture.
Trace-only tables omit the memory columns. Memory-only tables show `peak MB` and `retained MB` after the five metadata columns.

A one-space gap between separate borders follows `retained MB` only before `resize ms`, `resize rAF ms`, or `hover10 ms`.
This gap separates memory through the data update from the panel for later timing-only operations.
Tables without a following resize or hover column have no extra boundary.

For each variant and DPR, the table excludes warmups and uses all measured sessions.
Every `ms` column shows the arithmetic mean of its finite values. This includes all rAF timings, the verbose `main ms` and `gpu ms` columns, and the optional `present ms` column.

Zero counts as a measurement. Absent or invalid values, including `null` and nonfinite numbers, count as missing. They do not contribute to the mean, minimum, maximum, or valid count.
If no finite values exist, all three statistics are `null`. Incomplete metrics produce warnings.
JSON retains the individual phase samples, `min`, `max`, `mean`, and the valid and missing counts.

For each phase, the analyzer removes overlaps on each thread before it calculates the session total.
`update ms` shows the arithmetic mean of the session totals, not a sum of component means.
Each total already includes main-thread GC and selected background GC. The analyzer does not add GC again.
The JSON GC means include zero-GC windows but exclude collection between phase windows. They do not measure the full amortized application cost.

The update total excludes small initialization and preparation. Sorting and colors for `update ms` use mean full-data update work.
`init ms`, `resize ms`, and `hover10 ms` use the same thread-work metric as `update ms`, but for their separate windows.
It includes captured main-thread work, raster tasks, compositor work, GPU-process work, and selected background GC.
Idle gaps in the fixed settling wait do not count as work. Actual harness work within that window still counts.
Trace and combined tables omit update readiness. JSON retains it as `jsMs` and `jsIntervalMs` for the `data-update` phase.
`main ms` and `gpu ms` remain update-window components, useful for comparing downsampling costs. They do not describe initialization, resize, or hover.
The JSON metric remains `totalTrackedThreadWorkMs` for every phase.

rAF tables use `init rAF ms` for the first callback after initialization readiness, rather than imply a settled thread-work measurement.
They retain update readiness in `update ms` and update callback latency in `next rAF ms`.
The `resize rAF ms` column shows the mean resize `raf1Ms`.
In rAF mode, `hover10 ms` shows mean latency from sequence start to the first callback after readiness.
Hover readiness follows one browser completion acknowledgment after all ten CDP dispatch acknowledgments.
The `hover-ten-v3` latency includes nine 50 ms waits, or at least 450 ms, plus input-bridge and timer overhead.
It excludes final settling and fences. It does not measure trace-mode hover thread work.
Unlike trace tables, rAF-only tables do not measure total thread work.
Memory columns still use the minimum adjusted value across measured sessions.
Neither rAF callbacks nor the settling heuristic prove compositor presentation or completion of every delayed library task.
Trace totals cover selected host threads, not hardware GPU execution or all worker activity.
Memory columns end at the post-update `live` checkpoint, before resize or hover. Peak memory also includes baseline, preparation, and small initialization.
`peak MB` uses the minimum per-round peak. Each round's peak remains the maximum sampled observation.
Trace and rAF timings do not subtract idle timings.

### Update presentation latency

By default, single-chart and dashboard runs omit the `benchmark` frame category and the `present ms` column. They incur no capture overhead for that category.
With `--present`, a trace or combined run records frame events and reports `present ms`.

The interval starts with `data-update`, after preparation.
It ends at the presentation timestamp in Chrome compositor feedback for the first commit on the renderer main thread in that phase.

The `BeginMainFrame` for that commit must start at or after adapter readiness (`js-end`).
The commit and feedback must identify the same frame, and both must finish before or at phase end.
The compositor must report successful presentation of the full content. The analyzer does not substitute a later commit.
Missing, ambiguous, partial, or unsupported frame data gives `null` for that session.
The table shows the arithmetic mean of the finite latencies from the measured sessions. Without a finite latency, the metric is unavailable.

For example, suppose the update starts at 10 ms and the adapter is ready at 14 ms. Full-content presentation for the matching commit occurs at 25 ms.
The session latency is 15 ms (25 minus 10), not 11 ms from readiness.
This latency includes scheduling and GPU delays on the path to presentation. It measures neither GPU busy time nor monitor scanout.
The feedback does not prove that the frame contains the final chart pixels.
`update ms` measures thread work separately. The table does not add the two durations or rank by `present ms`.

### Cost of presentation tracing

A combined-mode comparison used uPlot, Chrome Headless Shell 159.0.8154.59, AMD/ANGLE OpenGL, and DPR 1. Only the `benchmark` trace category changed.
Eight fresh browsers ran in `ABBA BAAB` order (A: category off, B: on). Each browser ran three warmups and seven measured sessions.
The runner in that experiment reported the lowest `update ms` from each browser’s seven measured sessions, not the arithmetic mean.

| Metric | Category off | Category on |
| --- | ---: | ---: |
| Median of four displayed best-of-seven `update ms` values | 8.06 ms | 8.26 ms |
| Median update readiness across 28 sessions | 4.69 ms | 4.61 ms |
| Median update work across 28 sessions | 9.63 ms | 10.26 ms |
| Median hover work across 28 sessions | 52.78 ms | 56.69 ms |
| Median compressed trace size per browser | 0.79 MB | 1.51 MB |

Presentation tracing increased trace size by 91%. Update work increased in two browser pairs and decreased in two.
Four browsers per configuration do not establish a fixed timing penalty or rule out an effect on other workloads.
With the category on, Chrome supplied usable presentation feedback for 27 of 28 measured updates. Without it, `present ms` was unavailable.

For presentation and thread-work measurements without memory polling or forced GC, run `bun run bench:trace --present`.

### Table display

The table omits the index, sample-count, and DPR columns. Sample counts and DPR remain in JSON.
The five metadata columns align left without quotes. Numeric columns align right and show one decimal place.
The JSON retains full measurement precision.

The HTML table and interactive terminals use a separate color scale for each of these columns:

- `init ms`, `update ms`, `resize ms`, `hover10 ms`, and the optional `present ms` in trace and combined tables.
- `peak MB` and `retained MB` in memory-only and combined tables.

The presence of the `main ms` field in full rows identifies trace timings, even when the table hides that column.
The display leaves `prep ms`, `main ms`, `gpu ms`, and all rAF-only timing columns uncolored.
The scale uses raw values before rounding, not rounded table text or absolute frame/ms thresholds.

For each eligible column, the display sorts finite, nonnegative raw values in ascending order.
Negative, missing, and nonfinite values remain uncolored and do not affect the scale.
If no eligible values exist or the minimum is zero, the entire column remains uncolored. This rule applies to timings and memory.
Otherwise, the first color stop is green (`#22c55e`) at the positive column minimum.

Each group cap is its group minimum multiplied by the next multiplier in this table.
The first group minimum is the column minimum.
Each later group minimum is the lowest observed value greater than the previous cap.
Values equal to a cap belong to that group, not the next group.
When no observed values remain beyond the previous cap, that cap becomes the next group minimum.
This rule extends the stops through all five caps.

| Group | Multiplier of group minimum | Color at cap |
| --- | ---: | --- |
| 1 | 1.5 | Lime `#84cc16` |
| 2 | 2 | Gold `#facc15` |
| 3 | 4 | Orange `#f97316` |
| 4 | 8 | Red `#ef2929` |
| 5 | 16 | Deep red `#b91c1c` |

Between adjacent stops at values `a` and `b`, the display uses the log-space fraction `t = (log(value) - log(a)) / (log(b) - log(a))`.
Each RGB channel interpolates continuously as `channel(a) + t * (channel(b) - channel(a))`.
There are no shade resets at group boundaries.
Values greater than the last cap stay deep red. They do not cause an error.
The scale does not normalize to the maximum or stretch unused hues across the observed values.

Colors recompute as rows arrive. New smaller or intermediate values can change later stops and existing colors.
New values greater than the existing maximum leave existing colors unchanged.
Independent columns or tables can give the same raw value different colors.
Colors do not change timing means or memory minima.

The `context` column uses categorical colors, not performance ratings:

| Context | Color |
| --- | --- |
| `2d` | Blue |
| `svg` | Orange |
| `webgl` | Yellow |
| `webgl2` | Pink |
| `webgpu` | Purple |

Unknown or unavailable contexts remain uncolored.

Truecolor terminals show the continuous RGB scale.
For 256-color terminals, each interpolated RGB color maps to the nearest color in the fixed xterm color cube or grayscale palette.
This approximation does not use separate, manually selected bands.
Redirected output, basic-color terminals, `TERM=dumb`, and any `NO_COLOR` value disable terminal colors. JSON remains uncolored.
The HTML table always uses the truecolor palette.
Trace `update ms` sums selected host-thread wall work, not elapsed frame latency.

Terminal dimensions and line wrapping affect cursor erasure, not whether an interactive table is shown.
When at least one numeric column has a color scale, colored tables show a compact gradient above the table.
The gradient has only the minimum and group-cap labels. Plain output and tables without numeric color scales omit the gradient.
Live displays keep the first table's width for the gradient, even after new rows arrive or the terminal resizes.
Saved summaries use their table width. The gradient has a minimum width of 61 cells to keep the labels separate.
Explanatory notes do not appear above the table. Measurement warnings appear below it without a three-warning limit.
Live tables and saved summaries omit warnings for libraries excluded before execution, even with `--verbose`.
The manifest and suite JSON contain the exclusion reasons. Runtime failures, timeouts, and incomplete measurements still produce warnings.
Interactive output also shows warnings before the first result. Non-interactive output shows warnings in the final summary.
Times use milliseconds.
Thread work is wall duration, not exclusive CPU time or hardware GPU execution time.
Tracked work excludes data preparation and can overlap across threads.
Initialization time and renderer thread work are not additive.
Trace `update ms` remains independent of the initialization and rAF elapsed spans.
It sums per-thread unions of tracked work intervals within each chart window. Overlapping intervals on one thread count once.
Async waits do not become tracked work merely because they occur inside initialization.
Memory uses decimal MB: 1 MB = 1,000,000 bytes.

Each measured library sample uses this adjustment:

```text
adjusted retained = raw live memory - own browser blank memory
adjusted peak = raw sampled peak - own browser blank memory
```

Each subtraction uses the same memory scope and metric from the sample and its own browser's blank checkpoint.
There is no extra idle offset, even if a saved report contains idle measurements.
The calculation does not subtract loaded-library checkpoints or warm session baselines. Library and fixture overhead therefore remain included.
The table selects the minimum adjusted value for each column after subtraction.

Process churn and changes to shared mappings can still produce negative deltas. Negative estimates remain negative.
Missing or invalid blank observations make adjusted values unavailable, not zero. No other checkpoint or browser supplies a replacement.
The suite still rejects worker reports with a different requested backend.

The JSON retains renderer measurements, RSS, private memory, swap, absolute checkpoints, and raw observations.
The `live` JSON field represents retained memory.
Renderer memory is part of browser-tree memory.
PSS apportions shared resident mappings, while summed RSS can count shared pages multiple times.
These metrics do not exactly reproduce Chrome Task Manager's Memory footprint column.

## Measurement limits

Process polling requests a 50 ms delay after each completed read, plus endpoints for preparation, small initialization, and data update.
Memory collection ends with the post-update forced-GC `live` snapshot, before resize or hover.
Process polling runs independently of renderer evaluation, but reads are not atomic.
Process identity checks reject detected exits, PID reuse, and unavailable fields.
Processes that exist entirely between scans can escape detection.
Restricted `/proc` access can also hide processes or prevent measurements.

Peaks are sampled lower bounds for this measurement protocol, not exact peaks of an uninterrupted run.
Warmup can leave allocator pages resident, and shared-page accounting can change without a local allocation.
Adjusted statistics hold each browser's observed blank checkpoint fixed.
Their ranges do not include blank uncertainty or establish exclusive library ownership.


Tracked totals cover selected renderer-main, compositor, raster, GPU-process, and background-GC scopes, not all host threads or uninstrumented work.
They omit general worker CPU and renderer/GPU I/O threads. Billboard therefore disables its worker path.
WebGL completion checks do not cover WebGPU. ChartGPU uses separate device-queue completion checks, which establish neither complete trace coverage nor hardware execution time.

Browser-tree PSS includes CPU-resident mappings in the GPU helper process.
It does not measure GPU-specific allocations or complete device memory.
The benchmark uses no heap snapshots, canvas readbacks, or screenshots. Separate diagnostic probes do not change this measurement protocol.
rAF latency does not prove GPU completion or presentation.
WebGL completion evidence also does not prove presentation, hardware acceleration, or full coverage of worker-owned contexts.
Completion checks add overhead to the measured windows.

## Saved results

Reports and compressed traces are in `.cache/benchmarks/`. This cache is disposable.

After each variant, the runner saves a standalone HTML table beside the suite JSON report.
The files have the same name except for the extension. For example, the default Linux suite writes `results-chrome-combined-vulkan.html`.
The HTML table uses the same rows, columns, and colors as the truecolor terminal table.
`--summarize-only` regenerates the HTML table from saved samples. `--verbose` adds `main ms` and `gpu ms` to both tables.

Dashboard filenames include `dashboard-` before the mode, as defined by the naming helpers in `scripts/benchmarks-suite.mjs`:

| Dashboard output | Default Chrome backend | Vulkan |
| --- | --- | --- |
| Suite | `results-chrome-dashboard-MODE.json` | `results-chrome-dashboard-MODE-vulkan.json` |
| Variant | `results-chrome-dashboard-MODE-VARIANT.json` | `results-chrome-dashboard-MODE-vulkan-VARIANT.json` |
| Trace | `trace-chrome-dashboard-MODE-VARIANT.json.gz` | `trace-chrome-dashboard-MODE-vulkan-VARIANT.json.gz` |

`MODE` is `combined`, `trace`, `memory`, or `raf`. Only modes with tracing produce trace archives.
`bun run bench:dash --summarize-only` selects the saved dashboard report for the requested measurements and backend.
Dashboard compatibility checks reject mixed workloads and different dashboard dimensions in all modes.
The separate filenames leave single-chart reports untouched.

With Chrome's default backend, each single-chart mode has its own suite report:

- `results-chrome-combined.json`
- `results-chrome-trace.json`
- `results-chrome-memory.json`
- `results-chrome-raf.json`

Per-variant reports use `results-chrome-MODE-VARIANT.json`.
Traces use `trace-chrome-MODE-VARIANT.json.gz`.
With Vulkan (automatic or explicit), suite reports use `results-chrome-MODE-vulkan.json`.
Variant reports and traces use `results-chrome-MODE-vulkan-VARIANT.json` and `trace-chrome-MODE-vulkan-VARIANT.json.gz`.
Each run replaces only its selected backend's output files. Reports record `requestedBackend: 'default'` or `'vulkan'`.
This field describes the request. Chrome system information records the observed configuration.
Saved summaries require matching explicit backend metadata in the suite and each report's `runner.requestedBackend`.

Suite reports retain raw per-variant reports, adjusted statistics, progress, and completion status.

Chrome supplies `streamCompression: 'gzip'`, and capture writes directly to the archive without a raw intermediate file.
The trace analyzer accepts in-memory event arrays, plain JSON files, and gzip JSON files.
The file analyzer streams the trace instead of loading the complete document into memory.
All input forms require a report with current protocol metadata.
The archive retains the full trace, and trace validation and `dataLoss` checks remain intact.
`trace.bytes` measures saved gzip bytes and equals `trace.compressedBytes`.

To summarize the saved combined report without starting Chrome, use:

```sh
npm run bench -- --summarize-only
```

To include `main ms` and `gpu ms` in the saved summary, use:

```sh
npm run bench -- --summarize-only --verbose
```

Without `--verbose`, saved summaries hide these two columns, just like live tables. Both forms retain all metrics in JSON.

Summary-only mode selects the default-suite backend: Vulkan on Linux and Chrome's default elsewhere.
It does not fall back to another backend's report when the selected report is missing.

For a default-backend report on Linux, use:

```sh
npm run bench -- --summarize-only --no-vulkan
```

`--summarize-only --vulkan` explicitly selects the saved Vulkan report on any platform.

Like live tables, saved tables show arithmetic means for all `ms` columns and minima for memory.
Summary-only mode recomputes trace statistics from saved analyzed phase samples, without another browser run or trace read.
It requires `thread-work-gc-v2` accounting metadata. Missing GC scopes remain unavailable, not zero.

`--summarize-only` shows `present ms` only for reports with the recorded frame metadata (`trace.presentationProtocol`). No summary option can add a measurement after capture.
If the report lacks frame data, run a fresh trace or combined benchmark with `--present` for the same workload.

Memory summaries require `through-update-v1`. The raw capture lifecycle and this protocol remain unchanged.
Older saved memory reports already contain each browser's blank checkpoint.
`--summarize-only` recalculates adjusted memory from saved raw observations with the new formula: raw live or peak minus its own browser blank.
It requires no new browser run and subtracts no idle offset.
The same option applies to each separate command and selects its matching saved report.
It uses the saved DPR and rejects `--dpr`, `--variant`, `--worker`, and `--install-only`.
The internal `--worker` option captures one variant for the suite runner.
