# Single-chart benchmark candidates

This inventory covers the 12 libraries proposed for the [single-chart benchmark](../../scripts/benchmarks.md). All 12 have adapters. Nivo has separate SVG and Canvas variants. The dashboard keeps its original adapters.

Each adapter receives all 55,550 timestamps and three lines. CPU and RAM share the left percentage scale. TCP Out uses a second MB scale where the library supports one. No existing adapter changed its axes.

**Shared scale:** Nivo, Observable Plot, and TimeChart use one numeric axis. Their adapters multiply TCP Out by `0.48` in `prepData()` to approximate the stroke heights on dual-axis charts. The TCP peak of 87.95 MB plots at 42.216, close to the CPU peak of 42.15%. The factor stays the same for both input sizes. The adapters do not change the source data or set axis bounds. Reports identify these variants with `yAxis: 'shared'`.

## Decisions

| Library and pin | Benchmark ID | Axis and update decisions |
| --- | --- | --- |
| [Nivo Line](https://nivo.rocks/line/canvas/) 0.99.0 | `nivo`, `nivo-canvas` | The right axis uses the same y scale. Both variants replace React data props. No points, animation, or point interaction mesh. |
| [Vertexa Chart](https://github.com/LineandVertexSoftware/vertexa-chart/tree/v0.2.0) 0.2.0 | `vertexa` | The release supports `yaxis2` and trace binding `y2`. `setTraces()` replaces the three WebGPU lines. Its 50k-point reduction applies to markers, not these lines. |
| [TimeChart](https://github.com/huww98/TimeChart) 1.0.0-beta.10 | `timechart` | One y scale. The adapter uses a time origin and relative milliseconds. It clears and fills the library-owned series through its documented array methods. |
| [Unovis](https://github.com/f5/unovis) 1.9.0 | `unovis` | Its [dual-axis example](https://github.com/f5/unovis/blob/main/packages/shared/examples/dual-axis-chart/dual-axis-chart.ts) overlays two containers. Both share one time domain. Each calculates its own y domain and receives `setData()`. |
| [Observable Plot](https://github.com/observablehq/plot) 0.6.19 | `observable-plot` | One y scale. Plot has no retained data or size API. Both operations remove the previous figure and draw a new one. |
| [webgl-plot](https://github.com/danchitnis/webgl-plot) 1.1.2 | `webgl-plot` | D3 draws both y axes. `UnifiedLinePlot.initLines()` replaces the GPU buffers on the existing plotter. Relative seconds preserve timestamp precision in Float32 buffers. |
| [Chartist](https://chartist.dev/) 2.4.0 | `chartist` | Two line layers bind to named y axes. The x axis uses numeric timestamps, not category indices. `update()` replaces the data. |
| [Victory](https://github.com/FormidableLabs/victory) 38.2.1 | `victory` | Victory’s `Wrapper.getDomain()` calculates one time domain and separate Y domains for percentages and MB. React updates the mounted chart. |
| [Elastic Charts](https://github.com/elastic/elastic-charts) 74.3.0 | `elastic` | React 18 and two axis groups. The adapter waits for the native render callback. The production bundle pins `d3-array` 2.12.1 for `quantileSorted`. |
| [VisActor VChart](https://github.com/VisActor/VChart) 2.2.2 | `vchart` | Three lines share a named dataset. Series IDs select the y axes. `updateDataSync()` replaces the data. Native LTTB sampling can omit extrema. |
| [vis-timeline Graph2d](https://visjs.github.io/vis-timeline/docs/graph2d/) 8.7.0 | `graph2d` | Groups select the left or right axis. `setItems()` replaces the items. Native sampling remains on. |
| [C3.js](https://c3js.org/samples/axes_y2.html) 0.7.20 | `c3` | C3 uses D3 5, a time axis, and native `y2`. `load()` replaces named columns. Points, transitions, and the per-timestamp interaction layer are off. |

Observable Plot reports `update: 'rebuild'` and `resize: 'rebuild'`. Its **update ms** includes plot removal, construction, and rendering under the same timing rules as other updates. A stable adapter handle does not imply a retained Plot figure. None of these variants implements the separate ten-point hover measurement.

## Options not added

- **Stable TimeChart 0.5.2:** Its append-only update cannot insert the middle timestamps after the last timestamp. The beta supports removal from both ends.
- **Unovis with one scaled y axis:** The documented two-container layout keeps TCP in MB. Both containers count toward each measurement.
- **Vertexa from esm.sh or jsDelivr ESM:** Neither service could bundle the published `*.wgsl?raw` imports. The benchmark uses an unmodified local build instead.
- **Victory Canvas in the default suite:** The [upstream guide](https://github.com/FormidableLabs/victory/blob/main/website/docs/api/victory-canvas.mdx) advises against production use. The default suite keeps SVG. The separate `victory-canvas` comparison requires explicit selection.
- **Observable Plot with retained marks:** The [update guide](https://github.com/observablehq/plot/blob/main/docs/getting-started.md) describes plot replacement. The benchmark does not patch generated SVG or save an extra full-data plot.

The [manifest](../../bench/demo-dependencies.mjs) excludes Google Charts and JSCharting from benchmarks. Their timeouts and cleanup problems do not depend on axis count. LightningChart still requires a runtime license.

## Validation and delivery

All 13 variants completed three warmups and seven measured rAF samples in Chrome Headless Shell 160.0.8195.19. Each sample included initialization, full-data update, and resize. These checks establish compatibility, not a performance ranking.

Vertexa also completed seven memory samples with WebGPU queue checks. On this Linux VM, Vertexa, TimeChart, and webgl-plot used Vulkan. The runner selects Vulkan for these variants unless the command overrides it.

To rebuild the Vertexa browser asset, run `node scripts/build-bench-vertexa.mjs`. The script checks the SHA-512 digest of each pinned npm archive. It bundles WGSL as text and leaves D3 external. The build includes the vendor license and removes the temporary packages. Normal benchmark runs use the checked-in asset.
