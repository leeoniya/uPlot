# A standalone raster for dense and zoomed heatmaps

**For peak-per-pixel heatmaps, the raster needs no Path2D fallback in the tested views.** It was faster than Path2D on the dense frame. With fractional gaps, it kept similar frame pacing, but Path2D still took less time to submit each update. Both painters use Canvas 2D. Neither requires WebGL.

The choice still affects what the chart means. The raster paints and reports the source with the highest raw count at each pixel. Equal counts keep the first source. Fractional coverage scales the winner’s opacity. Path2D uses antialiased fills and geometric hover. A switch at a zoom threshold can change which source the cursor reports.

The [follow-up comparison](#smaller-strip-renderer) gives the current bundle sizes and compares the smaller implementation with the original strip renderer.

## What made gaps cheaper?

The [previous raster](heatmap-raster-audit.md) often expanded the whole image on the CPU to draw alternating thin gaps and wide cell interiors. The [strip painter](../../demos/lib/heatmapPaint.js) still computes one winner grid and uploads one image per draw. It groups each axis into strips that a nearest-neighbor copy can stretch without moving a pixel boundary.

If the strip counts make tiling expensive, the renderer stretches one axis into an intermediate canvas, then stretches the other onto the plot. This takes `X + Y` copies instead of `X × Y` tiles. It chooses the smaller intermediate area. Small tile sets still go directly to the plot. Both routes use the same winners and gap coverage.

The staging buffers reuse rounded dimensions. Each upload covers only its active rectangle. Width and height can both change on every draw. The raster reads the counts on every draw, so it also handles in-place edits.

## Two-axis resize at DPR 2

Each table entry is the median of three fresh Chrome processes. Each sweep changed both dimensions 24 times. The benchmark rotated renderer order and ran one browser at a time. All runs used the same 246,053-cell frame, a 960 × 560 CSS-pixel base, log₂ Y, and 24 colors. Headless Chrome 158.0.8127.91 used accelerated Canvas 2D on AMD Radeon graphics (ANGLE/OpenGL).

| View | Path2D submit (ms/update) | Previous raster | New raster | Sweep (ms): Path2D / previous / new |
| --- | ---: | ---: | ---: | ---: |
| Dense, no gap | 21.30 | 15.20 | **14.15** | 573.2 / 414.2 / **408.7** |
| Large cells, no gap | 1.40 | 1.70 | 1.60 | 389.9 / 389.9 / 389.6 |
| Large cells, 0.5 CSS px gap | 1.85 | 11.50 | **2.30** | 394.0 / 441.8 / **394.0** |
| Medium cells, 0.25 CSS px gap | 2.35 | 10.55 | **3.80** | 387.1 / 390.9 / 391.6 |

Submit time ends after the uPlot commit. Sweep time includes the wait for each animation frame. Neither measures GPU execution or time to presentation.

- **Large cells with gaps:** The new raster cut submit time by 80%. At the base size, the upload shrank from 1,676 × 986 to 132 × 69 texels (about 182 times fewer). End-of-sweep renderer PSS was 89.34 MiB for Path2D, 179.06 MiB for the previous raster, and 89.62 MiB for the new raster. PSS measures resident process memory, not peak memory or VRAM.
- **Medium cells with gaps:** The new raster uploaded 371 × 128 texels and made 296 intermediate copies plus 101 plot copies at the base size. Path2D submitted 6,555 rectangles in color batches. Raster still computes winners and coverage and issues those copies. The benchmark does not isolate their individual costs.
- **Other checks:** At DPR 1, large gapped cells took 1.55 / 4.75 / 2.25 ms per update (Path2D / previous / new). At DPR 2, fixed-size redraws of that view took 0.85 / 3.10 / 1.20 ms.

## Correctness and bundle size

The Chrome comparison used the previous raster as its reference, not Path2D. At DPR 1, 1.25, and 2, all 22,348,882 interior pixels matched exactly. Across 22,393,724 hover checks, there were no mismatches or winner-oracle failures. The cases included both-axis resize, fractional gaps, translucent colors, empty cells, ties, and count edits under a stationary cursor.

| Standalone exports | Minified bytes | gzip-9 bytes | Brotli-11 bytes |
| --- | ---: | ---: | ---: |
| Path2D | 12,787 | 5,748 | 5,355 |
| Raster | 16,559 | 7,411 | 6,825 |
| Both | 17,236 | 7,665 | 7,051 |

The strip optimization and related changes added 249 gzip bytes over the previous raster. The raster-only bundle excludes the path painter. All sizes include plugin dependencies but exclude uPlot core and the demo.

## Smaller strip renderer

The [raster module](../../demos/lib/heatmapPaint.js) now uses the same projection loop with and without gaps. Each strip boundary stores both its source texel and its destination pixel. The copy loop no longer interprets band indices or checks whether an axis uses device resolution. The renderer keeps the strip planner, one upload per draw, fractional coverage, and the same winner rule.

| Size | Original strip renderer | Smaller strip renderer |
| --- | ---: | ---: |
| Raster module, source lines | 254 | 232 |
| Raster only, minified bytes | 16,559 | 16,134 |
| Raster only, gzip-9 bytes | 7,411 | 7,294 |
| Raster only, Brotli-11 bytes | 6,825 | 6,724 |
| Both painters, gzip-9 bytes | 7,665 | 7,560 |

The benchmark used a frozen copy of the original strip renderer (`8fbe0488f648`) and the smaller renderer (`06cadcce2a00`). Each pair below gives **original → smaller** in milliseconds. Both axes changed on every resize update. The timing definitions, fixture, and browser match the earlier comparison.

| View | DPR 1 submit/update | DPR 2 submit/update | DPR 2 elapsed/24 updates |
| --- | ---: | ---: | ---: |
| Dense, no gap | 6.80 → 6.85 | 9.20 → 8.85 | 386.8 → 390.0 |
| Large cells, no gap | 1.60 → 1.60 | 1.55 → 1.60 | 392.1 → 388.7 |
| Large cells, 0.5 CSS px gap | 1.90 → 1.90 | 1.85 → 1.90 | 388.2 → 388.0 |
| Medium cells, 0.25 CSS px gap | 4.03 → 4.15 | 5.02 → 4.83 | 391.4 → 391.3 |
| Fixed-size redraw, large cells, 0.5 CSS px gap | — | 1.20 → 1.25 | 391.0 → 387.9 |

The medium-cell resize and fixed-size redraw used six fresh processes per renderer and DPR. The other cases used three. Submit times moved in both directions. The 95th-percentile frame interval differed by at most 0.2 ms across the tested cases. Every base-size draw used the same upload dimensions and number of copies as the original strip renderer.

A separate Chrome comparison at DPR 1, 1.25, and 2 found 22,348,882 exact interior pixel matches and no differences across 22,393,724 hover checks. An alternative cached gap weights for both axes. It added bookkeeping without a consistent timing benefit, so the smaller renderer retains the original coverage loop.

## Reproduction

From the repository root, run the [benchmark](../../scripts/bench-heatmap-raster.mjs) and the [bundle check](heatmap-raster-size.mjs):

```sh
node scripts/bench-heatmap-raster.mjs --workload both --view zoom-gap --samples 3 --dpr 1,2
node docs/investigations/heatmap-raster-size.mjs
```

For the other views, use `--view full`, `--view zoom`, or `--view mid-gap`. For fixed-size redraws, use `--workload redraw`. The historical checkout supported a three-way comparison with Path2D. For comparisons on the current checkout, use the [benchmark guide](../../scripts/bench-heatmap-raster.md). If Chrome is not cached, set `CHROME_BIN` to a local executable with hardware acceleration.

[Recorded results](heatmap-raster-strips-results.json) include all 27 medians from 81 samples, base-size draw counts, and painter hashes. [Try the heatmap demo](../../demos/heatmap-cells.html).
