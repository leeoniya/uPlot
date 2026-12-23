# Compare heatmap renderers on the production machine

The `slider` and `setData` workloads compare uPlot with SwiftPlot. The `uplot` arm always uses the bitmap painter. Both workloads require `--view full` (the default). The workload name `setData` is case sensitive.

## Run the slider or setData benchmark

Use Node 22 or newer and Chrome with hardware-accelerated Canvas 2D and GPU compositing. Use the same machine and executables for each comparison. If Chrome is not in the benchmark cache, set `CHROME_BIN` to its executable path.

The SwiftPlot arm uses the standalone `swiftplot@0.20.0` heatmap bundle, not the `esm.sh` wrapper. If the cache lacks the bundle, the driver downloads it from `esm.sh` before measurement. The driver checks each download and local file against these values:

- Size: 64,932 bytes
- SHA-256: `587ff3624c4d5d4ff1cc1280f29fa7f739ec32cec61b9e3c13aa5479aca3e203`

For offline use, copy `swiftplot-0.20.0.mjs` from a populated cache to `.cache/heatmap-height-profile/` in the production checkout. Alternatively, set `HEATMAP_SWIFTPLOT_MODULE` to the path of that exact file. This option disables the download.

1. From the repository root, run the untraced command for your workload:

   ```sh
   node scripts/bench-heatmap-raster.mjs --workload slider --samples 5 --dpr 1
   node scripts/bench-heatmap-raster.mjs --workload setData --view full --samples 5 --dpr 1
   ```

   Each command measures both arms (`uplot` and `swiftplot`) by default. It starts `samples × DPR values × arms` fresh Chrome instances. At DPR 1, five samples across both arms require 10 instances.

2. To collect a trace for each arm, run the matching command:

   ```sh
   node scripts/bench-heatmap-raster.mjs --workload slider --samples 1 --dpr 1 --trace
   node scripts/bench-heatmap-raster.mjs --workload setData --view full --samples 1 --dpr 1 --trace
   ```

   Tracing adds work. Keep these results separate from the untraced timing medians. For more traces, use `--samples 2` or `--samples 3`.

3. To measure one arm, add `--arms uplot` or `--arms swiftplot`. To select both, use `--arms uplot,swiftplot`. The CLI rejects `path` and `raster` as arm names. To repeat at DPR 2, replace `--dpr 1` with `--dpr 2`.

## Measure five updates in one browser

Use `--rounds 5` with `--workload slider` or `--workload setData`. Without this option, the benchmark still measures one update.

```sh
node scripts/bench-heatmap-raster.mjs --workload slider --rounds 5 --samples 5 --dpr 1
node scripts/bench-heatmap-raster.mjs --workload setData --rounds 5 --samples 5 --dpr 1
```

For traces, use the same commands with `--trace --samples 1` instead of `--samples 5`.

One trusted `Enter` activates **Increase height ×5** or **Set data ×5**. The first update fires after 300 ms. Each subsequent timer callback dispatches the same control event as the demo button or slider. These five events are programmatic, not five trusted user interactions. The slider advances from 560 to 610 CSS pixels in 10-pixel steps. The data button submits five new data wrappers at 960 × 560 without regenerating the data.

`--samples` counts fresh browser processes per arm and DPR. `--rounds` counts updates in each process. Five rounds share the same heap and caches. They are not five independent samples.

| Where to look | What it measures |
| --- | --- |
| `tick.updates` and `tick.intervalsMs` | Each update has its own input, handler microtask, three animation callbacks, and checked canvas sizes. `intervalsMs` shows actual input-to-input spacing. |
| `metrics.meanRoundSubmitMs` and `maxRoundSubmitMs` | Mean and worst submission time among the five updates in one sample. The summary takes the median across samples. Neither metric includes timer waits. |
| `trace.rounds[0..4]` | CPU-side trace work from the control event through the third animation callback for each round. The markers are `heatmap:tick:round:N:input` and `heatmap:tick:round:N:end`, for `N` from 1 to 5. |
| `trace.gc` and `trace.rounds[i].gc` | Observed renderer-main `MinorGC` and `MajorGC` counts and clipped duration. `estimatedFreedBytes` sums heap drops only for collections that report both byte counts. |
| `roundHeap` | Five CDP heap readings after the round checks, without forced GC. `usedSize` and `backingStorageSize` are bytes. If `beforeNextInput` is false, the host could not sample within that round’s gap. |
| `heapDeltaMiB` and `postGcHeapDeltaMiB` | Net V8 heap change from the post-GC starting heap to the drain and to the post-GC idle reading, respectively. These are not total allocated bytes or proof of a leak. |

