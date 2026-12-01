import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../../scripts/instrument.mjs';
import uPlot from '../../src/uPlot.js';
import { rangeY } from '../../src/rangeY.js';
import { timeAxisVals, timeAxisStamps, _timeAxisStampsMs, binIncrs, log10ExpIncrs, logAxisSplits, yAxisOpts } from '../../src/opts.js';
import { generateHeatmapCells } from '../../demos/lib/heatmapCellsData.js';
import { createDemo } from '../../demos/heatmap-cells.js';
import { adaptHeatmapFrame } from '../../demos/lib/heatmapFrameAdapters.js';
import { snapshot1, snapshot2 } from '../../demos/data/heatmap-snapshots.js';
import { paintedEdge } from '../helpers/heatmap-edges.mjs';
import { cellsFrame } from '../helpers/heatmap-frames.mjs';

function createDemoRoot() {
	const html = readFileSync(new URL('../../demos/heatmap-cells.html', import.meta.url), 'utf8');
	const page = new DOMParser().parseFromString(html, 'text/html');
	const root = document.importNode(page.querySelector('#demo'), true);
	document.body.appendChild(root);
	return root;
}

function rectangles(u) {
	return u.ctx.log.slice(u.ctx.log.findLastIndex(entry => entry[0] == 'clearRect'))
		.filter(entry => entry[0] == 'fill').flatMap(entry => entry.slice(1))
		.flatMap(([path]) => path?.log?.filter(entry => entry[0] == 'rect').flatMap(entry => entry.slice(1)) ?? []);
}

function near(actual, expected) {
	return Math.abs(actual - expected) <= 1e-12 * Math.max(1, Math.abs(expected));
}

function assertNear(actual, expected) {
	assert.ok(near(actual, expected), `expected ${actual} to be within floating-point tolerance of ${expected}`);
}

function assertHoverBox(u, [left, top, width, height]) {
	const canvas = u.root.querySelector('canvas');
	const sx = canvas.width / u.width, sy = canvas.height / u.height;
	const box = u.cursor.points.bbox(u, 1);
	assertNear(box.left, left / sx - parseFloat(u.over.style.left));
	assertNear(box.top, top / sy - parseFloat(u.over.style.top));
	assertNear(box.width, width / sx);
	assertNear(box.height, height / sy);
}

// Normalize vertical coverage only; keep column widths, gaps, and overlaps observable.
function coverage(rectangles) {
	const result = [];
	for (const [x, y, w, h] of rectangles.slice().sort((a, b) => a[0] - b[0] || a[2] - b[2] || a[1] - b[1])) {
		assert.ok(w > 0 && h > 0, 'drawn rectangles have positive area');
		const previous = result.at(-1);
		if (previous && previous[0] == x && previous[2] == w && near(previous[1] + previous[3], y))
			previous[3] += h;
		else
			result.push([x, y, w, h]);
	}
	return result;
}

function assertCoverage(actual, expected) {
	const drawn = coverage(actual), boxes = coverage(expected);
	assert.equal(drawn.length, boxes.length);
	boxes.forEach((box, i) => box.forEach((value, j) => assertNear(drawn[i][j], value)));
}

function checkColumnColors(u, paths, indices, size) {
	const expected = Array.from({ length: size }, () => []);
	indices.forEach((color, i) => expected[color].push(paintedEdge(u, 'x', i * 60000)));
	assert.equal(paths.length, size);
	paths.forEach((path, color) => {
		const xs = path.log.filter(e => e[0] == 'rect').flatMap(e => e.slice(1)).map(rect => rect[0]);
		assert.deepEqual(xs, expected[color], `${size} colors, palette index ${color}`);
	});
}

const colorModes = ['linear', 'sqrt', 'cbrt', 'log'];

// Count snapped transitions directly; do not use the production lookup table.
function approximateLogIndex(count, size, min, max) {
	if (min == max) return 0;
	const n = size - 1, logRange = Math.log(max / min), step = logRange / n;
	const base = 4 * n * n, range = Math.expm1(logRange);
	const minGap = Math.exp(step / 2) * Math.expm1(step) / range;
	const intervals = base * Math.max(1, Math.ceil(1 / minGap / base)) * 4;
	assert.ok(intervals <= 2 ** 24);
	const j = Math.floor((count - min) * (intervals / (max - min)));
	let color = 0;
	for (let i = 0; i < n; i++)
		if (Math.ceil(Math.expm1(step * (i + .5)) / range * intervals) <= j) color++;
	const exact = Math.round(n * Math.log(count / min) / logRange);
	assert.ok(Math.abs(color - exact) <= 1, `${size} colors, count ${count}: approximate ${color}, exact ${exact}`);
	return color;
}

const nativeTimeValues = timeAxisVals(
	ms => uPlot.tzDate(ms, 'Etc/UTC'),
	timeAxisStamps(_timeAxisStampsMs, uPlot.fmtDate),
);

function assertNativeTimeLabels(u) {
	const axis = u.axes[0];
	const [incr, space] = axis._found;
	assert.ok(axis._splits.length > 1);
	assert.deepEqual(axis._values, nativeTimeValues(u, axis._splits, 0, space, incr));
}

const atEdges = edges => v => edges.some(edge => near(v, edge));

function assertLogMask(u, onGrid, factor = 1, minTick = 0) {
	const axis = u.axes[1], { min, max, log } = u.scales.y;
	assert.equal(axis.logExp, true);
	const exponent = log === 2 ? Math.log2 : Math.log10;
	const span = exponent(max) - exponent(min), height = u.bbox.height / u.pxRatio;
	const [incr, space] = axis._found;
	assert.equal(incr, (log === 2 ? binIncrs : log10ExpIncrs).find(step => height * step / span >= yAxisOpts.space), 'proposed exponent increment');
	const splits = logAxisSplits(u, 1, min, max, incr, space);
	assert.deepEqual(axis._splits, splits, 'native log split positions and density');
	const wholePower = v => Math.abs(v / log ** Math.round(exponent(v)) - 1) < 1e-12;
	const tickRatio = log ** incr;
	const keepWhole = tickRatio > factor || near(tickRatio, factor);
	const mask = splits.map(v => v >= minTick && ((keepWhole && wholePower(v)) || onGrid?.(v)) ? v : null);
	assert.deepEqual(axis._values.map((v, i) => v == null || v === '' ? null : splits[i]), mask, 'visible labels');
	for (const key of ['ticks', 'grid'])
		assert.deepEqual(axis[key].filter(u, axis._splits, 1, space, incr), mask, `${key} mask`);
}

function numericYTicks(u, edges, labels) {
	const { _splits, _values } = u.axes[1], ticks = [];
	const y = u.scales.y;
	if (y.distr === 1) {
		if (labels[0] === '-Inf' && near(y.min, edges[0])) assert.equal(_values[0], '-Inf');
		if (labels.at(-1) === '+Inf' && near(y.max, edges.at(-1))) assert.equal(_values.at(-1), '+Inf');
	}
	for (const [i, split] of _splits.entries()) {
		const label = _values[i];
		if (label == null || label === '') continue;
		if (labels[0] === '-Inf' && near(split, edges[0])) assert.equal(label, '-Inf');
		else if (labels.at(-1) === '+Inf' && near(split, edges.at(-1))) assert.equal(label, '+Inf');
		else {
			const value = Number(String(label).replaceAll(',', ''));
			// Tick formatting may round a split to five significant digits.
			assert.ok(Math.abs(value - split) <= Math.abs(split) * 5e-5, `Y tick ${split} is labeled ${label}`);
		}
		assert.ok(split >= u.scales.y.min && split <= u.scales.y.max, `Y tick ${split} is outside the visible range`);
		ticks.push(split);
	}
	if (u.scales.y.distr === 3) assertLogMask(u, atEdges(edges), edges[2] / edges[1]);
	else assert.ok(ticks.length > 0, 'numeric Y axis has visible labels');
	return ticks;
}

