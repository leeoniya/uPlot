import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../../scripts/instrument.mjs';
import uPlot from '../../src/uPlot.js';
import { rangeY } from '../../src/rangeY.js';
import { timeAxisVals, timeAxisStamps, _timeAxisStampsMs, binIncrs, log10ExpIncrs, logAxisSplits, yAxisOpts } from '../../src/opts.js';
import { generateHeatmapCells } from '../../demos/lib/heatmapCellsData.js';
import { createDemo } from '../../demos/heatmap-cells.js';
import { adaptHeatmapFrame } from '../../demos/lib/heatmapFrameAdapters.js';
import Flatbush from '../../demos/lib/flatbush.js';

import { paintedEdge, subpixelColumn } from '../helpers/heatmap-edges.mjs';
import { cellsFrame } from '../helpers/heatmap-frames.mjs';
import { createDemoRoot } from '../helpers/heatmap-demo.mjs';
import { installRasterCanvas } from '../helpers/heatmap-raster-canvas.mjs';

const compactSize = {width: 320, height: 240};

// Keep the demo's vertical tick density unless the test only needs a few rows.
function geometryRoot(width = compactSize.width, height) {
	return createDemoRoot({width, height, colorCount: 11});
}

// Adjacent cells share edges. Project each distinct value once per layout, not once per cell.
function projectEdges(u, axis, snap = true) {
	const pixels = new Map();
	return value => {
		if (!pixels.has(value)) pixels.set(value, paintedEdge(u, axis, value, snap));
		return pixels.get(value);
	};
}

function bitmap(u) {
	const {width, height} = u.ctx.canvas;
	return u.ctx.getImageData(0, 0, width, height).data;
}

function pixel(u, x, y) {
	return u.ctx.getImageData(Math.floor(x), Math.floor(y), 1, 1).data;
}

function assertPainted(u, [x, y, w, h]) {
	// Check both ends of the visible strip, not just its midpoint.
	assert.ok(w > 0 && h > 0);
	for (const py of [Math.floor(y), Math.ceil(y + h) - 1])
		assert.ok(pixel(u, x + w / 2, py)[3] > 0, `expected paint at y=${py}`);
}

function near(actual, expected) {
	return Math.abs(actual - expected) <= 1e-12 * Math.max(1, Math.abs(expected));
}

function assertNear(actual, expected) {
	assert.ok(near(actual, expected), `expected ${actual} to be within floating-point tolerance of ${expected}`);
}

function assertHoverBox(u, [left, top, width, height], si = 1) {
	const canvas = u.root.querySelector('canvas');
	const sx = canvas.width / u.width, sy = canvas.height / u.height;
	const box = u.series[si].points.bbox(u, si);
	assertNear(box.left, left / sx - parseFloat(u.over.style.left));
	assertNear(box.top, top / sy - parseFloat(u.over.style.top));
	assertNear(box.width, width / sx);
	assertNear(box.height, height / sy);
}

const overlap = (p, start, end) => Math.max(0, Math.min(p + 1, end) - Math.max(p, start));

// Gapless boxes describe raster coverage. With gutters, opacity is the sum
// of the areas covered by the inset cells in each pixel.
function assertCoverage(u, boxes, gapped = false) {
	const {width, height} = u.ctx.canvas, {left, top} = u.bbox;
	const expected = new Float32Array(width * height);
	for (const [x, y, w, h] of boxes) {
		if (!(w > 0 && h > 0)) continue;
		for (let py = Math.floor(y); py < Math.ceil(y + h); py++) {
			const dy = gapped ? overlap(py, y, y + h) : overlap(py, top, top + u.bbox.height);
			for (let px = Math.floor(x); px < Math.ceil(x + w); px++) {
				const i = py * width + px;
				if (gapped) expected[i] += dy * overlap(px, x, x + w);
				else expected[i] = dy * overlap(px, left, left + u.bbox.width);
			}
		}
	}
	const actual = bitmap(u);
	for (let i = 0; i < expected.length; i++) {
		const alpha = Math.round(255 * expected[i]);
		if (Math.abs(actual[4 * i + 3] - alpha) > 1)
			assert.fail(`alpha at (${i % width}, ${Math.floor(i / width)}): expected ${alpha}, got ${actual[4 * i + 3]}`);
	}
}

function assertOrdinalPaint(u, step, rightOffset, bottomOffset) {
	const [xs, ys] = u.data[1];
	const snapX = u.valToPos(xs[0], 'x', true) - u.valToPos(xs[0] - step, 'x', true) >= 1;
	const px = projectEdges(u, 'x', snapX), py = projectEdges(u, 'y');
	const boxes = xs.map((x, i) => {
		const right = x + rightOffset, bottom = ys[i] - bottomOffset;
		const l = px(right - step), r = px(right), top = py(bottom + 1);
		const center = subpixelColumn(u.valToPos(right - step, 'x', true), u.valToPos(right, 'x', true), l, r);
		return [center ?? l, top, center == null ? r - l : 1, py(bottom) - top];
	});
	assertCoverage(u, boxes);
}

function assertColumnPaint(u, ranges) {
	const {left, width} = u.bbox;
	const py = projectEdges(u, 'y');
	assertCoverage(u, ranges.map(([lo, hi]) => [left, py(hi), width, py(lo) - py(hi)]));
}

function columnFrame(counts) {
	return cellsFrame([counts.map((_, i) => (i + 1) * 60000), counts.map(() => 1), counts.map(() => 2), counts]);
}

function legendColors(root) {
	return Array.from(root.querySelector('#color-ramp').style.background.matchAll(/rgb\([^)]+\)/g), m => m[0].replace(/\s/g, ''));
}

function checkColumnColors(u, colors, indices) {
	indices.forEach((index, i) => {
		const x = u.valToPos((i + .5) * 60000, 'x', true), y = u.valToPos(1.5, 'y', true);
		const [r, g, b, a] = pixel(u, x, y);
		assert.equal(a, 255);
		assert.equal(`rgb(${r},${g},${b})`, colors[index], `column ${i}, palette index ${index}`);
	});
}

