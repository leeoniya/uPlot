import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import '../../scripts/instrument.mjs';
import uPlot from '../../src/uPlot.js';
import { heatmapPlugin } from '../../demos/lib/heatmapPlugin.js';
import { aggregateHeatmap } from '../../demos/lib/heatmapAggregation.js';
import { applyHeatmapFrame } from '../helpers/heatmap-frames.mjs';
import { paintedEdge } from '../helpers/heatmap-edges.mjs';
import { installRasterCanvas } from '../helpers/heatmap-raster-canvas.mjs';

const colors = ['navy', 'gold'];
const navy = [0, 0, 128, 255], gold = [255, 215, 0, 255];
const nextPaint = () => new Promise(requestAnimationFrame);
const exactRange = (u, min, max) => [min, max];

// Frames borrow these columns; a renderer must not rewrite them during an update.
function data(xs = [], ys = [], counts = []) {
	return Object.freeze([null, Object.freeze([xs, ys, counts].map(col => Object.freeze(col)))]);
}

function watchColumn(values, onRead) {
	return new Proxy(values, {get(target, key) {
		if (typeof key === 'string' && /^\d+$/.test(key)) onRead(+key);
		return target[key];
	}});
}

const categoryAxis = labels => ({start: 0, bins: labels.length, align: 0, step: 1, ordinal: true, labels});

async function mount(t, instance, showAxes = false, {data: initial = null, ...opts} = {}) {
	const host = document.createElement('div');
	document.body.append(host);
	t.after(() => host.remove());
	const u = new uPlot({
		mode: 2, width: showAxes ? 400 : 128, height: showAxes ? 252 : 96, pxRatio: 1,
		axes: [{ show: showAxes }, { show: showAxes }], legend: { show: false },
		scales: { x: { time: false, range: exactRange }, y: { range: exactRange } },
		series: [{}, {}], plugins: [instance], ...opts,
	}, initial, host);
	t.after(() => u.destroy());
	await nextPaint();

	const root = u.root, canvas = root.querySelector('canvas');
	const calls = [], setData = u.setData;
	u.setData = (...args) => { calls.push(args[0]); return setData(...args); };
	let updates = 0, draws = 0;
	(u.hooks.setData ??= []).push(() => updates++);
	(u.hooks.draw ??= []).push(() => draws++);

	async function apply(frame) {
		const raw = frame.data, before = calls.length, beforeDraw = draws;
		applyHeatmapFrame(u, instance, frame);
		assert.equal(calls.length, before + 1, 'only the owner calls setData');
		assert.equal(calls[before], raw);
		assert.equal(updates, before + 1, 'the original uPlot setData ran synchronously');
		assert.equal(u.data[1], raw[1]);

		await nextPaint();
		assert.equal(calls.length, before + 1, 'no deferred setData');
		assert.equal(updates, before + 1, 'no second update coalesced into the same draw');
		assert.equal(draws, beforeDraw + 1, 'one committed draw');
		assert.equal(u.data[1], raw[1]);
		assert.equal(root.parentNode, host);
		assert.equal(host.querySelectorAll('canvas').length, 1);
		assert.equal(root.querySelector('canvas'), canvas);
	}

	return { u, apply, get draws() { return draws; }, get updates() { return updates; } };
}

function checkScales(u, x, y) {
	for (const [key, expected] of [['x', x], ['y', y]]) {
		const scale = u.scales[key];
		assert.deepEqual(scale.scan(u, key).slice(0, 2), expected, `${key} scanner supplies outer cell edges`);
		assert.deepEqual([scale.min, scale.max], expected, `${key} display range`);
	}
}

function bitmap(u) {
	const {width, height} = u.ctx.canvas;
	return u.ctx.getImageData(0, 0, width, height).data;
}

function pixel(u, x, y) {
	return Array.from(u.ctx.getImageData(Math.floor(u.valToPos(x, 'x', true)), Math.floor(u.valToPos(y, 'y', true)), 1, 1).data);
}

function hover(u, x, y) {
	u.setCursor({ left: u.valToPos(x, 'x'), top: u.valToPos(y, 'y') });
	return u.cursor.idxs[1];
}

// The oracle uses explicit cell edges in source order, not grid IDs or palette fill order.
function checkCells(u, cells, hovered) {
	const actual = bitmap(u), expected = new Uint8ClampedArray(actual.length);
	cells.forEach(([x0, x1, y0, y1, rgba], id) => {
		assert.equal(hover(u, (x0 + x1) / 2, (y0 + y1) / 2), id);
		if (hovered) assert.equal(hovered.at(-1), id, 'onHover reports the raw source index');
		const l = paintedEdge(u, 'x', x0), r = paintedEdge(u, 'x', x1);
		const t = paintedEdge(u, 'y', y1), b = paintedEdge(u, 'y', y0);
		for (let y = t; y < b; y++) for (let x = l; x < r; x++)
			expected.set(rgba, 4 * (y * u.ctx.canvas.width + x));
	});
	const diff = actual.findIndex((v, i) => v !== expected[i]);
	assert.equal(diff, -1, `first differing RGBA byte: ${diff}`);
}

