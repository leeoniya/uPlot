import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import { comparisonFrames, comparisonPage, comparisonRoot as rootFor } from '../helpers/heatmap-comparison-fixtures.mjs';
import '../../scripts/instrument.mjs';
import { generateHeatmapCells } from '../../demos/lib/heatmapCellsData.js';
import { readCells, gridShape, gridCells, cellLookup, colorPosition, colorBoundary, palette, paletteRGB, cellText, setupControls } from '../../demos/heatmap-cells-compare.js';
import { prepareData as bokehData, createDemo as createBokeh } from '../../demos/heatmap-cells-bokeh.js';
import { prepareData as plotlyData, colorScale, createDemo as createPlotly } from '../../demos/heatmap-cells-plotly.js';
import { createDemo as createSwiftPlot } from '../../demos/heatmap-cells-swiftplot.js';
import { prepareData as d3fcData, createDemo as createD3FC } from '../../demos/heatmap-cells-d3fc.js';
import { prepareData as observableData, rasterOptions, createDemo as createObservable } from '../../demos/heatmap-cells-observable.js';

function frames() {
	return [{ schema: { meta: { type: 'other' } } }, {
		schema: { meta: { type: 'heatmap-cells' }, fields: [
			{ name: 'count' }, { name: 'yMax' }, { name: 'xMax', config: { interval: 60000 } }, { name: 'yMin' },
		] }, data: { values: [[3.5, 29.75, 17.25], [2, 8, 8], [60000, 60000, 180000], [1, 4, 4]] },
	}];
}

function change(root, selector, value, type = 'change') {
	const node = root.querySelector(selector);
	node.value = value;
	node.dispatchEvent(new Event(type));
}

function close(a, b) { assert.ok(Math.abs(a - b) < Math.max(1, Math.abs(b)) * 1e-10, `${a} ≈ ${b}`); }

function trackReadout(root) {
	const readout = root.querySelector('#hover');
	const text = readout.firstChild;
	assert.equal(text?.nodeType, Node.TEXT_NODE);
	return expected => {
		assert.equal(readout.childNodes.length, 1);
		assert.equal(readout.firstChild, text, 'hover updates retain the same text node');
		if (expected !== undefined) assert.equal(text.data, expected);
	};
}

function mountSwiftPlot(t, input) {
	const root = rootFor('swiftplot');
	const options = {};
	const chart = { update: t.mock.fn(patch => Object.assign(options, patch)), destroy: t.mock.fn() };
	const feature = () => () => {};
	let reportHover;
	const swiftplot = {
		plot(host, initial) {
			Object.assign(options, initial);
			for (const install of initial.use) install();
			return chart;
		},
		onHover: cb => () => { reportHover = cb; },
		heatmap: options => ({ type: 'heatmap', options }),
		log({ base = 10, domain = 'nice' } = {}) {
			const col = edges => Array.from(edges, v => Math.log(v) / Math.log(base));
			return { col, domain: typeof domain === 'string' ? domain : col(domain) };
		},
		time: options => ({ utc: true, ...options }), brush: feature, zoom: feature, dark: {},
	};
	let demo;
	t.after(() => {
		try { if (!chart.destroy.mock.callCount()) demo?.destroy(); }
		finally { root.remove(); }
	});
	demo = createSwiftPlot(root, input, swiftplot);
	return { root, demo, chart, options, reportHover, mark: () => options.marks.find(m => m.type === 'heatmap').options };
}