describe('heatmap cells demo', () => {
	const firstTime = 1780392720000;
	const times = Array.from({ length: 31 }, (_, i) => firstTime + i * 60000);
	const firstPositive = 0.9576032806985735;


	async function settleLayout() {
		await Promise.resolve();
		await Promise.resolve();
	}

	function dragPastBottom(u, x0, x1, startY) {
		const bottom = u.valToPos(u.scales.y.min, 'y') + 15;
		for (const [type, x, y] of [['mousedown', x0, u.valToPos(startY, 'y')], ['mousemove', x1, bottom], ['mouseup', x1, bottom]]) {
			const e = new MouseEvent(type, {bubbles: true, button: 0, clientX: u.rect.left + u.valToPos(x, 'x'), clientY: u.rect.top + y});
			if (type === 'mousemove') Object.defineProperty(e, 'movementY', {value: 1});
			(type === 'mousedown' ? u.over : document).dispatchEvent(e);
		}
	}

	function selectDataset(root, value) {
		const select = root.querySelector('#dataset');
		assert.ok(select, 'demo has a dataset selector');
		select.value = value;
		assert.equal(select.value, value);
		select.dispatchEvent(new Event('change'));
	}

	async function selectYScale(root, value) {
		const select = root.querySelector('#y-scale');
		assert.equal(select.disabled, false);
		assert.equal(select.querySelector(`option[value="${value}"]`).disabled, false);
		select.value = value;
		select.dispatchEvent(new Event('change'));
		await settleLayout();
	}

	function hoverText(root, u, x, y) {
		u.setCursor({left: u.valToPos(x, 'x'), top: u.valToPos(y, 'y')});
		return root.querySelector('#hover').textContent;
	}

	function hoverBottom(root, u, x) {
		const sy = u.root.querySelector('canvas').height / u.height;
		u.setCursor({left: u.valToPos(x, 'x'), top: (u.bbox.top + u.bbox.height) / sy - parseFloat(u.over.style.top) - 1});
		return root.querySelector('#hover').textContent;
	}

	function assertOrdinalUnavailable(root) {
		const scale = root.querySelector('#y-scale'), ordinal = scale.querySelector('option[value="ordinal"]');
		assert.notEqual(scale.value, 'ordinal');
		assert.ok(scale.disabled || !ordinal || ordinal.disabled || ordinal.hidden, 'ordinal is unavailable for nonclassic data');
	}

	function fixtureFrames(name) {
		return JSON.parse(readFileSync(new URL(`../../demos/data/heatmap-${name}.json`, import.meta.url), 'utf8'));
	}

	const fixtureFrame = name => fixtureFrames(name)[0];
	const xyDatasets = ['xyDense', 'xySparse', 'xyBounds'];

	function oneColumn(lo, hi, unit) {
		return cellsFrame([lo.map(() => 60000), lo, hi, lo.map(() => 3)], {unit});
	}

	function demoFrames() {
		return [...generateHeatmapCells({ columns: 2 }), fixtureFrame('classic')];
	}

	it('switches synchronously from synthetic to both original snapshots and back', async () => {
		const root = createDemoRoot();
		const frames = demoFrames();
		const select = root.querySelector('#dataset');

		const scale = root.querySelector('#y-scale');
		const logOptions = scale.querySelectorAll('option[value^="log"]');
		let demo;
		try {
			demo = createDemo(root, frames);
			await Promise.resolve();
			assert.ok(select, 'demo has a dataset selector');
			assert.deepEqual(Array.from(select.options, o => o.value), ['synthetic', 'snapshot1', 'snapshot2', 'classic', 'caddy', 'classicLog', 'classicMemory', 'otelClassic', 'otelNhcb', 'parity', 'parityZero', 'categorical', 'timeseries', ...xyDatasets]);
			assert.deepEqual(Array.from(select.options).filter(o => o.disabled).map(o => o.value), ['caddy', 'classicLog', 'classicMemory', 'otelClassic', 'otelNhcb', 'parity', 'parityZero', 'timeseries', ...xyDatasets]);
			assert.equal(select.value, 'synthetic');
			assert.equal(select.disabled, false);
			assert.equal(scale.value, 'log');
			assertOrdinalUnavailable(root);
			const original = demo.plot.data[1];

			let positiveRows;
			for (const [source, fixture, size] of [['snapshot1', snapshot1, 204], ['snapshot2', snapshot2, 377]]) {
				selectDataset(root, source);
				const u = demo.plot;
				const [xs, lo, hi, counts] = fixture.data.values;
				assert.equal(xs.length, size);
				assert.deepEqual(u.data[1], [xs, lo, counts]);
				const rows = xs.map((x, i) => [x, lo[i], hi[i], counts[i]]);
				assert.deepEqual([...new Set(xs)], times);
				const zero = rows.filter(([, low, high]) => low == -1e-128 && high == 1e-128);
				assert.deepEqual(zero.map(row => row[0]), times);
				assert.equal(zero[0][3], 0.9055555555555553);
				assert.equal(zero.at(-1)[3], 0.9166615741023662);
				const positive = rows.filter(([, low]) => low > 0);
				assert.deepEqual(positive[0], [firstTime, firstPositive, 1, 0.5833333333333333]);
				if (source == 'snapshot1') {
					assert.equal(positive.length + zero.length, size);
					positiveRows = positive;
				}
				else {
					assert.deepEqual(positive, positiveRows);
					const reflected = rows.filter(([, , high]) => high < 0).map(([x, low, high, count]) => [x, -high, -low, count]);
					assert.deepEqual(reflected.sort((a, b) => a[0] - b[0] || a[1] - b[1]), positiveRows);
				}
				await settleLayout(); // Only layout is asynchronous; the data above changed synchronously.
				assert.deepEqual([u.scales.x.min, u.scales.x.max], [firstTime - 60000, times.at(-1)]);
				assert.equal(scale.value, source === 'snapshot1' ? 'log' : 'asinh');
				assertOrdinalUnavailable(root);
				if (source === 'snapshot2') assert.equal(u.scales.y._asinh, Math.min(...positive.map(row => row[1])), 'the straddling bucket does not set the threshold');
				for (const option of logOptions) assert.equal(option.disabled, source === 'snapshot2');

				assert.equal(root.querySelectorAll('#plot canvas').length, 1);
			}
			selectDataset(root, 'synthetic');
			assert.deepEqual(demo.plot.data[1], original);

			for (const option of logOptions) assert.equal(option.disabled, false);
			await Promise.resolve();
			demo.destroy();
			demo = null;
			assert.equal(select.disabled, true);
			selectDataset(root, 'snapshot1');
			assert.equal(root.querySelectorAll('#plot canvas').length, 0);
		}
		finally { demo?.destroy(); root.remove(); }
	});

	it('keeps classic bucket edges and centered categories aligned through zoom, reset, and dataset changes', async () => {
		const root = createDemoRoot();
		const scale = root.querySelector('#y-scale');
		let demo;
		try {
			scale.value = 'log10';
			root.querySelector('#color-scale').value = 'sqrt';
			demo = createDemo(root, demoFrames(), { classicLog: fixtureFrame('classic-log') });
			await settleLayout();
			const original = demo.plot.data[1];
			const range = key => [demo.plot.scales[key].min, demo.plot.scales[key].max];
			function fullRange(key, expected) {
				const scale = demo.plot.scales[key];
				assert.deepEqual(scale.scan(demo.plot, key).slice(0, 2), expected);
				assert.deepEqual(scale.range(demo.plot, 5, 7, key), [5, 7], 'range passes through scanned bounds');
				assert.deepEqual(range(key), expected);
			}
			function ticks(idx, splits, labels) {
				assert.deepEqual(demo.plot.axes[idx]._splits, splits);
				assert.deepEqual(demo.plot.axes[idx]._values, labels);
			}
			async function switchToOrdinal(source, xStep) {
				selectDataset(root, source);
				const u = demo.plot;
				u.setPxRatio(1.5);
				await settleLayout();
				const centered = source === 'categorical';
				const [xs, ys] = u.data[1];
				// Classic is upper-bound (le); Classic Log is lower-bound (ge).
				const bottomOffset = centered ? .5 : source === 'classic' ? 1 : 0;
				// Classic has thousands of equal-width time buckets; categorical has three.
				const snapX = u.valToPos(xs[0], 'x', true) - u.valToPos(xs[0] - xStep, 'x', true) >= 1;
				const boxes = xs.map((x, i) => {
					const right = x + (centered ? 0.5 : 0);
					const bottom = ys[i] - bottomOffset;
					const left = paintedEdge(u, 'x', right - xStep, snapX), top = paintedEdge(u, 'y', bottom + 1);
					return [left, top, paintedEdge(u, 'x', right, snapX) - left, paintedEdge(u, 'y', bottom) - top];
				});
				assertCoverage(rectangles(u), boxes);
				assert.equal(scale.disabled, centered);
				assert.equal(scale.value, centered ? 'linear' : 'ordinal');
				if (centered) assertOrdinalUnavailable(root);
				assert.equal(root.querySelector('#color-scale-label').textContent, 'Count · √ scale');
				for (const id of ['dataset', 'set-data', 'color-scale', 'color-count', 'cell-gap', 'height'])
					assert.equal(root.querySelector(`#${id}`).disabled, false, id);
			}
			async function zoom(x0, x1, y0, y1) {
				demo.plot.setScale('x', { min: x0, max: x1 });
				demo.plot.setScale('y', { min: y0, max: y1 });
				await settleLayout();
				assert.deepEqual(range('x'), [x0, x1]);
				assert.deepEqual(range('y'), [y0, y1]);
			}
			async function reset() {
				demo.plot.over.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, button: 0 }));
				await settleLayout();
			}

			await switchToOrdinal('classic', 300000);
			function checkClassic() {
				assert.equal(demo.plot.scales.x.time, true);
				fullRange('x', [1789840200000, 1790727900000]);
				fullRange('y', [0, 5]);
				assertNativeTimeLabels(demo.plot);
				ticks(1, [0, 1, 2, 3, 4, 5], ['-Inf', '1.0', '2.0', '4.0', '8.0', '+Inf']);
			}
			checkClassic();
			assert.equal(demo.plot.data[1][2].length, 3494);
			await zoom(1789840500000, 1789844100000, 1, 3);
			assertNativeTimeLabels(demo.plot);
			ticks(1, [1, 2, 3], ['1.0', '2.0', '4.0']);
			await zoom(1789840500000, 1789844100000, 1.25, 3.75);
			ticks(1, [2, 3], ['2.0', '4.0']);
			await zoom(1789840500000, 1789844100000, -3, -1.5);
			ticks(1, [], []);
			await reset();
			checkClassic();

			scale.value = 'asinh';
			scale.dispatchEvent(new Event('change'));
			await settleLayout();
			await switchToOrdinal('classicLog', 60000);
			scale.value = 'log';
			scale.dispatchEvent(new Event('change'));
			await settleLayout();
			await switchToOrdinal('categorical', 1);
			assert.doesNotMatch(root.querySelector('#status').textContent, /0\.25/);
			function checkCategorical() {
				assert.equal(demo.plot.scales.x.time, false);
				fullRange('x', [-.5, 2.5]);
				fullRange('y', [-.5, 2.5]);
				ticks(0, [0, 1, 2], ['GET', 'POST', 'DELETE']);
				ticks(1, [0, 1, 2], ['2xx', '4xx', '5xx']);
				assert.equal(root.querySelector('#status').textContent, '7 cells · 3 columns · 3 ordinal rows');
			}
			checkCategorical();
			const u = demo.plot, raw = u.data;
			assert.deepEqual(raw[1], [[0, 0, 0, 1, 1, 2, 2], [0, 1, 2, 0, 1, 0, 2], [25, 4, 1, 18, 3, 6, 2]]);
			let updates = 0;
			(u.hooks.setData ??= []).push(() => updates++);
			root.querySelector('#set-data').click();
			await settleLayout();
			assert.equal(updates, 1);
			assert.equal(demo.plot, u);
			assert.equal(u.data, raw);
			checkCategorical();
			await zoom(.5, 2.5, .5, 1.5);
			ticks(0, [1, 2], ['POST', 'DELETE']);
			ticks(1, [1], ['4xx']);
			u.setCursor({ left: u.valToPos(1, 'x'), top: u.valToPos(1, 'y') });
			const hover = root.querySelector('#hover').textContent;
			assert.match(hover, /\bPOST\b/);
			assert.match(hover, /\b4xx\b/);
			assert.match(hover, /\bCount: 3\b/);
			await reset();
			checkCategorical();

			selectDataset(root, 'synthetic');
			await settleLayout();
			assert.deepEqual(demo.plot.data[1], original);
			assertNativeTimeLabels(demo.plot);
			assert.equal(scale.disabled, false);
			assert.equal(scale.value, 'log10');
			assertOrdinalUnavailable(root);
			await switchToOrdinal('classic', 300000);
			checkClassic();
		}
		finally { demo?.destroy(); root.remove(); }
	});

	it('colors centered series rows by their wide-frame samples and restores count labels on dataset change', async () => {
		const frame = fixtureFrame('timeseries');
		const first = Date.parse('2026-11-27T13:28:56.425Z'), step = 1200000;
				const times = Array.from({ length: 18 }, (_, i) => first + i * step);
		const series = frame.data.values.slice(1);
		const samples = times.flatMap((_, i) => series.map(values => values[i]));
		const root = createDemoRoot();
		const legend = root.querySelector('#color-scale-label'), hover = root.querySelector('#hover');
		let demo;
		try {
			demo = createDemo(root, [...demoFrames(), frame]);
			assert.equal(root.querySelector('#dataset option[value="timeseries"]').disabled, false);
			selectDataset(root, 'timeseries');
			await settleLayout();
			const u = demo.plot;
			assertOrdinalUnavailable(root);
			assert.equal(root.querySelector('#y-scale').disabled, true);
			assert.equal(root.querySelector('#y-scale').value, 'linear');
			assert.deepEqual(u.data[1], [times.flatMap(t => [t, t, t]), times.flatMap(() => [0, 1, 2]), samples]);
			assert.equal(u.scales.x.time, true);
			assert.deepEqual([u.scales.x.min, u.scales.x.max], [times[0] - step, times.at(-1)]);
			assertNativeTimeLabels(u);
			assert.deepEqual([u.scales.y.min, u.scales.y.max], [-.5, 2.5]);
			assert.deepEqual(u.axes[1]._splits, [0, 1, 2]);
			assert.deepEqual(u.axes[1]._values, ['A-series', 'A-series1', 'A-series2']);
			assert.equal(legend.textContent, 'Value · linear scale');
			assert.equal(Number(root.querySelector('#color-min').textContent), Number(Math.min(...samples).toPrecision(5)));
			assert.equal(Number(root.querySelector('#color-max').textContent), Number(Math.max(...samples).toPrecision(5)));

			u.setCursor({ left: u.valToPos(times[1] - step / 2, 'x'), top: u.valToPos(1, 'y') });
			assert.equal(u.cursor.idxs[1], 4);
			const interval = nativeTimeValues(u, times.slice(0, 2), 0, 0, step).join('–').replace(/\n/g, ' ');
			assert.equal(hover.textContent, `${interval} UTC · Y: A-series1 · Value: ${Number(series[1][1].toPrecision(5))}`);

			selectDataset(root, 'categorical');
			await settleLayout();
			const categorical = demo.plot;
			categorical.setCursor({ left: categorical.valToPos(1, 'x'), top: categorical.valToPos(1, 'y') });
			assert.equal(hover.textContent, 'POST · Y: 4xx · Count: 3');
			assert.equal(legend.textContent, 'Count · linear scale');
		}
		finally { demo?.destroy(); root.remove(); }
	});

	it('preserves positive counts and numeric cell bounds across the three XY datasets', async () => {
		const numericXY = fixtureFrames('numeric-xy');
		const [x0, x1, ys, , counts] = numericXY[2].data.values.map(col => col.slice());
		const root = createDemoRoot();
		const scale = root.querySelector('#y-scale');
		scale.value = 'log10';
		const demo = createDemo(root, demoFrames(), { numericXY });
		function hover(x, y) {
			const u = demo.plot;
			u.setCursor({ left: u.valToPos(x, 'x'), top: u.valToPos(y, 'y') });
			return root.querySelector('#hover').textContent;
		}
		try {
			for (const source of xyDatasets) {
				assert.equal(root.querySelector(`#dataset option[value="${source}"]`).disabled, false);
				selectDataset(root, source);
				await settleLayout();
				const u = demo.plot, { x, y } = u.scales;
				const dense = source === 'xyDense', inferred = source === 'xySparse';
				assert.deepEqual(u.data[1], [inferred ? x1 : x0, ys, counts], source);
				assert.equal(u.data[1][2].filter(n => n > 0).length, 12);
				assert.deepEqual([x.min, x.max], dense ? [0, 800] : [inferred ? 100 : 120, 620]);
				assert.deepEqual([y.min, y.max], dense ? [0, 800] : [120, 620]);
				assert.deepEqual([x.time, y.time, x.distr, y.distr], [false, false, 1, 1]);
				for (const [i, axis] of u.axes.entries())
					assert.deepEqual(axis.values(u, [280, 300], i, 0, 20), ['280', '300']);
				assertOrdinalUnavailable(root);
				assert.equal(scale.value, 'linear');
				assert.equal(scale.disabled, false);
				for (const option of scale.querySelectorAll('option[value^="log"]')) assert.equal(option.disabled, dense);
				assert.doesNotMatch(root.querySelector('#status').textContent, /ordinal/i);

				const peak = `${inferred ? 260 : 280}–${dense ? 320 : 300} · Y: 440–${dense ? 480 : 460} · Count: 81319`;
				assert.equal(hover(290, 450), peak);
				assert.doesNotMatch(hover(290, 390), /Count:/);

				u.setScale('x', { min: 240, max: 360 });
				u.setScale('y', { min: 380, max: 500 });
				await settleLayout();
				assert.deepEqual([x.min, x.max, y.min, y.max], [240, 360, 380, 500]);
				if (inferred) assert.equal(hover(270, 450), peak);
				else assert.doesNotMatch(hover(270, 450), /Count:/);

				for (const mode of dense ? ['asinh', 'linear'] : ['asinh', 'log', 'log10', 'linear']) {
					await selectYScale(root, mode);
					const {y} = demo.plot.scales;
					assert.equal(y.distr, mode === 'linear' ? 1 : mode === 'asinh' ? 4 : 3);
					if (mode.startsWith('log')) assert.equal(y.log, mode === 'log' ? 2 : 10);
					assert.deepEqual([y.min, y.max], dense ? [0, 800] : [120, 620]);
					assert.equal(hover(290, 450), peak, `${source} on ${mode}`);
				}
			}

			selectDataset(root, 'synthetic');
			await settleLayout();
			assert.equal(scale.disabled, false);
			assert.equal(scale.value, 'log10');
			assertNativeTimeLabels(demo.plot);
			assert.deepEqual(demo.plot.axes[1].values(demo.plot, [.001, 1]), ['1 ms', '1 s']);
		}
		finally { demo.destroy(); root.remove(); }
	});

	for (const [id, name, columns, lower, hits] of [
		['classicLog', 'classic-log', 399, [0, 1, 4, 16, 64, 256, 1024, 4096, 16384, 65536].map(n => n.toFixed(6)), [[0, 0, 177], [318, 9, 26]]],
		['classicMemory', 'classic-memory', 61, ['1995262314.968889', '2511886431.509593', '3162277660.168395', '3981071705.534992'], [[21, 0, 1], [9, 2, 12], [10, 2, 12], [60, 3, 19]]],
	]) {
		it(`renders ${name} ge bounds as ordinal edges on a uniform one-minute grid`, async () => {
			const frame = fixtureFrame(name), edges = [...lower, '+Inf'];
			const times = frame.data.values[0], step = frame.schema.fields[0].config.interval;
			assert.equal(step, 60000);
			assert.equal(times.length, columns);
			assert.ok(times.slice(1).every((v, i) => v - times[i] === step));

			const root = createDemoRoot(), demo = createDemo(root, demoFrames(), { [id]: frame });
			try {
				selectDataset(root, id);
				await settleLayout();
				const u = demo.plot;
				assert.deepEqual([u.scales.x.min, u.scales.x.max], [times[0] - step, times.at(-1)]);
				assert.deepEqual(u.axes[1]._splits, edges.map((_, i) => i));
				assert.deepEqual(u.axes[1]._values, edges);
				assert.ok(root.querySelector('#status').textContent.endsWith(`${columns} columns · ${lower.length} ordinal rows`));
				for (const [col, row, count] of hits) {
					u.setCursor({ left: u.valToPos(times[col] - step / 2, 'x'), top: u.valToPos(row + .5, 'y') });
					assert.ok(root.querySelector('#hover').textContent.endsWith(`Y: [${edges[row]}, ${edges[row + 1]}) · Count: ${count}`));
				}
			}
			finally { demo.destroy(); root.remove(); }
		});
	}

	function rows(kind, labels) {
		return {
			schema: {meta: {type: 'heatmap-rows'}, fields: [
				{name: 'Time', type: 'time', config: {interval: 60000}},
				...labels.map(v => ({name: 'Value', type: 'number', labels: {[kind]: v}})),
			]},
			data: {values: [[60000], ...labels.map((_, i) => [11 + i])]},
		};
	}

	it('re-reads Grafana rows only when switching bucket representations', async () => {
		const source = rows('ge', ['1', '4', '16']);
		const root = createDemoRoot(), demo = createDemo(root, [source]);
		try {
			assert.deepEqual(demo.plot.data[1], [[60000, 60000, 60000], [0, 1, 2], [11, 12, 13]]);
			let edgeReads = 0, middle = '4';
			source.schema.fields[2].labels = {get ge() { edgeReads++; return middle; }};
			source.data.values[2][0] = 0;
			await selectYScale(root, 'linear');
			assert.equal(edgeReads, 1, 'numeric adaptation needs no separate grid inference');
			const numeric = demo.plot.data;
			assert.deepEqual(numeric[1], [[60000, 60000], [1, 16], [11, 13]]);

			source.data.values[2][0] = 42;
			await selectYScale(root, 'log');
			assert.equal(demo.plot.data, numeric);
			root.querySelector('#set-data').click();
			await settleLayout();
			assert.equal(demo.plot.data, numeric);
			assert.deepEqual(numeric[1][2], [11, 13]);
			assert.equal(edgeReads, 1, 'numeric scale changes and reapplication reuse the cells and grid');

			middle = '3';
			await selectYScale(root, 'ordinal');
			assert.deepEqual(demo.plot.data[1], [[60000, 60000, 60000], [0, 1, 2], [11, 42, 13]]);
			assert.equal(root.querySelector('#y-scale').disabled, true, 'ordinal switch rechecks current numeric capabilities');
		}
		finally { demo.destroy(); root.remove(); }
	});

	it('keeps rebuilt ordinal cells when live bucket edges no longer support a numeric switch', async () => {
		const source = rows('ge', ['1', '4', '16']);
		const root = createDemoRoot(), demo = createDemo(root, [source]);
		const scale = root.querySelector('#y-scale');
		try {
			source.schema.fields[2].labels.ge = '3';
			source.data.values[2][0] = 0;
			await selectYScale(root, 'linear');
			assert.equal(scale.value, 'ordinal');
			assert.equal(scale.disabled, true);
			assert.deepEqual(demo.plot.axes[1]._values, ['1', '3', '16', '+Inf']);
			assert.deepEqual(demo.plot.data[1], [[60000, 60000], [0, 2], [11, 13]]);
		}
		finally { demo.destroy(); root.remove(); }
	});

	it('refreshes a stationary ordinal hit without reading occupied rows during preparation', async () => {
		const root = createDemoRoot(), demo = createDemo(root, [rows('ge', ['1', '4', '16'])]);
		try {
			await settleLayout();
			const u = demo.plot, [, ys, counts] = u.data[1];
			assert.match(hoverText(root, u, 30000, .5), /Count: 11$/);
			let reads = 0;
			Object.defineProperty(ys, 0, {get() { reads++; return 0; }});
			counts[0] = 29;
			root.querySelector('#set-data').click();
			assert.equal(reads, 0, 'before paint, the borrowed ordinal ranks need no scan');
			await settleLayout();
			assert.equal(u.cursor.idxs[1], 0);
			assert.match(root.querySelector('#hover').textContent, /Count: 29$/);
		}
		finally { demo.destroy(); root.remove(); }
	});

	it('switches from the replacement source and never replays it for a prepared frame', async () => {
		const source = rows('ge', ['1', '4', '16']), replacement = structuredClone(source);
		const root = createDemoRoot(), demo = createDemo(root, [source]);
		const scale = root.querySelector('#y-scale');
		try {
			await selectYScale(root, 'linear');
			replacement.data.values[1][0] = 70;
			const plot = demo.plot;
			demo.setFrame(replacement);
			assert.equal(demo.plot, plot);
			assert.deepEqual(plot.data[1], [[60000, 60000, 60000], [1, 4, 16], [70, 12, 13]]);
			replacement.data.values[1][0] = 71;
			await selectYScale(root, 'ordinal');
			assert.deepEqual(demo.plot.data[1][2], [71, 12, 13]);

			const prepared = adaptHeatmapFrame(source);
			demo.setFrame(prepared);
			assert.equal(scale.disabled, true, 'ordinal ranks have no source to project');
			root.querySelector('#set-data').click();
			assert.equal(demo.plot.data, prepared.data);

			demo.setFrame(replacement);
			await selectYScale(root, 'linear');
			const numeric = adaptHeatmapFrame(source, true);
			demo.setFrame(numeric);
			assertOrdinalUnavailable(root);
			await selectYScale(root, 'log');
			assert.equal(demo.plot.data, numeric.data);
		}
		finally { demo.destroy(); root.remove(); }
	});

	it('updates the Y-scale choices and coordinates as different frame kinds arrive on one dataset', async () => {
		const root = createDemoRoot(), scale = root.querySelector('#y-scale');
		const native = oneColumn([1, 2], [2, 4]);
		const buckets = rows('ge', ['1', '4', '16']);
		const categories = {
			schema: {fields: [{name: 'Time', type: 'time', config: {interval: 60000}}, {name: 'a'}, {name: 'b'}]},
			data: {values: [[60000], [11], [12]]},
		};
		const demo = createDemo(root, [native]);
		function choices(selected, enabled) {
			assert.equal(scale.value, selected);
			assert.equal(scale.disabled, enabled.length === 1);
			assert.deepEqual(Array.from(scale.options).filter(o => !o.disabled).map(o => o.value), enabled);
		}
		try {
			choices('log', ['log', 'log10', 'linear', 'asinh']);
			demo.setFrame(buckets);
			choices('log', ['ordinal', 'log', 'log10', 'linear', 'asinh']);
			assert.deepEqual(demo.plot.data[1][1], [1, 4, 16]);
			await selectYScale(root, 'ordinal');
			assert.deepEqual(demo.plot.data[1][1], [0, 1, 2]);

			// The same source can lose and regain a numeric grid when its bucket edges change.
			buckets.schema.fields[2].labels.ge = '3';
			demo.setFrame(buckets);
			choices('ordinal', ['ordinal']);
			buckets.schema.fields[2].labels.ge = '4';
			demo.setFrame(buckets);
			choices('ordinal', ['ordinal', 'log', 'log10', 'linear', 'asinh']);
			demo.setFrame(oneColumn([null, 5], [5, null]));
			choices('ordinal', ['ordinal']); // One finite edge gives no numeric width.
			const signedBuckets = oneColumn([null, -4], [-4, -2]);
			signedBuckets.schema.fields[2].config.interval = 2;
			demo.setFrame(signedBuckets);
			choices('ordinal', ['ordinal', 'linear', 'asinh']);
			await selectYScale(root, 'linear');
			assert.deepEqual(demo.plot.data[1][1], [-4, -2]);
			demo.setFrame(categories);
			choices('linear', ['linear']);
			await settleLayout();
			assert.deepEqual(demo.plot.axes[1]._values, ['a', 'b']);

			const prepared = adaptHeatmapFrame(buckets);
			demo.setFrame(prepared);
			choices('ordinal', ['ordinal']); // Convertible edges, but no source to re-adapt.
			demo.setFrame(native);
			choices('linear', ['log', 'log10', 'linear', 'asinh']);
			assert.deepEqual(demo.plot.data[1][1], [1, 2]);
			await settleLayout();
			assert.equal(demo.plot.scales.y.min, 0, 'native geometric Y uses the tick-aware linear range');
		}
		finally { demo.destroy(); root.remove(); }
	});

	it('updates log choices from the grid even when there are no occupied cells', async () => {
		const root = createDemoRoot(), scale = root.querySelector('#y-scale');
		const demo = createDemo(root, [oneColumn([1, 2], [2, 4])]), plot = demo.plot;
		const logDisabled = () => Array.from(scale.querySelectorAll('option[value^="log"]'), option => option.disabled);
		try {
			demo.setFrame(oneColumn([], []));
			assert.deepEqual(logDisabled(), [true, true]);
			assert.equal(scale.value, 'log', 'a grid without bounds does not force a scale change');
			assert.equal(demo.plot, plot);

			const signed = adaptHeatmapFrame(oneColumn([-8, -4], [-4, -2]));
			signed.data = [null, [[], [], []]];
			demo.setFrame(signed);
			assert.equal(scale.value, 'asinh', 'declared negative bins rule out log even without cells');
			assert.deepEqual(logDisabled(), [true, true]);
			const y = demo.plot.scales.y;
			assert.equal(y.asinh(demo.plot, 'y'), 2);

			signed.grid.y = adaptHeatmapFrame(oneColumn([4, 8], [8, 16])).grid.y;
			root.querySelector('#set-data').click();
			assert.deepEqual(logDisabled(), [false, false], 'reapplying the same frame reads its current grid');
			assert.equal(y.asinh(demo.plot, 'y'), 4, 'the asinh threshold follows the new edges');
			await settleLayout();
		}
		finally { demo.destroy(); root.remove(); }
	});

	it('infers geometric, irregular, and ordinal-only row views for unseen source IDs', async () => {
		const sources = {
			rack17: rows('ge', ['1.00', '4.0', '16.00']),
			rack23: rows('le', ['1.00', '3.5', '8.0', '+Inf']),
			rack31: rows('le', ['5.00', '+Inf']),
		};
		sources.replica = structuredClone(sources.rack17);
		const root = createDemoRoot(), demo = createDemo(root, demoFrames(), sources);
		const scale = root.querySelector('#y-scale');
		const geometric = [['1.00', '4.0', '16.00', '+Inf'], 2, 32, '[16.00, +Inf)'];
		try {
			for (const [id, labels, rank, y, interval] of [
				['rack17', ...geometric],
				['rack23', ['-Inf', '1.00', '3.5', '8.0', '+Inf'], 0, null, '(-Inf, 1.00]'],
				['rack31', ['-Inf', '5.00', '+Inf'], 1, null, '(5.00, +Inf]'],
				['replica', ...geometric], // Identical schema and data under an unrelated selector ID.
			]) {
				assert.equal(root.querySelector(`#dataset option[value="${id}"]`)?.disabled, false, id);
				selectDataset(root, id);
				await settleLayout();
				assert.equal(scale.value, 'ordinal');
				assert.deepEqual(demo.plot.axes[1]._values, labels);
				const suffix = `Y: ${interval} · Count: ${11 + rank}`;
				assert.ok(hoverText(root, demo.plot, 30000, rank + .5).endsWith(suffix), `ordinal ${id}: ${suffix}`);
				if (y == null) {
					// Neither irregular edges nor a single finite edge establishes a numeric grid.
					assert.ok(scale.disabled || Array.from(scale.options).every(o => o.value === 'ordinal' || o.disabled || o.hidden));
					continue;
				}
				await selectYScale(root, 'log');
				const u = demo.plot;
				assert.equal(u.scales.y.distr, 3);
				assert.ok(hoverText(root, u, 30000, y).endsWith(suffix), `numeric ${id}: ${suffix}`);
				u.setScale('y', {min: 1, max: 4});
				await settleLayout();
				assert.ok(u.axes[1]._splits.includes(2), 'a native candidate inside a bucket');
				assertLogMask(u, atEdges([1, 4]), 4);
			}
		}
		finally { demo.destroy(); root.remove(); }
	});

	it('distinguishes finite geometric cells from open ordinal cells with the same schema', async () => {
		const schema = {meta: {type: 'heatmap-cells'}, fields: [
			{name: 'xMax', type: 'time', config: {interval: 60000}}, {name: 'yMin', type: 'number', config: {unit: 's'}},
			...['yMax', 'count'].map(name => ({name, type: 'number'})),
		]};
		const frame = (lo, hi) => ({schema, data: {values: [lo.map(() => 60000), lo, hi, lo.map((_, i) => i + 1)]}});
		const root = createDemoRoot(), demo = createDemo(root, demoFrames(), {
			batch5: frame([1, 4], [2, 8]),
			batch8: frame([null, 1, 4, 16], [1, 4, 16, null]),
		});
		try {
			selectDataset(root, 'batch5');
			await settleLayout();
			assertOrdinalUnavailable(root);
			assert.equal(demo.plot.scales.y.distr, 3);
			selectDataset(root, 'batch8');
			await settleLayout();
			assert.equal(root.querySelector('#y-scale').value, 'ordinal');
			for (const mode of ['ordinal', 'linear']) {
				if (mode === 'linear') {
					await selectYScale(root, mode);
					assert.deepEqual(demo.plot.axes[1].values(demo.plot, [.25, 1, 16, 64]), ['-Inf', '1 s', '16 s', '+Inf']);
				}
				for (const [i, y, interval] of [[0, .5, '(-Inf, 1]'], [1, 2, '(1, 4]'], [2, 8, '(4, 16]'], [3, 32, '(16, +Inf]']]) {
					const text = hoverText(root, demo.plot, 30000, mode === 'ordinal' ? i + .5 : y);
					assert.ok(text.endsWith(`Y: ${interval} · Count: ${i + 1}`), `${mode}: ${text}`);
				}
			}
		}
		finally { demo.destroy(); root.remove(); }
	});

	it('draws and hovers one cell with only a lower X bound and an upper Y bound', async () => {
		const frame = {schema: {fields: [{name: 'xMin', type: 'number', config: {interval: 4}},
			{name: 'yMax', config: {interval: 3}}, {name: 'count'}]}, data: {values: [[10], [5], [7]]}};
		const root = createDemoRoot(), demo = createDemo(root, demoFrames(), {single: frame});
		try {
			selectDataset(root, 'single');
			await settleLayout();
			const u = demo.plot;
			assert.deepEqual([u.scales.x.min, u.scales.x.max, u.scales.y.min, u.scales.y.max], [10, 14, 2, 5]);
			assert.equal(hoverText(root, u, 12, 3.5), '10–14 · Y: 2–5 · Count: 7');
		}
		finally { demo.destroy(); root.remove(); }
	});

	it('keeps numeric X on shifted and unshifted geometric Y grids', async () => {
		const source = lo => ({schema: {fields: [{name: 'xMax', type: 'number', config: {interval: 60}},
			{name: 'yMin'}, {name: 'yMax'}, {name: 'count'}]}, data: {values: [[60, 120], lo, lo.map(v => 2 * v), [3, 7]]}});
		const root = createDemoRoot(), demo = createDemo(root, demoFrames(), {base: source([2, 8]), shifted: source([3, 12])});
		try {
			for (const [id, lo] of [['base', 2], ['shifted', 3]]) {
				selectDataset(root, id);
				await settleLayout();
				const u = demo.plot;
				assert.equal(u.scales.x.time, false);
				assert.deepEqual([u.scales.x.min, u.scales.x.max], [0, 120]);
				assert.equal(u.scales.y.distr, 3);
				assert.match(root.querySelector('#status').textContent, /2 columns/);
				assert.equal(hoverText(root, u, 30, lo * 1.5), `0–60 · Y: ${lo}–${lo * 2} · Count: 3`);
			}
		}
		finally { demo.destroy(); root.remove(); }
	});

	it('formats time X independently of the bucket unit and count unit', async () => {
		const frame = {schema: {meta: {type: 'heatmap-cells'}, fields: [
			{name: 'xMax', type: 'time', config: {interval: 60000}}, {name: 'yMin'}, {name: 'yMax'},
			{name: 'count', config: {unit: 'reqps'}},
		]}, data: {values: [[60000, 60000], [.25, .5], [.5, 1], [7, 8]]}};
		const mass = structuredClone(frame);
		for (const field of mass.schema.fields.slice(1, 3)) field.config = {unit: 'kg'};
		const root = createDemoRoot(), demo = createDemo(root, demoFrames(), {meterA: frame, meterB: mass});
		try {
			for (const [id, lo, hi] of [['meterA', '0.25', '0.5'], ['meterB', '0.25 kg', '0.5 kg']]) {
				selectDataset(root, id);
				await settleLayout();
				const u = demo.plot;
				assertNativeTimeLabels(u);
				assert.ok(u.axes[1]._values.includes(lo) && u.axes[1]._values.includes(hi), `${id}: ${u.axes[1]._values}`);
				assert.equal(root.querySelector('#color-scale-label').textContent, 'Requests/s · linear scale');
				assert.equal(hoverText(root, u, 30000, .375), `12:00am 1/1/70–12:01am UTC · Y: ${lo}–${hi} · Requests/s: 7`);
			}
		}
		finally { demo.destroy(); root.remove(); }
	});

	it('keeps log unavailable for negative rows even with no minimum zero-marker height', async () => {
		const root = createDemoRoot(), demo = createDemo(root, demoFrames(), {zeroHeight: 0});
		try {
			selectDataset(root, 'snapshot2');
			await settleLayout();
			const scale = root.querySelector('#y-scale');
			assert.equal(scale.value, 'asinh');
			for (const mode of ['asinh', 'linear']) {
				if (mode === 'linear') await selectYScale(root, mode);
				const u = demo.plot;
				for (const log of ['log', 'log10']) assert.equal(scale.querySelector(`option[value="${log}"]`).disabled, true);
				u.setScale('y', {min: -2, max: 2});
				await settleLayout();
				assert.ok(u.data[1][1].includes(-1e-128), 'the straddling source bucket is present');
				assert.match(hoverText(root, u, firstTime - 30000, -(firstPositive + 1) / 2), /Count: 0\.58333$/);
				// One CSS pixel from zero is inside the default 4px marker, but outside the actual bucket.
				u.setCursor({left: u.valToPos(firstTime - 30000, 'x'), top: u.valToPos(0, 'y') + 1});
				assert.equal(u.cursor.idxs[1], null);
			}
			// Eligibility depends on the regular rows, not on the marker height.
			selectDataset(root, 'snapshot1');
			await settleLayout();
			for (const log of ['log', 'log10']) {
				await selectYScale(root, log);
				const u = demo.plot;
				hoverBottom(root, u, firstTime - 30000);
				assert.equal(u.cursor.idxs[1], null, 'zero height hides the log marker');
				assert.ok(rectangles(u).every(([, y, , h]) => y + h < u.bbox.top + u.bbox.height));
			}
		}
		finally { demo.destroy(); root.remove(); }
	});

	it('shows Caddy interval rates in ascending classic buckets', async () => {
		const frame = fixtureFrame('caddy');
		const [times, ...rates] = frame.data.values;
		const bounds = frame.schema.fields.slice(1).map(f => f.labels.le);
		assert.deepEqual(bounds, ['0.005', '0.01', '0.025', '0.05', '0.1', '0.25', '0.5', '1.0', '2.5', '5.0', '10.0', '+Inf']);
		const stepMs = frame.schema.fields[0].config.interval;
		assert.equal(stepMs, 15000);
		assert.equal(times.length, 481);
		assert.ok(times.every((t, i) => !i || t - times[i-1] === stepMs));
		assert.ok(rates.every(row => row.length === times.length && row.every(v => Number.isFinite(v) && v >= 0)));
		// First sample from the range API: le=0.005, le=0.01, and le=+Inf are cumulative.
		assertNear(rates[0][0], .6596491228070175);
		assertNear(rates[1][0], .6701754385964912 - rates[0][0]);
		assertNear(rates.reduce((sum, row) => sum + row[0], 0), .8736842105263157);
		const peak = times.indexOf(Date.parse('2026-11-28T02:33:15Z'));
		assertNear(rates.reduce((sum, row) => sum + row[peak], 0), 1.6596491228070174);

		const root = createDemoRoot(), demo = createDemo(root, demoFrames(), {caddy: frame});
		try {
			selectDataset(root, 'caddy');
			await settleLayout();
			assert.deepEqual(demo.plot.axes[1]._values, ['-Inf', ...bounds]);
			assert.match(root.querySelector('#color-scale-label').textContent, /Requests\/s/);
			const scale = root.querySelector('#y-scale');
			assert.equal(scale.value, 'ordinal');
			assert.equal(scale.disabled, true, 'irregular intervals have no numeric grid');
			const u = demo.plot;
			assert.match(hoverText(root, u, times[0] - stepMs / 2, 1.5), /Y: \(0\.005, 0\.01\] · Requests\/s: 0\.010526$/);
		}
		finally { demo.destroy(); root.remove(); }
	});

	it('limits a numeric histogram to occupied upper rows, or uses the declared range when empty', async () => {
		const classic = fixtureFrame('classic');
		for (const row of classic.data.values.slice(3)) row.fill(0);
		const root = createDemoRoot(), demo = createDemo(root, [classic]);
		try {
			await selectYScale(root, 'linear');
			const u = demo.plot, {x, y} = u.scales;
			async function checkRange(upper) {
				u.setScale('x', {min: x.min, max: x.min + 300000});
				await settleLayout();
				assert.deepEqual([y.min, y.max], [.5, upper]);
				assert.ok(root.querySelector('#status').textContent.includes(`Y auto range: 0.5–${upper}`));
				assert.deepEqual(u.cursor.drag.setRange(u, 'y', 0, 20), [.5, upper]);
			}
			await checkRange(2);
			for (const col of u.data[1]) col.length = 0;
			root.querySelector('#set-data').click();
			await checkRange(16);
		}
		finally { demo.destroy(); root.remove(); }
	});

	for (const n of [2, 3]) {
		it(`filters classic log ticks with ${n} finite positive edges`, async () => {
			const frame = fixtureFrame('classic-log');
			// Keep time, zero, and the first n positive edges. The projected open ends are not evidence.
			frame.schema.fields.length = frame.data.values.length = n + 2;
			const root = createDemoRoot(), demo = createDemo(root, demoFrames(), {classicLog: frame});
			try {
				selectDataset(root, 'classicLog');
				if (n === 2) {
					const scale = root.querySelector('#y-scale');
					assert.equal(scale.value, 'ordinal');
					assert.equal(scale.disabled, true, 'two finite positive edges do not establish a progression');
				}
				else {
					await selectYScale(root, 'log');
					demo.plot.setScale('y', {min: 1, max: 4});
					await settleLayout();
					assertLogMask(demo.plot, atEdges([1, 4]), 4);
				}
			}
			finally { demo.destroy(); root.remove(); }
		});
	}

	it('does not subdivide Classic latency’s factor-four buckets with whole log₂ ticks', async () => {
		const root = createDemoRoot(), demo = createDemo(root, demoFrames(), {classicLog: fixtureFrame('classic-log')});
		try {
			selectDataset(root, 'classicLog');
			await selectYScale(root, 'log');
			const u = demo.plot, axis = u.axes[1];
			u.setSize({width: u.width, height: 900});
			await settleLayout();
			const visible = () => axis._splits.filter((_, i) => axis._values[i]);
			assert.equal(axis._found[0], 1, 'one octave per native tick');
			assert.ok(axis._splits.includes(32));
			assert.deepEqual(visible(), Array.from({length: 11}, (_, i) => 4 ** (i - 1)));
			u.setScale('y', {min: 16, max: 256});
			await settleLayout();
			assert.ok(axis._found[0] < 1, 'zoom also proposes fractional powers');
			assert.deepEqual(visible(), [16, 64, 256]);
		}
		finally { demo.destroy(); root.remove(); }
	});

	const memoryLast = 3981071705.534992;
	for (const [id, name, min, max, probes] of [
		['classic', 'classic', .5, 16, [[0, 0], [7, 1], [529, 4]]],
		['otelClassic', 'otel-classic', .1, 1e6, [[1, 0], [0, 3], [0, 6]]],
		['classicLog', 'classic-log', 0, 262144, [[0, 0], [0, 2], [318, 9]]],
		['classicMemory', 'classic-memory', 1995262314.968889, memoryLast * (memoryLast / 3162277660.168395), [[21, 0], [9, 2], [60, 3]]],
	]) {
		it(`projects ${name} buckets on numeric Y scales without changing their hover intervals`, async () => {
			const frames = demoFrames(), frame = id === 'classic' ? frames.at(-1) : fixtureFrame(name);
			const [time, ...rows] = frame.schema.fields;
			const step = time.config.interval;
			const le = id === 'classic' || id === 'otelClassic';
			const labels = le ? ['-Inf', ...rows.map(f => f.labels.le)] : [...rows.map(f => f.labels.ge), '+Inf'];
			const root = createDemoRoot(), scale = root.querySelector('#y-scale'), status = root.querySelector('#status');
			const demo = createDemo(root, frames, id === 'classic' ? undefined : { [id]: frame });
			try {
				selectDataset(root, id);
				await settleLayout();
				assert.equal(scale.disabled, false);
				assert.equal(scale.value, 'ordinal');
				assert.notEqual(demo.plot.axes[1].logExp, true);
				assert.deepEqual(Array.from(scale.options).filter(o => !o.disabled && !o.hidden).map(o => o.value).sort(),
					['asinh', 'linear', 'log', 'log10', 'ordinal']);
				assert.deepEqual(demo.plot.axes[1]._values, labels);
				assert.doesNotMatch(status.textContent, /0\.25/);
				const [xs, anchors, counts] = demo.plot.data[1];
				const ranks = anchors.map(v => le ? v - 1 : v);

				for (const [mode, distr] of [['linear', 1], ['log', 3], ['asinh', 4], ['log10', 3]]) {
					scale.value = mode;
					scale.dispatchEvent(new Event('change'));
					await settleLayout();
					const u = demo.plot, y = u.scales.y, latencyFloor = id === 'classicLog' && distr === 3;
					const low = latencyFloor ? .25 : min;
					const edges = [low, ...labels.slice(1, -1).map(Number), max];
					assert.equal(y.distr, distr, mode);
					if (distr === 3) assert.equal(y.log, mode === 'log' ? 2 : 10);
					assert.equal(/\b0\.25\b/.test(status.textContent), latencyFloor, `${mode}: ${status.textContent}`);
					if (latencyFloor) assert.deepEqual(u.cursor.drag.setRange(u, 'y', 0, 1), [low, 1]);
					const [x, ys, numericCounts] = u.data[1];
					assert.deepEqual(x, xs);
					assert.deepEqual(numericCounts, counts);
					const sourceEdges = [min, ...edges.slice(1)]; // The zero anchor is not replaced by its display floor.
					ranks.forEach((row, i) => assertNear(ys[i], sourceEdges[le ? row + 1 : row]));
					assert.ok((y.min <= low || near(y.min, low)) && (y.max >= max || near(y.max, max)), 'axis includes both draw limits');
					numericYTicks(u, edges, labels);
					const boxes = rectangles(u);
					// Shared canvas edges may snap by half a device pixel.
					assert.ok(Math.abs(Math.min(...boxes.map(r => r[1])) - u.valToPos(max, 'y', true)) <= .501, 'painted upper edge');
					assert.ok(Math.abs(Math.max(...boxes.map(r => r[1] + r[3])) - u.valToPos(low, 'y', true)) <= .501, 'painted lower edge');

					for (const [col, row] of probes) {
						// Include neighboring rows, but make even the small linear buckets large enough to hit.
						const t = frame.data.values[0][col];
						const y0 = edges[Math.max(row - 1, 0)], y1 = edges[Math.min(row + 2, edges.length - 1)];
						u.setScale('x', { min: t - 2 * step, max: t + step });
						u.setScale('y', { min: y0, max: y1 });
						await settleLayout();
						assert.deepEqual([y.min, y.max], [y0, y1]);
						const ticks = numericYTicks(u, edges, labels);
						if (mode === 'linear')
							assert.ok(ticks.some(v => v > y0 && v < y1 && !edges.includes(v)), 'zoom has numeric ticks between bucket edges');
						u.setCursor({ left: u.valToPos(t - step / 2, 'x'), top: u.valToPos((edges[row] + edges[row + 1]) / 2, 'y') });
						const interval = le ? `(${labels[row]}, ${labels[row + 1]}]` : `[${labels[row]}, ${labels[row + 1]})`;
						const count = Number(frame.data.values[row + 1][col].toPrecision(5));
						const hover = root.querySelector('#hover').textContent;
						assert.ok(hover.endsWith(`Y: ${interval} · Count: ${count}`), `${mode}: expected ${interval}, count ${count}; got ${hover}`);
					}
					if (id === 'classicMemory' && distr === 3) {
						u.setScale('y', { min: 2.1e9, max: 2.2e9 });
						await settleLayout();
						numericYTicks(u, edges, labels);
					}
				}

				scale.value = 'ordinal';
				scale.dispatchEvent(new Event('change'));
				await settleLayout();
				assert.deepEqual(demo.plot.axes[1]._values, labels);
				assert.deepEqual(demo.plot.data[1][1], anchors);
				assert.doesNotMatch(status.textContent, /0\.25/);
			}
			finally { demo.destroy(); root.remove(); }
		});
	}

	it('switches between sparse OTel fixtures and preserves ordinal bucket edges through zoom and reset', async () => {
		const root = createDemoRoot();
		const edges = ['-Inf', '1', '10', '100', '1000', '10000', '100000', '+Inf'];
		const first = 1779282840000, last = 1779283740000, step = 60000;
		let demo;
		try {
			demo = createDemo(root, demoFrames(), {otelClassic: fixtureFrame('otel-classic'), otelNhcb: fixtureFrame('otel-nhcb')});
			const original = demo.plot.data[1];
			for (const [source, secondCount] of [['otelClassic', 1.728738673422335], ['otelNhcb', 1.7333622227037118]]) {
				assert.equal(root.querySelector(`#dataset option[value="${source}"]`)?.disabled, false, `${source} is selectable`);
				selectDataset(root, source);
				await settleLayout();
				const u = demo.plot;
				const [xs, ys, counts] = u.data[1];
				assert.deepEqual(u.data[1].map(col => col.length), [109, 109, 109]);
				assert.ok(counts.every(v => v > 0));
				const idx = xs.findIndex((x, i) => x === first + step && ys[i] === 1);
				assert.equal(counts[idx], secondCount, source);

				const scale = root.querySelector('#y-scale');
				assert.equal(scale.value, 'ordinal');
				assert.equal(scale.disabled, false);

				function checkFullAxes() {
					assert.deepEqual([u.scales.x.min, u.scales.x.max], [first - step, last]);
					assertNativeTimeLabels(u);
					assert.deepEqual([u.scales.y.min, u.scales.y.max], [0, 7]);
					assert.deepEqual(u.axes[1]._splits, [0, 1, 2, 3, 4, 5, 6, 7]);
					assert.deepEqual(u.axes[1]._values, edges);
				}
				function hover(x, y) {
					u.setCursor({ left: u.valToPos(x - step / 2, 'x'), top: u.valToPos(y + .5, 'y') });
					return root.querySelector('#hover').textContent;
				}
				checkFullAxes();
				assert.match(hover(first + step, 0), /Y: \(-Inf, 1\]/);
				assert.match(hover(first, 6), /Y: \(100000, \+Inf\]/);
				assert.doesNotMatch(hover(first + 7 * step, 1), /Count:/);

				u.setScale('x', { min: first, max: first + 4 * step });
				u.setScale('y', { min: 2, max: 5 });
				await settleLayout();
				assert.deepEqual([u.scales.x.min, u.scales.x.max], [first, first + 4 * step]);
				assert.deepEqual(u.axes[1]._splits, [2, 3, 4, 5]);
				assert.deepEqual(u.axes[1]._values, edges.slice(2, 6));
				u.over.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, button: 0 }));
				await settleLayout();
				checkFullAxes();

				const drawEdges = [.1, 1, 10, 100, 1000, 10000, 100000, 1e6];
				for (const mode of ['linear', 'asinh', 'log', 'log10']) {
					scale.value = mode;
					scale.dispatchEvent(new Event('change'));
					await settleLayout();
					const plot = demo.plot;
					assert.deepEqual(plot.data[1], [xs, ys.map(i => drawEdges[i]), counts]);
					assert.deepEqual([plot.scales.y.min, plot.scales.y.max], [.1, 1e6]);
					if (mode === 'linear') numericYTicks(plot, drawEdges, edges);
										if (mode.startsWith('log')) assertLogMask(plot, atEdges(drawEdges), 10);
					if (mode !== 'log10') continue;
					for (const [x, y, label] of [[first + step, .5, '(-Inf, 1]'], [first, 5e5, '(100000, +Inf]']]) {
						plot.setCursor({left: plot.valToPos(x - step / 2, 'x'), top: plot.valToPos(y, 'y')});
						assert.ok(root.querySelector('#hover').textContent.includes(`Y: ${label} · Count:`));
					}
					plot.setScale('y', {min: 2, max: 8});
					await settleLayout();
					assertLogMask(plot);
					assert.ok(plot.axes[1]._splits.length > 0);
					assert.ok(plot.axes[1]._values.every(v => !v), 'no whole decade in view; do not add replacement ticks');
				}
			}
			selectDataset(root, 'synthetic');
			await settleLayout();
			assert.deepEqual(demo.plot.data[1], original);
		}
		finally { demo?.destroy(); root.remove(); }
	});

	it('renders and hovers both sparse parity frames on numeric duration scales', async () => {
		const root = createDemoRoot();
		const fixtures = {parity: fixtureFrame('parity'), parityZero: fixtureFrame('parity-zero')};
		const demo = createDemo(root, demoFrames(), fixtures);
		try {
			for (const [name, size, hover] of [
				['parity', 1076, 'Y: 43.2 µs–51.3 µs · Count: 1'],
				['parityZero', 1116, 'Y: -1.6 µs–1.6 µs · Count: 400'],
			]) {
				selectDataset(root, name);
				await settleLayout();
				const u = demo.plot;
				const [xs] = u.data[1], [, lo, hi] = fixtures[name].data.values;
				assert.equal(xs.length, size);
				assert.equal(u.scales.x.min, xs[0] - 30000);
				assertOrdinalUnavailable(root);
				assert.equal(root.querySelector('#y-scale').value, 'log');
				assert.deepEqual(u.axes[1].values(u, [0.001, 1]), ['1 ms', '1 s']);
				const text = name === 'parityZero' ? hoverBottom(root, u, xs[0] - 15000) : hoverText(root, u, xs[0] - 15000, (lo[0] + hi[0]) / 2);
				assert.ok(text.endsWith(hover));
				if (name === 'parity') {
					u.setScale('y', {min: 2 ** -14, max: 2 ** -13});
					await settleLayout();
					assertLogMask(u, atEdges(Array.from({length: 5}, (_, i) => 2 ** (-14 + i / 4))));
				}
			}
		}
		finally { demo.destroy(); root.remove(); }
	});

	for (const mode of ['log', 'log10']) {
		it(`keeps the snapshot1 zero marker flush with the bottom through a ${mode} drag and reset`, async () => {
			const root = createDemoRoot(), demo = createDemo(root, demoFrames());
			try {
				selectDataset(root, 'snapshot1');
				await selectYScale(root, mode);
				const u = demo.plot, factor = 2 ** (1/16);
				const floor = firstPositive / factor;
				const onGrid = v => near(v, 2 ** (Math.round(Math.log2(v) * 16) / 16));
				if (mode === 'log') assert.ok(u.axes[1]._splits.includes(2 ** 3.5), 'the 1/16-octave progression includes half-octave ticks');
				function checkMarker(gap = 0) {
					assertLogMask(u, onGrid, factor, firstPositive);
					const canvas = u.root.querySelector('canvas');
					const sx = canvas.width / u.width, sy = canvas.height / u.height;
					const x = paintedEdge(u, 'x', firstTime - 60000, !gap), w = paintedEdge(u, 'x', firstTime, !gap) - x;
					const bottom = u.bbox.top + u.bbox.height;
					const h = Math.min(4 * sy, bottom - paintedEdge(u, 'y', firstPositive, false)) - gap * sy / 2;
					const box = [x + gap * sx / 2, bottom - h, w - gap * sx, h];
					assert.ok(rectangles(u).some(rect => rect.every((v, i) => near(v, box[i]))), `missing bottom strip ${box}`);
					assert.match(hoverBottom(root, u, firstTime - 30000), /Y: -1e-128–1e-128 · Count: 0\.90556$/);
					assertHoverBox(u, box);
				}
				assertNear(u.scales.y.min, floor);
				checkMarker();
				// Drag from the first time interval past the plot bottom, as in the reported zoom.
				dragPastBottom(u, firstTime - 60000, firstTime + 25000, 3.45);
				await settleLayout();
				assertNear(u.scales.y.min, floor);
				assertNear(u.scales.y.max, 3.45);
				assertNear(u.scales.x.max - u.scales.x.min, 85000);
				checkMarker();
				u.setSize({width: u.width, height: 720});
				u.setPxRatio(1.25);
				await settleLayout();
				checkMarker();
				// A drag across the lower extent must preserve the reserved log interval, not the source zero edge.
				const clamp = u.cursor.drag.setRange;
				const [min, max] = clamp(u, 'y', floor / 2, 1.2);
				u.setRange('y', min, max);
				await settleLayout();
				assert.equal(u.scales.y.max, 1.2);
				assertNear(u.scales.y.min, floor);
				if (mode === 'log') assert.ok(u.axes[1]._splits.some(v => near(v, floor)), 'native ticks include the floor before filtering');
				const gap = root.querySelector('#cell-gap');
				gap.value = '.25';
				gap.dispatchEvent(new Event('input'));
				await settleLayout();
				checkMarker(.25);
				gap.value = '0';
				gap.dispatchEvent(new Event('input'));
				assert.equal(clamp(u, 'y', floor / 4, floor / 2), null);
				assert.deepEqual(clamp(u, 'y', 1, 4), [1, 4], 'the frame, not the current zoom, sets the limit');
				const x0 = firstTime - 60000, x1 = times.at(-1);
				assert.deepEqual(clamp(u, 'x', x0 - 60000, x1 + 60000), [x0, x1]);
				u.setScale('y', {min: (floor + firstPositive) / 2, max: firstPositive});
				await settleLayout();
				checkMarker(); // Only part of the reserved interval remains visible.
				u.setScale('y', {min: firstPositive, max: 1});
				await settleLayout();
				assert.match(hoverBottom(root, u, firstTime - 30000), /Count: 0\.58333$/, 'no zero marker over the first positive bucket');
				u.over.dispatchEvent(new MouseEvent('dblclick', {bubbles: true, button: 0}));
				await settleLayout();
				assertNear(u.scales.y.min, floor);
				assert.equal(u.scales.x.max, x1);
				checkMarker();
			}
			finally { demo.destroy(); root.remove(); }
		});
	}

	it('can show a lone zero bucket without claiming a geometric progression', async () => {
		const source = {schema: {fields: [{name: 'xMax', type: 'number', config: {interval: 1}},
			{name: 'yMin'}, {name: 'yMax'}, {name: 'count'}]}, data: {values: [[1], [-0.5], [0.5], [7]]}};
		const root = createDemoRoot(), demo = createDemo(root, demoFrames(), {singleZero: source});
		try {
			selectDataset(root, 'singleZero');
			for (const [mode, base] of [['log', 2], ['log10', 10]]) {
				await selectYScale(root, mode);
				const u = demo.plot;
				assert.deepEqual([u.scales.y.min, u.scales.y.max], [0.5 / base, 0.5]);
				assert.deepEqual(u.cursor.drag.setRange(u, 'y', -0.5, 1), [0.5 / base, 0.5]);
				assertLogMask(u, null, 1, 0.5);
				assert.equal(hoverBottom(root, u, 0.5), '0–1 · Y: -0.5–0.5 · Count: 7');
			}
		}
		finally { demo.destroy(); root.remove(); }
	});

	for (const snapY of [true, false]) {
		it(`draws and hovers Snapshot 1 upper buckets with snapped X and ${snapY ? 'snapped' : 'subpixel'} Y at DPR 1.5`, async () => {
			const root = createDemoRoot();
			if (!snapY) root.querySelector('#y-scale').value = 'linear';
			const demo = createDemo(root, generateHeatmapCells({ columns: 2 }));
			try {
				selectDataset(root, 'snapshot1');
				const u = demo.plot;
				u.setPxRatio(1.5);
				if (!snapY) u.setScale('y', { min: 0, max: 64 });
				await settleLayout();
				const narrowRow = u.valToPos(firstPositive, 'y', true) - u.valToPos(1, 'y', true);
				assert.ok(narrowRow > 0);
				assert.equal(narrowRow >= 1, snapY, 'the smallest regular bucket sets the Y resolution');
				const [xs, lo, hi] = snapshot1.data.values;
				const sy = u.root.querySelector('canvas').height / u.height;
				const rects = rectangles(u);
				for (const upper of Array.from(new Set(hi)).sort((a, b) => b - a).slice(0, 2)) {
					const i = hi.indexOf(upper);
					const left = paintedEdge(u, 'x', xs[i] - 60000), right = paintedEdge(u, 'x', xs[i]);
					const top = paintedEdge(u, 'y', upper, snapY), h = paintedEdge(u, 'y', lo[i], snapY) - top;
					const expected = [left, top, right - left, h];
					assert.ok([xs[i] - 60000, xs[i]].some(v => paintedEdge(u, 'x', v) != u.valToPos(v, 'x', true)), 'at least one X edge moves');
					assert.ok([upper, lo[i]].some(v => !Number.isInteger(u.valToPos(v, 'y', true))), 'raw Y edges distinguish snapping');
					assert.ok(rects.some(rect => expected.every((v, j) => near(rect[j], v))), `missing projected cell ${expected}`);
					u.setCursor({ left: u.valToPos(xs[i] - 30000, 'x'), top: (top + h / 2) / sy - parseFloat(u.over.style.top) });
					assert.equal(u.cursor.idxs[1], i);
					assertHoverBox(u, expected);
				}
			}
			finally { demo.destroy(); root.remove(); }
		});
	}

	for (const mode of ['linear', 'asinh', 'log', 'log10']) {
		it(`paints Snapshot 1 once per update on ${mode}`, async () => {
			const root = createDemoRoot();
			root.querySelector('#y-scale').value = mode;
			const demo = createDemo(root, []), u = demo.plot;
			let draws = 0;
			async function oneDraw(action) {
				await settleLayout();
				const clears = u.ctx.log.reduce((n, entry) => n + (entry[0] === 'clearRect' ? entry.length - 1 : 0), 0);
				assert.equal(clears, ++draws, action);
			}
			try {
				await oneDraw('initial layout');
				dragPastBottom(u, firstTime - 60000, firstTime + 25000, 3.45);
				await oneDraw('drag');
				assertNear(u.scales.y.max, 3.45);
				u.setSize({width: u.width, height: 720});
				await oneDraw('resize after drag');
				u.setPxRatio(1.25);
				await oneDraw('DPR change');
				u.over.dispatchEvent(new MouseEvent('dblclick', {bubbles: true, button: 0}));
				await oneDraw('reset');
				root.querySelector('#set-data').click();
				await oneDraw('setFrame');
			}
			finally { demo.destroy(); root.remove(); }
		});
	}

	for (const source of ['snapshot1', 'snapshot2']) {
		for (const mode of ['asinh', 'linear']) {
			it(`keeps the ${source} zero row ${source === 'snapshot1' ? 'at the edge' : 'centered'} on ${mode} through resize, zoom, and reset`, async () => {
				const root = createDemoRoot();
				root.querySelector('#y-scale').value = mode;
				const demo = createDemo(root, generateHeatmapCells({ columns: 2 }));
				try {
					await settleLayout();
					selectDataset(root, source);
					await settleLayout();
					const u = demo.plot;
					assert.equal(u.scales.y.distr, mode == 'asinh' ? 4 : 1);
					assert.equal(u.root.querySelector('.u-axis'), null, 'no axis hit target competes with hover at the plot edge');
					const [, lo, hi] = (source === 'snapshot1' ? snapshot1 : snapshot2).data.values;
					const zeroIdx = lo.indexOf(-1e-128);
					const canvas = u.root.querySelector('canvas');
					const sy = () => canvas.height / u.height;
					const py = y => u.valToPos(y, 'y', true);
					const range = () => [u.scales.y.min, u.scales.y.max];
					u.over.dispatchEvent(new MouseEvent('mouseenter'));

					function checkZero(top, bottom) {
						const left = paintedEdge(u, 'x', firstTime - 60000);
						const width = paintedEdge(u, 'x', firstTime) - left;
						const center = (top + bottom) / 2;
						const rect = rectangles(u).find(([x, y, w, h]) => x == left && w == width && y <= center && center < y + h);
						assert.ok(rect, 'the first column contains a zero marker');
						assertNear(rect[1], top);
						assertNear(rect[3], bottom - top);
						const plotBottom = u.bbox.top + u.bbox.height;
						assert.ok(rect[1] >= u.bbox.top && rect[1] + rect[3] <= plotBottom, 'the entire zero cell fits inside the plot');

						const cssTop = parseFloat(u.over.style.top);
						for (const edge of [top, bottom]) {
							const y = center + (edge - center) * .9;
							u.over.dispatchEvent(new MouseEvent('mousemove', {
								clientX: u.rect.left + u.valToPos(firstTime - 30000, 'x'),
								clientY: u.rect.top + y / sy() - cssTop,
							}));
							const hitY = (cssTop + u.cursor.top) * sy();
							assert.ok(edge == top ? top < hitY && hitY < center : center < hitY && hitY < bottom);
							assert.equal(u.cursor.idxs[1], zeroIdx);
							assert.match(root.querySelector('#hover').textContent, /Y: -1e-128–1e-128 · Count: 0\.90556$/);
							assertHoverBox(u, [left, top, width, bottom - top]);
						}
					}

					function checkAuto() {
						if (source == 'snapshot1') {
							assert.equal(u.scales.y.min, 0);
							const axis = u.axes[1], [incr, space] = axis._found;
							const ticks = axis.ticks.filter(u, axis._splits, 1, space, incr).filter(v => v != null);
							assert.ok(ticks.includes(0) && ticks.every(v => v >= 0), 'zero is the bottom tick');
							const bottom = u.bbox.top + u.bbox.height;
							checkZero(bottom - 4 * sy(), bottom);
						}
						else {
							const min = Math.min(...lo), max = Math.max(...hi);
							if (mode == 'asinh')
								assert.deepEqual(range(), uPlot.rangeAsinh(min, max, 2, true));
							else {
								const expected = rangeY(min, max, u.bbox.height / u.pxRatio);
								assert.deepEqual(range(), [expected.min, expected.max]);
							}
							checkZero(py(0) - 2 * sy(), py(0) + 2 * sy());
						}
					}

					checkAuto();
					u.setSize({ width: u.width, height: 280 });
					await settleLayout();
					checkAuto();

					if (source == 'snapshot1') {
						for (const dpr of [1.1, 1.25]) {
							u.setPxRatio(dpr);
							await settleLayout();
							checkAuto();
						}
						u.setPxRatio(1);
						await settleLayout();
						const bounds = u.cursor.drag.setRange(u, 'y', -1, 3.45);
						assert.deepEqual(bounds, [0, 3.45]);
						u.setRange('y', ...bounds);
						await settleLayout();
						checkAuto();
						u.setSize({width: u.width, height: 400});
						await settleLayout();
						assert.equal(u.scales.y.max, 3.45);
						checkAuto();
					}

					u.setScale('y', { min: 0, max: 4 });
					await settleLayout();
					assert.deepEqual(range(), [0, 4], 'an explicit zero bound is not padded');
					u.setSize({ width: u.width, height: 720 });
					await settleLayout();
					assert.deepEqual(range(), [0, 4], 'resize preserves the explicit range');
					u.setScale('y', { min: null, max: null });
					await settleLayout();
					checkAuto();

					if (mode == 'linear') {
						const nearestPositive = Math.min(...lo.filter(v => v > 0));
						const unitsPerPixel = nearestPositive / sy(); // One CSS pixel from zero to the nearest regular edge.
						// A fractional zero center distinguishes the projected marker from a snapped one.
						const aboveZero = Math.floor(u.bbox.height / 2) + .375;
						u.setScale('y', { min: (aboveZero - u.bbox.height) * unitsPerPixel, max: aboveZero * unitsPerPixel });
						await settleLayout();
						const top = u.valToPos(nearestPositive, 'y', true);
						const bottom = source == 'snapshot1' ? py(0) + 2 * sy() : u.valToPos(Math.max(...hi.filter(v => v < 0)), 'y', true);
						assert.ok(top > py(0) - 2 * sy(), 'the positive regular row limits expansion');
						if (source == 'snapshot2')
							assert.ok(bottom < py(0) + 2 * sy(), 'the negative regular row limits expansion');
						checkZero(top, bottom);
					}
				}
				finally { demo.destroy(); root.remove(); }
			});
		}
	}

	for (const initial of [0, .5]) {
		it(`updates cell gaps in place from ${initial}px and retains them on plot recreation`, async () => {
			const root = createDemoRoot();
			const slider = root.querySelector('#cell-gap');
			const output = root.querySelector('#cell-gap-value').firstChild;
			assert.deepEqual([slider.min, slider.max, slider.step, slider.value, slider.disabled], ['0', '1', '0.25', '0', true]);
			slider.value = `${initial}`;
			const frames = [cellsFrame([[60000, 60000, 120000, 120000], [1, 2, 1, 2], [2, 4, 2, 4], [1, 1, 1, 1]])];
			let demo;
			try {
				demo = createDemo(root, frames);
				await Promise.resolve();
				const u = demo.plot, data = u.data, snapshot = structuredClone(data);
				const check = (u, gap) => {
					const canvas = u.root.querySelector('canvas');
					const sx = canvas.width / u.width, sy = canvas.height / u.height;
					const px = v => paintedEdge(u, 'x', v, gap == 0);
					const py = v => paintedEdge(u, 'y', v, gap == 0);
					const [xs, lo, hi] = frames[0].data.values;
					const expected = xs.map((x, i) => [px(x - 60000) + gap * sx / 2, py(hi[i]) + gap * sy / 2,
						px(x) - px(x - 60000) - gap * sx, py(lo[i]) - py(hi[i]) - gap * sy]);
					assertCoverage(rectangles(u), expected);
					assert.equal(rectangles(u).length, gap == 0 ? 2 : 4, 'returning to zero restores adjacent-row merging');
				};
				assert.equal(slider.disabled, false);
				assert.equal(output.data, `${initial}px`);
				check(u, initial);
				u.setScale('x', { min: 15000, max: 120000 });
				await Promise.resolve();
				u.over.dispatchEvent(new MouseEvent('mouseenter'));
				u.setCursor({ left: u.valToPos(30000, 'x'), top: u.valToPos(1.5, 'y') });
				const bounds = [u.scales.x.min, u.scales.x.max, u.scales.y.min, u.scales.y.max];
				const readout = root.querySelector('#hover').firstChild;
				const text = readout.data;
				for (const gap of [.25, .5, .75, 1, 0]) {
					slider.value = `${gap}`;
					slider.dispatchEvent(new Event('input'));
					await Promise.resolve();
					assert.equal(demo.plot, u);
					assert.equal(u.data, data);
					assert.deepEqual([u.scales.x.min, u.scales.x.max, u.scales.y.min, u.scales.y.max], bounds);
					assert.equal(root.querySelector('#cell-gap-value').firstChild, output);
					assert.equal(output.data, `${gap}px`);
					assert.equal(u.cursor.idxs[1], 0);
					assert.equal(root.querySelector('#hover').firstChild, readout);
					assert.equal(readout.data, text);
					check(u, gap);
				}
				assert.deepEqual(data, snapshot);
				slider.value = '.75';
				slider.dispatchEvent(new Event('input'));
				await Promise.resolve();
				const yScale = root.querySelector('#y-scale');
				yScale.value = 'linear';
				yScale.dispatchEvent(new Event('change'));
				await Promise.resolve();
				assert.notEqual(demo.plot, u);
				check(demo.plot, .75);
				const latest = demo.plot;
				demo.destroy();
				demo = null;
				assert.equal(slider.disabled, true);
				latest.redraw = () => assert.fail('gap listener must be removed on destroy');
				slider.value = '0';
				slider.dispatchEvent(new Event('input'));
				assert.equal(output.data, '0.75px');
			}
			finally { demo?.destroy(); root.remove(); }
		});
	}

	it('maps both sides of every cube root threshold for all palette sizes', async () => {
		for (let size = 11; size <= 32; size++) {
			const root = createDemoRoot();
			root.querySelector('#color-count').value = `${size}`;
			root.querySelector('#color-scale').value = 'cbrt';
			const counts = [1, 64];
			const indices = [0, size - 1];
			for (let i = 0; i < size - 1; i++) {
				const t = ((i + .5) / (size - 1)) ** 3;
				// Stay clear of floating-point ties while testing both adjacent colors.
				counts.push(1 + 63 * (t - 1e-12), 1 + 63 * (t + 1e-12));
				indices.push(i, i + 1);
			}
			const frames = [cellsFrame([counts.map((_, i) => (i + 1) * 60000), counts.map(() => 1), counts.map(() => 2), counts])];
			let demo;
			try {
				demo = createDemo(root, frames);
				await Promise.resolve();
				const u = demo.plot;
				const start = u.ctx.log.length;
				u.hooks.draw[0](u);
				const paths = u.ctx.log.slice(start).filter(e => e[0] == 'fill').flatMap(e => e.slice(1)).map(([path]) => path);
				checkColumnColors(u, paths, indices, size);
			}
			finally { demo?.destroy(); root.remove(); }
		}
	});

	it('maps approximate log transitions at their snapped left endpoints for every palette size', async () => {
		for (let size = 11; size <= 32; size++) {
			const min = 1, max = 64, n = size - 1, logRange = Math.log(max), step = logRange / n;
			const base = 4 * n * n, range = Math.expm1(logRange);
			const minGap = Math.exp(step / 2) * Math.expm1(step) / range;
			const intervals = base * Math.max(1, Math.ceil(1 / minGap / base)) * 4;
			const counts = [min, max];
			for (let i = 0; i < n; i++) {
				const threshold = Math.expm1(step * (i + .5)) / range;
				const snapped = Math.ceil(threshold * intervals);
				// Include the delayed transition and a point between the exact and snapped edges.
				counts.push(...[
					threshold * intervals - 1e-7, threshold * intervals + 1e-7,
					snapped - 1e-7, snapped, snapped + 1e-7, (threshold * intervals + snapped) / 2,
				].map(j => min + (max - min) * j / intervals));
			}
			const indices = counts.map(count => approximateLogIndex(count, size, min, max));
			const root = createDemoRoot();
			root.querySelector('#color-count').value = `${size}`;
			root.querySelector('#color-scale').value = 'log';
			const frames = [cellsFrame([counts.map((_, i) => (i + 1) * 60000), counts.map(() => 1), counts.map(() => 2), counts])];
			let demo;
			try {
				demo = createDemo(root, frames);
				await Promise.resolve();
				const u = demo.plot, start = u.ctx.log.length;
				assert.equal(root.querySelector('#color-scale').value, 'log');
				u.hooks.draw[0](u);
				const paths = u.ctx.log.slice(start).filter(e => e[0] == 'fill').flatMap(e => e.slice(1)).map(([path]) => path);
				checkColumnColors(u, paths, indices, size);
			}
			finally { demo?.destroy(); root.remove(); }
		}
	});

	for (const constant of [false, true]) {
		it(`resizes the palette from 32 to 11 and back with ${constant ? 'constant' : 'varying'} counts`, async () => {
			const root = createDemoRoot();
			const slider = root.querySelector('#color-count');
			const output = root.querySelector('#color-count-value').firstChild;
			assert.deepEqual([slider.min, slider.max, slider.step, slider.value, slider.disabled], ['11', '32', '1', '24', true]);
			if (constant) slider.value = '11';
			const counts = constant ? [3, 3, 3, 3] : [1, 2, 3, 5, 8, 13, 21, 34, 55, 64];
			const frames = [cellsFrame([counts.map((_, i) => (i + 1) * 60000), counts.map(() => 1), counts.map(() => 2), counts])];
			const stops = ['5e4fa2', '3288bd', '66c2a5', 'abdda4', 'e6f598', 'ffffbf', 'fee08b', 'fdae61', 'f46d43', 'd53e4f', '9e0142']
				.map(hex => [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16)));
			let demo;
			try {
				demo = createDemo(root, frames);
				await Promise.resolve();
				const u = demo.plot, data = u.data, snapshot = structuredClone(data);
				assert.equal(slider.disabled, false);
				assert.equal(output.data, slider.value);
				u.setScale('x', { min: 15000, max: counts.length * 60000 - 15000 });
				await Promise.resolve();
				const scales = [u.scales.x.min, u.scales.x.max, u.scales.y.min, u.scales.y.max];
				const paint = (plot = u) => {
					const start = plot.ctx.log.length;
					plot.hooks.draw[0](plot);
					const log = plot.ctx.log.slice(start);
					return {
						colors: log.filter(e => e[0] == 'fillStyle').map(e => e[1]),
						paths: log.filter(e => e[0] == 'fill').flatMap(e => e.slice(1)).map(([path]) => path),
					};
				};
				for (const size of [...Array.from({ length: 22 }, (_, i) => 32 - i), 20, 32]) {
					slider.value = `${size}`;
					slider.dispatchEvent(new Event('input'));
					await Promise.resolve();
					assert.equal(root.querySelector('#color-count-value').firstChild, output);
					assert.equal(output.data, `${size}`);
					const expectedPalette = Array.from({ length: size }, (_, i) => {
						const t = i / (size - 1) * 10, lo = Math.min(Math.floor(t), 9);
						return `rgb(${stops[lo].map((v, c) => Math.round(v + (stops[lo + 1][c] - v) * (t - lo))).join(',')})`;
					});
					for (const mode of colorModes) {
						const select = root.querySelector('#color-scale');
						select.value = mode;
						select.dispatchEvent(new Event('change'));
						await Promise.resolve();
						const { colors, paths } = paint();
						assert.deepEqual(colors, expectedPalette);
						assert.equal(paths.length, size, 'no stale paths after shrinking or growing');
						const expectedCounts = new Array(size).fill(0);
						for (const count of counts) {
							const t = constant ? 0 : (count - 1) / 63;
							const index = (mode == 'sqrt' ? Math.sqrt(t) : mode == 'cbrt' ? Math.cbrt(t) : t) * (size - 1);
							expectedCounts[mode == 'log' ? approximateLogIndex(count, size, constant ? 3 : 1, constant ? 3 : 64) : Math.round(index)]++;
						}
						assert.deepEqual(paths.map(path => path.log.filter(e => e[0] == 'rect').reduce((n, e) => n + e.length - 1, 0)), expectedCounts);
						const ramp = root.querySelector('#color-ramp').style.background;
						assert.equal(Array.from(ramp.matchAll(/rgb\(/g)).length, constant ? 1 : size);
						if (!constant) {
							const legendStops = Array.from(ramp.matchAll(/(rgb\([^)]+\))\s+([\d.e+-]+)%/g));
							assert.deepEqual(legendStops.map(stop => stop[1].replace(/\s/g, '')), expectedPalette);
							const positions = legendStops.map(stop => Number(stop[2]) / 100);
							assert.equal(positions[0], 0);
							assert.equal(positions.at(-1), 1);
							positions.forEach((pos, i) => {
								const t = i / (size - 1);
								const expected = mode == 'sqrt' ? t ** 2 : mode == 'cbrt' ? t ** 3 : mode == 'log' ? (64 ** t - 1) / 63 : t;
								assert.ok(Math.abs(pos - expected) < 1e-12, `${mode}, ${size} colors, legend stop ${i}`);
								if (i > 0) assert.ok(pos > positions[i - 1]);
							});
						}
						assert.equal(demo.plot, u);
						assert.equal(u.data, data);
						assert.deepEqual([u.scales.x.min, u.scales.x.max, u.scales.y.min, u.scales.y.max], scales);
						u.setCursor({ left: u.valToPos(30000, 'x'), top: u.valToPos(1.5, 'y') });
						assert.equal(u.cursor.idxs[1], 0);
					}
				}
				assert.deepEqual(data, snapshot);
				slider.value = '11';
				slider.dispatchEvent(new Event('input'));
				await Promise.resolve();
				assert.deepEqual(paint().colors, stops.map(rgb => `rgb(${rgb.join(',')})`), '11 colors reproduce the original stops exactly');
				selectDataset(root, 'snapshot2');
				await Promise.resolve();
				assert.equal(slider.value, '11');
				assert.deepEqual(paint(demo.plot).colors, stops.map(rgb => `rgb(${rgb.join(',')})`));
				const latest = demo.plot;
				demo.destroy();
				demo = null;
				assert.equal(slider.disabled, true);
				latest.redraw = () => assert.fail('palette listener must be removed');
				slider.value = '32';
				slider.dispatchEvent(new Event('input'));
				assert.equal(output.data, '11');
			}
			finally { demo?.destroy(); root.remove(); }
		});
	}

	it('selects the heatmap frame and resolves reordered fields by name', async () => {
		const frames = [
			{ schema: { meta: { type: 'other' } } },
			{ schema: { meta: { type: 'heatmap-cells' }, fields: [
				{ name: 'count' }, { name: 'yMax' }, { name: 'xMax', config: { interval: 60000 } },
				{ name: 'yLayout' }, { name: 'yMin' },
			] }, data: { values: [[1, 2, 3, 4], [2, 4, 2, 8], [60000, 60000, 120000, 120000], [0, 0, 0, 0], [1, 2, 1, 4]] } },
		];
		const root = createDemoRoot();
		let demo;
		try {
			demo = createDemo(root, frames);
			await Promise.resolve();
			assert.deepEqual(demo.plot.data, [null, [[60000, 60000, 120000, 120000], [1, 2, 1, 4], [1, 2, 3, 4]]]);
			assert.equal(demo.plot.data[1][2], frames[1].data.values[0]);
		}
		finally { demo?.destroy(); root.remove(); }
	});

	for (const [seconds, label] of [[60, 'one-minute'], [1200, '20-minute'], [30, '30-second'], [90, '90-second'], [.5, '0.5-second']]) {
		it(`labels ${seconds}-second intervals accurately`, async () => {
			const interval = seconds * 1000;
						const frames = [cellsFrame([[interval, interval * 2], [1, 2], [2, 4], [3, 4]], {interval, unit: 's'})];
			const root = createDemoRoot();
			let demo;
			try {
				demo = createDemo(root, frames);
				await Promise.resolve();
				assert.equal(root.querySelector('#status').textContent,
					`2 cells · 2 ${label} intervals · log₂ Y · uniform-grid hover · no densification or exemplars`);
				if (seconds == 60) {
					const u = demo.plot;
					assertNativeTimeLabels(u);
					assert.deepEqual(u.axes[0].values(u, [0, interval], 0, 50, interval), ['12:00am\n1/1/70', '12:01am']);
					u.setCursor({ left: u.valToPos(30000, 'x'), top: u.valToPos(1.5, 'y') });
					assert.equal(root.querySelector('#hover').textContent, '12:00am 1/1/70–12:01am UTC · Y: 1 s–2 s · Count: 3');
				}
				const u = demo.plot;
				u.setCursor({ left: u.valToPos(interval / 2, 'x'), top: u.valToPos(1.5, 'y') });
				const timeRange = nativeTimeValues(u, [0, interval], 0, 0, interval).join('–').replace(/\n/g, ' ');
				assert.equal(root.querySelector('#hover').textContent, `${timeRange} UTC · Y: 1 s–2 s · Count: 3`);
			}
			finally { demo?.destroy(); root.remove(); }
		});
	}

	it('masks native log splits by the current sparse lattice even when frame updates preserve scale bounds', async () => {
		const root = createDemoRoot();
		const frames = [cellsFrame([[60000, 60000], [2, 16], [4, 32], [5, 8]])];
		const demo = createDemo(root, frames), u = demo.plot;
		try {
			await settleLayout();
			assertLogMask(u); // Whole powers only.
			const candidates = u.axes[1]._splits.slice();
			async function replace(lows, width) {
				demo.setFrame(adaptHeatmapFrame(oneColumn(lows.map(e => 2 ** e), lows.map(e => 2 ** (e + width)))));
				await settleLayout();
				assert.deepEqual([u.scales.y.min, u.scales.y.max], [2, 32]);
				assert.deepEqual(u.axes[1]._splits, candidates, 'data changes the mask, not the split positions');
			}
			await replace([1.125, 4.125], 1/16);
			assertLogMask(u, () => true); // The progression reaches half powers even though no occupied edge does.
			await replace([1.14, 4.14], 1/16);
			assertLogMask(u); // Same width, but the shifted progression misses the fractional ticks.
			await replace([1.5, 3.75], .75);
			assertLogMask(u, atEdges([1.5, 2.25, 3, 3.75, 4.5].map(e => 2 ** e)), 2 ** .75);
			await replace([1.5], 3);
			assertLogMask(u); // A single implicit row no longer establishes a progression.
		}
		finally { demo.destroy(); root.remove(); }
	});

	it('switches log bases without changing cells or colors and snaps log10 bounds to decades', async () => {
		const root = createDemoRoot();
		const select = root.querySelector('#y-scale');
		select.value = 'log10';
		root.querySelector('#color-scale').value = 'sqrt';
		const frames = [cellsFrame([[60000, 60000], [.125, 8], [.25, 16], [3, 4]], {unit: 's'})];
		let demo;
		try {
			demo = createDemo(root, frames);
			await Promise.resolve();
			const data = demo.plot.data, original = structuredClone(data);
			for (const [mode, base, bounds, label] of [
				['log10', 10, [.1, 100], 'log₁₀'],
				['log', 2, [.125, 16], 'log₂'],
				['log10', 10, [.1, 100], 'log₁₀'],
			]) {
				select.value = mode;
				select.dispatchEvent(new Event('change'));
				await Promise.resolve();
				const u = demo.plot;
				assert.equal(u.scales.y.distr, 3);
				assert.equal(u.scales.y.log, base);
				assert.deepEqual([u.scales.y.min, u.scales.y.max], bounds);
				assert.equal(u.data, data);
				assert.deepEqual(data, original);
				assert.equal(root.querySelector('#color-scale').value, 'sqrt');
				assert.ok(root.querySelector('#status').textContent.includes(`${label} Y`));
				assert.equal(rectangles(u).length, 2);
				u.setCursor({ left: u.valToPos(30000, 'x'), top: u.valToPos(.1875, 'y') });
				assert.ok(root.querySelector('#hover').textContent.endsWith('Y: 125 ms–250 ms · Count: 3'));
				u.setSize({ width: 777, height: 640 });
				u.setScale('y', { min: .2, max: 10 });
				await Promise.resolve();
				assert.deepEqual([u.scales.y.min, u.scales.y.max], [.2, 10]);
				root.querySelector('#set-data').click();
				await Promise.resolve();
				assert.deepEqual([u.scales.y.min, u.scales.y.max], bounds);
				assert.deepEqual([u.width, u.height], [777, 640]);
				assert.equal(u.scales.y._axisY, false, 'log scales do not use linear tick-aware ranging');
			}
		}
		finally { demo?.destroy(); root.remove(); }
	});

	for (const initialMode of colorModes) {
		it(`positions legend colors on a linear count domain, starting with ${initialMode}`, async () => {
			const root = createDemoRoot();
			const select = root.querySelector('#color-scale');
			select.value = initialMode;
			const frames = [cellsFrame([[60000, 120000], [1, 1], [2, 2], [1, 100]])];
			let demo;
			try {
				demo = createDemo(root, frames);
				await Promise.resolve();
				const u = demo.plot;
				const ramp = root.querySelector('#color-ramp');
				let colors;
				for (const mode of [initialMode, ...colorModes, 'linear']) {
					if (colors != null) {
						select.value = mode;
						select.dispatchEvent(new Event('change'));
						await Promise.resolve();
					}
					const stops = Array.from(ramp.style.background.matchAll(/(rgb\([^)]+\))\s+([\d.e+-]+)%/g));
					assert.equal(stops.length, 24);
					const positions = stops.map(stop => Number(stop[2]) / 100);
					assert.equal(positions[0], 0);
					assert.equal(positions.at(-1), 1);
					positions.forEach((pos, i) => {
						const t = mode == 'sqrt' ? Math.sqrt(pos) : mode == 'cbrt' ? Math.cbrt(pos) :
							mode == 'log' ? Math.log(1 + 99 * pos) / Math.log(100) : pos;
						assert.ok(Math.abs(t - i / 23) < 1e-12, `${mode} palette stop ${i}`);
						if (i > 0) assert.ok(pos > positions[i - 1]);
					});
					colors ??= stops.map(stop => stop[1]);
					assert.deepEqual(stops.map(stop => stop[1]), colors);
					assert.equal(root.querySelector('#color-min').textContent, '1');
					assert.equal(root.querySelector('#color-max').textContent, '100');
					assert.equal(demo.plot, u, 'changing the legend does not recreate the plot');
				}
				const background = ramp.style.background;
				const yScale = root.querySelector('#y-scale');
				yScale.value = 'linear';
				yScale.dispatchEvent(new Event('change'));
				await Promise.resolve();
				assert.equal(ramp.style.background, background, 'Y scale does not affect the count legend');
			}
			finally { demo?.destroy(); root.remove(); }
		});
	}

	it('uses a single legend color for a constant count domain in all color scales', async () => {
		const root = createDemoRoot();
		const frames = [cellsFrame([[60000], [1], [2], [3]])];
		let demo;
		try {
			demo = createDemo(root, frames);
			await Promise.resolve();
			for (const mode of colorModes) {
				const select = root.querySelector('#color-scale');
				select.value = mode;
				select.dispatchEvent(new Event('change'));
				await Promise.resolve();
				assert.equal(root.querySelector('#color-ramp').style.background.replace(/\s/g, ''), 'rgb(94,79,162)');
				assert.equal(root.querySelector('#color-min').textContent, '3');
				assert.equal(root.querySelector('#color-max').textContent, '3');
			}
		}
		finally { demo?.destroy(); root.remove(); }
	});

	it('formats duration ticks and matches tick strokes to gridlines across Y scales', async () => {
		const root = createDemoRoot();
		let demo;
		try {
			demo = createDemo(root, generateHeatmapCells({ columns: 2 }), {signed: oneColumn([-2, 1], [-1, 2], 's')});
			await Promise.resolve();
			const splits = [null, -2, -.25, -.001, -1e-6, -0, 0, 1e-9, 1e-6, .000125, .0009765625, .001, .125, 1, 1.23456, 12];
			const expected = [null, '-2 s', '-250 ms', '-1 ms', '-1 µs', '0 s', '0 s', '0.001 µs', '1 µs', '125 µs', '977 µs', '1 ms', '125 ms', '1 s', '1.23 s', '12 s'];
			for (const mode of ['log', 'log10', 'linear', 'asinh']) {
				const select = root.querySelector('#y-scale');
				select.value = mode;
				select.dispatchEvent(new Event('change'));
				await Promise.resolve();
				const u = demo.plot;
				assert.deepEqual(u.axes[1].values(u, splits), expected);
				for (let i = 0; i < u.axes.length; i++) {
					const axis = u.axes[i];
					assert.equal(axis.ticks.width, axis.grid.width);
					assert.equal(axis.ticks.stroke(u, i), axis.grid.stroke(u, i));
					const [incr, space] = axis._found;
					assert.deepEqual(axis.ticks.filter(u, axis._splits, i, space, incr), axis.grid.filter(u, axis._splits, i, space, incr));
				}
			}
			selectDataset(root, 'signed');
			await Promise.resolve();
			const labels = demo.plot.axes[1]._values.filter(v => v != null);
			assert.ok(labels.some(v => v.startsWith('-')));
			assert.ok(labels.includes('0 s'));
		}
		finally { demo?.destroy(); root.remove(); }
	});

	it('refreshes the active range and formats hover bounds across units and signed data', async () => {
		const low = 2 ** -10, high = 2 ** -9, middle = (low + high) / 2;
		const root = createDemoRoot();
		let demo;
		try {
			// Two widths distinguish the geometric grid from one repeated uniform interval.
			demo = createDemo(root, [oneColumn([low / 2, low], [low, high], 's')], {signed: oneColumn([-high, low / 2, low], [-low, low, high], 's')});
			await Promise.resolve();
			const select = root.querySelector('#y-scale');
			const hover = (y, expected) => {
				const u = demo.plot;
				u.setCursor({ left: u.valToPos(30000, 'x'), top: u.valToPos(y, 'y') });
				assert.ok(root.querySelector('#hover').textContent.endsWith(` · Y: ${expected} · Count: 3`));
			};
			for (const mode of ['log', 'log10', 'linear', 'asinh', 'log']) {
				select.value = mode;
				select.dispatchEvent(new Event('change'));
				await Promise.resolve();
				const u = demo.plot;
				for (const [lo, hi, label] of [[.0005, .001, '500 µs–1 ms'], [.5, 1, '500 ms–1 s']]) {
					demo.setFrame(adaptHeatmapFrame(oneColumn([lo / 2, lo], [lo, hi], 's')));
					await Promise.resolve();
					const linear = rangeY(0, hi, u.bbox.height / u.pxRatio);
					assert.deepEqual([u.scales.y.min, u.scales.y.max], mode.startsWith('log') ? uPlot.rangeLog(lo / 2, hi, mode == 'log10' ? 10 : 2, true) :
						mode == 'asinh' ? uPlot.rangeAsinh(0, hi, 2, true) : [linear.min, linear.max]);
					assert.equal(rectangles(u).length, 1);
					hover((lo + hi) / 2, label);
				}
			}
			selectDataset(root, 'signed');
			await Promise.resolve();
			assert.equal(select.value, 'asinh');
			assert.deepEqual([demo.plot.scales.y.min, demo.plot.scales.y.max], uPlot.rangeAsinh(-high, high, 2, true));
			assert.equal(rectangles(demo.plot).length, 2);
			hover(-middle, '-1.95 ms–-977 µs');
			hover(middle, '977 µs–1.95 ms');
			selectDataset(root, 'synthetic');
			await Promise.resolve();
			select.value = 'log';
			select.dispatchEvent(new Event('change'));
			await Promise.resolve();
			assert.deepEqual([demo.plot.scales.y.min, demo.plot.scales.y.max], uPlot.rangeLog(low / 2, high, 2, true));
			hover(middle, '977 µs–1.95 ms');
		}
		finally { demo?.destroy(); root.remove(); }
	});

	it('snaps asinh ranges to magnitudes and keeps outer gridlines beyond every cell', async () => {
		const root = createDemoRoot();
		root.querySelector('#y-scale').value = 'asinh';
		const positive = oneColumn([2 ** -17, 2 ** 3.625], [2 ** -16.875, 2 ** 3.75]);
		const signedFrame = oneColumn([-(2 ** 3.75), 2 ** -17, 2 ** 3.625], [-(2 ** 3.625), 2 ** -16.875, 2 ** 3.75]);
		let demo;
		try {
			demo = createDemo(root, [positive], {signed: signedFrame});
			await Promise.resolve();
			for (const signed of [false, true]) {
				if (signed) {
					selectDataset(root, 'signed');
					await Promise.resolve();
				}
				const u = demo.plot;
				for (const height of [200, 560, 1200]) {
					u.setSize({ width: 1000, height });
					await Promise.resolve();
					assert.deepEqual([u.scales.y.min, u.scales.y.max], [signed ? -16 : 0, 16]);
					const axis = u.axes[1], [incr, space] = axis._found;
					const ticks = axis.grid.filter(u, axis._splits, 1, space, incr).filter(v => v != null);
					assert.equal(ticks[0], signed ? -16 : 0);
					assert.equal(ticks.at(-1), 16);
					const [, lo, hi] = (signed ? signedFrame : positive).data.values;
					assert.ok(lo.every(v => v >= ticks[0]));
					assert.ok(hi.every(v => v <= ticks.at(-1)));
				}
			}
		}
		finally { demo?.destroy(); root.remove(); }
	});

	it('uses tick-aware linear bounds through resize, signed data, zoom, and reset', async () => {
		const root = createDemoRoot();
		root.querySelector('#y-scale').value = 'linear';
		let demo;
		try {
			demo = createDemo(root, [oneColumn([4, 8], [8, 16])], {signed: oneColumn([-16, 4, 8], [-8, 8, 16])});
			await Promise.resolve();
			for (const signed of [false, true]) {
				if (signed) {
					selectDataset(root, 'signed');
					await Promise.resolve();
				}
				const u = demo.plot;
				const check = () => {
					const expected = rangeY(signed ? -16 : 0, 16, u.bbox.height / u.pxRatio);
					assert.deepEqual([u.scales.y.min, u.scales.y.max], [expected.min, expected.max]);
					assert.deepEqual([u.axes[1]._splits[0], u.axes[1]._splits.at(-1)], [expected.min, expected.max]);
					assert.ok(expected.min <= (signed ? -16 : 0) && expected.max >= 16);
					assert.equal(rectangles(u).length, signed ? 2 : 1);
				};
				let scans = 0;
				const scan = u.scales.y.scan;
				u.scales.y.scan = (...args) => { scans++; return scan(...args); };
				for (const height of [200, 560, 1200, 560]) {
					u.setSize({ width: 1000, height });
					await Promise.resolve();
					check();
				}
				assert.equal(scans, 0, 'resize reuses prepared bounds');
				u.setScale('y', { min: 7, max: 10 });
				await Promise.resolve();
				u.setSize({ width: 800, height: 400 });
				await Promise.resolve();
				assert.deepEqual([u.scales.y.min, u.scales.y.max], [7, 10]);
				u.setScale('y', { min: null, max: null });
				await Promise.resolve();
				check();
				root.querySelector('#set-data').click();
				await Promise.resolve();
				check();

				demo.setFrame(adaptHeatmapFrame(oneColumn([16, 32], [32, 64])));
				u.setSize({ width: 800, height: 600 });
				await Promise.resolve();
				const replaced = rangeY(0, 64, u.bbox.height / u.pxRatio);
				assert.deepEqual([u.scales.y.min, u.scales.y.max], [replaced.min, replaced.max]);
			}
		}
		finally { demo?.destroy(); root.remove(); }
	});

	for (const xGapProbability of [.5, 1]) {
		it(`keeps generated column gaps empty through zoom and setData (p=${xGapProbability})`, { timeout: 15000 }, async function() {
			const options = { seed: 1, columns: 16, start: 0, interval: 60000 };
			// Keep adjacent dense buckets and sparse fast buckets without a quadratic full-Y oracle.
			const buckets = new Set([-84, -83, -60, -59, -58, -57].map(exponent => 2 ** (exponent / 8)));
			const selectBuckets = values => values.map(facet => facet.filter((_, i) => buckets.has(values[1][i])));
			const frames = generateHeatmapCells({ ...options, xGapProbability });
			const source = frames[0].data.values = selectBuckets(frames[0].data.values);
			const full = selectBuckets(generateHeatmapCells(options)[0].data.values);
			assert.equal(new Set(full[1]).size, buckets.size);
			assert.ok(full[0].length < options.columns * buckets.size, 'retained buckets include missing Y cells');
			const present = new Set(source[0]);
			const missing = Array.from({ length: options.columns }, (_, col) => col)
				.filter(col => !present.has((col + 1) * options.interval));
			assert.deepEqual(missing, xGapProbability == .5 ? [1, 2, 9, 10, 14] : Array.from({ length: 14 }, (_, i) => i + 1));
			assert.deepEqual(source, full.map(values => values.filter((_, i) => present.has(full[0][i]))));
			const root = createDemoRoot();
			let demo;
			try {
				demo = createDemo(root, frames);
				await Promise.resolve();
				const u = demo.plot;
				assert.deepEqual([u.scales.x.min, u.scales.x.max], [0, options.columns * options.interval]);
				assert.ok(root.querySelector('#status').textContent.startsWith(`${source[0].length.toLocaleString()} cells · 16 one-minute intervals`));

				function check() {
					const { left, top, width, height } = u.bbox;
					const px = v => paintedEdge(u, 'x', v);
					const py = v => paintedEdge(u, 'y', v);
					// Project source bounds independently of the plugin's grid and color-grouped paths.
					const boxes = source[0].map((time, id) => {
						const x = px(time - options.interval), y = py(source[2][id]);
						return { id, rect: [x, y, px(time) - x, py(source[1][id]) - y] };
					}).filter(({ rect: [, , w, h] }) => w > 0 && h > 0);
					const drawn = rectangles(u);
					assertCoverage(drawn, boxes.map(b => b.rect));
					const hit = (x, y, expected) => {
						u.setCursor({ left: (x - left) / u.pxRatio, top: (y - top) / u.pxRatio });
						assert.equal(u.cursor.dataIdx(u, 1), expected, `canvas (${x}, ${y})`);
					};
					const matches = (x, y) => boxes.filter(({ rect: [l, t, w, h] }) => x >= l && x <= l + w && y >= t && y <= t + h);
					let shared = 0, fallback = 0;
					for (const { id, rect: [x, y, w, h] } of boxes) {
						hit(x + w / 2, y + h / 2, id);
						// Projected canvas bounds are inclusive; the last matching source wins.
						for (const delta of [-.25, 0, .25]) {
							for (const [qx, qy] of [[x + delta, y + h / 2], [x + w + delta, y + h / 2],
								[x + w / 2, y + delta], [x + w / 2, y + h + delta]]) {
								if (qx >= left && qx <= left + width && qy >= top && qy <= top + height)
									hit(qx, qy, matches(qx, qy).at(-1)?.id ?? null);
							}
						}
						const edge = matches(x + w, y + h / 2);
						if (edge.some(b => source[0][b.id] > source[0][id])) {
							assert.ok(edge.at(-1).id > id, 'later column wins the shared edge');
							shared++;
						}
						if (missing.includes(source[0][id] / options.interval) && x + w < left + width) {
							hit(x + w, y + h / 2, id);
							hit(x + w + .25, y + h / 2, null);
							fallback++;
						}
					}
					if (xGapProbability == .5) assert.ok(shared > 0, 'probed shared edges of retained columns');
					if (u.scales.x.min == 0 || xGapProbability == .5) assert.ok(fallback > 0, 'earlier cell still hits at an edge bordering a gap');
					let gaps = 0;
					for (const col of missing) {
						if (col * options.interval < u.scales.x.min || (col + 1) * options.interval > u.scales.x.max) continue;
						const l = px(col * options.interval), r = px((col + 1) * options.interval);
						assert.ok(drawn.every(([x, , w]) => x + w <= l || x >= r), `no paint inside column ${col}`);
						// Use occupied ungapped buckets so misses cannot be explained by sparse Y rows.
						full[0].forEach((time, i) => {
							if (time == (col + 1) * options.interval)
								hit((l + r) / 2, (py(full[1][i]) + py(full[2][i])) / 2, null);
						});
						gaps++;
					}
					assert.ok(gaps > 1, 'probed multiple absent columns');
				}

				check();
				u.setScale('x', { min: 7 * options.interval, max: 16 * options.interval });
				await Promise.resolve();
				check();
				root.querySelector('#set-data').click();
				await Promise.resolve();
				check();
			}
			finally { demo?.destroy(); root.remove(); }
		});
	}

	it('renders all generated source cells with the existing controls', { timeout: 15000 }, async function() {
		// Keep a month-long date range with only 64 columns.
		const frames = generateHeatmapCells({ columns: 64, interval: 12 * 60 * 60 * 1000 });
		const frame = frames.find(f => f.schema.meta?.type == 'heatmap-cells');
		const [xs, y0, y1, counts] = frame.data.values;
		const root = createDemoRoot();
		let demo;
		try {
			demo = createDemo(root, frames);
			await Promise.resolve();
			const u = demo.plot;
			assert.equal(new Set(xs).size, 64);
			const interval = frame.schema.fields[0].config.interval;
			const minX = xs.reduce((a, b) => Math.min(a, b), Infinity);
			const maxX = xs.reduce((a, b) => Math.max(a, b), -Infinity);
			const minY = y0.reduce((a, b) => Math.min(a, b), Infinity);
			const maxY = y1.reduce((a, b) => Math.max(a, b), -Infinity);
			assert.deepEqual(u.data[1].map(facet => facet.length), [xs.length, xs.length, xs.length]);
			assert.equal(u.data[1][1], y0);
			assert.equal(u.data[1][2], counts);
			assert.deepEqual(u.data[1][0], xs);
			assert.deepEqual([u.scales.x.min, u.scales.x.max], [minX - interval, maxX]);
			assert.deepEqual([u.scales.y.min, u.scales.y.max], uPlot.rangeLog(minY, maxY, 2, true));
			assert.ok(root.querySelector('#status').textContent.startsWith(`${xs.length.toLocaleString()} cells · 64 720-minute intervals`));
			const start = u.scales.x.min, end = u.scales.x.max;
			assertNativeTimeLabels(u);
			for (const control of root.querySelectorAll('select, input, button'))
				assert.equal(control.disabled, false, control.id);
			const drawn = rectangles(u);
			assert.ok(drawn.length > 0);
			const [x, y, w, h] = drawn[Math.floor(drawn.length / 2)];
			u.setCursor({ left: (x + w / 2 - u.bbox.left) / u.pxRatio, top: (y + h / 2 - u.bbox.top) / u.pxRatio });
			assert.notEqual(u.cursor.dataIdx(u, 1), null);
			root.querySelector('#set-data').click();
			await Promise.resolve();
			assert.deepEqual(rectangles(u), drawn);
			for (const span of [86400000, 86399000, 3600000, 60000, 1000]) {
				u.setScale('x', { min: start, max: start + span });
				await Promise.resolve();
				assertNativeTimeLabels(u);
			}
			u.setScale('x', { min: start, max: end });
			await Promise.resolve();
			assertNativeTimeLabels(u);
		}
		finally { demo?.destroy(); root.remove(); }
	});
});
