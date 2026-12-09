import { readCells, gridCells, palette, paletteRGB, colorPosition, cellText, format, setupControls } from './heatmap-cells-compare.js';
import { setupRepeatControls } from './lib/heatmapRepeatControls.js';

// SwiftPlot reads its color table as 256 RGBA pixels. Remap those pixels, not the counts.
const pixels = new Uint32Array(Uint8Array.from(paletteRGB.flatMap(rgb => [...rgb, 255])).buffer);
function colorScale(min, max, mode) {
	const table = Uint32Array.from({ length: 256 }, (_, i) => {
		const t = colorPosition(min + (max - min) * i / 255, min, max, mode);
		return pixels[Math.round(t * (pixels.length - 1))];
	});
	return { domain: [min, max], stops: palette, table };
}

export function createDemo(root, frames, { plot, heatmap, time, log, brush, zoom, onHover, dark }) {
	const cells = readCells(frames);
	const { nx, ny, values, xEdges, yEdges } = gridCells(cells);
	const { minX, maxX, minY, maxY, minCount, maxCount } = cells;
	const host = root.querySelector('#plot');
	const height = root.querySelector('#height');
	const mode = root.querySelector('#color-scale');
	const hint = 'Hover a cell for its bounds and count. Drag to zoom. Double-click to reset.';
	const hoverOutput = root.querySelector('#hover');
	const readout = hoverOutput.firstChild ?? hoverOutput.appendChild(document.createTextNode(hint));
	let lastRow;
	const resize = () => {
		lastRow = undefined;
		host.style.height = `${height.value}px`; // SwiftPlot observes the host size.
	};
	resize();
	const x = [minX, maxX];
	const y = log({ label: 'Latency (s)', domain: 'data', format });
	// A heatmap divides its extent uniformly in mark space, not in axis-label units.
	let options = { values, columns: nx, x, y: y.col([minY, maxY]), color: colorScale(minCount, maxCount, mode.value) };
	function showHover(hover) {
		// The native hit identifies the highest-count cell if several share a pixel.
		const i = hover?.hit?.row;
		if (i === lastRow) return;
		lastRow = i;
		if (i == null) readout.data = hint;
		else {
			const col = i % nx, row = Math.floor(i / nx);
			readout.data = cellText(xEdges[col], xEdges[col + 1], yEdges[row], yEdges[row + 1], values[i]);
		}
	}
	const chart = plot(host, {
		x: time({ label: 'Time (UTC)', domain: x }), y, grid: false, theme: dark,
		marks: [heatmap(options)], use: [brush({ axes: 'xy', zoom: true }), zoom({ axes: 'xy' }), onHover(showHover)],
	});
	const update = patch => {
		options = { ...options, ...patch };
		chart.update({ marks: [heatmap(options)] });
	};
	const cleanup = setupControls(root, cells, {
		resize,
		setData() {
			lastRow = undefined;
			// A new view invalidates the native raster without copying the grid.
			update({ values: values.subarray() });
		},
		setColor(mode) { update({ color: colorScale(minCount, maxCount, mode) }); },
	}, hint);
	root.querySelector('#status').textContent = `${cells.times.length.toLocaleString()} cells · ${nx} × ${ny} grid · UTC time / logarithmic latency`;
	const cleanupRepeats = setupRepeatControls(root);
	return { plot: chart, destroy() { cleanupRepeats(); cleanup(); chart.destroy(); } };
}