describe('native-library heatmap comparisons', () => {
	it('reads named, reordered columns without changing or copying the source', () => {
		const input = frames(), snapshot = structuredClone(input);
		const cells = readCells(input);
		assert.equal(cells.counts, input[1].data.values[0]);
		assert.equal(cells.times, input[1].data.values[2]);
		assert.deepEqual([cells.minX, cells.maxX, cells.minY, cells.maxY, cells.minCount, cells.maxCount], [0, 180000, 1, 8, 3.5, 29.75]);
		assert.deepEqual(input, snapshot);
	});

	it('returns source indices at a column boundary where the next column skips a bucket', () => {
		const input = frames();
		input[1].data.values = [[12, 13, 21, 23], [4, 8, 2, 8], [60000, 60000, 120000, 120000], [2, 4, 1, 4]];
		const cells = readCells(input), find = cellLookup(cells);
		assert.deepEqual([cells.minTime, cells.maxX], [60000, 120000]);
		assert.deepEqual(Array.from(gridCells(cells).values), [NaN, 21, 12, NaN, 13, 23]);
		assert.equal(find(59999, 2), 0);
		assert.equal(find(59999, 4), 1);
		assert.equal(find(60000, 1), 2);
		assert.equal(find(60000, 2), -1);
		assert.equal(find(60000, 4), 3);
	});

	it('fills only the matrix with NaN gaps, including whole missing columns and rows', () => {
		const grid = gridCells(readCells(frames()));
		assert.equal(grid.nx, 3);
		assert.equal(grid.ny, 3);
		assert.deepEqual(Array.from(grid.xEdges), [0, 60000, 120000, 180000]);
		assert.deepEqual(Array.from(grid.yEdges), [1, 2, 4, 8]);
		assert.deepEqual(Array.from(grid.values), [3.5, NaN, NaN, NaN, NaN, NaN, 29.75, NaN, 17.25]);
	});

	const options = { seed: 1, columns: 16, start: 0, interval: 60000 };
	let full;
	for (const xGapProbability of [.5, 1]) {
		it(`preserves generated column gaps in the matrix and half-open lookup (p=${xGapProbability})`, () => {
			const input = generateHeatmapCells({ ...options, xGapProbability });
			const snapshot = structuredClone(input);
			full ??= generateHeatmapCells(options)[0].data.values;
			const cells = readCells(input), grid = gridCells(cells), find = cellLookup(cells);
			const { times, y0, y1, counts, xSize } = cells;
			const present = new Set(times);
			const missing = Array.from({ length: options.columns }, (_, col) => col)
				.filter(col => !present.has((col + 1) * xSize));
			assert.deepEqual(missing, xGapProbability == .5 ? [1, 2, 9, 10, 14] : Array.from({ length: 14 }, (_, i) => i + 1));
			assert.deepEqual(input[0].data.values, full.map(values => values.filter((_, i) => present.has(full[0][i]))));
			assert.equal(grid.nx, options.columns);
			assert.deepEqual([cells.minX, cells.maxX], [0, options.columns * xSize]);
			assert.deepEqual(Array.from(grid.xEdges), Array.from({ length: options.columns + 1 }, (_, i) => i * xSize));
			assert.equal(grid.values.filter(Number.isFinite).length, times.length);
			for (const col of missing) {
				for (let row = 0; row < grid.ny; row++)
					assert.ok(Number.isNaN(grid.values[row * grid.nx + col]), `absent column ${col}, row ${row}`);
			}

			const indices = new Map();
			for (let i = 0; i < times.length; i++) {
				if (!indices.has(times[i])) indices.set(times[i], new Map());
				indices.get(times[i]).set(y0[i], i);
			}
			const index = (time, lo) => indices.get(time)?.get(lo) ?? -1;
			for (let i = 0; i < times.length; i++) {
				const col = times[i] / xSize - 1;
				const row = grid.yEdges.indexOf(y0[i]);
				assert.ok(row >= 0);
				assert.equal(grid.yEdges[row + 1], y1[i]);
				assert.equal(grid.values[row * grid.nx + col], counts[i]);
				const x = times[i] - xSize / 2, y = Math.sqrt(y0[i] * y1[i]);
				assert.equal(find(x, y), i);
				assert.equal(find(times[i] - xSize, y), i, 'left edge is included');
				assert.equal(find(x, y0[i]), i, 'lower edge is included');
				assert.equal(find(times[i], y), index(times[i] + xSize, y0[i]), 'right edge never falls back to the earlier cell');
				assert.equal(find(x, y1[i]), index(times[i], y1[i]), 'upper edge is excluded');
			}
			// Unlike the plugin's inclusive rounded pixels, a gap starts at the preceding column's right edge.
			for (let i = 0; i < full[0].length; i++) {
				const time = full[0][i];
				if (present.has(time)) continue;
				const y = Math.sqrt(full[1][i] * full[2][i]);
				assert.equal(find(time - xSize / 2, y), -1, 'missing column center');
				assert.equal(find(time - xSize, y), -1, 'missing column left boundary');
				assert.equal(find(time, y), index(time + xSize, full[1][i]), 'missing column right boundary');
			}
			assert.deepEqual(input, snapshot, 'grid and lookup leave all source cells unchanged');
		});
	}

	it('derives the grid shape from extents and one bucket without rescanning cells', () => {
		const cells = readCells(frames());
		let reads = 0;
		for (const column of [cells.times, cells.y0, cells.y1, cells.counts]) {
			const value = column[1];
			Object.defineProperty(column, 1, { get() { reads++; return value; } });
		}
		const { nx, ny } = gridShape(cells);
		assert.deepEqual([nx, ny], [3, 3]);
		assert.equal(reads, 0);
	});

	it('finds sparse cells without collapsing gaps, including exact half-open boundaries', () => {
		const cells = readCells(frames()), find = cellLookup(cells);
		assert.equal(find(0, 1), 0);
		assert.equal(find(30000, 1.5), 0);
		assert.equal(find(30000, 6), 1);
		assert.equal(find(150000, 6), 2);
		assert.equal(find(120000, 4), 2);
		for (const [x, y] of [[-1, 1], [60000, 1], [90000, 6], [30000, 2], [30000, 3], [150000, 1], [150000, 8], [180000, 6], [30000, 0]])
			assert.equal(find(x, y), -1, `${x}, ${y}`);
	});

	for (const mode of ['linear', 'sqrt', 'log']) {
		it(`keeps original counts and matches the 24-color ${mode} mapping`, () => {
			const min = .01, max = 1.4;
			assert.equal(palette.length, 24);
			assert.equal(colorPosition(min, min, max, mode), 0);
			close(colorPosition(max, min, max, mode), 1);
			assert.equal(colorPosition(min, min, min, mode), 0);
			const stops = colorScale(min, max, mode);
			assert.deepEqual(stops[0], [0, palette[0]]);
			assert.deepEqual(stops.at(-1), [1, palette.at(-1)]);
			for (let i = 0; i < palette.length - 1; i++) {
				const t = (i + .5) / (palette.length - 1);
				const v = colorBoundary(t, min, max, mode);
				close(colorPosition(v, min, max, mode), t);
				close(stops[1 + 2 * i][0], (v - min) / (max - min));
				assert.equal(stops[1 + 2 * i][1], palette[i]);
				assert.equal(stops[2 + 2 * i][1], palette[i + 1]);
			}
			assert.deepEqual(colorScale(7, 7, mode), [[0, palette[0]], [1, palette[0]]]);
		});
	}

	it('uses explicit Bokeh edges, shared Plotly row buffers, and sparse D3FC/Plot inputs', () => {
		const f = frames();
		const b = bokehData(f), p = plotlyData(f), d = d3fcData(f), o = observableData(f);
		assert.deepEqual(Array.from(b.left), [0, 0, 120000]);
		assert.ok(b.left instanceof Float64Array);
		assert.ok(p.z.every(row => row instanceof Float64Array && row.buffer === p.values.buffer));
		assert.equal(p.xDates[0], '1970-01-01T00:00:00.000Z');
		assert.equal(p.xDates.at(-1), '1970-01-01T00:03:00.000Z');
		assert.deepEqual(d.indices, [0, 1, 2]);
		assert.deepEqual(d.indices.map(i => d.counts[i]), [3.5, 29.75, 17.25]);
		const r = rasterOptions(o);
		assert.equal(r.x, o.xCenters);
		assert.equal(r.y, o.yCenters);
		assert.equal(r.fill, o.counts);
		assert.ok(Array.isArray(r.x));
		assert.ok(r.y instanceof Float64Array);
		assert.equal(r.interpolate, 'none');
		assert.equal(r.imageRendering, 'pixelated');
		assert.equal(r.clip, true);
		assert.deepEqual([r.width, r.height, r.x1, r.x2, r.y1, r.y2], [3, 3, 0, 180000, 1, 8]);
		for (const c of [b, p, d, o]) assert.equal(c.counts, f[1].data.values[0]);
		for (let i = 0; i < 3; i++) {
			assert.ok(r.x[i] instanceof Date);
			assert.equal(+r.x[i], o.times[i] - o.xSize / 2);
			close(r.y[i], Math.sqrt(o.y0[i] * o.y1[i]));
		}
	});

	it('maps every generated cell to the correct matrix pixel and sparse hover entry', {timeout: 15000}, function() {
		const { frames: f } = comparisonFrames();
		const frame = f.find(f => f.schema.meta?.type == 'heatmap-cells');
		const values = name => frame.data.values[frame.schema.fields.findIndex(f => f.name == name)];
		const xs = values('xMax'), lo = values('yMin'), hi = values('yMax');
		const interval = frame.schema.fields.find(f => f.name == 'xMax').config.interval;
		const minX = xs.reduce((a, b) => Math.min(a, b), Infinity);
		const maxX = xs.reduce((a, b) => Math.max(a, b), -Infinity);
		const minY = lo.reduce((a, b) => Math.min(a, b), Infinity);
		const maxY = hi.reduce((a, b) => Math.max(a, b), -Infinity);
		const p = plotlyData(f), find = cellLookup(p);
		assert.ok(xs.length >= 5000 && xs.length <= 7000);
		assert.ok(new Set(xs).size < 64, 'fixture includes missing columns');
		assert.equal(maxX - minX + interval, 32 * 24 * 60 * 60 * 1000);
		assert.equal(p.nx, 64);
		assert.equal(p.times, xs);
		assert.equal(p.y0, lo);
		assert.equal(p.y1, hi);
		assert.equal(p.counts, values('count'));
		assert.equal(p.xSize, interval);
		assert.equal(p.nx, Math.round((maxX - minX) / interval) + 1);
		assert.equal(p.ny, Math.round(Math.log(maxY / minY) / Math.log(hi[0] / lo[0])));
		assert.equal(p.values.filter(Number.isFinite).length, p.times.length);
		const step = Math.log(p.y1[0] / p.y0[0]);
		for (let i = 0; i < p.times.length; i++) {
			const x = Math.round((p.times[i] - p.xSize - p.minX) / p.xSize);
			const y = Math.round(Math.log(p.y0[i] / p.minY) / step);
			assert.equal(p.z[y][x], p.counts[i]);
			close(p.yEdges[y], p.y0[i]);
			close(p.yEdges[y + 1], p.y1[i]);
			assert.equal(find(p.times[i] - p.xSize / 2, Math.sqrt(p.y0[i] * p.y1[i])), i);
		}
	});

	it('binds shared controls and removes every listener on disposal', () => {
		const root = rootFor('bokeh'), calls = [];
		root.querySelector('#hover').appendChild(document.createTextNode('initial'));
		const checkReadout = trackReadout(root);
		try {
			const cleanup = setupControls(root, readCells(frames()), {
				resize: () => calls.push('resize'), setData: () => calls.push('data'), setColor: mode => calls.push(mode),
			}, 'hint');
			checkReadout('hint');
			change(root, '#height', '720', 'input');
			checkReadout('hint');
			change(root, '#color-scale', 'sqrt');
			root.querySelector('#set-data').click();
			assert.deepEqual(calls, ['resize', 'sqrt', 'data']);
			assert.equal(root.querySelector('#height-value').textContent, '720px');
			assert.equal(root.querySelector('#color-scale-label').textContent, 'Count · √ scale');
			checkReadout('hint');
			cleanup();
			change(root, '#height', '560', 'input');
			window.dispatchEvent(new Event('resize'));
			assert.deepEqual(calls, ['resize', 'sqrt', 'data']);
			assert.equal(root.querySelector('#set-data').disabled, true);
		}
		finally { root.remove(); }
	});

	it('passes SwiftPlot a row-major grid and reads original cell bounds from native hover hits', t => {
		const input = frames(), { times, y0, y1 } = readCells(input);
		const start = Date.UTC(2025, 0, 1, 12);
		times[2] += 60000; // Four columns and three rows distinguish the two strides.
		for (let i = 0; i < times.length; i++) { times[i] += start; y0[i] *= 2; y1[i] *= 2; }
		const grid = gridCells(readCells(input));
		const { root, options, reportHover, mark } = mountSwiftPlot(t, input);
		const { values, columns, x, y } = mark();
		assert.ok(values instanceof Float64Array);
		assert.deepEqual(values, grid.values);
		assert.equal(columns, grid.nx);
		assert.equal(options.x.utc, true);
		assert.deepEqual(Array.from(x), [start, start + 240000]);
		const expectedY = options.y.col([2, 16]);
		close(y[0], expectedY[0]); close(y[1], expectedY[1]);

		const hint = root.querySelector('#hover').textContent, checkReadout = trackReadout(root);
		assert.ok(hint.trim());
		reportHover({ hit: { row: 0 } });
		checkReadout(cellText(start, start + 60000, 2, 4, 3.5));
		reportHover({ hit: { row: 8 } }); // Row 2, column 0; source index 1.
		checkReadout(cellText(start, start + 60000, 8, 16, 29.75));
		reportHover(null);
		checkReadout(hint);
		reportHover({ hit: { row: 11 } });
		checkReadout(cellText(start + 180000, start + 240000, 8, 16, 17.25));
		reportHover({ hit: null });
		checkReadout(hint);
	});

	it('runs five timed SwiftPlot updates through the original button or slider, never both', t => {
		const { root, demo, chart, mark } = mountSwiftPlot(t, frames());
		const data = root.querySelector('#set-data'), height = root.querySelector('#height');
		const data5 = root.querySelector('#set-data-5'), height5 = root.querySelector('#height-5');
		const host = root.querySelector('#plot');
		t.mock.timers.enable({ apis: ['setInterval'] });
		const click = t.mock.method(data, 'click');
		let previous = mark().values;
		data5.click();
		assert.ok(data5.disabled && height5.disabled);
		data5.click();
		height5.click();
		for (let i = 1; i <= 5; i++) {
			t.mock.timers.tick(299);
			assert.equal(click.mock.callCount(), i - 1);
			t.mock.timers.tick(1);
			assert.equal(click.mock.callCount(), i);
			assert.equal(chart.update.mock.callCount(), i);
			const fresh = mark().values;
			assert.notEqual(fresh, previous);
			assert.equal(fresh.buffer, previous.buffer);
			previous = fresh;
		}
		assert.equal(host.style.height, '560px');
		assert.equal(data5.disabled, false);

		change(root, '#height', '1160', 'input');
		assert.equal(height5.disabled, true);
		change(root, '#height', '1150', 'input');
		assert.equal(height5.disabled, false);
		const inputs = [];
		root.addEventListener('input', e => inputs.push([e.target, e.bubbles, !!e.isTrusted, height.valueAsNumber]));
		height5.click();
		data5.click();
		for (let i = 1; i <= 5; i++) {
			t.mock.timers.tick(299);
			assert.equal(inputs.length, i - 1);
			t.mock.timers.tick(1);
			assert.equal(inputs.length, i);
			const expected = 1150 + i * 10;
			assert.deepEqual(inputs[i - 1], [height, true, false, expected]);
			assert.equal(host.style.height, `${expected}px`);
			assert.equal(root.querySelector('#height-value').textContent, `${expected}px`);
		}
		t.mock.timers.tick(1500);
		assert.equal(click.mock.callCount(), 5);
		assert.equal(inputs.length, 5);
		assert.equal(height5.disabled, true);
		assert.equal(height.disabled, false);

		data5.click();
		demo.destroy();
		t.mock.timers.tick(1500);
		assert.ok(data5.disabled && height5.disabled);
		assert.equal(click.mock.callCount(), 5);
	});

	it('resizes the SwiftPlot host, refreshes the data view, and detaches controls on destroy', t => {
		const input = frames(), expected = gridCells(readCells(input)).values;
		const { root, demo, chart, mark } = mountSwiftPlot(t, input);
		const host = root.querySelector('#plot'), button = root.querySelector('#set-data');
		assert.equal(demo.plot, chart);
		change(root, '#height', '720', 'input');
		assert.equal(host.style.height, '720px');
		let previous = mark().values;
		for (let i = 1; i <= 2; i++) {
			button.click();
			const fresh = mark().values;
			assert.equal(chart.update.mock.callCount(), i);
			assert.notEqual(fresh, previous);
			assert.equal(fresh.buffer, previous.buffer);
			assert.deepEqual(fresh, expected);
			previous = fresh;
		}

		demo.destroy();
		assert.equal(chart.destroy.mock.callCount(), 1);
		for (const control of root.querySelectorAll('#height, #color-scale, #set-data')) {
			assert.equal(control.disabled, true);
			control.disabled = false; // Test listener removal, not disabled input behavior.
		}
		const updates = chart.update.mock.callCount(), height = host.style.height;
		change(root, '#height', '640', 'input');
		window.dispatchEvent(new Event('resize'));
		change(root, '#color-scale', 'sqrt');
		button.click();
		assert.equal(host.style.height, height);
		assert.equal(chart.update.mock.callCount(), updates);
	});

	for (const constant of [false, true]) {
		it(`maps ${constant ? 'constant' : 'varying'} counts through native SwiftPlot color tables without changing the grid`, t => {
			const input = frames();
			if (constant) input[1].data.values[0].fill(7);
			const cells = readCells(input), { minCount: min, maxCount: max } = cells;
			const expected = gridCells(cells).values;
			const { root, mark } = mountSwiftPlot(t, input), { buffer } = mark().values;
			for (const mode of ['linear', 'sqrt', 'log']) {
				if (mode !== 'linear') change(root, '#color-scale', mode);
				const { color, values } = mark();
				assert.equal(values.buffer, buffer);
				assert.deepEqual(values, expected);
				assert.deepEqual(color.domain, [min, max]);
				assert.ok(Array.isArray(color.stops) && color.stops.length && color.stops.every(s => typeof s === 'string'));
				assert.ok(color.table instanceof Uint32Array);
				assert.equal(color.table.length, 256);
				// SwiftPlot indexes the table linearly by count and reads each pixel as RGBA bytes.
				const rgba = new Uint8Array(color.table.buffer, color.table.byteOffset, color.table.byteLength);
				for (const i of [0, 64, 128, 255]) {
					const position = colorPosition(min + (max - min) * i / 255, min, max, mode);
					const rgb = paletteRGB[Math.round(position * (paletteRGB.length - 1))];
					assert.deepEqual(Array.from(rgba.subarray(i * 4, i * 4 + 4)), [...rgb, 255], `${mode} table[${i}]`);
				}
			}
		});
	}

	it('uses native Plotly heatmap options and partial updates with UTC edges', async () => {
		const root = rootFor('plotly'), calls = [], listeners = new Map();
		const host = root.querySelector('#plot');
		host.on = (event, handler) => listeners.set(event, handler);
		host.removeListener = event => listeners.delete(event);
		const Plotly = {
			async newPlot(host, data, layout, config) { calls.push({ data, layout, config }); },
			restyle(host, update) { calls.push(update); },
			relayout(host, update) { calls.push(update); },
			purge() { calls.push('purge'); },
		};
		let demo;
		try {
			demo = await createPlotly(root, frames(), Plotly);
			const checkReadout = trackReadout(root), hint = root.querySelector('#hover').textContent;
			for (let i = 0; i < 20; i++) {
				listeners.get('plotly_hover')({ points: [{ pointNumber: [0, 0] }] });
				checkReadout(cellText(0, 60000, 1, 2, 3.5));
				listeners.get('plotly_hover')({ points: [{ pointNumber: [2, 2] }] });
				checkReadout(cellText(120000, 180000, 4, 8, 17.25));
				listeners.get('plotly_unhover')();
				checkReadout(hint);
			}
			const { data: [trace], layout } = calls[0];
			assert.equal(trace.type, 'heatmap');
			assert.equal(trace.zsmooth, false);
			assert.equal(trace.connectgaps, false);
			assert.equal(trace.hoverongaps, false);
			assert.equal(layout.xaxis.type, 'date');
			assert.equal(layout.yaxis.type, 'log');
			assert.deepEqual(layout.xaxis.range, [trace.x[0], trace.x.at(-1)]);
			listeners.get('plotly_hover')({ points: [{ pointNumber: [2, 2] }] });
			assert.equal(root.querySelector('#hover').textContent, cellText(120000, 180000, 4, 8, 17.25));
			change(root, '#color-scale', 'log');
			assert.deepEqual(Object.keys(calls.at(-1)), ['colorscale']);
			root.querySelector('#set-data').click();
			assert.equal(calls.at(-1).z[0], trace.z);
			change(root, '#height', '720', 'input');
			assert.equal(calls.at(-1).height, 720);
			checkReadout(hint);
			listeners.get('plotly_relayout')();
			listeners.get('plotly_hover')({ points: [{ pointNumber: [2, 2] }] });
			checkReadout(cellText(120000, 180000, 4, 8, 17.25));
			demo.destroy(); demo = null;
			assert.equal(listeners.size, 0);
			assert.equal(calls.at(-1), 'purge');
		}
		finally { demo?.destroy(); root.remove(); }
	});

	it('reuses Observable channels across updates and rebuilds on resize only for changed dimensions', () => {
		const input = frames(), snapshot = structuredClone(input);
		const root = rootFor('observable'), calls = [], listeners = new Map();
		const host = root.querySelector('#plot');
		let width = 800, brushEnd;
		Object.defineProperty(host, 'clientWidth', { get: () => width });
		const Plot = {
			raster: (data, options) => ({ data, options }),
			plot(options) {
				calls.push(options);
				const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
				svg.scale = axis => ({ invert: value => axis == 'x' ? value : 1000 / value });
				return svg;
			},
		};
		const selection = {
			append() { return this; },
			call(fn, ...args) { fn(this, ...args); return this; },
			style() { return this; },
			on(event, handler) { listeners.set(event, handler); return this; },
		};
		const d3 = {
			select: () => selection,
			brush() {
				const brush = () => {};
				brush.extent = () => brush;
				brush.on = (event, handler) => { brushEnd = handler; return brush; };
				brush.move = () => {};
				return brush;
			},
		};
		let demo;
		try {
			demo = createObservable(root, input, Plot, d3);
			const checkReadout = trackReadout(root), hint = root.querySelector('#hover').textContent;
			const hover = () => {
				listeners.get('pointermove.hover')({ offsetX: 100, offsetY: 200 });
				checkReadout(cellText(0, 60000, 4, 8, 29.75));
			};
			for (let i = 0; i < 20; i++) {
				hover();
				listeners.get('pointermove.hover')({ offsetX: 0, offsetY: 0 });
				checkReadout(hint);
				hover();
				listeners.get('pointerleave.hover')();
				checkReadout(hint);
			}
			const resize = () => window.dispatchEvent(new Event('resize'));
			const unchanged = () => {
				const plot = demo.plot, count = calls.length;
				resize(); resize();
				assert.equal(calls.length, count);
				assert.equal(demo.plot, plot);
				assert.equal(host.firstChild, plot);
				checkReadout(hint);
			};
			assert.equal(calls.length, 1);
			assert.deepEqual([calls[0].width, calls[0].height], [800, 560]);
			unchanged();

			width = 900; resize();
			assert.equal(calls.length, 2);
			assert.equal(calls.at(-1).width, 900);
			unchanged();
			change(root, '#height', '720', 'input');
			assert.equal(calls.length, 3);
			assert.equal(calls.at(-1).height, 720);
			assert.equal(host.style.height, '720px');
			change(root, '#height', '720', 'input');
			unchanged();
			assert.equal(calls.length, 3);

			change(root, '#color-scale', 'sqrt');
			assert.equal(calls.length, 4);
			root.querySelector('#set-data').click();
			assert.equal(calls.length, 5);
			brushEnd({ sourceEvent: {}, selection: [[100, 100], [300, 200]] });
			assert.equal(calls.length, 6);
			assert.deepEqual(calls.at(-1).x.domain, [100, 300]);
			assert.deepEqual(calls.at(-1).y.domain, [5, 10]);
			unchanged();
			listeners.get('dblclick.reset')();
			assert.equal(calls.length, 7);
			assert.deepEqual(calls.at(-1).x.domain, [0, 180000]);
			assert.deepEqual(calls.at(-1).y.domain, [1, 8]);
			unchanged();

			width = 100; resize();
			assert.equal(calls.length, 8);
			assert.equal(calls.at(-1).width, 140);
			width = 120; unchanged();
			width = 0; resize();
			assert.equal(calls.length, 9);
			assert.equal(calls.at(-1).width, 1000);
			unchanged();
			const original = calls[0].marks[0];
			for (const { marks: [mark] } of calls) {
				assert.equal(mark.data, input[1].data.values[0], 'mark data retains the original counts');
				for (const channel of ['x', 'y', 'fill'])
					assert.equal(mark.options[channel], original.options[channel], `${channel} channel is reused on every rebuild`);
			}
			assert.deepEqual(input, snapshot, 'preparation and redraws leave source data unchanged');
			hover();
			demo.destroy(); demo = null;
			width = 800; resize();
			assert.equal(calls.length, 9);
			assert.equal(host.childElementCount, 0);
		}
		finally { demo?.destroy(); root.remove(); }
	});

	it('retains the D3FC hover text node through hover, redraw, resize, and reset', () => {
		const root = rootFor('d3fc'), listeners = new Map();
		const node = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
		const selection = {
			append() { return this; },
			style() { return this; },
			attr() { return this; },
			call(fn, ...args) { fn(this, ...args); return this; },
			on(event, handler) { listeners.set(event, handler); return this; },
			node: () => node,
		};
		const scale = log => {
			const fn = value => value;
			fn.domain = fn.range = () => fn;
			fn.invert = value => log ? (value < 200 ? 1.5 : 6) : value * 1000;
			return fn;
		};
		const axis = () => {
			const fn = () => {};
			fn.ticks = fn.tickSizeOuter = () => fn;
			return fn;
		};
		const d3 = {
			select: () => selection,
			scaleUtc: () => scale(false), scaleLog: () => scale(true),
			axisBottom: axis, axisLeft: axis,
			brush() {
				const fn = () => {};
				fn.on = fn.extent = () => fn;
				fn.move = () => {};
				return fn;
			},
		};
		const fc = { seriesCanvasHeatmap() {
			const series = () => {};
			for (const name of ['context', 'xScale', 'yScale', 'xValue', 'yValue', 'colorValue', 'xBandwidth', 'yBandwidth', 'colorInterpolate'])
				series[name] = () => series;
			return series;
		} };
		const getContext = HTMLCanvasElement.prototype.getContext;
		HTMLCanvasElement.prototype.getContext = () => ({
			setTransform() {}, clearRect() {}, save() {}, translate() {}, beginPath() {}, rect() {}, clip() {}, restore() {},
		});
		let demo;
		try {
			demo = createD3FC(root, frames(), d3, fc);
			const checkReadout = trackReadout(root), hint = root.querySelector('#hover').textContent;
			const hover = () => {
				listeners.get('pointermove.hover')({ offsetX: 115, offsetY: 130 });
				checkReadout(cellText(0, 60000, 1, 2, 3.5));
			};
			for (let i = 0; i < 20; i++) {
				hover();
				listeners.get('pointermove.hover')({ offsetX: 115, offsetY: 330 });
				checkReadout(cellText(0, 60000, 4, 8, 29.75));
				listeners.get('pointermove.hover')({ offsetX: 185, offsetY: 130 });
				checkReadout(hint);
				hover();
				listeners.get('pointerleave.hover')();
				checkReadout(hint);
			}
			for (const update of [
				() => change(root, '#height', '720', 'input'),
				() => change(root, '#color-scale', 'sqrt'),
				() => root.querySelector('#set-data').click(),
				() => window.dispatchEvent(new Event('resize')),
				() => listeners.get('dblclick.reset')(),
			]) {
				hover();
				update();
				checkReadout(hint);
			}
			hover();
		}
		finally { HTMLCanvasElement.prototype.getContext = getContext; demo?.destroy(); root.remove(); }
	});

	it('loads the Plotly and SwiftPlot versions shown in the demo headings', () => {
		const plotly = comparisonPage('plotly');
		const [, plotlyVersion] = plotly.querySelector('h1').textContent.match(/Plotly\.js (\d+\.\d+\.\d+)$/);
		assert.equal(plotly.querySelector('script[src]').getAttribute('src'), `https://cdn.jsdelivr.net/npm/plotly.js-dist-min@${plotlyVersion}/plotly.min.js`);

		const swiftplot = comparisonPage('swiftplot');
		const [, swiftplotVersion] = swiftplot.querySelector('h1').textContent.match(/SwiftPlot (\d+\.\d+\.\d+)$/);
		assert.ok(swiftplot.querySelector('script[type="module"]').textContent.includes(`import('https://esm.sh/swiftplot@${swiftplotVersion}?`));
	});

	it('loads matching upstream Bokeh core, WebGL, and plotting API bundles', () => {
		const page = comparisonPage('bokeh');
		const [, version] = page.querySelector('h1').textContent.match(/BokehJS (\d+\.\d+\.\d+)$/);
		assert.deepEqual(Array.from(page.querySelectorAll('script[src]'), el => el.getAttribute('src')),
			['bokeh', 'bokeh-gl', 'bokeh-api'].map(name => `https://cdn.bokeh.org/bokeh/release/${name}-${version}.min.js`));
	});

	it('uses native Bokeh quads, original count hover, and source updates', async () => {
		class Model {
			constructor(options = {}) { Object.assign(this, options); this.emits = 0; this.change = { emit: () => this.emits++ }; }
			setv(options) { Object.assign(this, options); }
		}
		let glyph, hover, removed = false;
		const renderer = { hover_glyph: {} };
		const Bokeh = {
			ColumnDataSource: Model, LinearColorMapper: Model, BoxZoomTool: Model, PanTool: Model,
			WheelZoomTool: Model, ResetTool: Model, Range1d: Model, HoverTool: Model,
			Plotting: {
				figure(options) {
					return Object.assign(new Model(options), { xaxis: [], yaxis: [], xgrid: [], ygrid: [],
						quad(options) { glyph = options; return renderer; }, add_tools(tool) { hover = tool; },
					});
				},
				async show() {
					assert.equal(renderer.hover_glyph, null, 'disable hover painting before Bokeh creates its views and signal connections');
					assert.deepEqual(hover.renderers, [renderer], 'keep native hit testing on the quad renderer');
					assert.equal(hover.tooltips, null);
					return { remove() { removed = true; } };
				},
			},
		};
		const root = rootFor('bokeh');
		let demo;
		try {
			demo = await createBokeh(root, frames(), Bokeh);
			const checkReadout = trackReadout(root), hint = root.querySelector('#hover').textContent;
			for (let i = 0; i < 20; i++) {
				hover.callback(null, { index: { indices: [2] } });
				checkReadout(cellText(120000, 180000, 4, 8, 17.25));
				hover.callback(null, { index: { indices: [0] } });
				checkReadout(cellText(0, 60000, 1, 2, 3.5));
				hover.callback(null, { index: { indices: [] } });
				checkReadout(hint);
			}
			assert.equal(demo.plot.output_backend, 'webgl');
			assert.equal(demo.plot.y_axis_type, 'log');
			assert.equal(glyph.line_color, null);
			assert.deepEqual(glyph.fill_color.transform.palette, palette);
						assert.equal(glyph.fill_color.transform.low, -.5);
						assert.equal(glyph.fill_color.transform.high, 23.5);
			assert.deepEqual(Array.from(demo.source.data.left), [0, 0, 120000]);
			hover.callback(null, { index: { indices: [2] } });
			assert.equal(root.querySelector('#hover').textContent, cellText(120000, 180000, 4, 8, 17.25));
			const counts = demo.source.data.count;
			change(root, '#color-scale', 'sqrt');
			assert.equal(demo.source.data.count, counts);
			close(demo.source.data.color[2], 23 * colorPosition(17.25, 3.5, 29.75, 'sqrt'));
			root.querySelector('#set-data').click();
			assert.equal(demo.source.emits, 1);
			change(root, '#height', '720', 'input');
			assert.equal(demo.plot.height, 720);
			checkReadout(hint);
			hover.callback(null, { index: { indices: [2] } });
			checkReadout(cellText(120000, 180000, 4, 8, 17.25));
			root.querySelector('#plot').dispatchEvent(new Event('dblclick'));
			checkReadout(hint);
			demo.destroy(); demo = null;
			assert.equal(removed, true);
		}
		finally { demo?.destroy(); root.remove(); }
	});
});