The outer trace starts at the launcher click and ends after the fifth round and a 250 ms drain. It includes gaps, sampling overhead, and GC between updates. Per-round trace windows can miss downstream GPU work after the third callback. Do not add the round totals to the outer total. `launcherKeyEventMs` describes the launcher keydown, not any timer update.

## What one slider sample measures

Each arm uses the same full view of the seeded dataset: 246,053 cells. The driver warms the height slider, returns it to 560 CSS pixels, and focuses it. Chrome sends one trusted `ArrowRight` keypress. The plot changes from 960 × 560 to 960 × 570 CSS pixels. The driver checks the host size and the backing size of each canvas.

## What one setData sample measures

The plot stays at 960 × 560 CSS pixels throughout the sample. After an untimed warmup click, Chrome sends one trusted `Enter` keypress to the focused `#set-data` button. The browser produces one trusted `click`. The handler submits the same 246,053 cells again.

- **uPlot:** The handler creates a new data array and a new heatmap facet tuple. The tuple uses the existing coordinate and count columns. The handler stages the grid with `heatmap.config({grid})` and passes the data to `u.setData()`. The plugin scans the counts for the automatic color domain.
- **SwiftPlot:** `values.subarray()` creates a new typed array view of the same dense buffer. The handler calls `chart.update` with a replacement heatmap mark that uses this view.

Timing excludes dataset generation, the first uPlot frame adaptation, and SwiftPlot grid densification. No click generates new data. The numeric values stay the same. New container identities do not imply that all caches are cold.

After timing, the driver clicks the same button again at the same size and checks the drawing calls. Both arms must draw a fresh bitmap upload onto the plot. A cached blit alone fails the check. The timed click does not include these drawing probes.

## Per-tick measurements for both workloads

The two renderers do not draw identical pixels. uPlot uploads the bitmap to a staging canvas and copies it to the plot, either directly or through an intermediate canvas. SwiftPlot uses its own plot geometry and color table. It uploads a grid to an offscreen canvas and stretches the image into the plot. For `slider`, the driver checks the drawing calls on a separate redraw after measurement.

| Measurement | Interpretation |
| --- | --- |
| `submitMs` | The interval starts at the trusted `input` event for `slider` or the trusted `click` for `setData`. It ends in a microtask after the handler and includes the queued uPlot commit. For `slider`, SwiftPlot changes the host height in the handler and resizes through `ResizeObserver` later. This interval does not measure completed rendering across arms. |
| `keyEventMs` | Chrome’s Event Timing duration for the trusted keydown, rounded to 8 ms. The minimum reporting threshold is 16 ms. A missing or unmatched entry is `null`, not zero. A median stays `null` if any sample lacks that metric. |
| Frame opportunities | Each arm waits for three `requestAnimationFrame` callbacks. The first callback can precede the resize observer. The callbacks do not prove that a frame reached the display. |
| End mark | After the callbacks, the driver waits another 250 ms for pending work before it marks the end. The mark is not a GPU fence or a presentation timestamp. |
| Process CPU | Differences in Chrome counters give host CPU time per PID and process type. The interval includes background work and sampling overhead. Even the GPU process reports host CPU time, not GPU device time. Counters can be too coarse to resolve one tick. A zero delta does not prove a process did no work. |
| Process memory | On Linux with readable `/proc`, PSS apportions shared pages and private memory excludes shared pages. These are separate measures of the process footprint in decimal MB. Both include native memory. Their sum has no useful meaning. The difference between boundary readings is a net change, not a peak. Compare `treePssMB` before forced GC with `idleTreePssMB` after GC on the untraced run. |
| JavaScript memory | The sample records heap and backing storage before input, after the drain, and after GC. These values describe V8 memory, not the full process footprint. The benchmark measures neither GPU device time nor VRAM. |