describe('sparse heatmap frame updates', () => {
	beforeEach(t => installRasterCanvas(t));
	it('stages config without work, prepares the installed data synchronously, and reuses it on redraw', async t => {
		const prepared = [], domains = [];
		let paletteReads = 0;
		const instance = heatmapPlugin({
			colors: () => { paletteReads++; return colors; },
			onPrepare: (plot, min, max) => prepared.push({plot, data: plot.data, bounds: [min, max]}),
			onColorScale: ({min, max}) => domains.push([min, max]),
		});
		const chart = await mount(t, instance), {u} = chart;
		assert.deepEqual(u.data, [null, [[], []]]);
		assert.equal(instance.cellAt(0), null);
		assert.equal(instance.asinhThreshold, 1);
		assert.ok(!bitmap(u).some(Boolean), 'empty canvas');
		assert.equal(paletteReads, 0, 'mounting does not request colors');
		assert.equal(prepared.length, 0, 'mounting does not prepare a frame');
		assert.deepEqual(domains, [], 'mounting does not publish a color domain');

		for (const [i, start] of [2, 8].entries()) {
			const x = categoryAxis(['A', i ? 'C' : 'B']), y = {start, bins: 4, align: 1, step: 2};
			const reads = [], lastY = start + 2 * (i + 1);
			const raw = data([0, i], watchColumn([start, lastY], idx => reads.push(idx)), [1, i + 2]);
			const before = u.data, draws = chart.draws, palettes = paletteReads;
			assert.equal(instance.config({grid: {x, y}}), undefined);
			await nextPaint();
			assert.equal(u.data, before);
			assert.equal(chart.updates, i);
			assert.equal(chart.draws, draws, 'config did not schedule a paint');
			assert.equal(prepared.length, i);
			assert.equal(paletteReads, palettes);
			assert.equal(domains.length, i);

			u.setData(raw);
			assert.equal(prepared.length, i + 1);
			assert.equal(prepared[i].plot, u);
			assert.equal(prepared[i].data[1], raw[1], 'onPrepare sees the tuple installed by the owner');
			assert.deepEqual(prepared[i].bounds, [start, lastY + 2]);
			assert.deepEqual(domains[i], [1, i + 2]);
			assert.equal(instance.asinhThreshold, start);
			assert.deepEqual(u.scales.y.scan(u, 'y').slice(0, 2), [start, start + 8]);
			assert.deepEqual(instance.cellAt(1), {x0: i - .5, x1: i + .5, y0: lastY, y1: lastY + 2, count: i + 2});
			await nextPaint();
			u.redraw();
			await nextPaint();
			assert.deepEqual(reads, [0, 1], 'draw and redraw reuse the mapped numeric rows');
			assert.equal(prepared.length, i + 1, 'redraw does not prepare the frame again');
			assert.equal(domains.length, i + 1);
		}
	});

	it('preserves fractional aggregateHeatmap bounds and uses the original columns', async t => {
		const xs = [], ys = [];
		for (let i = 0; i <= 500; i++) {
			xs.push(1234.5 + i / 47);
			ys.push(-123.45 + i / 31);
		}
		const agg = aggregateHeatmap(xs, ys, 173, 259);
		const columns = agg.data[1].slice();
		const instance = heatmapPlugin();
		const {u, apply} = await mount(t, instance, true);
		await apply(agg);

		columns.forEach((column, i) => assert.equal(u.data[1][i], column));
		const {x0, y0} = instance.cellAt(0);
		const {x1, y1} = instance.cellAt(columns[2].length - 1);
		assert.ok(Math.abs(x0 - xs[0]) < 1e-12);
		assert.ok(Math.abs(y0 - ys[0]) < 1e-12);
		assert.ok(Math.abs(x1 - xs.at(-1)) < 1e-12);
		assert.ok(Math.abs(y1 - ys.at(-1)) < 1e-12);
	});

	it('scans counts for a new heatmap tuple but not for a scatter-only update', async t => {
		let reads = 0;
		const domains = [], grid = {x: categoryAxis(['X']), y: categoryAxis(['A', 'B'])};
		const counts = watchColumn([3, 8], () => reads++);
		const instance = heatmapPlugin({colors, colorDomain: [null, 10], onColorScale: ({min, max}) => domains.push([min, max, reads])});
		const heat = [[0, 0], [0, 1], counts];
		instance.config({grid});
		const {u} = await mount(t, instance, false, {
			series: [{}, {}, {facets: [{scale: 'x'}, {scale: 'y'}]}], data: [null, heat, undefined],
		});
		assert.equal(u.data[1], heat);
		assert.deepEqual(u.data[2], [[], []]);
		assert.deepEqual(domains, [[3, 10, 2]], 'the scan supplies the minimum and preserves the fixed maximum');
		const scatter = [[0], [1]];
		reads = 0;
		u.setData([null, heat, scatter]);
		assert.equal(u.data[2], scatter);
		assert.equal(reads, 0, 'synchronous preparation did not revisit heatmap counts');
		u.setData([null, [[0], [0], watchColumn([12], () => reads++)], scatter]);
		assert.deepEqual(domains[1], [10, 10, 1], 'a new heatmap tuple refreshes the domain');
	});

	it('paints cells and native points in series order on setData and cached-path redraw', async t => {
		const prepared = [], red = [255, 0, 0, 255];
		const instance = heatmapPlugin({colors: ['navy'], onPrepare: u => prepared.push(u.data[1])});
		const facets = [[0, 1], [0, 1], [5, 8]], points = [[1.5], [1.5]];
		const chart = await mount(t, instance, false, {
			data: [null, facets, null],
			focus: {promote: true},
			scales: {x: {time: false, range: [0, 2]}, y: {range: [0, 2]}},
			series: [{}, {}, {facets: [{scale: 'x'}, {scale: 'y'}], paths: () => null,
				points: {show: true, shape: 2, size: 8, width: 0, fill: 'red', paths: uPlot.paths.points({batch: false})}}],
		});
		const {u} = chart, heatmapPoints = u.series[1].points, paths = heatmapPoints.paths;
		heatmapPoints.paths = (...args) => {
			assert.equal(pixel(u, 1.5, 1.5)[3], 0, 'the canvas is clear before series 1');
			const result = paths(...args);
			assert.deepEqual(pixel(u, 1.5, 1.5), navy, 'paths painted the cell under the point');
			return result;
		};

		const axis = {start: 0, step: 1, align: 1, bins: 2};
		const composed = [null, facets, points];
		assert.equal(prepared.length, 0);
		assert.equal(u.data[1], facets);
		instance.config({grid: {x: axis, y: axis}});
		u.setData(composed);
		await nextPaint();
		assert.equal(u.data[1], facets);
		assert.equal(u.data[2], points);
		assert.equal(prepared.length, 1, 'first config prepares even the already-installed tuple');
		assert.deepEqual([chart.updates, chart.draws], [1, 1]);
		assert.deepEqual(pixel(u, 1.5, 1.5), red, 'the native point covers the heatmap pixel');
		assert.equal(hover(u, 1.5, 1.5), 1);
		assert.notEqual(u.cursor.idxs[2], 1, 'the points series must not receive heatmap index 1');

		u.redraw(false, false);
		await nextPaint();
		assert.deepEqual([chart.updates, chart.draws], [1, 2]);
		assert.deepEqual(pixel(u, .5, .5), navy, 'redraw repainted the heatmap after the canvas clear');
		assert.deepEqual(pixel(u, 1.5, 1.5), red, 'the point remains on top after redraw');
		assert.equal(prepared.length, 1);

		const otherPoints = [[.5], [.5]];
		u.setData([null, facets, otherPoints]);
		await nextPaint();
		assert.equal(prepared.length, 1, 'replacing only the points tuple reuses heatmap preparation');
		const newTuple = facets.slice();
		u.setData([null, newTuple, otherPoints]);
		assert.equal(prepared.length, 2, 'a new heatmap tuple prepares without config even with the same columns');
		assert.equal(prepared[1], newTuple);
		await nextPaint();

		u.setSeries(1, {focus: true});
		await nextPaint();
		assert.deepEqual(pixel(u, .5, .5), navy, 'the focused heatmap paints over the point');
		u.setSeries(null, {focus: true});
		await nextPaint();
		assert.deepEqual(pixel(u, .5, .5), red, 'clearing focus restores series order');
	});

	it('replaces both grids with one update and keeps declared bounds when no cells remain', async t => {
		const hovered = [], domains = [];
		const instance = heatmapPlugin({colors, onHover: (u, i) => hovered.push(i), onColorScale: ({min, max}) => domains.push([min, max])});
		const {u, apply} = await mount(t, instance);
		const raw = data([20, 40], [3, 12], [8, 2]);
		const x = {start: 10, bins: 5, align: -1, step: 10};
		let grid = {x, y: {start: 3, bins: 4, align: 1, factor: 2}};
		await apply({data: raw, grid});
		assert.equal(u.series[1].facets.length, 2, 'count is not a coordinate');
		checkScales(u, [0, 50], [3, 48]);
		checkCells(u, [[10, 20, 3, 6, gold], [30, 40, 12, 24, navy]], hovered);
		assert.equal(hover(u, 5, 4), null);
		assert.equal(hover(u, 25, 10), null);
		assert.equal(hover(u, 45, 36), null);

		grid = {x: {...x, align: 1}, y: {start: 0, bins: 5, align: 0, step: 3}};
		await apply({data: raw, grid});
		checkCells(u, [[20, 30, 1.5, 4.5, gold], [40, 50, 10.5, 13.5, navy]], hovered);
		await apply({data: data(), grid});
		checkScales(u, [10, 60], [-1.5, 13.5]);
		assert.ok(!bitmap(u).some(Boolean), 'empty frame clears the previous pixels');
		assert.equal(instance.cellAt(0), null);
		assert.equal(hover(u, 25, 3), null);
		assert.equal(hovered.at(-1), null);
		assert.deepEqual(domains.at(-1), [0, 0]);
		await apply({data: raw, grid});
		assert.equal(hover(u, 25, 3), 0);
		assert.deepEqual(domains.at(-1), [2, 8]);
	});

	it('paints and hits the same sparse cells from typed columns with different alignments', async t => {
		const hovered = [];
		const {u, apply} = await mount(t, heatmapPlugin({colors, onHover: (u, i) => hovered.push(i)}));
		const counts = Float32Array.of(.5, 2, .5);
		for (const [xAlign, yAlign, xs, ys] of [
			[1, 0, [10, 10, 14], [0, 4, 2]],
			[0, 1, [11, 11, 15], [-1, 3, 1]],
			[-1, -1, [12, 12, 16], [1, 5, 3]],
		]) {
			const grid = {x: {start: xs[0], bins: 3, step: 2, align: xAlign}, y: {start: ys[0], bins: 3, step: 2, align: yAlign}};
			await apply({grid, data: [null, [Uint8Array.from(xs), Int8Array.from(ys), counts]]});
			checkScales(u, [10, 16], [-1, 5]);
			checkCells(u, [[10, 12, -1, 1, navy], [10, 12, 3, 5, gold], [14, 16, 1, 3, navy]], hovered);
			assert.equal(hover(u, 11, 2), null, 'missing row');
			assert.equal(hover(u, 13, 2), null, 'missing column');
		}
	});

	it('paints and hits two occupied cells at opposite corners of a sparse grid', async t => {
		const {u, apply} = await mount(t, heatmapPlugin({colors}));
		const x = {start: 1, bins: 120, align: -1, step: 1}, y = {start: 0, bins: 60, align: 1, step: 1};
		await apply({data: data([1, 120], [0, 59], [1, 2]), grid: {x, y}});
		checkCells(u, [[0, 1, 0, 1, navy], [119, 120, 59, 60, gold]]);
		assert.equal(hover(u, 60.5, 30.5), null);
	});

	it('prepares zero-based category and edge ranks without reading Y or unneeded counts', async t => {
		const x = {start: 0, bins: 3, align: 0, step: 1};
		for (const edges of [false, true]) {
			const domains = [];
			const options = edges ? {colors, colorDomain: [1, 8], onColorScale: ({min, max}) => domains.push([min, max])} : {colorScale: () => 'sqrt'};
			const instance = heatmapPlugin(options), {u, apply} = await mount(t, instance);
			let yReads = 0, countReads = 0;
			const raw = data([0, 0, 2], watchColumn([0, 3, 1], () => yReads++), watchColumn([2, 8, 1], () => countReads++));
			const labels = ['A', 'B', 'C', 'D'];
			const y = {start: 0, bins: 4, step: 1, align: edges ? 1 : 0, ordinal: true, labels: edges ? [...labels, 'E'] : labels};
			// Observe preparation synchronously, before draw or hover reads these columns.
			u.hooks.setData.push(() => assert.deepEqual([yReads, countReads], [0, 0]));
			await apply({data: raw, grid: {x, y}});
			assert.equal(hover(u, 0, edges ? 3.5 : 3), 1);
			assert.equal(hover(u, 1, 1), null);
			if (edges) assert.deepEqual(domains, [[1, 8]]);
		}
	});

	it('skips clipped parts of each row run on zoom, with and without cell gaps', async t => {
		const n = 1024, ranks = Array.from({length: n}, (_, i) => i);
		let yReads = 0, gap = 0;
		const countReads = new Set();
		const upper = ranks.map(i => i + 1);
		const raw = data(Array(n).fill(0), watchColumn(upper, () => yReads++), watchColumn(upper.slice(), i => countReads.add(i)));
		const {u, apply} = await mount(t, heatmapPlugin({colors: ['navy'], cellGap: () => gap}));
		u.hooks.setData.push(() => {
			assert.equal(yReads, 0, 'upper-edge ranks need no row mapping');
			assert.equal(countReads.size, 0, 'a solid palette needs no count-domain scan during preparation');
		});
		await apply({data: raw, grid: {x: {start: 0, bins: 1, align: 1, step: 1}, y: {start: 1, bins: n, align: -1, step: 1, ordinal: true, labels: [...ranks, n].map(String)}}});
		for (gap of [0, .5]) {
			yReads = 0;
			countReads.clear();
			u.setScale('y', {min: 510, max: 514});
			u.redraw();
			await nextPaint();
			for (const i of countReads) assert.ok(i >= 510 && i < 514, `read clipped count ${i}`);
			assert.equal(pixel(u, .5, 512)[3], gap ? 191 : 255, 'fractional gap at the row boundary');
			assert.ok(yReads < 40, `expected two searches and four visible ranks, got ${yReads} reads`);
			for (let row = 510; row < 514; row++) {
				assert.deepEqual(pixel(u, .5, row + .5), navy);
				assert.equal(hover(u, .5, row + .5), row);
			}
		}
	});

	it('rounds numeric unit-grid anchors and collects counts during row mapping', async t => {
		const reads = [], domains = [];
		const instance = heatmapPlugin({colors, onColorScale: ({min, max}) => domains.push([min, max])});
		const {u, apply} = await mount(t, instance);
		const x = {start: 0, bins: 1, align: 1, step: 1}, y = {...x, bins: 5};
		const raw = data([0, 0, 0], watchColumn([0, 2 + 1e-10, 4], i => reads.push(`y${i}`)), watchColumn([3, .5, 8], i => reads.push(`c${i}`)));
		u.hooks.setData.push(() => {
			assert.deepEqual(reads.filter(key => key[0] === 'c'), ['c0', 'c1', 'c2']);
			assert.ok(reads.indexOf('c0') < reads.lastIndexOf('y2'), 'counts did not wait for a separate traversal');
		});
		await apply({data: raw, grid: {x, y}});
		assert.deepEqual(domains.at(-1), [.5, 8]);
		assert.deepEqual(instance.cellAt(hover(u, .5, 2.5)), {x0: 0, x1: 1, y0: 2, y1: 3, count: .5});
	});

	it('uses prepared row IDs for occupied bounds and exposes current cells inside onColorScale', async t => {
		const reads = [];
		let bounds, preparedReads, cell;
		const instance = heatmapPlugin({
			onColorScale: () => { cell = instance.cellAt(3); },
			onPrepare: (u, min, max) => { bounds = [min, max]; preparedReads = reads.slice(); },
		});
		const {apply} = await mount(t, instance);
		const x = {start: 0, bins: 5, step: 1, align: 1};
		const watchY = ys => watchColumn(ys, i => reads.push(i));
		await apply({data: data([1, 1, 1, 3], watchY([12, 14, 16, 10]), [1, 2, 3, 4]),
			grid: {x, y: {start: 8, bins: 6, step: 2, align: 1}}});
		assert.deepEqual(preparedReads, [0, 1, 2, 3], 'mapping reads each anchor once, including run endpoints');
		assert.deepEqual(bounds, [10, 18]);
		assert.deepEqual(cell, {x0: 3, x1: 4, y0: 10, y1: 12, count: 4});

		reads.length = 0;
		await apply({data: data([0, 0, 0, 2], watchY([2, 3, 4, 1]), [1, 2, 3, 5]),
			grid: {x, y: {start: 1, bins: 4, step: 1, align: -1, ordinal: true, labels: ['A', 'B', 'C', 'D', 'E']}}});
		assert.ok(!preparedReads.includes(1), 'borrowed ranks need no interior reads for bounds');
		assert.deepEqual(bounds, [0, 4]);
		assert.deepEqual(cell, {x0: 2, x1: 3, y0: 0, y1: 1, count: 5});
	});

	it('keeps borrowed ranks read-only across mapped, empty and in-place frame updates', async t => {
		const domains = [], bounds = [], instance = heatmapPlugin({colors: ['navy'], colorDomain: [null, 10],
			onColorScale: ({min, max}) => domains.push([min, max]), onPrepare: (u, min, max) => bounds.push([min, max]),
		});
		const {u, apply} = await mount(t, instance);
		const x = {start: 0, bins: 3, step: 1, align: 0};
		const ys = Uint8Array.of(1, 3, 2), counts = [15, 2, 20];
		const y = {start: 0, bins: 4, align: 0, step: 1};
		const config = {grid: {x, y}};
		const frame = {...config, data: [null, [[0, 0, 2], ys, counts]]};
		instance.config(config);
		u.setData(frame.data);
		await nextPaint();
		assert.deepEqual(bounds.at(-1), [.5, 3.5]);
		assert.equal(hover(u, 0, 3), 1);
		ys[1] = 2;
		counts[1] = 12;
		instance.config(config);
		u.setData(frame.data);
		assert.equal(bounds.length, 2, 'the same config object forces preparation of the same mutated tuple');
		await nextPaint();
		assert.deepEqual(bounds.at(-1), [.5, 2.5]);
		assert.equal(hover(u, 0, 2), 1);
		assert.equal(hover(u, 0, 3), null);

		// The same source can use a different first rank without changing its contents.
		frame.grid.y = {...y, start: 1, align: -1};
		counts[0] = .5;
		await apply(frame);
		assert.deepEqual([...ys], [1, 2, 2]);
		assert.deepEqual(bounds.at(-1), [0, 2]);
		assert.deepEqual(instance.cellAt(0), {x0: -.5, x1: .5, y0: 0, y1: 1, count: .5});
		assert.equal(hover(u, 0, 1.5), 1);
		await apply({...frame, data: data()});
		assert.deepEqual(bounds.at(-1), [null, null]);
		frame.grid.y = y;
		await apply(frame);
		assert.equal(hover(u, 2, 2), 2);
		assert.deepEqual(domains, [[2, 10], [10, 10], [.5, 10], [10, 10], [.5, 10]]);
	});

	it('retains the count domain for a palette getter that gains colors on redraw', async t => {
		let palette = ['navy'];
		const instance = heatmapPlugin({colors: () => palette}), {u, apply} = await mount(t, instance);
		const x = {start: 0, bins: 1, step: 1, align: 0};
		const y = categoryAxis(['A', 'B', 'C']);
		await apply({data: data([0, 0], [0, 2], [9, 2]), grid: {x, y}});
		palette = colors;
		u.redraw();
		await nextPaint();
		assert.deepEqual(pixel(u, 0, 0), gold);
		assert.deepEqual(pixel(u, 0, 2), navy);
	});

	it('supplies default axis callbacks in opts and keeps their identities through init', async t => {
		const instance = heatmapPlugin();
		const grid = {x: categoryAxis(['A', 'B']), y: {start: 0, bins: 4, align: 1, step: .25}};
		instance.config({grid});
		let configured, initialized;
		const callbacks = axes => axes.map(({splits, values}) => [splits, values]);
		const observer = {
			opts: (u, opts) => { configured = callbacks(opts.axes); },
			hooks: {init: u => { initialized = callbacks(u.axes); }},
		};
		const {u} = await mount(t, instance, true, {
			axes: undefined, plugins: [instance, observer], data: data([0], [0], [2]),
		});
		assert.equal(configured.length, 2);
		assert.ok(configured.flat().every(fn => typeof fn === 'function'));
		assert.deepEqual(initialized, configured);
		assert.deepEqual(u.axes[0]._values, ['A', 'B']);
		assert.equal(u.scales.y.scan, instance.scanY);
		assert.deepEqual(instance.scanY(), [0, 1]);
		assert.deepEqual(u.axes[1].values(u, [0, .25, .5]), ['0.00', '0.25', '0.50']);
	});

	it('leaves hidden, unrelated and time axes alone and uses native log and asinh splits', async t => {
		for (const [distr, splits] of [[3, uPlot.logSplits], [4, uPlot.asinhSplits]]) {
			const instance = heatmapPlugin();
			const x = {start: 60000, bins: 4, step: 60000, align: -1, time: true};
			instance.config({grid: {x, y: {start: 1, bins: 4, factor: 2, align: 1}}});
			const observer = {opts(u, {axes}) {
				for (const i of [0, 2, 3]) {
					assert.equal(axes[i].splits, undefined);
					assert.equal(axes[i].values, undefined);
				}
				assert.equal(axes[1].splits, undefined);
			}};
			const {u} = await mount(t, instance, true, {
				ms: 1, plugins: [instance, observer], data: data([60000], [1], [2]),
				scales: {x: {time: true, range: exactRange}, y: {range: exactRange, distr}, other: {range: [0, 1]}},
				axes: [{}, {}, {show: false}, {scale: 'other'}],
			});
			assert.ok(u.axes[0]._values.length);
			assert.equal(u.axes[1].splits, splits);
		}
	});

	it('uses chart precision for visible numeric ticks and bypasses the formatter above 100 places', async t => {
		const {u} = await mount(t, heatmapPlugin(), true, {
			axes: [{show: false}],
			fmtNum: (v, dec) => `${uPlot.fmtNum(v, dec)}!`,
		});
		const {values} = u.axes[1];
		assert.deepEqual(values(u, [-0, null, .25, .5]), ['0.00!', '', '0.25!', '0.50!']);
		assert.deepEqual(values(u, [0, null, 1]), ['0!', '', '1!']);
		assert.deepEqual(values(u, [0, 1e-101]), ['0e+0', '1e-101']);
	});

	it('applies formatY only to numeric Y ticks between open ends', async t => {
		const instance = heatmapPlugin({formatY: v => `${v} ms`});
		const y = {start: 0, bins: 3, align: 1, step: 1, labels: ['-Inf', '1', '2', '+Inf']};
		const {u, apply} = await mount(t, instance, true, {fmtNum: v => `n${v}`});
		await apply({data: data([0], [0], [1]), grid: {x: y, y}});
		const ticks = [0, 1, null, 3];
		assert.deepEqual(u.axes[0].values(u, ticks), ['-Inf', 'n1', '', '+Inf']);
		assert.deepEqual(u.axes[1].values(u, ticks), ['-Inf', '1 ms', null, '+Inf']);
	});

	it('refreshes ordinal edge labels without changing the cells or adding a paint', async t => {
		const {u, apply} = await mount(t, heatmapPlugin(), true);
		const raw = data([0], [2], [3]);
		const values = ['-Inf', '1', '+Inf'];
		const grid = {x: {start: 0, bins: 1, align: 0, step: 1}, y: {start: 1, bins: 2, align: -1, step: 1, ordinal: true, labels: values}};
		const frame = {data: raw, grid};
		for (const middle of ['1', '2']) {
			values[1] = middle;
			await apply(frame);
			assert.deepEqual(u.axes[1]._values, ['-Inf', middle, '+Inf']);
			assert.equal(hover(u, 0, 1.5), 0);
		}
	});

	it('uses ordinal strings or numeric open ends on identical unit grids', async t => {
		const ticks = [0, 1, 2, 3];
		const {u, apply} = await mount(t, heatmapPlugin(), true, {axes: [{splits: ticks}, {splits: ticks}]});
		const labels = ['-Inf', '1.00', '2.00', '+Inf'];
		const axis = {start: 1, bins: 3, align: -1, step: 1, labels};
		const frame = {data: data([1], [1], [4]), grid: {x: axis, y: axis}};
		for (const ordinal of [true, false]) {
			axis.ordinal = ordinal;
			await apply(frame);
			for (const a of u.axes) assert.deepEqual(a._values, ordinal ? labels : ['-Inf', '1', '2', '+Inf']);
		}
		labels[0] = '0.00';
		labels[3] = '3.00';
		await apply(frame);
		for (const a of u.axes) assert.deepEqual(a._values, ['0', '1', '2', '3']);
	});

	it('adds visible open edges to native linear splits and drops only a crowded neighbor', async t => {
		const {u, apply} = await mount(t, heatmapPlugin(), true, {axes: [{splits: [1, 3]}, {incrs: [1], space: 20}]});
		const y = u.axes[1];
		for (const [start, expected] of [[.875, [.875, 2, 3, 4, 4.875]], [.125, [.125, 1, 2, 3, 4.125]]]) {
			const labels = ['-Inf', ...[1, 2, 3].map(i => String(start + i)), '+Inf'];
			const axis = {start, bins: 4, align: 1, step: 1, labels};
			await apply({data: data([start], [start], [1]), grid: {x: axis, y: axis}});
			assert.deepEqual(y._splits, expected);
			assert.equal(y._values[0], '-Inf');
			assert.equal(y._values.at(-1), '+Inf');
			assert.deepEqual(u.axes[0]._splits, [1, 3], 'custom splits take precedence');
		}
		u.setScale('y', {min: 1.25, max: 3.75});
		await nextPaint();
		assert.deepEqual(y._splits, [2, 3]);
		assert.deepEqual(y._values, ['2', '3']);
	});

	it('keeps source hover bounds separate from the two kinds of leading zero on log', async t => {
		const instance = heatmapPlugin({zeroHeight: 4});
		const {u, apply} = await mount(t, instance, false, {
			scales: {x: {time: false, range: exactRange}, y: {distr: 3, log: 2, range: exactRange}},
		});
		const x = {start: 1, bins: 1, align: -1, step: 1};
		for (const zeroBucket of [undefined, [-1e-128, 1e-128]]) {
			const start = zeroBucket?.[0] ?? 0;
			const y = {start, bins: 3, align: 1, factor: 4, nearZero: [null, 3], zeroBucket};
			await apply({data: data([1, 1], [start, 3], [1, 2]), grid: {x, y}});
			checkScales(u, [0, 1], [.75, 48]);
			assert.deepEqual(instance.cellAt(0), {x0: 0, x1: 1, y0: start, y1: zeroBucket?.[1] ?? 3, count: 1});
			assert.equal(hover(u, .5, 1.5), zeroBucket ? null : 0, 'shrinking the marker must not extend the adjacent regular row');
			assert.equal(hover(u, .5, 6), 1);
		}
	});

	it('refreshes fractional log labels when grid spacing changes, not when occupancy changes', async t => {
		const instance = heatmapPlugin();
		const {u, apply} = await mount(t, instance, true, {
			axes: [{}, {logExp: true, space: 10, filter: instance.filterLogSplits}],
			scales: {x: {time: false, range: exactRange}, y: {distr: 3, log: 2, range: [1, 4]}},
		});
		const labels = () => u.axes[1]._splits.filter((_, i) => u.axes[1]._values[i]);
		const x = {start: 0, bins: 1, align: 1, step: 1}, y = {start: 1, bins: 4, align: 1, factor: Math.SQRT2};
		const raw = data([0], [1], [5]);
		for (const cells of [data([0], [2], [5]), raw]) {
			await apply({data: cells, grid: {x, y}});
			assert.deepEqual(labels(), [1, Math.SQRT2, 2, 2 ** 1.5, 4]);
		}
		const native = u.axes[1]._splits.slice();
		assert.ok(native.length > labels().length);
		await apply({data: raw, grid: {x, y: {...y, bins: 2, factor: 2}}});
		assert.deepEqual(u.axes[1]._splits, native);
		assert.deepEqual(labels(), [1, 2, 4]);
	});

	it('updates the log tick floor when a zero row replaces a regular row at the same display range', async t => {
		const instance = heatmapPlugin({zeroHeight: 4});
		const {u, apply} = await mount(t, instance, true, {
			axes: [{}, {logExp: true, incrs: [1], filter: instance.filterLogSplits}],
			scales: {x: {time: false, range: exactRange}, y: {distr: 3, log: 2, range: [.25, 1]}},
		});
		const x = {start: 1, bins: 3, align: -1, step: 1};
		const regular = {start: .5, bins: 1, align: 1, factor: 2};
		const zero = {...regular, start: -.5, bins: 2, nearZero: [null, .5], zeroBucket: [-.5, .5]};
		for (const y of [regular, zero, regular]) {
			await apply({data: data([1, 3], [y.start, y.start], [1, 2]), grid: {x, y}});
			const {_splits, _values} = u.axes[1];
			assert.deepEqual(_splits, [.25, .5, 1]);
			assert.deepEqual(_splits.filter((_, i) => _values[i]), y === zero ? [.5, 1] : _splits);
			if (y === zero) {
				const nearFloor = u.posToVal(u.valToPos(.25, 'y') - 1, 'y');
				assert.deepEqual([.5, 1.5, 2.5].map(x => pixel(u, x, nearFloor)[3]), [255, 0, 255]);
				assert.equal(hover(u, .5, nearFloor), 0);
				assert.equal(hover(u, 1.5, nearFloor), null, 'the missing column has no zero marker');
			}
		}
	});

	it('lays out changed labels, log spacing or log origin once at unchanged display bounds', async t => {
		const instance = heatmapPlugin();
		const {u, apply} = await mount(t, instance, true, {
			axes: [{}, {logExp: true, incrs: [1], filter: instance.filterLogSplits}],
			scales: {x: {time: false, range: exactRange}, y: {distr: 3, log: 2, range: [1, 16]}},
		});
		const x = categoryAxis(['East', 'West']), y = {start: 1, bins: 4, align: 1, factor: 2};
		const frame = {data: [null, [[0], [1], [5]]], grid: {x, y}};
		await apply(frame);
		const axis = u.axes[0], splits = axis.splits, redraw = u.redraw;
		const logLabels = () => u.axes[1]._splits.filter((_, i) => u.axes[1]._values[i]);
		let layouts = 0, requests = 0;
		axis.splits = (...args) => { layouts++; return splits(...args); };
		u.redraw = (...args) => { requests++; return redraw(...args); };
		frame.data[1][2][0]++;
		await apply(structuredClone(frame));
		await apply(frame);
		assert.deepEqual([requests, layouts], [0, 0]);
		assert.deepEqual(logLabels(), [1, 2, 4, 8, 16]);

		x.labels[1] = 'North';
		await apply(frame);
		assert.deepEqual([requests, layouts], [1, 1]);
		assert.deepEqual(axis._values, ['East', 'North']);

		y.bins = 2;
		y.factor = 4;
		await apply(frame);
		assert.deepEqual([requests, layouts], [2, 2]);
		checkScales(u, [-.5, 1.5], [1, 16]);
		assert.deepEqual(u.axes[1]._splits, [1, 2, 4, 8, 16]);
		assert.deepEqual(logLabels(), [1, 4, 16]);

		y.start = 2;
		frame.data[1][1][0] = 2;
		await apply(frame);
		assert.deepEqual([requests, layouts], [3, 3]);
		assert.deepEqual([u.scales.y.min, u.scales.y.max], [1, 16]);
		assert.deepEqual(u.axes[1]._splits, [1, 2, 4, 8, 16]);
		assert.deepEqual(logLabels(), [2, 8]);
	});

	it('labels ordinal centers including empty categories and restores numeric labels', async t => {
		const instance = heatmapPlugin();
		const {u, apply} = await mount(t, instance, true);
		const raw = data([0, 2], [1, 0], [4, 9]);
		for (const [xs, ys] of [
			[['East', 'West', 'North'], ['Open', 'Closed']],
			[['Mon', 'Tue', 'Wed', 'Thu'], ['Low', 'Mid', 'High']],
		]) {
			await apply({data: raw, grid: {x: categoryAxis(xs), y: categoryAxis(ys)}});
			checkScales(u, [-.5, xs.length - .5], [-.5, ys.length - .5]);
			for (const [i, labels] of [xs, ys].entries()) {
				assert.deepEqual(u.axes[i]._splits, labels.map((_, j) => j));
				assert.deepEqual(u.axes[i]._values, labels);
			}
			assert.equal(hover(u, 0, 1), 0);
			assert.equal(hover(u, 1, 0), null);
			assert.equal(hover(u, 2, 0), 1);
			assert.deepEqual(instance.cellAt(1), {x0: 1.5, x1: 2.5, y0: -.5, y1: .5, count: 9});
		}
		const x = {start: 0, bins: 4, align: 0, step: 1};
		await apply({data: raw, grid: {x, y: {...x, bins: 3}}});
		checkScales(u, [-.5, 3.5], [-.5, 2.5]);
		assert.ok(u.axes.every(axis => axis._values.length && axis._values.every(label => label != null && label !== '' && Number.isFinite(+label))));
	});

	it('respects custom scans, ranges and axis labels', async t => {
		const {u, apply} = await mount(t, heatmapPlugin(), true, {
			scales: {x: {scan: () => [-1, 3], range: exactRange}, y: {range: [0, 4]}},
			axes: [{splits: [0, 2], values: (u, ticks) => ticks.map(v => `x${v}`)}, {}],
		});
		await apply({data: data([0], [0], [4]), grid: {x: categoryAxis(['A', 'B', 'C']), y: {start: 0, bins: 1, align: 1, step: 1}}});
		assert.deepEqual([u.scales.x.min, u.scales.x.max], [-1, 3]);
		assert.deepEqual([u.scales.y.min, u.scales.y.max], [0, 4]);
		assert.deepEqual(u.axes[0]._splits, [0, 2]);
		assert.deepEqual(u.axes[0]._values, ['x0', 'x2']);
	});
});
