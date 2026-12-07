import { generateHeatmapCells } from '../demos/lib/heatmapCellsData.js';
import { heatmapCells } from '../demos/lib/heatmapFrameAdapters.js';

// Retain the original bounds for pinned renderers and independent geometry checks.
// Adapt once, outside timing. The benchmarks use numeric X scales.
export function sparseFrame(bounds, step) {
	const fields = [{name: 'xMax', type: 'number', config: {interval: step}},
		{name: 'yMin'}, {name: 'yMax'}, {name: 'count'}];
	const frame = heatmapCells({schema: {fields}, data: {values: bounds}});
	// The positional snapshots and hover oracles use the original numeric bounds and source IDs.
	const cells = frame.data[1];
	if (cells.length !== 3 || cells.some(col => col.length !== bounds[3].length) || frame.grid.y.ordinal)
		throw new Error('Expected three sparse columns on a numeric grid, with no omitted source cells');
	return frame;
}

// generateHeatmapCells emits time, lower Y, upper Y, and count in this order.
export function generatedBounds(source) {
	return {bounds: source.data.values, step: source.schema.fields[0].config.interval};
}

export function generatedFixture(columns, signed = false, zeroBucket = false) {
	const [source] = generateHeatmapCells({seed: 1, columns, xGapProbability: .02});
	let {bounds, step} = generatedBounds(source);
	if (signed) {
		const [xs, lo, hi, counts] = bounds;
		bounds = [[], [], [], []];
		function add(x, bottom, top, count) {
			bounds[0].push(x); bounds[1].push(bottom); bounds[2].push(top); bounds[3].push(count);
		}
		for (let start = 0; start < xs.length;) {
			let end = start + 1;
			while (end < xs.length && xs[start] === xs[end]) end++;
			for (let i = end - 1; i >= start; i--) add(xs[i], -hi[i], -lo[i], counts[i]);
			if (zeroBucket) add(xs[start], -(2 ** -20), 2 ** -20, 1);
			for (let i = start; i < end; i++) add(xs[i], lo[i], hi[i], counts[i]);
			start = end;
		}
	}
	return {bounds, frame: sparseFrame(bounds, step)};
}

// Match uPlot's data installation and hook order, without scheduling a draw.
export function bindPreparation(plugin, distr = 1) {
	const u = {
		axes: [], scales: {y: {distr, log: 2}}, redraw() {},
		setData(data) {
			u.data = data;
			plugin.hooks.setData(u);
		},
	};
	plugin.hooks.init(u, {axes: []});
	return u;
}
