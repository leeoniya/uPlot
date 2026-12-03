# Heatmap renderer audit: before the strip optimization

This audit describes the previous raster. The [strip-renderer results](heatmap-raster-strips.md) supersede its recommendation, copy limits, theme caveat, and bundle sizes.

**Recommendation at the time:** Keep Path2D as the default. Use the raster for dense views that need the highest-count cell at each pixel. The raster reduced two-axis resize time on the full frame. Path2D did less work for large cells with an active gap. An automatic switch would also change the meaning of hover and the appearance of subpixel cells.

## Resize measurements before the strip optimization

Each sweep changed both dimensions on all 24 updates, from a 960 × 560 CSS-pixel base. Each entry is a median from three fresh Chrome processes per renderer. The benchmark alternated renderer order. It used one browser at a time, with an 850 MiB memory limit on the benchmark process group.

All cases used the same 246,053-cell synthetic frame, log₂ Y axis, and 24-color palette. The zoom cases used the same 14 × 60 CSS-pixel drag before warmup. Chrome 158.0.8127.91 used hardware-accelerated Canvas 2D on AMD Radeon graphics (ANGLE/OpenGL). These measurements cover this machine and workload, not all devices or data distributions.

Each pair is **Path2D → raster**. Elapsed time ends at the next animation frame, not at presentation. Submit time covers the update through the uPlot commit. Renderer PSS is resident process memory at sweep end before forced GC, not peak memory or VRAM.

| View | DPR | Elapsed for 24 updates (ms) | Submit per update (ms) | Renderer PSS (MiB) |
| --- | ---: | ---: | ---: | ---: |
| Full, no gap | 1 | 452.8 → 398.1 | 16.55 → 10.30 | 230.52 → 90.31 |
| Full, no gap | 2 | 515.7 → 393.8 | 18.75 → 13.55 | 232.22 → 91.78 |
| Zoom, no gap | 1 | 386.1 → 388.5 | 1.80 → 2.15 | 87.66 → 90.52 |
| Zoom, no gap | 2 | 396.0 → 389.9 | 1.95 → 2.30 | 86.90 → 90.59 |
| Zoom, 0.5 CSS px gap | 1 | 385.0 → 385.7 | 1.75 → 4.50 | 89.31 → 111.53 |
| Zoom, 0.5 CSS px gap | 2 | 387.8 → 415.7 | 2.10 → 11.35 | 89.57 → 136.13 |

The dense raster sweep took 12% less elapsed time at DPR 1 and 24% less at DPR 2. At DPR 2, GPU-process CPU fell from 390 to 100 ms. Those counters measure host CPU time, not execution on the GPU. After forced GC, dense renderer PSS was much closer: 92.54 MiB for paths and 89.60 MiB for raster.

At the same zoom without a gap, both painters stayed near the animation-frame limit. With the gap at DPR 2, raster used 5.4 times the submit time, **not** 5.4 times the elapsed time. The elapsed difference was 7%. GPU-process CPU increased from 130 to 220 ms.

## What accounts for the difference?

An untimed draw at the base size counted path rectangles and measured the raster staging image. The check also found partially transparent pixels in the gapped image despite an opaque palette. This distinguishes an active gap from a requested gap that the density rule suppressed.

| Base-size draw, DPR 2 | Path rectangles | Raster image | Raster `drawImage` calls |
| --- | ---: | ---: | ---: |
| Full, no gap | 79,458 | 1,676 × 171 | 9 |
| Zoom, no gap | 276 | 1,676 × 23 | 7 |
| Zoom, 0.5 CSS px gap | 925 | 1,676 × 986 | 1 |

Path2D merged adjacent same-color rows in the first two views. With gaps, it emitted one rectangle per painted cell. In all three views, it filled 24 color paths, not one path per rectangle.

The gapped raster kept the winner index but lost image compression on both axes. Narrow gutter bands alternated with wide cell interiors. The renderer expanded the staging image to device resolution rather than exceed its copy budget. It wrote 6.30 MiB of RGBA per base-size draw, versus 0.15 MiB at the same zoom without gaps. These are staging bytes, not measured GPU traffic. The counters do not separate the cost of coverage arithmetic, expansion, upload, and compositing.

