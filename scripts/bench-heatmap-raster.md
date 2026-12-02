# Compare the heatmap before and after the raster patch

Use one clean checkout of `acff562e6256cde2f781b6703d383e5266bf4230` on the comparison machine. Use the same Node version and Chrome executable for both runs. The browser benchmark needs Node 22 or newer, hardware-accelerated Canvas 2D, and no npm install or build. If Chrome is not in the benchmark cache, set `CHROME_BIN` to its executable path.

Put the two patch files next to the checkout. From the repository root, run:

```sh
git apply ../heatmap-01-benchmark-acff562e.patch
node scripts/bench-heatmap-raster.mjs --workload both --view zoom-gap --samples 3 --dpr 1,2

git apply --check ../heatmap-02-raster-acff562e.patch
git apply ../heatmap-02-raster-acff562e.patch
node scripts/bench-heatmap-raster.mjs --workload both --view zoom-gap --samples 3 --dpr 1,2
```

The first run measures the committed Path2D renderer. The second measures the uncommitted Path2D and raster renderers in rotating order. The second patch does not change the benchmark. Both runs verify the seeded 246,053-cell frame, the requested canvas sizes, GPU acceleration, and the actual drawing calls. The browser runs one sample at a time.

`both` changes width and height on every update. `zoom-gap` uses large cells and a 0.5 CSS-pixel gap. For other views, repeat `full` (dense), `zoom` (large cells without gaps), or `mid-gap` (medium cells, 0.25 CSS pixels) **on both revisions**. To reproduce the final size-reduction comparison's sample counts, use `--samples 6` for `mid-gap` and for `--workload redraw --view zoom-gap --dpr 2`. To check setup first, replace `--samples 3` with `--quick`.

Each run prints a unique directory under `.cache/heatmap-raster/`. Keep both `summary.json` files. Compare `medians` for the same workload and DPR. `medianSubmitMs` measures submission through the uPlot commit. `sweepMs` covers 24 updates through the next animation frame, not GPU execution or presentation. GPU-process CPU measures host CPU time. Renderer PSS is available on Linux with readable `/proc`.

The committed demo preloads its datasets before the sweep. The patched demo loads only the selected dataset. To compare painters without that change, use the `path` and `raster` rows from the **second** run. To compare the actual revisions, use `path` from the first run and the desired row from the second. Both summaries record Chrome, GPU, controls, and hashes of the served files. The Git `head` can be identical because the patches are uncommitted.

For bundle sizes, install the repository's locked dev dependencies (`npm ci`) once. Run `node docs/investigations/heatmap-raster-size.mjs` before and after the second patch. It reports only the exports available in that checkout. The optional browser flag `--baseline` takes a saved raster module, not a Git commit. It is not needed for this comparison.