const colorModes = ['linear', 'sqrt', 'cbrt', 'log'];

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

	beforeEach(t => installRasterCanvas(t));
	const firstTime = 1780392720000;
	const lastTime = firstTime + 30 * 60000;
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

	function changeYScale(root, value) {
		const select = root.querySelector('#y-scale');
		assert.equal(select.disabled, false);
		assert.equal(select.querySelector(`option[value="${value}"]`).disabled, false);
		select.value = value;
		select.dispatchEvent(new Event('change'));
	}

	function selectYScale(root, value) {
		changeYScale(root, value);
		return settleLayout();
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
	const snapshot1 = fixtureFrame('snapshot1'), snapshot2 = fixtureFrame('snapshot2');
	const xyDatasets = ['xyDense', 'xySparse', 'xyBounds'];

	function oneColumn(lo, hi, unit) {
		return cellsFrame([lo.map(() => 60000), lo, hi, lo.map(() => 3)], {unit});
	}

	function demoFrames() {
		return [oneColumn([.001, .002], [.002, .004], 's')];
	}

	function takeSamples(frame, indices) {
		return {...frame, data: {values: frame.data.values.map(facet => indices.map(i => facet[i]))}};
	}

	// Keep actual cadence, endpoint columns, and any intermediate samples the control probes.
	function wideSample(frame, ...columns) {
		const last = frame.data.values[0].length - 1;
		return takeSamples(frame, [...new Set([0, 1, ...columns, last])].sort((a, b) => a - b));
	}

	function cellSample(frame, keep) {
		const indices = [];
		frame.data.values[0].forEach((x, i) => { if (keep(x, i)) indices.push(i); });
		return takeSamples(frame, indices);
	}

	function snapshotSample(frame) {
		// The first and third columns contain the narrow row and the two distinct upper buckets.
		return cellSample(frame, x => x === firstTime || x === firstTime + 120000 || x === lastTime);
	}

	it('switches synchronously from synthetic to both original snapshots and back', () => {

		const root = geometryRoot(320);
		const frames = [...demoFrames(), rows('ge', ['1', '4', '16'])];
		const select = root.querySelector('#dataset');
		const scale = root.querySelector('#y-scale');
		const logOptions = scale.querySelectorAll('option[value^="log"]');
		let demo;
		try {
			demo = createDemo(root, frames, {snapshot1, snapshot2});
			assert.ok(select, 'demo has a dataset selector');
			assert.deepEqual(Array.from(select.options, o => o.value), ['synthetic', 'snapshot1', 'snapshot2', 'classic', 'caddy', 'classicLog', 'classicMemory', 'otelClassic', 'otelNhcb', 'parity', 'parityZero', 'categorical', 'timeseries', ...xyDatasets]);
			assert.deepEqual(Array.from(select.options).filter(o => o.disabled).map(o => o.value), ['caddy', 'classicLog', 'classicMemory', 'otelClassic', 'otelNhcb', 'parity', 'parityZero', 'timeseries', ...xyDatasets]);
			assert.equal(select.value, 'synthetic');
			assert.equal(select.disabled, false);
			assert.equal(scale.value, 'log');
			assertOrdinalUnavailable(root);
			const original = demo.plot.data[1];

			for (const [source, fixture, size] of [['snapshot1', snapshot1, 204], ['snapshot2', snapshot2, 377]]) {
				if (source === 'snapshot2') changeYScale(root, 'linear'); // Also valid on the signed dataset, but not its default.
				selectDataset(root, source);
				const u = demo.plot;
				const [xs, lo, hi, counts] = fixture.data.values;
				assert.equal(xs.length, size);
				assert.deepEqual(u.data[1], [xs, lo, counts]);
				const zero = lo.indexOf(-1e-128), lastZero = lo.lastIndexOf(-1e-128);
				assert.deepEqual([xs[zero], hi[zero], counts[zero]], [firstTime, 1e-128, 0.9055555555555553]);
				assert.deepEqual([xs[lastZero], counts[lastZero]], [lastTime, 0.9166615741023662]);
				const positive = zero + 1;
				assert.deepEqual([lo[positive], hi[positive], counts[positive]], [firstPositive, 1, 0.5833333333333333]);
				if (source === 'snapshot2')
					assert.deepEqual([lo[zero - 1], hi[zero - 1], counts[zero - 1]], [-1, -firstPositive, counts[positive]]);
				// Switching installs both the data and its scale metadata before the next draw.
				assert.deepEqual(u.scales.x.scan(u, 'x').slice(0, 2), [firstTime - 60000, lastTime]);
				assert.equal(scale.value, source === 'snapshot1' ? 'log' : 'asinh');
				assertOrdinalUnavailable(root);
				if (source === 'snapshot2') assert.equal(u.scales.y.asinh(u, 'y'), firstPositive, 'the straddling bucket does not set the threshold');
				for (const option of logOptions) assert.equal(option.disabled, source === 'snapshot2');
				assert.equal(root.querySelectorAll('#plot canvas').length, 1);
			}
			selectDataset(root, 'synthetic');
			assert.equal(scale.value, 'log');
			assert.deepEqual(demo.plot.data[1], original);
			for (const option of logOptions) assert.equal(option.disabled, false);
			demo.destroy();
			demo = null;
			assert.equal(select.disabled, true);
			selectDataset(root, 'snapshot1');
			assert.equal(root.querySelectorAll('#plot canvas').length, 0);
		}
		finally { demo?.destroy(); root.remove(); }
	});

	it('keeps classic bucket edges and centered categories aligned through zoom, reset, and dataset changes', async () => {
		const root = geometryRoot(280, 260);
		const scale = root.querySelector('#y-scale');
		let demo;
		try {
			root.querySelector('#color-scale').value = 'sqrt';
			// Include every row and enough time bins for subpixel X edges at this width/DPR.
			// Keeping the distant last column would project 2,429 more empty bins on every zoom.
			const classic = takeSamples(fixtureFrame('classic'), [0, 1, 7, 84, 111, 529]);
			demo = createDemo(root, [classic], {duration: demoFrames()[0]});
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
				if (root.querySelector('#dataset').value !== source) selectDataset(root, source);
				const u = demo.plot;
				u.setPxRatio(1.5);
				await settleLayout();
				const centered = source === 'categorical';
				const columnWidth = u.bbox.width * xStep / (u.scales.x.max - u.scales.x.min);
				assert.equal(columnWidth < 1, !centered, 'only classic columns are subpixel');
				assertOrdinalPaint(u, xStep, centered ? .5 : 0, centered ? .5 : 1);
				assert.equal(scale.disabled, centered);
				assert.equal(scale.value, 'ordinal');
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
				fullRange('x', [1789840200000, 1789999200000]);
				fullRange('y', [0, 5]);
				assertNativeTimeLabels(demo.plot);
				ticks(1, [0, 1, 2, 3, 4, 5], ['-Inf', '1.0', '2.0', '4.0', '8.0', '+Inf']);
			}
			checkClassic();
			assert.equal(demo.plot.data[1][2].length, classic.data.values.slice(1).flat().filter(v => v > 0).length);
			await zoom(1789840500000, 1789844100000, 1.25, 3.75);
			assertNativeTimeLabels(demo.plot);
			ticks(1, [2, 3], ['2.0', '4.0']);
			const ordinal = demo.plot.axes[1];
			assert.deepEqual(ordinal.splits(demo.plot, 1, -3, -1.5, ...ordinal._found), [], 'no ordinal labels outside the source rows');
			await reset();
			checkClassic();

			await switchToOrdinal('categorical', 1);
			function checkCategorical() {
				assert.equal(demo.plot.scales.x.time, false);
				fullRange('x', [-.5, 2.5]);
				fullRange('y', [-.5, 2.5]);
				ticks(0, [0, 1, 2], ['GET', 'POST', 'DELETE']);
				ticks(1, [0, 1, 2], ['2xx', '4xx', '5xx']);
				assert.equal(root.querySelector('#status').textContent, '7 cells · 3 columns · 3 ordinal rows');
			}
			checkCategorical();
			const u = demo.plot, cells = u.data[1];
			assert.deepEqual(cells, [[0, 0, 0, 1, 1, 2, 2], [0, 1, 2, 0, 1, 0, 2], [25, 4, 1, 18, 3, 6, 2]]);
			let updates = 0;
			(u.hooks.setData ??= []).push(() => updates++);
			const button = root.querySelector('#set-data');
			for (let i = 1; i <= 2; i++) {
				const previous = u.data[1];
				cells[2][0] = 25 + i;
				button.click();
				assert.equal(updates, i);
				assert.equal(demo.plot, u);
				assert.notEqual(u.data[1], previous);
				cells.forEach((column, j) => assert.equal(u.data[1][j], column));
				assert.equal(root.querySelector('#color-max').textContent, String(25 + i));
			}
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

			selectDataset(root, 'duration');
			assert.equal(demo.plot.scales.x.time, true);
			assert.equal(scale.disabled, false);
			assert.equal(scale.value, 'log');
			assertOrdinalUnavailable(root);
		}
		finally { demo?.destroy(); root.remove(); }
	});

	it('uses wide-frame samples as centered row values and restores count labels on dataset change', async () => {
		const frame = wideSample(fixtureFrame('timeseries'));
		const first = Date.parse('2026-11-27T13:28:56.425Z'), step = 1200000;
		const times = [first, first + step, first + 17 * step];
		const series = frame.data.values.slice(1);
		const samples = times.flatMap((_, i) => series.map(values => values[i]));
		const root = geometryRoot(360);
		const legend = root.querySelector('#color-scale-label'), hover = root.querySelector('#hover');
		let demo;
		try {
			demo = createDemo(root, [frame]);
			assert.equal(root.querySelector('#dataset option[value="timeseries"]').disabled, false);
			await settleLayout();
			const u = demo.plot;
			assert.equal(root.querySelector('#y-scale').disabled, true);
			assert.equal(root.querySelector('#y-scale').value, 'ordinal');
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
			assert.equal(hover.textContent, `1:28pm 11/27/26–1:48pm UTC · Y: A-series1 · Value: ${Number(series[1][1].toPrecision(5))}`);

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
		const numericXY = ['xy-dense', 'xy-sparse', 'xy-bounds'].map(fixtureFrame);
		const dense = numericXY[0], samples = dense.data.values[2];
		// Keep all positive cells, plus empty corners and adjacent anchors defining the 40-unit grid.
		const empty = new Set([0, 1, 20, samples.length - 1]);
		numericXY[0] = cellSample(dense, (_, i) => samples[i] > 0 || empty.has(i));
		const [x0, x1, ys, , counts] = numericXY[2].data.values;
		const root = geometryRoot(360, 240);
		const scale = root.querySelector('#y-scale');
		// Start directly on the first XY source. Only the final switch needs a time axis.
		const [duration] = demoFrames();
		const demo = createDemo(root, [], {numericXY, snapshot1: null, snapshot2: null, duration});
		const select = root.querySelector('#dataset');
		const hover = (x, y) => hoverText(root, demo.plot, x, y);
		try {
			for (const source of xyDatasets) {
				assert.equal(select.querySelector(`option[value="${source}"]`).disabled, false);
				if (select.value !== source) selectDataset(root, source);
				const initial = demo.plot, dense = source === 'xyDense', inferred = source === 'xySparse';
				assert.deepEqual(initial.data[1], [inferred ? x1 : x0, ys, counts], source);
				assert.equal(initial.data[1][2].length, 12);
				assert.deepEqual([initial.scales.x.time, initial.scales.y.time, initial.scales.x.distr, initial.scales.y.distr], [false, false, 1, 1]);
				for (const [i, axis] of initial.axes.entries())
					assert.deepEqual(axis.values(initial, [280, 300], i, 0, 20), ['280', '300']);
				assertOrdinalUnavailable(root);
				assert.equal(scale.value, 'linear');
				assert.equal(scale.disabled, false);
				for (const option of scale.querySelectorAll('option[value^="log"]')) assert.equal(option.disabled, dense);
				assert.doesNotMatch(root.querySelector('#status').textContent, /ordinal/i);

				// Paint each XY format on a distinct supported scale rather than replaying the
				// same zoom and hover checks both before and after each plot recreation.
				if (!inferred) changeYScale(root, dense ? 'asinh' : 'log10');
				await settleLayout();
				const u = demo.plot, {x, y} = u.scales;
				assert.equal(y.distr, dense ? 4 : inferred ? 1 : 3);
				if (!dense && !inferred) assert.equal(y.log, 10);
				assert.deepEqual([x.min, x.max], dense ? [0, 800] : [inferred ? 100 : 120, 620]);
				assert.deepEqual([y.min, y.max], dense ? [0, 800] : [120, 620]);
				const peak = `${inferred ? 260 : 280}–${dense ? 320 : 300} · Y: 440–${dense ? 480 : 460} · Count: 81319`;
				assert.equal(hover(290, 450), peak);
				assert.doesNotMatch(hover(290, 390), /Count:/);
				if (dense) continue;

				u.setScale('x', { min: 240, max: 360 });
				u.setScale('y', { min: 380, max: 500 });
				await settleLayout();
				assert.deepEqual([x.min, x.max, y.min, y.max], [240, 360, 380, 500]);
				if (inferred) assert.equal(hover(270, 450), peak);
				else assert.doesNotMatch(hover(270, 450), /Count:/);

			}

			selectDataset(root, 'duration');
			await settleLayout();
			assert.equal(scale.disabled, false);
			assert.equal(scale.value, 'log');
			assertNativeTimeLabels(demo.plot);
			assert.deepEqual(demo.plot.axes[1].values(demo.plot, [.001, 1]), ['1 ms', '1 s']);
		}
		finally { demo.destroy(); root.remove(); }
	});

	for (const [name, columns, lower, hits] of [
		['classic-log', 399, [0, 1, 4, 16, 64, 256, 1024, 4096, 16384, 65536].map(n => n.toFixed(6)), [[0, 0, 177], [318, 9, 26]]],
		['classic-memory', 61, ['1995262314.968889', '2511886431.509593', '3162277660.168395', '3981071705.534992'], [[21, 0, 1], [9, 2, 12], [10, 2, 12], [60, 3, 19]]],
	]) {
		it(`renders ${name} ge bounds as ordinal edges on a uniform one-minute grid`, async () => {
			const frame = fixtureFrame(name), edges = [...lower, '+Inf'];
			const times = frame.data.values[0], step = frame.schema.fields[0].config.interval;
			assert.equal(step, 60000);
			assert.equal(times.length, columns);
			assert.ok(times.slice(1).every((v, i) => v - times[i] === step));

			// Resolve individual one-minute columns even for the 399-column fixture.
			const root = geometryRoot(480), demo = createDemo(root, [wideSample(frame, ...hits.map(([col]) => col))]);
			try {
				const u = demo.plot;
				u.setPxRatio(1.5);
				await settleLayout();
				assertOrdinalPaint(u, step, 0, 0); // ge names the lower edge, not the center or upper edge.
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

	function rows(kind, labels, column = 60000) {
		return {
			schema: {meta: {type: 'heatmap-rows'}, fields: [
				typeof column === 'string' ? {name: 'Host', type: 'string'} : {name: 'Time', type: 'time', config: {interval: 60000}},
				...labels.map(v => ({name: 'Value', type: 'number', labels: {[kind]: v}})),
			]},
			data: {values: [[column], ...labels.map((_, i) => [11 + i])]},
		};
	}

	function assertHoverMarker(u, marker, exemplar) {
		const markers = u.over.querySelectorAll('.u-cursor-pt');
		assert.equal(markers.length, 1);
		assert.ok(markers[0] === marker, 'reuse the shared marker');
		assert.ok(!marker.classList.contains('u-off'), 'the winning outline is visible');
		const style = marker.style;
		assert.equal(style.borderWidth, '1px');
		assert.equal(style.borderColor, 'white');
		assert.equal(style.background, 'transparent');

		const si = exemplar == null ? 1 : 2;
		const {left, top, width, height} = u.series[si].points.bbox(u, si);
		assert.ok(width > 0 && height > 0);
		const expected = [left, top, width, height];
		if (exemplar != null) {
			const [xs, ys] = u.data[2], radius = 3.5 * u.pxRatio;
			const x = u.valToPos(xs[exemplar], 'x', true), y = u.valToPos(ys[exemplar], 'y', true);
			assertHoverBox(u, [x - radius, y - radius, 2 * radius, 2 * radius], si);
		}
		const [x, y] = style.transform.match(/-?[\d.]+(?:e[+-]?\d+)?/gi).map(Number);
		const actual = [x + parseFloat(style.marginLeft), y + parseFloat(style.marginTop), parseFloat(style.width), parseFloat(style.height)];
		actual.forEach((v, i) => assert.ok(Math.abs(v - expected[i]) < 1e-5, `expected marker ${expected}, got ${actual}`));
	}

	function assertEmptyExemplars(u) {
		assert.equal(u.series.length, 3);
		assert.equal(u.series[2].label, 'Exemplars');
		assert.equal(u.data.length, 3);
		assert.deepEqual(u.data[2], [[], []]);
	}

	for (const kind of ['le', 'ge']) it(`toggles ${kind} exemplars in place and shows the cell or exemplar on the next cursor move`, async t => {
		const labels = ['1.0', '2.0', '3.0'];
		const root = geometryRoot(480, 240), source = rows(kind, labels);
		const demo = createDemo(root, [source]);
		const toggle = root.querySelector('#exemplars'), readout = root.querySelector('#hover');
		try {
			await settleLayout();
			const u = demo.plot, [, heatmap, scatter] = u.series, original = u.data[1];
			assert.equal(toggle.checked, false);
			assertEmptyExemplars(u);
			original[2][2] = 26;
			root.querySelector('#set-data').click();
			const cells = u.data[1], colorMax = root.querySelector('#color-max');
			assert.equal(colorMax.textContent, '26');
			cells[2][2] = 13; // A sibling update must not rescan the counts and publish this new maximum.
			assert.notEqual(cells, original);
			original.forEach((column, i) => assert.equal(cells[i], column));
			u.setScale('x', {min: 20000, max: 60000});
			u.setScale('y', {min: .25, max: 2.75});
			await settleLayout();

			const {mock} = t.mock.method(u, 'setData');
			async function clickToggle() {
				const before = mock.callCount();
				toggle.click();
				await settleLayout();
				assert.ok(demo.plot === u, 'toggling keeps the chart');
				assert.equal(u.series[1], heatmap);
				assert.equal(u.series[2], scatter);
				assert.equal(u.data[1], cells, 'keep the tuple installed by set-data');
				assert.equal(mock.callCount(), before + 1, 'one setData per checkbox change');
				const scatterData = mock.calls[before].arguments[0][2];
				if (toggle.checked) assert.equal(u.data[2], scatterData);
				else assert.ok(scatterData == null, 'core supplies the empty scatter columns');
				assert.deepEqual([u.scales.x.min, u.scales.x.max, u.scales.y.min, u.scales.y.max], [20000, 60000, .25, 2.75]);
				assert.equal(colorMax.textContent, '26', 'toggling must not reprepare the heatmap');
			}
			await clickToggle();
			const [times, centers] = u.data[2];
			assert.equal(u.tooltip.show, false);
			assert.equal(times.length, 40);
			assert.ok(centers.every(y => [0.5, 1.5, 2.5].includes(y)));
			const sample = centers.findIndex(y => y < 2); // Hover a bucket whose count did not change.
			assert.notEqual(sample, -1);
			const x = times[sample], y = centers[sample];
			assert.deepEqual([...pixel(u, u.valToPos(x, 'x', true), u.valToPos(y, 'y', true))], [255, 0, 255, 255]);
			const corner = {left: u.valToPos(x, 'x') + 3, top: u.valToPos(y, 'y') + 3};
			u.setCursor(corner);
			const idx = u.cursor.idxs[2];
			assert.notEqual(idx, null, 'the corner belongs to the square');
			assert.notEqual(u.cursor.idxs[1], null, 'the cell still reports its own hit');
			const marker = u.over.querySelector('.u-cursor-pt');
			assertHoverMarker(u, marker, idx);
			assert.ok(readout.textContent.includes(`Exemplar · ${new Date(times[idx]).toISOString()} · Value: `));
			assert.ok(readout.textContent.includes(` · ${kind}: ${labels[Math.floor(centers[idx])]} · `));
			assert.match(readout.textContent, /traceID: [0-9a-f]{32}$/);
			const eventText = readout.textContent, cell = u.cursor.idxs[1];
			const value = Number(/Value: ([^ ]+)/.exec(eventText)[1]);
			await clickToggle();
			assertEmptyExemplars(u);
			hoverText(root, u, x, y);
			assert.equal(u.cursor.idxs[2], null);
			assert.equal(u.cursor.idxs[1], cell);
			assert.ok(readout.textContent.endsWith(` · Count: ${cells[2][cell]}`));
			assertHoverMarker(u, marker, null);
			await clickToggle();
			u.setCursor(corner);
			assert.equal(u.cursor.idxs[2], idx);
			assert.equal(readout.textContent, eventText);
			assertHoverMarker(u, marker, idx);
			assert.match(hoverText(root, u, 30000, y), /Count: \d+$/);
			assertHoverMarker(u, marker, null);
			assert.equal(u.cursor.idxs[2], null);

			await selectYScale(root, 'linear');
			const [numericTimes, values] = demo.plot.data[2];
			assert.deepEqual(numericTimes, times);
			assert.equal(values[idx], value, 'numeric Y uses the same raw measurement as the readout');
			await selectYScale(root, 'log');
			assert.equal(demo.plot.data[2][0], numericTimes, 'numeric scales reuse the generated events');
			toggle.click();
			await settleLayout();
			assertEmptyExemplars(demo.plot);
		}
		finally { demo.destroy(); root.remove(); }
	});

	function parityExemplarFrame() {
		const frame = fixtureFrame('parity'), xs = frame.data.values[0], step = 30000;
		// Keep the early Y peak and the final ten intervals sampled for exemplars. The
		// preceding column's right endpoint is also eligible, exactly at the cutoff.
		const second = xs[0] + step, cutoff = xs.at(-1) - 10 * step;
		return cellSample(frame, x => x <= second || x >= cutoff);
	}

	it('matches parity Log₂ exemplar hits to the painted squares at fractional DPR', async () => {
		// Keep the horizontal separation of the seeded events without a page-height bitmap.
		const root = geometryRoot(1864, 240), demo = createDemo(root, {parity: parityExemplarFrame()});
		try {
			root.querySelector('#exemplars').click();
			await settleLayout();
			const u = demo.plot, readout = root.querySelector('#hover');
			assert.equal(root.querySelector('#y-scale').value, 'log');
			const marker = u.over.querySelector('.u-cursor-pt');
			for (const dpr of [0.8, 1.25, 1.5]) {
				u.setPxRatio(dpr);
				await settleLayout();
				const [xs, ys] = u.data[2], canvas = u.ctx.canvas, radius = 3.5 * dpr;
				const sx = canvas.width / u.width, sy = canvas.height / u.height;
				const style = u.over.style, left = parseFloat(style.left), top = parseFloat(style.top);
				const right = left + parseFloat(style.width);
				const centers = xs.map((x, i) => [u.valToPos(x, 'x', true), u.valToPos(ys[i], 'y', true)]);
				assert.equal(centers.length, 40);
				for (const [cx, cy] of centers) {
					assert.deepEqual([...pixel(u, cx, cy)], [255, 0, 255, 255]);
					for (const [dx, dy] of [[0, 0], [-3, -3], [3, 3], [4, 0], [0, -4]]) {
						const x = Math.round(cx / sx + dx), y = Math.round(cy / sy + dy);
						if (x >= right) continue; // The last square crosses the plot edge.
						let expected = null, nearest = Infinity;
						for (let i = 0; i < centers.length; i++) {
							const ax = x * sx - centers[i][0], ay = y * sy - centers[i][1], d = ax * ax + ay * ay;
							if (Math.abs(ax) <= radius && Math.abs(ay) <= radius && d <= nearest) { expected = i; nearest = d; }
						}
						u.over.dispatchEvent(new MouseEvent('mousemove', {clientX: u.rect.left + x - left, clientY: u.rect.top + y - top}));
						assert.equal(u.cursor.idxs[2], expected, `CSS (${x}, ${y}), DPR ${dpr}`);
						assert.equal(readout.textContent.startsWith('Exemplar ·'), expected != null);
						if (dx === 0 && dy === 0 && expected != null) assertHoverMarker(u, marker, expected);

					}
				}
			}
		}
		finally { demo.destroy(); root.remove(); }
	});

	it('switches between a parity cell and two exemplars without focus, drawing or rebuilding the hover index', async t => {
		const root = geometryRoot(1864, 240), demo = createDemo(root, {parity: parityExemplarFrame()});
		try {
			root.querySelector('#exemplars').click();
			const u = demo.plot, readout = root.querySelector('#hover');
			const probes = {
				draw: t.mock.fn(),
				heatmapPoints: t.mock.method(u.series[1].points, 'paths'),
				scatterPoints: t.mock.method(u.series[2].points, 'paths'),
				indexAdd: t.mock.method(Flatbush.prototype, 'add'),
				indexFinish: t.mock.method(Flatbush.prototype, 'finish'),
			};
			u.hooks.draw.push(probes.draw);
			await settleLayout();
			// The first lookup finishes the index before we measure subsequent moves.
			u.setCursor({left: 1, top: 1});
			await settleLayout();
			for (const [name, probe] of Object.entries(probes)) {
				assert.ok(probe.mock.callCount() > 0, `setup exercised ${name}`);
				probe.mock.resetCalls();
			}

			assert.equal(u.focus.prox, -1);
			assert.equal(u.cursor.x, false);
			assert.equal(u.cursor.y, false);
			assert.equal(u.cursor.points.one, true);
			const marker = u.over.querySelector('.u-cursor-pt');
			// The fixed-seed pair at 00:15:41 and 00:15:44 UTC shares a 30-second column and a Y bucket.
			const [times, values] = u.data[2], left = Date.UTC(2024, 0, 1, 0, 15, 30);
			const y = u.valToPos(Math.sqrt(values[6] * values[7]), 'y');
			const states = [];
			for (let x = Math.ceil(u.valToPos(left, 'x')) + 2; x < u.valToPos(left + 30000, 'x') - 2; x++) {
				u.over.dispatchEvent(new MouseEvent('mousemove', {clientX: u.rect.left + x, clientY: u.rect.top + y}));
				await settleLayout();
				const [, cell, exemplar] = u.cursor.idxs;
				assertHoverMarker(u, marker, exemplar);
				const state = {cell, exemplar, text: readout.textContent};
				if (exemplar !== states.at(-1)?.exemplar) states.push(state);
				else assert.deepEqual(state, states.at(-1));
			}
			assert.deepEqual(states.map(s => s.exemplar), [null, 6, 7, null]);
			assert.notEqual(states[0].cell, null);
			assert.ok(states[0].text.endsWith(` · Count: ${u.data[1][2][states[0].cell]}`));
			assert.deepEqual(states[3], states[0]);
			for (const {cell, exemplar, text} of states.slice(1, 3)) {
				assert.equal(cell, states[0].cell);
				assert.ok(text.startsWith(`Exemplar · ${new Date(times[exemplar]).toISOString()}`));
			}
			for (const [name, probe] of Object.entries(probes))
				assert.equal(probe.mock.callCount(), 0, `mousemove must not call ${name}`);
		}
		finally { demo.destroy(); root.remove(); }
	});

	it('replaces native exemplars with the heatmap frame and skips incompatible datasets', async () => {
		const root = geometryRoot(), demo = createDemo(root, demoFrames());
		const toggle = root.querySelector('#exemplars');
		try {
			toggle.click();
			await settleLayout();
			const u = demo.plot, points = u.data[2], [times, values] = points;
			assert.match(hoverText(root, u, times[0], values[0]), /^Exemplar · /);
			const eventText = root.querySelector('#hover').textContent;
			assert.doesNotMatch(eventText, / · le:/);
			const marker = u.over.querySelector('.u-cursor-pt'), exemplar = u.cursor.idxs[2];
			assertHoverMarker(u, marker, exemplar);
			u.setSeries(2, {show: false});
			await settleLayout();
			u.setCursor({left: u.valToPos(times[0], 'x') + 1, top: u.valToPos(values[0], 'y')});
			assert.match(root.querySelector('#hover').textContent, /Count: /);
			assertHoverMarker(u, marker, null);
			u.setSeries(2, {show: true});
			await settleLayout();
			assert.equal(hoverText(root, u, times[0], values[0]), eventText);
			assertHoverMarker(u, marker, exemplar);
			u.redraw(false, false);
			await settleLayout();
			assert.equal(u.data[2], points);
			root.querySelector('#set-data').click();
			await settleLayout();
			assert.equal(u.data[2], points, 'reapplying cached heatmap columns reuses the exemplar tuple');
			const next = demoFrames()[0];
			next.data.values[0] = next.data.values[0].map(t => t + 600000);
			demo.setFrame(next);
			await settleLayout();
			assert.deepEqual(demo.plot.data[2][0], times.map(t => t + 600000));
			assert.deepEqual(demo.plot.data[2][1], values);
			const text = hoverText(root, demo.plot, times[1] + 600000, values[1]);
			assert.ok(text.startsWith(`Exemplar · ${new Date(times[1] + 600000).toISOString()}`));
			demo.setFrame(rows('ge', ['1', '4', '16'], 'host-a')); // Categorical X has no event timestamps.
			assert.equal(toggle.disabled, true);
			assertEmptyExemplars(demo.plot);
			await settleLayout();
			assert.match(hoverText(root, demo.plot, 0, 2), /Count: 11$/);
		}
		finally { demo.destroy(); root.remove(); }
	});

	it('adapts row values once per bucket representation change', async () => {
		const source = rows('ge', ['1', '4', '16']);
		let reads = 0, count = 12;
		Object.defineProperty(source.data.values[2], 0, {get() { reads++; return count; }});
		const root = geometryRoot(), demo = createDemo(root, [source]);
		try {
			assert.deepEqual(demo.plot.data[1], [[60000, 60000, 60000], [0, 1, 2], [11, 12, 13]]);
			assert.equal(reads, 1, 'initial ordinal frame');
			count = 0;
			changeYScale(root, 'linear');
			assert.equal(reads, 2, 'switch to numeric coordinates');
			const cells = demo.plot.data[1];
			assert.deepEqual(cells, [[60000, 60000], [1, 16], [11, 13]]);

			count = 42;
			changeYScale(root, 'log');
			assert.equal(demo.plot.data[1], cells);
			root.querySelector('#set-data').click();
			await settleLayout();
			cells.forEach((column, i) => assert.equal(demo.plot.data[1][i], column));
			assert.deepEqual(cells[2], [11, 13]);
			assert.equal(reads, 2, 'numeric scale changes and reapplication reuse the cells');

			source.schema.fields[2].labels.ge = '3';
			changeYScale(root, 'ordinal');
			assert.equal(reads, 3, 'switch back to ordinal coordinates');
			assert.deepEqual(demo.plot.data[1], [[60000, 60000, 60000], [0, 1, 2], [11, 42, 13]]);
			assert.equal(root.querySelector('#y-scale').disabled, true, 'ordinal switch rechecks current numeric capabilities');
		}
		finally { demo.destroy(); root.remove(); }
	});

	it('keeps rebuilt ordinal cells when live bucket edges no longer support a numeric switch', async () => {
		const source = rows('ge', ['1', '4', '16']);
		const root = geometryRoot(), demo = createDemo(root, [source]);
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

	it('reports the updated ordinal count without reading occupied rows during preparation', async () => {
		const root = geometryRoot(), demo = createDemo(root, [rows('ge', ['1', '4', '16'])]);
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
			assert.match(hoverText(root, u, 31000, .5), /Count: 29$/);
			assert.equal(u.cursor.idxs[1], 0);
		}
		finally { demo.destroy(); root.remove(); }
	});

	it('rebuilds from the replacement source but reuses prepared frames on scale changes', async () => {
		const source = rows('ge', ['1', '4', '16']), replacement = structuredClone(source);
		const root = geometryRoot(), demo = createDemo(root, [source]);
		const scale = root.querySelector('#y-scale');
		try {
			changeYScale(root, 'linear');
			replacement.data.values[1][0] = 70;
			const plot = demo.plot;
			demo.setFrame(replacement);
			assert.equal(demo.plot, plot);
			assert.deepEqual(plot.data[1], [[60000, 60000, 60000], [1, 4, 16], [70, 12, 13]]);
			replacement.data.values[1][0] = 71;
			changeYScale(root, 'ordinal');
			assert.deepEqual(demo.plot.data[1][2], [71, 12, 13]);

			const prepared = adaptHeatmapFrame(source);
			demo.setFrame(prepared);
			assert.equal(scale.disabled, true, 'ordinal ranks have no source to project');
			assert.equal(prepared.data.length, 2);
			assertEmptyExemplars(demo.plot);
			assert.equal(demo.plot.data[1], prepared.data[1]);

			const numeric = adaptHeatmapFrame(source, true);
			demo.setFrame(numeric);
			assertOrdinalUnavailable(root);
			await selectYScale(root, 'log');
			assert.equal(numeric.data.length, 2);
			assertEmptyExemplars(demo.plot);
			assert.equal(demo.plot.data[1], numeric.data[1]);
		}
		finally { demo.destroy(); root.remove(); }
	});

	it('updates the Y-scale choices and coordinates as different frame kinds arrive on one dataset', async () => {
		const root = geometryRoot(), scale = root.querySelector('#y-scale');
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
			changeYScale(root, 'ordinal');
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
			changeYScale(root, 'linear');
			assert.deepEqual(demo.plot.data[1][1], [-4, -2]);
			demo.setFrame(categories);
			choices('ordinal', ['ordinal']);
			await settleLayout();
			assert.deepEqual(demo.plot.axes[1]._values, ['a', 'b']);

			demo.setFrame(native);
			choices('linear', ['log', 'log10', 'linear', 'asinh']);
			assert.deepEqual(demo.plot.data[1][1], [1, 2]);
			await settleLayout();
			assert.equal(demo.plot.scales.y.min, 0, 'native geometric Y uses the tick-aware linear range');
		}
		finally { demo.destroy(); root.remove(); }
	});

	it('updates log choices from the grid even when there are no occupied cells', async () => {
		const root = geometryRoot(), scale = root.querySelector('#y-scale');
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

			const button = root.querySelector('#set-data');
			button.click();
			const positive = adaptHeatmapFrame(oneColumn([4, 8], [8, 16]));
			Object.assign(signed, positive);
			button.click();
			assert.equal(demo.plot.data[1][0], positive.data[1][0]);
			assert.deepEqual(logDisabled(), [false, false], 'reapplying the same frame reads its current grid');
			assert.equal(y.asinh(demo.plot, 'y'), 4, 'the asinh threshold follows the new edges');
			await settleLayout();
		}
		finally { demo.destroy(); root.remove(); }
	});

	it('infers geometric, irregular, and ordinal-only row views for unseen source IDs', async () => {
		const sources = {
			rack17: rows('ge', ['1.00', '4.0', '16.00'], 'host-a'),
			rack23: rows('le', ['1.00', '3.5', '8.0', '+Inf'], 'host-a'),
			rack31: rows('le', ['5.00', '+Inf'], 'host-a'),
		};
		sources.replica = structuredClone(sources.rack17);
		const root = geometryRoot(320);
		const demo = createDemo(root, [], {snapshot1: null, snapshot2: null, categorical: null, ...sources});
		const select = root.querySelector('#dataset'), scale = root.querySelector('#y-scale');
		const geometric = [['1.00', '4.0', '16.00', '+Inf'], 2, 32, '[16.00, +Inf)'];
		let original;
		try {
			for (const [id, labels, rank, y, interval] of [
				['rack17', ...geometric],
				['rack23', ['-Inf', '1.00', '3.5', '8.0', '+Inf'], 0, null, '(-Inf, 1.00]'],
				['rack31', ['-Inf', '5.00', '+Inf'], 1, null, '(5.00, +Inf]'],
				['replica', ...geometric], // Identical schema and data under an unrelated selector ID.
			]) {
				assert.equal(select.querySelector(`option[value="${id}"]`)?.disabled, false, id);
				if (select.value !== id) selectDataset(root, id);
				assert.equal(scale.value, 'ordinal');
				if (id === 'rack17') original = demo.plot.data[1];
				if (id === 'replica') {
					assert.equal(scale.querySelector('option[value="log"]').disabled, false);
					assert.deepEqual(demo.plot.data[1], original);
					continue; // Same representation under a different ID; the original exercises its plot and hover.
				}
				await settleLayout();
				assert.deepEqual(demo.plot.axes[1]._values, labels);
				const suffix = `Y: ${interval} · Count: ${11 + rank}`;
				assert.ok(hoverText(root, demo.plot, 0, rank + .5).endsWith(suffix), `ordinal ${id}: ${suffix}`);
				if (y == null) {
					// Neither irregular edges nor a single finite edge establishes a numeric grid.
					assert.ok(scale.disabled || Array.from(scale.options).every(o => o.value === 'ordinal' || o.disabled || o.hidden));
					continue;
				}
				await selectYScale(root, 'log');
				const u = demo.plot;
				assert.equal(u.scales.y.distr, 3);
				assert.ok(hoverText(root, u, 0, y).endsWith(suffix), `numeric ${id}: ${suffix}`);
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
			{name: 'xMax', type: 'number', config: {interval: 1}}, {name: 'yMin', type: 'number', config: {unit: 's'}},
			...['yMax', 'count'].map(name => ({name, type: 'number'})),
		]};
		const frame = (lo, hi) => ({schema, data: {values: [lo.map(() => 1), lo, hi, lo.map((_, i) => i + 1)]}});
		const root = geometryRoot(320), demo = createDemo(root, [frame([1, 4], [2, 8])], {
			batch8: frame([null, 1, 4, 16], [1, 4, 16, null]),
		});
		try {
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
					const text = hoverText(root, demo.plot, .5, mode === 'ordinal' ? i + .5 : y);
					assert.ok(text.endsWith(`Y: ${interval} · Count: ${i + 1}`), `${mode}: ${text}`);
				}
			}
		}
		finally { demo.destroy(); root.remove(); }
	});

	it('infers the hover bounds of a cell from a lower X bound and an upper Y bound', async () => {
		const frame = {schema: {fields: [{name: 'xMin', type: 'number', config: {interval: 4}},
			{name: 'yMax', config: {interval: 3}}, {name: 'count'}]}, data: {values: [[10], [5], [7]]}};
		const root = geometryRoot(), demo = createDemo(root, [], {synthetic: frame});
		try {
			await settleLayout();
			const u = demo.plot;
			assert.deepEqual([u.scales.x.min, u.scales.x.max, u.scales.y.min, u.scales.y.max], [10, 14, 2, 5]);
			assert.equal(hoverText(root, u, 12, 3.5), '10–14 · Y: 2–5 · Count: 7');
		}
		finally { demo.destroy(); root.remove(); }
	});

	for (const factor of [10, 3]) { // A native decade and a geometric ratio with no recognized base.
		it(`defaults a native factor-${factor} Y grid to log10`, () => {
			const root = geometryRoot(), demo = createDemo(root, [oneColumn([1, factor], [factor, factor ** 2])]);
			try {
				assert.equal(root.querySelector('#y-scale').value, 'log10');
				assert.deepEqual([demo.plot.scales.y.distr, demo.plot.scales.y.log], [3, 10]);
			}
			finally { demo.destroy(); root.remove(); }
		});
	}

	it('keeps numeric X on shifted and unshifted geometric Y grids', async () => {
		const source = lo => ({schema: {fields: [{name: 'xMax', type: 'number', config: {interval: 60}},
			{name: 'yMin'}, {name: 'yMax'}, {name: 'count'}]}, data: {values: [[60, 120], lo, lo.map(v => 2 * v), [3, 7]]}});
		const root = geometryRoot(), demo = createDemo(root, [], {synthetic: source([2, 8]), shifted: source([3, 12])});
		try {
			for (const lo of [2, 3]) {
				if (lo === 3) selectDataset(root, 'shifted');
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
		const root = geometryRoot(), demo = createDemo(root, [frame], {meterB: mass});
		try {
			for (const [id, lo, hi] of [['synthetic', '0.25', '0.5'], ['meterB', '0.25 kg', '0.5 kg']]) {
				if (id === 'meterB') selectDataset(root, id);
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
		const root = geometryRoot(320), demo = createDemo(root, [snapshotSample(snapshot2)], {snapshot1: snapshotSample(snapshot1), zeroHeight: 0});
		try {
			const scale = root.querySelector('#y-scale');
			assert.equal(scale.value, 'asinh');
			for (const mode of ['asinh', 'linear']) {
				if (mode === 'linear') changeYScale(root, mode);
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
			for (const log of ['log', 'log10']) assert.equal(scale.querySelector(`option[value="${log}"]`).disabled, false);
			await selectYScale(root, 'log10');
			const u = demo.plot;
			hoverBottom(root, u, firstTime - 30000);
			assert.equal(u.cursor.idxs[1], null, 'zero height hides the log marker');
			const bottom = Math.ceil(u.bbox.top + u.bbox.height) - 1;
			assert.ok(!u.ctx.getImageData(0, bottom, u.ctx.canvas.width, 1).data.some(Boolean), 'bottom row has no marker');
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

		const root = geometryRoot(640), demo = createDemo(root, [wideSample(frame, peak)]);
		try {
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
		const classic = wideSample(fixtureFrame('classic'), 7);
		for (const row of classic.data.values.slice(3)) row.fill(0);
		const root = geometryRoot(), demo = createDemo(root, [classic]);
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

	it('uses arithmetic spacing for two finite upper bounds and clips the first row on log', async () => {
		const root = geometryRoot(), demo = createDemo(root, [rows('le', ['1', '4'])]);
		try {
			await selectYScale(root, 'linear');
			assert.deepEqual([demo.plot.scales.y.min, demo.plot.scales.y.max], [-2, 4]);
			assert.match(hoverText(root, demo.plot, 30000, -1), /Y: \(-Inf, 1\] · Count: 11$/);

			await selectYScale(root, 'log');
			const u = demo.plot, {min, max, distr} = u.scales.y;
			assert.equal(distr, 3);
			assert.ok(min > 0 && min < 1, 'the first row has a positive display interval');
			assert.equal(max, 4);
			const left = paintedEdge(u, 'x', 0), right = paintedEdge(u, 'x', 60000);
			const top = paintedEdge(u, 'y', 1), bottom = paintedEdge(u, 'y', min);
			const box = [left, top, right - left, bottom - top];
			assertPainted(u, box);
			assert.match(hoverText(root, u, 30000, Math.sqrt(min)), /Y: \(-Inf, 1\] · Count: 11$/);
			assertHoverBox(u, box);
			assert.match(hoverText(root, u, 30000, 2), /Y: \(1, 4\] · Count: 12$/);
		}
		finally { demo.destroy(); root.remove(); }
	});

	it('filters classic log ticks with three finite positive edges', async () => {
		const frame = wideSample(fixtureFrame('classic-log'));
		// Keep time and the lower bounds 0, 1, 4, 16.
		frame.schema.fields.length = frame.data.values.length = 5;
		const root = geometryRoot(), demo = createDemo(root, [frame]);
		try {
			changeYScale(root, 'log');
			demo.plot.setScale('y', {min: 1, max: 4});
			await settleLayout();
			assertLogMask(demo.plot, atEdges([1, 4]), 4);
		}
		finally { demo.destroy(); root.remove(); }
	});

	it('does not subdivide Classic latency’s factor-four buckets with whole log₂ ticks', async () => {
		const root = geometryRoot(), demo = createDemo(root, [wideSample(fixtureFrame('classic-log'), 318)]);
		try {
			changeYScale(root, 'log');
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
	for (const [name, modes, min, max, probes] of [
		['classic', ['asinh'], .5, 16, [[557, 0], [561, 1], [566, 4]]],
		['otel-classic', ['linear'], .1, 1e6, [[1, 0], [0, 3], [0, 6]]],
		['classic-log', ['linear', 'log'], 0, 262144, [[34, 0], [34, 2], [35, 9]]],
		['classic-memory', ['log10'], 1995262314.968889, memoryLast * (memoryLast / 3162277660.168395), [[21, 0], [20, 2], [22, 3]]],
	]) {
		it(`projects ${name} buckets on numeric Y scales without changing their hover intervals`, async () => {
			const frame = fixtureFrame(name);
			// Nearby occupied columns exercise the same open and interior buckets without
			// projecting thousands of empty time bins or moving the X viewport on every hit.
			const sample = takeSamples(frame, [...new Set(probes.map(([col]) => col))].sort((a, b) => a - b));
			const [time, ...rows] = frame.schema.fields;
			const step = time.config.interval;
			const le = name === 'classic' || name === 'otel-classic';
			const labels = le ? ['-Inf', ...rows.map(f => f.labels.le)] : [...rows.map(f => f.labels.ge), '+Inf'];
			const root = geometryRoot(260, 400), scale = root.querySelector('#y-scale'), status = root.querySelector('#status');
			const demo = createDemo(root, [sample]);
			try {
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

				for (const mode of modes) {
					scale.value = mode;
					scale.dispatchEvent(new Event('change'));
					await settleLayout();
					const distr = mode === 'linear' ? 1 : mode === 'asinh' ? 4 : 3;
					const u = demo.plot, y = u.scales.y, latencyFloor = name === 'classic-log' && distr === 3;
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
					const image = bitmap(u), stride = 4 * u.ctx.canvas.width;
					const opaque = (v, i) => i % 4 === 3 && v > 0;
					const top = Math.floor(image.findIndex(opaque) / stride), bottom = Math.floor(image.findLastIndex(opaque) / stride) + 1;
					// A subpixel Y bucket still colors every pixel row it touches.
					assert.ok(Math.abs(top - u.valToPos(max, 'y', true)) < 1, 'painted upper edge');
					assert.ok(Math.abs(bottom - u.valToPos(low, 'y', true)) < 1, 'painted lower edge');

					// The latency fixture has a separate log display floor; probe it on both sides of the switch.
					const hits = modes.length === 1 ? probes : latencyFloor ? [probes[0], probes[2]] : probes.slice(0, 2);
					for (const [col, row] of hits) {
						// Include neighboring rows, but make even the small linear buckets large enough to hit.
						const t = frame.data.values[0][col];
						const y0 = edges[Math.max(row - 1, 0)], y1 = edges[Math.min(row + 2, edges.length - 1)];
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
					if (name === 'classic-memory') {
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

	it('switches between sparse OTel fixtures and restores the ordinal axes after zoom', async () => {
		const root = geometryRoot();
		const edges = ['-Inf', '1', '10', '100', '1000', '10000', '100000', '+Inf'];
		const first = 1779282840000, last = 1779283740000, step = 60000;
		let demo;
		try {
			const times = [first, first + step, first + 7 * step, last];
			const nhcb = cellSample(fixtureFrame('otel-nhcb'), x => times.includes(x));
			// Start on the named classic fixture, without mounting an unrelated source first.
			demo = createDemo(root, [], {snapshot1: null, snapshot2: null, categorical: null,
				otelClassic: wideSample(fixtureFrame('otel-classic'), 7), otelNhcb: nhcb});
			function checkSource(source, secondCount) {
				assert.equal(root.querySelector(`#dataset option[value="${source}"]`)?.disabled, false, `${source} is selectable`);
				assert.equal(root.querySelector('#dataset').value, source);
				const [xs, ys, counts] = demo.plot.data[1];
				assert.deepEqual([...new Set(xs)], times);
				assert.equal(counts.length, nhcb.data.values[0].length);
				assert.ok(counts.every(v => v > 0));
				const idx = xs.findIndex((x, i) => x === first + step && ys[i] === 1);
				assert.equal(counts[idx], secondCount, source);

				const scale = root.querySelector('#y-scale');
				assert.equal(scale.value, 'ordinal');
				assert.equal(scale.querySelector('option[value="log10"]').disabled, false);
				assert.equal(scale.disabled, false);
			}
			checkSource('otelClassic', 1.728738673422335);
			const classic = demo.plot;
			classic.setScale('x', {min: first, max: first + 4 * step});
			classic.setScale('y', {min: 2, max: 5});
			await settleLayout();
			assert.deepEqual([classic.scales.x.min, classic.scales.x.max], [first, first + 4 * step]);
			assert.deepEqual(classic.axes[1]._splits, [2, 3, 4, 5]);
			assert.deepEqual(classic.axes[1]._values, edges.slice(2, 6));

			changeYScale(root, 'log10');
			selectDataset(root, 'otelNhcb');
			checkSource('otelNhcb', 1.7333622227037118);
			await settleLayout();
			const u = demo.plot;
			assert.deepEqual([u.scales.x.min, u.scales.x.max], [first - step, last]);
			assertNativeTimeLabels(u);
			assert.deepEqual([u.scales.y.min, u.scales.y.max], [0, 7]);
			assert.deepEqual(u.axes[1]._splits, [0, 1, 2, 3, 4, 5, 6, 7]);
			assert.deepEqual(u.axes[1]._values, edges);
			const hover = (x, row) => hoverText(root, u, x - step / 2, row + .5);
			assert.match(hover(first + step, 0), /Y: \(-Inf, 1\]/);
			assert.match(hover(first, 6), /Y: \(100000, \+Inf\]/);
			assert.doesNotMatch(hover(first + 7 * step, 1), /Count:/);
		}
		finally { demo?.destroy(); root.remove(); }
	});

	it('keeps native Log₂ and linear ticks between OTel classic decade edges', async () => {
		const root = geometryRoot(), demo = createDemo(root, [wideSample(fixtureFrame('otel-classic'))]);
		try {
			for (const mode of ['log', 'linear']) {
				changeYScale(root, mode);
				const u = demo.plot, axis = u.axes[1];
				u.setScale('y', {min: 2, max: 8}); // No decade boundary in view.
				await settleLayout();
				const splits = axis._splits, [incr, space] = axis._found;
				assert.ok(splits.length > 2);
				assert.deepEqual(splits.filter((_, i) => axis._values[i]), splits, mode);
				for (const key of ['ticks', 'grid'])
					assert.deepEqual(axis[key].filter(u, splits, 1, space, incr), splits, `${mode} ${key}`);
			}
		}
		finally { demo.destroy(); root.remove(); }
	});

	it('preserves open NHCB bucket labels on log10 and hides ticks between decades', async () => {
		const root = geometryRoot(), first = 1779282840000, step = 60000;
		const frame = cellSample(fixtureFrame('otel-nhcb'), x => x === first || x === first + step);
		const demo = createDemo(root, [frame]);
		try {
			const [xs, ys, counts] = demo.plot.data[1];
			const drawEdges = [.1, 1, 10, 100, 1000, 10000, 100000, 1e6];
			await selectYScale(root, 'log10');
			const plot = demo.plot;
			assert.deepEqual(plot.data[1], [xs, ys.map(i => drawEdges[i]), counts]);
			assert.deepEqual([plot.scales.y.min, plot.scales.y.max], [.1, 1e6]);
			assertLogMask(plot, atEdges(drawEdges), 10);
			for (const [x, y, label] of [[first + step, .5, '(-Inf, 1]'], [first, 5e5, '(100000, +Inf]']])
				assert.ok(hoverText(root, plot, x - step / 2, y).includes(`Y: ${label} · Count:`));
			plot.setScale('y', {min: 2, max: 8});
			await settleLayout();
			assertLogMask(plot);
			assert.ok(plot.axes[1]._splits.length > 0);
			assert.ok(plot.axes[1]._values.every(v => !v), 'no whole decade in view; do not add replacement ticks');
		}
		finally { demo.destroy(); root.remove(); }
	});

	for (const [name, hover] of [
		['parity', 'Y: 43.2 µs–51.3 µs · Count: 1'],
		['parity-zero', 'Y: -1.6 µs–1.6 µs · Count: 400'],
	]) {
		it(`renders and hovers the ${name} fixture on a numeric duration scale`, async () => {
			const root = geometryRoot();
			const source = fixtureFrame(name), times = source.data.values[0];
			// Retain neighboring duration rows, adjacent times for cadence inference, and the far endpoint.
			const frame = takeSamples(source, [0, 1, 2, times.indexOf(times[0] + 30000), times.length - 1]);
			const demo = createDemo(root, [frame]);
			try {
				await settleLayout();
				const u = demo.plot;
				const [xs] = u.data[1], [, lo, hi] = frame.data.values;
				assert.deepEqual(xs, frame.data.values[0]);
				assert.equal(u.scales.x.max, xs.at(-1));
				assert.equal(u.scales.x.min, xs[0] - 30000);
				assertOrdinalUnavailable(root);
				assert.equal(root.querySelector('#y-scale').value, 'log');
				assert.deepEqual(u.axes[1].values(u, [0.001, 1]), ['1 ms', '1 s']);
				const text = name === 'parity-zero' ? hoverBottom(root, u, xs[0] - 15000) : hoverText(root, u, xs[0] - 15000, (lo[0] + hi[0]) / 2);
				assert.ok(text.endsWith(hover));
				if (name === 'parity') {
					u.setScale('y', {min: 2 ** -14, max: 2 ** -13});
					await settleLayout();
					assertLogMask(u, atEdges(Array.from({length: 5}, (_, i) => 2 ** (-14 + i / 4))));
				}
			}
			finally { demo.destroy(); root.remove(); }
		});
	}

	// The first column contains the zero bucket and its regular neighbors; keep the last zero for the X extent.
	function zeroMarkerFrame(source) {
		return cellSample(source, (x, i) => x === firstTime || x === lastTime && source.data.values[1][i] === -1e-128);
	}

	async function oneDraw(u, action, change) {
		let draws = 0;
		const onDraw = () => draws++;
		(u.hooks.draw ??= []).push(onDraw);
		try {
			change?.();
			await settleLayout();
			assert.equal(draws, 1, action);
		}
		finally { u.hooks.draw.splice(u.hooks.draw.indexOf(onDraw), 1); }
	}

	for (const mode of ['log', 'log10']) {
		it(`keeps the snapshot1 zero marker flush with the bottom through a ${mode} drag and reset`, async () => {
			const root = geometryRoot();
			const demo = createDemo(root, [zeroMarkerFrame(snapshot1)]);
			try {
				if (mode === 'log10') changeYScale(root, mode);
				const u = demo.plot, factor = 2 ** (1/16);
				await oneDraw(u, 'initial layout');
				const floor = firstPositive / factor;
				const keepTick = v => mode === 'log10' || near(v, 2 ** (Math.round(Math.log2(v) * 16) / 16));
				if (mode === 'log') assert.ok(u.axes[1]._splits.includes(2 ** 3.5), 'the 1/16-octave progression includes half-octave ticks');
				function checkMarker(gap = 0) {
					const canvas = u.root.querySelector('canvas');
					const sx = canvas.width / u.width, sy = canvas.height / u.height;
					const x = paintedEdge(u, 'x', firstTime - 60000, !gap), w = paintedEdge(u, 'x', firstTime, !gap) - x;
					const bottom = u.bbox.top + u.bbox.height;
					const h = Math.min(4 * sy, bottom - paintedEdge(u, 'y', firstPositive, false)) - gap * sy / 2;
					const box = [x + gap * sx / 2, bottom - h, w - gap * sx, h];
					assertPainted(u, box);
					assert.match(hoverBottom(root, u, firstTime - 30000), /Y: -1e-128–1e-128 · Count: 0\.90556$/);
					assertHoverBox(u, box);
				}
				assertNear(u.scales.y.min, floor);
				assertLogMask(u, keepTick, factor, firstPositive);
				checkMarker();
				// Drag from the first time interval past the plot bottom, as in the reported zoom.
				await oneDraw(u, 'drag', () => dragPastBottom(u, firstTime - 60000, firstTime + 25000, 3.45));
				assertNear(u.scales.y.min, floor);
				assertNear(u.scales.y.max, 3.45);
				assertNear(u.scales.x.max - u.scales.x.min, 85000);
				checkMarker();
				await oneDraw(u, 'resize after drag', () => u.setSize({width: u.width, height: 720}));
				await oneDraw(u, 'DPR change', () => u.setPxRatio(1.25));
				checkMarker();
				const clamp = u.cursor.drag.setRange;
				assert.equal(clamp(u, 'y', floor / 4, floor / 2), null);
				assert.deepEqual(clamp(u, 'y', 1, 4), [1, 4], 'the frame, not the current zoom, sets the limit');
				const x0 = firstTime - 60000, x1 = lastTime;
				assert.deepEqual(clamp(u, 'x', x0 - 60000, x1 + 60000), [x0, x1]);
				if (mode === 'log') {
					const [min, max] = clamp(u, 'y', floor / 2, 1.2);
					u.setRange('y', min, max);
					const gap = root.querySelector('#cell-gap');
					gap.value = '.25';
					gap.dispatchEvent(new Event('input'));
					await settleLayout();
					assert.equal(u.scales.y.max, 1.2);
					assertNear(u.scales.y.min, floor);
					assert.ok(u.axes[1]._splits.some(v => near(v, floor)), 'native ticks include the floor before filtering');
					assertLogMask(u, keepTick, factor, firstPositive);
					checkMarker(.25);
				}
				else {
					u.setScale('y', {min: (floor + firstPositive) / 2, max: firstPositive});
					await settleLayout();
					checkMarker(); // Only part of the reserved interval remains visible.
					u.setScale('y', {min: firstPositive, max: 1});
					await settleLayout();
					assert.match(hoverBottom(root, u, firstTime - 30000), /Count: 0\.58333$/, 'no zero marker over the first positive bucket');
				}
				await oneDraw(u, 'reset', () => u.over.dispatchEvent(new MouseEvent('dblclick', {bubbles: true, button: 0})));
				assertNear(u.scales.y.min, floor);
				assert.equal(u.scales.x.max, x1);
				checkMarker(mode === 'log' ? .25 : 0);
				await oneDraw(u, 'reapply frame', () => root.querySelector('#set-data').click());
			}
			finally { demo.destroy(); root.remove(); }
		});
	}

	it('can show a lone zero bucket without claiming a geometric progression', async () => {
		const source = {schema: {fields: [{name: 'xMax', type: 'number', config: {interval: 1}},
			{name: 'yMin'}, {name: 'yMax'}, {name: 'count'}]}, data: {values: [[1], [-0.5], [0.5], [7]]}};
		const root = geometryRoot(), demo = createDemo(root, [], {synthetic: source});
		try {
			for (const [mode, base] of [['log', 2], ['log10', 10]]) {
				await selectYScale(root, mode);
				const u = demo.plot;
				assert.deepEqual([u.scales.y.min, u.scales.y.max], [0.5 / base, 0.5]);
				assert.deepEqual(u.cursor.drag.setRange(u, 'y', -0.5, 1), [0.5 / base, 0.5]);
				assertLogMask(u, () => true, 1, 0.5);
				assert.equal(hoverBottom(root, u, 0.5), '0–1 · Y: -0.5–0.5 · Count: 7');
			}
		}
		finally { demo.destroy(); root.remove(); }
	});

	for (const snapY of [true, false]) {
		it(`draws and hovers Snapshot 1 upper buckets with snapped X and ${snapY ? 'snapped' : 'subpixel'} Y at DPR 1.5`, async () => {
			const root = geometryRoot();
			const frame = snapshotSample(snapshot1);
			const demo = createDemo(root, [], {snapshot1: frame});
			try {
				if (!snapY) changeYScale(root, 'linear');
				const u = demo.plot;
				u.setPxRatio(1.5);
				if (!snapY) u.setScale('y', { min: 0, max: 64 });
				await settleLayout();
				const narrowRow = u.valToPos(firstPositive, 'y', true) - u.valToPos(1, 'y', true);
				assert.ok(narrowRow > 0);
				assert.equal(narrowRow >= 1, snapY, 'the smallest regular bucket sets the Y resolution');
				const [xs, lo, hi] = frame.data.values;
				const sy = u.root.querySelector('canvas').height / u.height;

				for (const upper of Array.from(new Set(hi)).sort((a, b) => b - a).slice(0, 2)) {
					const i = hi.indexOf(upper);
					const left = paintedEdge(u, 'x', xs[i] - 60000), right = paintedEdge(u, 'x', xs[i]);
					const top = paintedEdge(u, 'y', upper, snapY), h = paintedEdge(u, 'y', lo[i], snapY) - top;
					const expected = [left, top, right - left, h];
					assert.ok([xs[i] - 60000, xs[i]].some(v => paintedEdge(u, 'x', v) != u.valToPos(v, 'x', true)), 'at least one X edge moves');
					assert.ok([upper, lo[i]].some(v => !Number.isInteger(u.valToPos(v, 'y', true))), 'raw Y edges distinguish snapping');
					assertPainted(u, expected);
					u.setCursor({ left: u.valToPos(xs[i] - 30000, 'x'), top: (top + h / 2) / sy - parseFloat(u.over.style.top) });
					assert.equal(u.cursor.idxs[1], i);
					assertHoverBox(u, expected);
				}
			}
			finally { demo.destroy(); root.remove(); }
		});
	}

	for (const source of ['snapshot1', 'snapshot2']) {
		for (const mode of ['asinh', 'linear']) {
			it(`keeps the ${source} zero row ${source === 'snapshot1' ? 'at the edge' : 'centered'} on ${mode} through resize, zoom, and reset`, async () => {
				const root = geometryRoot();
				const frame = zeroMarkerFrame(source === 'snapshot1' ? snapshot1 : snapshot2);
				const demo = createDemo(root, [frame]);
				try {
					if (root.querySelector('#y-scale').value !== mode) changeYScale(root, mode);
					const u = demo.plot;
					await oneDraw(u, 'initial layout');
					assert.equal(u.scales.y.distr, mode == 'asinh' ? 4 : 1);
					assert.equal(u.root.querySelector('.u-axis'), null, 'no axis hit target competes with hover at the plot edge');
					const [, lo, hi] = frame.data.values;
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
						assertPainted(u, [left, top, width, bottom - top]);
						const plotBottom = u.bbox.top + u.bbox.height;
						assert.ok(top >= u.bbox.top && bottom <= plotBottom, 'the entire zero cell fits inside the plot');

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
						}
						assert.match(root.querySelector('#hover').textContent, /Y: -1e-128–1e-128 · Count: 0\.90556$/);
						assertHoverBox(u, [left, top, width, bottom - top]);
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
					if (source == 'snapshot1') {
						assert.deepEqual(u.cursor.drag.setRange(u, 'y', -1, 3.45), [0, 3.45]);
						await oneDraw(u, 'drag', () => dragPastBottom(u, firstTime - 60000, firstTime + 25000, 3.45));
						assertNear(u.scales.y.max, 3.45);
						await oneDraw(u, 'resize after drag', () => u.setSize({width: u.width, height: 280}));
						await oneDraw(u, 'DPR change', () => u.setPxRatio(1.25));
						assertNear(u.scales.y.max, 3.45);
						checkAuto();
					}
					else {
						u.setScale('y', { min: 0, max: 4 });
						await settleLayout();
						assert.deepEqual(range(), [0, 4], 'an explicit zero bound is not padded');
						u.setSize({ width: u.width, height: 720 });
						await settleLayout();
						assert.deepEqual(range(), [0, 4], 'resize preserves the explicit range');
					}
					await oneDraw(u, 'reset', () => u.over.dispatchEvent(new MouseEvent('dblclick', {bubbles: true, button: 0})));
					checkAuto();
					if (source === 'snapshot1') await oneDraw(u, 'reapply frame', () => root.querySelector('#set-data').click());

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

	it('updates cell gaps in place and retains the gap on plot recreation', async () => {
		const root = geometryRoot(320, 240);
		const slider = root.querySelector('#cell-gap');
		const output = root.querySelector('#cell-gap-value').firstChild;
		assert.deepEqual([slider.min, slider.max, slider.step, slider.value, slider.disabled], ['0', '1', '0.25', '0', true]);
		slider.value = '0.5';
		const frames = [cellsFrame([[60000, 60000, 120000, 120000], [1, 2, 1, 2], [2, 4, 2, 4], [1, 1, 1, 1]])];
		let demo;
		try {
			demo = createDemo(root, frames);
			await Promise.resolve();
			const u = demo.plot, cells = u.data[1], snapshot = structuredClone(cells);
			const check = (u, gap) => {
				const canvas = u.root.querySelector('canvas');
				const sx = canvas.width / u.width, sy = canvas.height / u.height;
				const px = projectEdges(u, 'x', gap == 0), py = projectEdges(u, 'y', gap == 0);
				const [xs, lo, hi] = frames[0].data.values;
				const expected = xs.map((x, i) => [px(x - 60000) + gap * sx / 2, py(hi[i]) + gap * sy / 2,
					px(x) - px(x - 60000) - gap * sx, py(lo[i]) - py(hi[i]) - gap * sy]);
				assertCoverage(u, expected, gap > 0);
			};
			assert.equal(slider.disabled, false);
			assert.equal(output.data, '0.5px');
			check(u, .5);
			u.setScale('x', { min: 15000, max: 120000 });
			await Promise.resolve();
			u.over.dispatchEvent(new MouseEvent('mouseenter'));
			u.setCursor({ left: u.valToPos(30000, 'x'), top: u.valToPos(1.5, 'y') });
			const bounds = [u.scales.x.min, u.scales.x.max, u.scales.y.min, u.scales.y.max];
			const readout = root.querySelector('#hover').firstChild;
			const text = readout.data;
			for (const gap of [1, 0, .75]) {
				slider.value = `${gap}`;
				slider.dispatchEvent(new Event('input'));
				await Promise.resolve();
				assert.equal(demo.plot, u);
				assert.equal(u.data[1], cells);
				assert.deepEqual([u.scales.x.min, u.scales.x.max, u.scales.y.min, u.scales.y.max], bounds);
				assert.equal(root.querySelector('#cell-gap-value').firstChild, output);
				assert.equal(output.data, `${gap}px`);
				assert.equal(u.cursor.idxs[1], 0);
				assert.equal(root.querySelector('#hover').firstChild, readout);
				assert.equal(readout.data, text);
				check(u, gap);
			}
			assert.deepEqual(cells, snapshot);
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

	it('reports the peak source interval when adjacent columns share a device pixel', async () => {
		const counts = [2, 9], step = 60000;
		const root = geometryRoot(320), demo = createDemo(root, [columnFrame(counts)]);
		try {
			const u = demo.plot;
			function readout(i) {
				const times = nativeTimeValues(u, [i * step, (i + 1) * step], 0, 0, step);
				return `${times.join('–').replace(/\n/g, ' ')} UTC · Y: 1–2 · Count: ${counts[i]}`;
			}
			u.setScale('x', {min: 0, max: 10000 * step});
			await settleLayout();
			assert.equal(Math.floor(u.valToPos(0, 'x', true)), Math.floor(u.valToPos(2 * step, 'x', true)));
			assert.equal(hoverText(root, u, step / 2, 1.5), readout(1), 'pointer is in the first interval, but the second paints this pixel');
			u.setScale('x', {min: 0, max: 2 * step});
			await settleLayout();
			assert.equal(hoverText(root, u, step / 2, 1.5), readout(0), 'zoom separates the columns');
		}
		finally { demo.destroy(); root.remove(); }
	});

	it('paints columns on opposite sides of a cube root color threshold', async () => {
		const root = createDemoRoot(compactSize), size = 11;
		root.querySelector('#color-count').value = `${size}`;
		root.querySelector('#color-scale').value = 'cbrt';
		// With 10 transitions over [1, 8001], the fifth transition is exactly 1 + 9³.
		const edge = 1 + 9 ** 3;
		const demo = createDemo(root, [columnFrame([1, edge - .25, edge + .25, 8001])]);
		try {
			await settleLayout();
			checkColumnColors(demo.plot, legendColors(root), [0, 4, 5, 10]);
		}
		finally { demo.destroy(); root.remove(); }
	});

	it('paints the delayed log color transition at its snapped left endpoint', async () => {
		const root = createDemoRoot(compactSize), size = 17;
		root.querySelector('#color-count').value = `${size}`;
		root.querySelector('#color-scale').value = 'log';
		// 4096 LUT intervals over [1, 65] give an exactly representable snapped count.
		const threshold = 65 ** (4.5 / 16), snapped = 1 + Math.ceil((threshold - 1) * 64) / 64;
		const demo = createDemo(root, [columnFrame([1, (threshold + snapped) / 2, snapped, 65])]);
		try {
			await settleLayout();
			checkColumnColors(demo.plot, legendColors(root), [0, 4, 5, 16]);
		}
		finally { demo.destroy(); root.remove(); }
	});

	it('resizes the palette from 32 to 11 and back without changing cell data or zoom', async () => {
		const root = createDemoRoot(compactSize);
		const slider = root.querySelector('#color-count');
		const output = root.querySelector('#color-count-value').firstChild;
		assert.deepEqual([slider.min, slider.max, slider.step, slider.value, slider.disabled], ['11', '32', '1', '24', true]);
		slider.value = '32';
		const counts = [1, 4, 16, 64];
		root.querySelector('#color-scale').value = 'log';
		const frames = [columnFrame(counts)];
		const stops = ['5e4fa2', '3288bd', '66c2a5', 'abdda4', 'e6f598', 'ffffbf', 'fee08b', 'fdae61', 'f46d43', 'd53e4f', '9e0142']
			.map(hex => [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16)));
		let demo;
		try {
			demo = createDemo(root, frames);
			await Promise.resolve();
			const u = demo.plot, cells = u.data[1], snapshot = structuredClone(cells);
			assert.equal(slider.disabled, false);
			assert.equal(output.data, slider.value);
			u.setScale('x', { min: 15000, max: counts.length * 60000 - 15000 });
			await Promise.resolve();
			const scales = [u.scales.x.min, u.scales.x.max, u.scales.y.min, u.scales.y.max];
			let colorsBeforeSwitch;
			for (const size of [32, 11, 32]) {
				if (+slider.value !== size) {
					slider.value = `${size}`;
					slider.dispatchEvent(new Event('input'));
					await Promise.resolve();
				}
				assert.equal(root.querySelector('#color-count-value').firstChild, output);
				assert.equal(output.data, `${size}`);
				const expectedPalette = Array.from({ length: size }, (_, i) => {
					const t = i / (size - 1) * 10, lo = Math.min(Math.floor(t), 9);
					return `rgb(${stops[lo].map((v, c) => Math.round(v + (stops[lo + 1][c] - v) * (t - lo))).join(',')})`;
				});
				assert.deepEqual(legendColors(root), expectedPalette);
				colorsBeforeSwitch = expectedPalette;
				// In log space these columns are at 0, 1/3, 2/3 and 1; none straddles a transition.
				checkColumnColors(u, expectedPalette, counts.map((_, i) => Math.round(i * (size - 1) / 3)));
				assert.equal(demo.plot, u);
				assert.equal(u.data[1], cells);
				assert.deepEqual([u.scales.x.min, u.scales.x.max, u.scales.y.min, u.scales.y.max], scales);
				u.setCursor({left: u.valToPos(30000, 'x'), top: u.valToPos(1.5, 'y')});
				assert.equal(u.cursor.idxs[1], 0);
			}
			assert.deepEqual(cells, snapshot);
			selectDataset(root, 'categorical');
			await Promise.resolve();
			assert.equal(slider.value, '32');
			assert.deepEqual(legendColors(root), colorsBeforeSwitch);
			const latest = demo.plot;
			assert.deepEqual([...pixel(latest, latest.valToPos(0, 'x', true), latest.valToPos(0, 'y', true))], [...stops.at(-1), 255]);
			demo.destroy();
			demo = null;
			assert.equal(slider.disabled, true);
			latest.redraw = () => assert.fail('palette listener must be removed');
			slider.value = '11';
			slider.dispatchEvent(new Event('input'));
			assert.equal(output.data, '32');
		}
		finally { demo?.destroy(); root.remove(); }
	});

	it('selects the heatmap frame and resolves reordered fields by name', () => {
		const frames = [
			{ schema: { meta: { type: 'other' } } },
			{ schema: { meta: { type: 'heatmap-cells' }, fields: [
				{ name: 'count' }, { name: 'yMax' }, { name: 'xMax', config: { interval: 60000 } },
				{ name: 'yMin' },
			] }, data: { values: [[1, 2, 3, 4], [2, 4, 2, 8], [60000, 60000, 120000, 120000], [1, 2, 1, 4]] } },
		];
		const root = geometryRoot(320, 240);
		let demo;
		try {
			demo = createDemo(root, frames);
			const [counts, , xs, ys] = frames[1].data.values;
			const [empty, cells] = demo.plot.data;
			assert.equal(empty, null);
			assert.equal(cells[0], xs);
			assert.equal(cells[1], ys);
			assert.equal(cells[2], counts);
		}
		finally { demo?.destroy(); root.remove(); }
	});

	it('labels minute, second and subsecond intervals in the status and hover text', async () => {
		const root = geometryRoot();
		const frame = interval => cellsFrame([[interval, interval * 2], [1, 2], [2, 4], [3, 4]], {interval, unit: 's'});
		const demo = createDemo(root, [frame(60000)]), u = demo.plot;
		try {
			for (const [interval, label] of [[60000, 'one-minute'], [1200000, '20-minute'], [30000, '30-second'], [90000, '90-second'], [500, '0.5-second']]) {
				if (interval !== 60000) demo.setFrame(frame(interval));
				await settleLayout();
				assert.equal(root.querySelector('#status').textContent,
					`2 cells · 2 ${label} intervals · log₂ Y · peak-per-pixel hover · sparse input`);
				if (interval === 60000) {
					assertNativeTimeLabels(u);
					assert.deepEqual(u.axes[0].values(u, [0, interval], 0, 50, interval), ['12:00am\n1/1/70', '12:01am']);
				}
				const timeRange = nativeTimeValues(u, [0, interval], 0, 0, interval).join('–').replace(/\n/g, ' ');
				assert.equal(hoverText(root, u, interval / 2, 1.5), `${timeRange} UTC · Y: 1 s–2 s · Count: 3`);
			}
		}
		finally { demo.destroy(); root.remove(); }
	});

	it('masks native log splits by the current sparse lattice even when frame updates preserve scale bounds', async () => {
		const root = geometryRoot();
		const frames = [cellsFrame([[60000, 60000], [2, 16], [4, 32], [5, 8]])];
		const demo = createDemo(root, frames), u = demo.plot;
		try {
			await settleLayout();
			assertLogMask(u); // Whole powers only.
			const candidates = u.axes[1]._splits.slice();
			assert.ok(candidates.some(v => !Number.isInteger(Math.log2(v))), 'the mask must distinguish fractional powers');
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
			assertLogMask(u, () => true); // No recognized bucket base: keep the native splits.
			await replace([1.5], 3);
			assertLogMask(u, () => true); // An arithmetic row has no geometric progression.
		}
		finally { demo.destroy(); root.remove(); }
	});

	function assertDurationAxes(u) {
		const splits = [null, -2, -.25, -.001, -1e-6, -0, 0, 1e-9, 1e-6, .000125, .0009765625, .001, .125, 1, 1.23456, 12];
		assert.deepEqual(u.axes[1].values(u, splits), [null, '-2 s', '-250 ms', '-1 ms', '-1 µs', '0 s', '0 s', '0.001 µs', '1 µs', '125 µs', '977 µs', '1 ms', '125 ms', '1 s', '1.23 s', '12 s']);
		u.axes.forEach((axis, i) => {
			assert.equal(axis.ticks.width, axis.grid.width);
			assert.equal(axis.ticks.stroke(u, i), axis.grid.stroke(u, i));
			const [incr, space] = axis._found;
			assert.deepEqual(axis.ticks.filter(u, axis._splits, i, space, incr), axis.grid.filter(u, axis._splits, i, space, incr));
		});
	}

	it('switches from binary to decimal log bounds without replacing cell data or the color scale', async () => {
		const root = geometryRoot();
		root.querySelector('#color-scale').value = 'sqrt';
		const frames = [cellsFrame([[60000, 60000], [.125, 8], [.25, 16], [3, 4]], {unit: 's'})];
		let demo;
		try {
			demo = createDemo(root, frames);
			await Promise.resolve();
			const cells = demo.plot.data[1], original = structuredClone(cells);
			for (const [mode, base, bounds, label] of [
				['log', 2, [.125, 16], 'log₂'],
				['log10', 10, [.1, 100], 'log₁₀'],
			]) {
				if (mode === 'log10') await selectYScale(root, mode);
				const u = demo.plot;
				assertDurationAxes(u);
				assert.equal(u.scales.y.distr, 3);
				assert.equal(u.scales.y.log, base);
				assert.deepEqual([u.scales.y.min, u.scales.y.max], bounds);
				cells.forEach((column, i) => assert.equal(u.data[1][i], column));
				assert.deepEqual(u.data[1], original);
				assert.equal(root.querySelector('#color-scale').value, 'sqrt');
				assert.ok(root.querySelector('#status').textContent.includes(`${label} Y`));
				assertColumnPaint(u, [[.125, .25], [8, 16]]);
				u.setCursor({ left: u.valToPos(30000, 'x'), top: u.valToPos(.1875, 'y') });
				assert.ok(root.querySelector('#hover').textContent.endsWith('Y: 125 ms–250 ms · Count: 3'));
				u.setSize({ width: 300, height: 360 });
				u.setScale('y', { min: .2, max: 10 });
				await Promise.resolve();
				assert.deepEqual([u.scales.y.min, u.scales.y.max], [.2, 10]);
				root.querySelector('#set-data').click();
				await Promise.resolve();
				assert.deepEqual([u.scales.y.min, u.scales.y.max], bounds);
				assert.deepEqual([u.width, u.height], [300, 360]);
				assert.ok(!u.scales.y._axisY, 'log scales do not use linear tick-aware ranging');
				const axis = u.axes[1];
				assert.deepEqual(axis._splits, logAxisSplits(u, 1, ...bounds, ...axis._found));
			}
		}
		finally { demo?.destroy(); root.remove(); }
	});

	it('positions legend colors on the linear count domain for each color scale', async () => {
		const root = createDemoRoot(compactSize), select = root.querySelector('#color-scale');
		const demo = createDemo(root, [columnFrame([1, 100])]), u = demo.plot;
		try {
			const ramp = root.querySelector('#color-ramp');
			let colors;
			for (const mode of colorModes) {
				if (select.value !== mode) {
					select.value = mode;
					select.dispatchEvent(new Event('change'));
				}
				await settleLayout();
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
				assert.equal(demo.plot, u, 'changing the color scale does not recreate the plot');
			}
			const background = ramp.style.background;
			await selectYScale(root, 'asinh');
			assert.notEqual(demo.plot, u);
			assert.equal(ramp.style.background, background, 'Y scale does not affect the count legend');
		}
		finally { demo.destroy(); root.remove(); }
	});

	it('paints constant counts with one legend color across scale and palette changes', async () => {
		const root = createDemoRoot(compactSize);
		const size = root.querySelector('#color-count'), scale = root.querySelector('#color-scale');
		size.value = '32';
		const demo = createDemo(root, [columnFrame([3, 3])]);
		try {
			const check = () => {
				assert.equal(root.querySelector('#color-ramp').style.background.replace(/\s/g, ''), 'rgb(94,79,162)');
				assert.equal(root.querySelector('#color-min').textContent, '3');
				assert.equal(root.querySelector('#color-max').textContent, '3');
				checkColumnColors(demo.plot, legendColors(root), [0, 0]);
			};
			for (const mode of colorModes) {
				if (scale.value !== mode) {
					scale.value = mode;
					scale.dispatchEvent(new Event('change'));
				}
				await settleLayout();
				check();
			}
			for (const count of [11, 32]) {
				size.value = `${count}`;
				size.dispatchEvent(new Event('input'));
				await settleLayout();
				check();
			}
		}
		finally { demo.destroy(); root.remove(); }
	});

	it('refreshes duration hover labels and axis bounds after frame and dataset changes', async () => {
		const low = 2 ** -10, high = 2 ** -9, middle = (low + high) / 2;
		const root = geometryRoot(220, 240);
		const select = root.querySelector('#y-scale');
		let demo;
		try {
			// Two widths distinguish the geometric grid from one repeated uniform interval.
			demo = createDemo(root, [oneColumn([low / 2, low], [low, high], 's')], {signed: oneColumn([-high, low / 2, low], [-low, low, high], 's')});
			const hover = (y, expected) => {
				const text = hoverText(root, demo.plot, 30000, y);
				assert.ok(text.endsWith(` · Y: ${expected} · Count: 3`), text);
			};
			for (const [mode, lo, hi, label] of [['linear', .0005, .001, '500 µs–1 ms'], ['log10', .5, 1, '500 ms–1 s']]) {
				changeYScale(root, mode);
				const u = demo.plot;
				demo.setFrame(adaptHeatmapFrame(oneColumn([lo / 2, lo], [lo, hi], 's')));
				await settleLayout();
				assert.equal(select.value, mode, 'a compatible frame update keeps the manual scale');
				const linear = rangeY(0, hi, u.bbox.height / u.pxRatio);
				if (mode === 'linear') assertDurationAxes(u);
				assert.deepEqual([u.scales.y.min, u.scales.y.max], mode === 'log10' ? uPlot.rangeLog(lo / 2, hi, 10, true) : [linear.min, linear.max]);
				assertColumnPaint(u, [[lo / 2, hi]]);
				hover((lo + hi) / 2, label);
			}
			selectDataset(root, 'signed');
			await Promise.resolve();
			assert.equal(select.value, 'asinh');
			assertDurationAxes(demo.plot);
			const labels = demo.plot.axes[1]._values.filter(v => v != null);
			assert.ok(labels.some(v => v.startsWith('-')));
			assert.ok(labels.includes('0 s'));
			assert.deepEqual([demo.plot.scales.y.min, demo.plot.scales.y.max], uPlot.rangeAsinh(-high, high, 2, true));
			assertColumnPaint(demo.plot, [[-high, -low], [low / 2, high]]);
			hover(-middle, '-1.95 ms–-977 µs');
			hover(middle, '977 µs–1.95 ms');
			selectDataset(root, 'synthetic');
			await settleLayout();
			assert.deepEqual(demo.plot.data[1][1], [low / 2, low], 'restores the original frame, not its replacement');
			assert.equal(select.value, 'log', 'revisiting the positive dataset selects its binary default');
			assert.deepEqual([demo.plot.scales.y.min, demo.plot.scales.y.max], [low / 2, high]);
			hover(middle, '977 µs–1.95 ms');
		}
		finally { demo?.destroy(); root.remove(); }
	});

	it('snaps asinh ranges to magnitudes and keeps outer gridlines beyond every cell', async () => {
		const root = geometryRoot();
		const positive = oneColumn([2 ** -17, 2 ** 3.625], [2 ** -16.875, 2 ** 3.75]);
		const signedFrame = oneColumn([-(2 ** 3.75), 2 ** -17, 2 ** 3.625], [-(2 ** 3.625), 2 ** -16.875, 2 ** 3.75]);
		let demo;
		try {
			demo = createDemo(root, [positive]);
			changeYScale(root, 'asinh');
			for (const signed of [false, true]) {
				if (signed) demo.setFrame(signedFrame);
				const u = demo.plot;
				for (const height of [200, 1200]) {
					u.setSize({ width: u.width, height });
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
		const root = geometryRoot(180);
		let demo;
		try {
			demo = createDemo(root, [oneColumn([4, 8], [8, 16])]);
			changeYScale(root, 'linear');
			await Promise.resolve();
			for (const signed of [false, true]) {
				if (signed) {
					demo.setFrame(oneColumn([-16, 4, 8], [-8, 8, 16]));
					await settleLayout();
				}
				const u = demo.plot;
				const check = () => {
					const expected = rangeY(signed ? -16 : 0, 16, u.bbox.height / u.pxRatio);
					assert.deepEqual([u.scales.y.min, u.scales.y.max], [expected.min, expected.max]);
					assert.deepEqual([u.axes[1]._splits[0], u.axes[1]._splits.at(-1)], [expected.min, expected.max]);
					assert.ok(expected.min <= (signed ? -16 : 0) && expected.max >= 16);
					assertColumnPaint(u, signed ? [[-16, -8], [4, 16]] : [[4, 16]]);
				};
				let scans = 0;
				const scan = u.scales.y.scan;
				u.scales.y.scan = (...args) => { scans++; return scan(...args); };
				u.setSize({width: u.width, height: signed ? 1200 : 200});
				await settleLayout();
				check();
				assert.equal(scans, 0, 'resize reuses prepared bounds');
				u.scales.y.scan = scan;
				if (!signed) continue;
				u.setScale('y', { min: 7, max: 10 });
				await Promise.resolve();
				u.setSize({ width: 280, height: 400 });
				await Promise.resolve();
				assert.deepEqual([u.scales.y.min, u.scales.y.max], [7, 10]);
				u.setScale('y', { min: null, max: null });
				await Promise.resolve();
				check();

				demo.setFrame(adaptHeatmapFrame(oneColumn([16, 32], [32, 64])));
				u.setSize({ width: 280, height: 600 });
				await Promise.resolve();
				const replaced = rangeY(0, 64, u.bbox.height / u.pxRatio);
				assert.deepEqual([u.scales.y.min, u.scales.y.max], [replaced.min, replaced.max]);
			}
		}
		finally { demo?.destroy(); root.remove(); }
	});

	for (const xGapProbability of [.5, 1]) {
		it(`keeps generated column gaps empty through zoom and frame reset (p=${xGapProbability})`, async () => {
			const options = {seed: 1, columns: 5, start: 0, interval: 60000};
			// Two adjacent occupied buckets and a sparse faster bucket, before and after a two-column gap.
			const buckets = new Set([-84, -59, -58].map(exponent => 2 ** (exponent / 8)));
			const sample = p => {
				const [frame] = generateHeatmapCells({...options, xGapProbability: p});
				return cellSample(frame, (_, i) => buckets.has(frame.data.values[1][i]));
			};
			const frame = sample(xGapProbability), source = frame.data.values;
			const full = sample(0).data.values;
			assert.equal(new Set(full[1]).size, buckets.size);
			assert.ok(full[0].length < options.columns * buckets.size, 'retained buckets include missing Y cells');
			const present = new Set(source[0]);
			const missing = Array.from({ length: options.columns }, (_, col) => col)
				.filter(col => !present.has((col + 1) * options.interval));
			assert.deepEqual(missing, xGapProbability == .5 ? [1, 2] : [1, 2, 3]);
			assert.deepEqual(source, full.map(values => values.filter((_, i) => present.has(full[0][i]))));
			const root = geometryRoot(320, 240);
			let demo;
			try {
				demo = createDemo(root, [frame]);
				await Promise.resolve();
				const u = demo.plot;
				assert.deepEqual([u.scales.x.min, u.scales.x.max], [0, options.columns * options.interval]);
				assert.ok(root.querySelector('#status').textContent.startsWith(`${source[0].length.toLocaleString()} cells · 5 one-minute intervals`));

				function check(zoomed) {
					const {left, top} = u.bbox;
					const px = projectEdges(u, 'x'), py = projectEdges(u, 'y');
					// Project source bounds independently of the plugin's grid.
					const boxes = source[0].map((time, id) => {
						const x = px(time - options.interval), y = py(source[2][id]);
						return { id, rect: [x, y, px(time) - x, py(source[1][id]) - y] };
					}).filter(({ rect: [, , w, h] }) => w > 0 && h > 0);
					assertCoverage(u, boxes.map(b => b.rect));
					const hit = (x, y, expected) => {
						u.setCursor({ left: (x - left) / u.pxRatio, top: (y - top) / u.pxRatio });
						assert.equal(u.cursor.idxs[1], expected, `canvas (${x}, ${y})`);
					};
					const row = 2 ** (-59 / 8);
					const cell = col => boxes.find(b => source[0][b.id] === (col + 1) * options.interval && source[1][b.id] === row);
					const {id, rect: [x, y, w, h]} = cell(0);
					const midY = y + h / 2;
					hit(x + w - .25, midY, id);
					hit(x + w, midY, null); // The pixel on the right belongs to the empty column.
					hit(x + w + .25, midY, null);
					hit(x + w / 2, y - .25, id + 1);
					hit(x + w / 2, y, id); // The pixel below the shared edge belongs to this row.
					if (zoomed && xGapProbability === .5) {
						const edge = px(4 * options.interval);
						hit(edge - .25, midY, cell(3).id);
						hit(edge, midY, cell(4).id);
						hit(edge + .25, midY, cell(4).id);
					}
					for (const col of missing) {
						const l = px(col * options.interval), r = px((col + 1) * options.interval);
						// Use occupied ungapped buckets so misses cannot be explained by sparse Y rows.
						const i = full[0].indexOf((col + 1) * options.interval);
						assert.notEqual(i, -1);
						hit((l + r) / 2, (py(full[1][i]) + py(full[2][i])) / 2, null);
					}
				}

				check(false);
				const fullPaint = bitmap(u);
				u.setScale('x', {min: .5 * options.interval, max: 4.75 * options.interval});
				await Promise.resolve();
				check(true);
				root.querySelector('#set-data').click();
				await Promise.resolve();
				assert.deepEqual([u.scales.x.min, u.scales.x.max], [0, options.columns * options.interval]);
				assert.deepEqual(bitmap(u), fullPaint, 'reset restores the original pixels');
				const i = full[0].indexOf(2 * options.interval);
				hoverText(root, u, 1.5 * options.interval, (full[1][i] + full[2][i]) / 2);
				assert.equal(u.cursor.idxs[1], null, 'reapplying data does not fill the gap');
			}
			finally { demo?.destroy(); root.remove(); }
		});
	}

	it('plots generated columns with native UTC labels from months down to seconds', async () => {
		// Two complete columns still span a month boundary.
		const frames = generateHeatmapCells({columns: 2, interval: 16 * 86400000});
		const frame = frames.find(f => f.schema.meta?.type == 'heatmap-cells');
		const [xs, y0, y1, counts] = frame.data.values;
		const root = geometryRoot();
		let demo;
		try {
			demo = createDemo(root, frames);
			await Promise.resolve();
			const u = demo.plot;
			assert.equal(new Set(xs).size, 2);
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
			assert.ok(root.querySelector('#status').textContent.startsWith(`${xs.length.toLocaleString()} cells · 2 23040-minute intervals`));
			const start = u.scales.x.min;
			assertNativeTimeLabels(u);
			for (const control of root.querySelectorAll('select, input, button'))
				assert.equal(control.disabled, false, control.id);
			const drawn = bitmap(u), i = Math.floor(xs.length / 2);
			const x = xs[i] - interval / 2, y = (y0[i] + y1[i]) / 2;
			assert.equal(pixel(u, u.valToPos(x, 'x', true), u.valToPos(y, 'y', true))[3], 255);
			hoverText(root, u, x, y);
			assert.equal(u.cursor.idxs[1], i);
			root.querySelector('#set-data').click();
			await Promise.resolve();
			assert.deepEqual(bitmap(u), drawn, 'reapplying data preserves all pixels');
			for (const span of [86400000, 86399000, 3600000, 60000, 1000]) {
				u.setScale('x', { min: start, max: start + span });
				await Promise.resolve();
				assertNativeTimeLabels(u);
			}
		}
		finally { demo?.destroy(); root.remove(); }
	});
});