The report does not reproduce Chrome Task Manager’s tab-level “Memory footprint” column. The sample JSON includes per-PID RSS, PSS, and private memory on Linux. The process-tree total uses PSS instead of adding RSS, which counts shared pages more than once. Browser and GPU processes can serve more than one tab. These readings cannot assign their memory to the chart alone.

`taskMs`, `scriptMs`, `styleMs`, and `layoutMs` come from page-level CDP counters. These durations overlap. They include deferred work that `submitMs` can miss.

## Read and send the reports

Each command prints its run directory under `.cache/heatmap-raster/`. Use `summary.json` for medians by workload, DPR, and arm. Use the JSON file for each sample to inspect the input, canvas sizes, drawing calls, and resource counters. Each traced sample also has a `.trace.json.gz` file. DevTools cannot import `summary.json` or the sample report as a timeline.

For DevTools, keep each `.trace.json.gz` file beside its matching sample JSON. From the repository root, run:

```sh
node scripts/heatmap-trace-for-devtools.mjs .cache/heatmap-raster/RUN_DIRECTORY/*.trace.json.gz
```

Replace `RUN_DIRECTORY` with the directory name from the traced command. In DevTools **Performance → Load profile**, open one `.devtools.json` file. The converter preserves the raw file. If Chrome omitted the main frame record, the converter uses the frame ID from the recorded paint events and the URL from the sample report. It refuses to guess if it cannot identify one main frame.

Both per-tick workloads use the Chrome tracing machinery from `bun run bench`. The analyzer clips event intervals to `[heatmap:tick:input, heatmap:tick:end)`. For each metric on each thread, it counts the union of those intervals. Nested intervals count once within that metric. Different metrics can overlap: a renderer task can contain script, layout, or paint. Adding those metrics counts some time twice.

`trackedThreadMs` counts the union across metrics on each thread, then adds the thread totals. Concurrent threads can contribute more than the elapsed time. These are wall-time intervals, not CPU counters. Browser and GPU tasks can include work unrelated to the chart. Frame indicators count trace records, not displayed frames.

A trace metric of `null` means no eligible record. Zero means the analyzer saw the record type but found no contribution inside the window.

Send the complete untraced and traced run directories. Keep `summary.json`, every sample JSON, and each matching `.trace.json.gz` together. Include the branch name and exact command for each directory.

## Existing resize and redraw sweeps

The sweeps measure 24 uPlot updates per sample. Without `--workload`, the benchmark runs `width`, `height`, `both`, and `redraw`. `both` changes width and height on every update. `redraw` keeps the size fixed. The sweeps do not use SwiftPlot or per-tick tracing.

```sh
node scripts/bench-heatmap-raster.mjs --workload both --view zoom-gap --samples 3 --dpr 1,2
```

Use the same view and DPR on both revisions. `full` shows dense cells. `zoom` shows large cells without gaps. `zoom-gap` uses a 0.5 CSS-pixel gap. `mid-gap` uses medium cells and a 0.25 CSS-pixel gap. For a short run, replace `--samples 3` with `--quick`.

In sweep reports, `medianSubmitMs` measures submission through the uPlot commit. `sweepMs` covers the 24 updates through the next animation frame, not presentation.

By default, sweeps measure only `uplot`. To compare painters, add `--baseline FILE`. The `baseline` arm serves `FILE` in place of `demos/lib/heatmapPaint.js`. Both arms use the same demo and the public `heatmapPlugin` export from `demos/lib/heatmapPlugin.js`.

The saved module must export `createHeatmapPainter()`. The returned painter must provide `paint` and `winnerAt` methods compatible with the current plugin. The option does not accept a Git revision or a saved plugin.

## Historical comparisons

The two-patch procedure applies only to commit `acff562e6256cde2f781b6703d383e5266bf4230`. The current benchmark does not need those patches. The historical size-reduction comparison used six samples for `mid-gap` and for `redraw` at `zoom-gap` and DPR 2. To reproduce the bundle sizes, use `npm ci` and `node docs/investigations/heatmap-raster-size.mjs` on the historical revisions.
