# Heatmap resize: Path2D versus a raster with a winner index

On a 246,053-cell heatmap, the raster cut two-axis resize time by **17% at DPR 1** and **25% at DPR 2**. Both dimensions changed on every update. The raster also used less CPU time in the GPU process. Its standalone bundle cost **1,239 extra bytes with gzip**.

The [raster demo](../../demos/heatmap-cells.html?renderer=raster) and the [default path demo](../../demos/heatmap-cells.html) use the same data and controls. The [plugin guide](../../demos/lib/heatmapPlugin.md#raster-renderer) describes the frame and hover contracts.

This report describes the original raster with `cellGap: 0`, before fractional-gap support. The [fractional-gap audit](heatmap-raster-audit.md) measured its successor. The [strip-renderer results](heatmap-raster-strips.md) describe the current raster, its copy strategy, and its bundle size.

## How the original raster worked

Both plugins share frame preparation, projection, and cursor handling. The path renderer constructs rectangles for runs of cells, groups them by color, and fills one `Path2D` per color.

The raster groups device pixels that have the same set of candidate cells. Each group stores the source index of the cell with the highest raw count. Equal counts keep the first source index. The pixel color and hover result use the same winner. Empty groups stay transparent.

Each draw recomputes the winners from the sparse frame. There is no height-only shortcut or assumption that the counts stay unchanged. The renderer writes one `ImageData` to a staging canvas. It copies that image to the plot with at most 32 nearest-neighbor `drawImage` calls. If a compact image needs too many copies, either axis can expand to device resolution independently. Both renderers use Canvas 2D, not WebGL.

## Resize and redraw measurements

Each entry is the median elapsed time in milliseconds for 24 updates. DPR is the device pixel ratio. The timer stops at the next animation frame after the last update. It does not measure GPU execution time or time to presentation.

| Workload | DPR 1 path | DPR 1 raster | DPR 2 path | DPR 2 raster |
| --- | ---: | ---: | ---: | ---: |
| Width only | 455.4 | 387.7 | 505.7 | 395.3 |
| Height only | 467.7 | 388.0 | 527.9 | 397.3 |
| **Width and height** | **468.9** | **389.7** | **532.7** | **401.2** |
| Redraw at fixed size | 422.3 | 388.1 | 467.5 | 387.9 |

The benchmark used the synthetic demo frame, a log₂ Y axis, a linear color scale, 24 colors, and no cell gap. The chart started at 960 × 560 CSS pixels. The two-axis sweep grew to 1152 × 800 and shrank again. The fixed-size redraw used the same frame without a new `setFrame()` call.

The benchmark used hardware-accelerated headless Chrome 158.0.8127.91 on Linux, with AMD Radeon graphics through ANGLE and OpenGL. Each combination of renderer, workload, and DPR used five fresh browser processes, for 80 samples. The harness alternated renderer order and warmed up each sample before the sweep. It checked the actual canvas dimensions after every update.

## Where the costs changed

These medians cover the **two-axis** sweep. The CPU counters include a 250 ms drain after the sweep. GPU-process CPU means host CPU time in that process, not GPU device time.

| Metric | DPR 1 path | DPR 1 raster | DPR 2 path | DPR 2 raster |
| --- | ---: | ---: | ---: | ---: |
| Update through uPlot commit, median (ms) | 17.40 | 8.65 | 18.95 | 14.05 |
| Renderer CPU (ms) | 510 | 280 | 580 | 410 |
| GPU-process CPU (ms) | 340 | 90 | 380 | 100 |
| Renderer PSS at sweep end (MiB) | 234.05 | 93.12 | 234.16 | 96.21 |
| Renderer PSS after forced GC (MiB) | 94.55 | 91.07 | 94.39 | 92.51 |
| V8 backing storage after forced GC (MiB) | 1.28 | 2.52 | 1.28 | 3.75 |

An untimed draw at the starting size recorded 24 path fills versus nine raster image copies on the visible canvas at both DPRs. The raster avoids construction and filling of per-color paths, but it retains the winner and image buffers. These measurements cannot attribute individual allocations to Chrome or its graphics driver.

Renderer proportional set size (PSS) measures resident process memory. The sweep-end sample precedes forced garbage collection (GC). It is neither a peak nor a VRAM measurement. At DPR 2, the 138 MiB difference at sweep end shrank to less than 2 MiB after GC. The main memory gain on this workload was transient, not a smaller retained buffer.

## Bundle size

Rolldown 1.3.4 built minified browser ES modules with identical settings. Each entry includes the plugin dependencies but excludes uPlot core and the demo. The size script checks that each standalone build excludes the other painter.

| Public exports | Minified (bytes) | gzip-9 (bytes) | Brotli-11 (bytes) |
| --- | ---: | ---: | ---: |
| Path only | 12,787 | 5,748 | 5,355 |
| Raster only | 15,676 | 6,987 | 6,462 |
| Both together | 16,352 | 7,234 | 6,709 |

Compared with path alone, raster alone adds 1,239 gzip bytes. Exporting both adds 1,486 gzip bytes. Before the shared refactor, path alone at `acff562e` used 12,284 minified bytes, 5,528 gzip bytes, and 5,153 Brotli bytes. The refactor added 220 gzip bytes to the path-only build.

## Pixel and hover comparison

A separate accelerated Chrome run compared the compact raster with a full-resolution raster reference across 18 resize and zoom cases. All 3,036,266 hover comparisons matched. All fully covered interior pixels matched. Of 20,208,596 pixels, 875 differed in RGBA, all at the partially covered outer plot boundary.

The benchmark fixture matched the reference exactly at DPR 1 and 2. At fractional DPR, one edge pixel had alpha 152 instead of 128. Both versions selected source index 245940 there. The cause of the edge difference remains unknown.

This comparison does not imply pixel equality with `Path2D`. Paths antialias subpixel coverage. The raster selects a single source cell. The path renderer remains the default for callers that want its existing appearance and hover behavior.

## Reproduction

From the repository root, run the [browser benchmark](../../scripts/bench-heatmap-raster.mjs), the [size measurement](heatmap-raster-size.mjs), and the targeted tests:

```sh
node scripts/bench-heatmap-raster.mjs --samples 5 --dpr 1,2
node docs/investigations/heatmap-raster-size.mjs
node scripts/test.mjs --workers 1 --no-coverage 'test/plugins/heatmap-*.mjs' 'test/integration/heatmap-*.mjs'
```

The benchmark requires hardware-accelerated Canvas 2D and GPU compositing. If the benchmark cannot find a cached Chrome executable, set `CHROME_BIN` to your local Chrome executable. Linux also supplies renderer PSS through `/proc`. The harness writes each sample and a summary under `.cache/heatmap-raster/`.

[Recorded results](heatmap-raster-results.json) include the browser and GPU identifiers, source hashes, all workload medians, and the pixel comparison totals.