## Which complexity pays for itself?

- **Shared code:** Both plugins use the same frame preparation, projected edges, visible columns, scale policy, and cursor box. There is no separate height-only implementation.
- **Path2D:** [`paintPaths`](../../demos/lib/heatmapPlugin.js) occupies 43 source lines. Its work follows the number of visible cells and color runs. It retains no plot-sized winner grid.
- **Raster:** The [raster module](../../demos/lib/heatmapRasterPlugin.js) occupies 238 lines, including comments, hover, and cleanup. It builds a rectangular winner grid from the visible axis bands. Many empty intersections can still cost work. Hover reads the winner directly, then finds its source column for the outline.
- **Memory:** Winners require four bytes per allocated group. Their capacity persists across smaller draws. RGBA requires four bytes per staging texel, plus the native staging canvas. Fractional coverage reuses the RGBA buffer. It does not require a third plot-sized array. Reverse expansion prevents output from overwriting unread coverage.

**Keep the independent axis plans.** An isolated copy retained the single-stretch check in `planBlits`. For any other axis, it immediately called `singleBlit(axis, size)` instead of searching for cuts. This experiment changed neither painter in the demo. It used the same full-frame sweeps and a fresh Path2D control.

At DPR 2, this simpler raster needed **583.5 ms**, versus **393.8 ms** for the current raster. Its own Path2D control needed 534.8 ms. The base-size image grew from 1,676 × 171 to 1,676 × 986. At DPR 1, the simpler raster took 388.0 ms versus 398.1 ms, but used more renderer CPU (420 versus 360 ms). One image copy is not necessarily cheaper than nine smaller copies.

**Best next experiment:** Reduce the staging bytes in the zoomed gap case without changing winners or fractional coverage. Compare submit time and staging dimensions before tuning the two inner loops. Fusing coverage and winner updates alone cannot reduce the image dimensions. Do not cache winners by frame identity: callers can edit counts in place and redraw.

## Semantic differences

Paths use antialiased fills and geometric hover. The raster colors each pixel from the highest raw count among its candidates. Equal counts retain the first source. With a gap, the occupied area scales the winner’s alpha rather than blending its neighbors’ colors. Both painters allow geometric hover in empty gutters over occupied cells.

**Theme caveat:** A Chrome probe set the plot canvas color to red, used `['currentColor']`, then changed the canvas color to blue and redrew. Paths changed to blue. The raster stayed red until its palette getter returned a new array. The raster resolves CSS colors on palette identity changes, not on every redraw. Fixed palette colors do not need this workaround.

## Standalone bundle sizes

Rolldown 1.3.4, minified browser ES modules, plugin dependencies included, uPlot core and demo excluded:

| Exports | Minified bytes | gzip-9 bytes | Brotli-11 bytes |
| --- | ---: | ---: | ---: |
| Path only | 12,787 | 5,748 | 5,355 |
| Raster only | 16,034 | 7,162 | 6,615 |
| Both | 16,709 | 7,410 | 6,837 |

Raster alone adds 1,414 gzip bytes over path alone. Both together add 1,662 gzip bytes over path alone, or 248 over raster alone.

## Reproduction

Run the [benchmark](../../scripts/bench-heatmap-raster.mjs) from the repository root. If Chrome is not cached, set `CHROME_BIN` to a local executable.

```sh
node scripts/bench-heatmap-raster.mjs --workload both --view full --samples 3 --dpr 1,2
node scripts/bench-heatmap-raster.mjs --workload both --view zoom --samples 3 --dpr 1,2
node scripts/bench-heatmap-raster.mjs --workload both --view zoom-gap --samples 3 --dpr 1,2
node docs/investigations/heatmap-raster-size.mjs
```

[Audit results](heatmap-raster-audit-results.json) include sample times, CPU and memory medians, source hashes, and draw counts. The [earlier investigation](heatmap-raster.md) covers the original raster before the gap correction.
