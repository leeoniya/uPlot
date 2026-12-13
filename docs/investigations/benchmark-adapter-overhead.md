# Benchmark adapter overhead

This audit covers the 47 library families in the [dependency manifest](../../bench/demo-dependencies.mjs), including alternate renderers, sampled variants, and standalone-only adapters. It covers both the single-chart lifecycle and the dashboard. The reference is [uPlot](../../bench/uplot.mjs): prepare fresh native input, update the retained chart, and keep the data available for cursor lookup.

## Findings by library

Libraries with the same finding share a row. Less work in `prepData` can reduce `dataPrepMs` without changing render time.

| Library | Finding or change |
| --- | --- |
| uPlot (local and release), ChartGPU, LightningChart, SciChart | Keep the aligned columns or typed buffers. Native ingestion, cursor support, and graphics completion remain part of the workload where applicable. |
| SwiftPlot | The single chart writes directly to four Float64 columns. Dashboard tiles copy ordinary numeric arrays without typed conversion. Both adapters share X across their lines. |
| D3, d3fc, deck.gl | Read the sorted time endpoints and find both bounds in one pass per Y column. deck.gl projects each timestamp once per path build. Its paths still contain every vertex. D3 dashboard variants reuse the tile DPR for coordinate rounding. |
| ECharts | The Canvas adapter already accepts an interleaved buffer. The GL adapter now sizes the arrays before it writes pairs. It recalculates Y bounds on replacement, not resize. It still rebuilds native GL geometry on resize. |
| Chart.js | Find each hover target by binary search in the sorted rendered points. Keep the first point on ties, including extrema that share a timestamp. This changes target preparation, not the ten timed mouse moves. |
| C3, Chartist, Graph2d, Nivo, Vertexa, Victory | Write to arrays of the final size. Keep named columns, grouped records, native dates, or shared X values as each adapter requires. |
| TimeChart | Prepare the final point arrays directly. Replace the points in the native tracked arrays with bounded bulk `push` calls. Keep one native update and the existing frame wait. |
| AG Charts, amCharts, G2, Recharts, MUI, React Financial Charts, visx | The dashboard now writes each named row once, without entry pairs or an intermediate object. The ECharts Canvas and Vega dashboards use the same helper. |
| Syncfusion, DevExtreme, Kendo | Create the dashboard's native dates during conversion. Kendo shares one date per timestamp across the five series, as in its single-chart adapter. |
| AnyChart, Dygraphs, FusionTime | Write dashboard values directly to the final row array. FusionTime still receives its own copy because its DataStore adds row IDs. |
| Vega | Keep the ownership copy for native tuple IDs. The wide dataset avoids a separate record per series per timestamp. |
| Plotly, Bokeh, Highcharts | Keep the shared X column. The dashboard copies fixture columns, not points. Plotly's WebGL adapter uses one post-render snapshot for context retention and validation. Highcharts still waits for Boost where applicable. |
| ApexCharts, Billboard, CanvasJS, Flot, Lightweight Charts, ZingChart | Keep the existing native inputs and update APIs. No adapter-side decimation or replacement chart is necessary. Native sampling and existing hover settings stay unchanged. |
| Elastic Charts, Observable Plot, Unovis, VChart, webgl-plot | Keep the native render contract. Observable Plot rebuilds its figure. Unovis uses two containers for independent axes. webgl-plot uses relative seconds for Float32 precision. |
| Google Charts, JSCharting | Keep native DataTable ingestion or XY pairs. These standalone adapters do not contribute benchmark timings. |

Single-chart input validation still checks the prepared values before construction. It no longer copies entire named columns or constructs field lists for each record. Validation runs outside the chart timer, but those allocations can affect peak memory or later GC.

On resize, the React harness now reads old SVG geometry only for the series paths that its readiness check compares. Recharts, MUI, visx SVG, and Victory SVG still wait for current geometry. Adapters with other readiness checks no longer collect unused path strings.

## Cursor and timing parity

No change adds a hover phase, disables a tooltip, or replaces a live legend with static text. [The hover list](../../bench/hover.mjs) identifies the single-chart variants with verified readouts. Absence from the list does not mean that a library lacks native hover. For example, Highcharts SVG has a verified readout, but the pinned Boost path lacks the point information needed for verification. C3 still disables its per-timestamp interaction rectangles. The [dashboard](../../bench/dashboard/README.md#workload) retains its native interactions but does not measure mouse moves.

Preparation still runs for each chart and session. No adapter caches full inputs across samples. Sampling, measurement windows, readiness checks, and the post-update memory checkpoint stay unchanged.

## Isolated checks

The baseline was `2f68aa21`. These medians describe individual operations on one machine, not suite scores or library rankings.

| Check | Before | After | What the measurement includes |
| --- | ---: | ---: | --- |
| Dashboard named rows, 20 × 300 | 6.64 ms | 1.35 ms | Node 26.15, 60 alternating pairs after 10 warmups. Conversion only, with identical row values. |
| TimeChart, 2 → 55,550 rows | 8.15 ms | 1.00 ms | Synchronous part of the native Chrome update, including bulk transfer. Four warmup pairs, then 24 alternating pairs. |
| Same TimeChart update through the ready frame | 36.50 ms | 36.30 ms | Includes the frame wait. The synchronous saving did not produce a consistent frame-latency improvement. |
| ECharts GL, full resize | 3.23 ms | <0.01 ms | Adapter work only, with native rendering stubbed out. The adapter avoids 166,650 Y-value inspections. |

A separate SwiftPlot dashboard check compared typed and ordinary columns in Chrome 159 at DPR 1. Across four browser pairs, mean preparation time fell from 1.32 ms to 0.08 ms for all 20 tiles. The native update showed no consistent timing difference. Both representations produced identical pixels and hover values on the inspected tile.

Chrome checks covered the Chart.js tooltip after resize, ECharts GL ranges and polylines, and a second full TimeChart replacement. Dashboard D3 comparisons matched the baseline axes and Canvas pixels or SVG paths at DPR 1 and 2.

At DPR 1, d3fc WebGL, deck.gl WebGL2, and Plotly WebGL matched the baseline pixels for one tile at both row counts. Plotly also matched across 20 tiles, including a native hover readout after update. Chrome lost WebGL contexts during the 20-tile d3fc initialization. The 20-tile deck.gl comparison did not run. These checks do not establish new suite rankings.
