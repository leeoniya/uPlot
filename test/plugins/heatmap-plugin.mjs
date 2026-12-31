import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import uPlot from '../helpers/with-path-cache.mjs';
import { rangeY } from '../../src/rangeY.js';
import { heatmapPlugin } from '../../demos/lib/heatmapPlugin.js';
import { compileGridAxis, factorInfo } from '../../demos/lib/heatmapGrid.js';
import { scatterPlugin } from '../../demos/lib/scatterPlugin.js';
import { applyHeatmapFrame, cellsFrame } from '../helpers/heatmap-frames.mjs';
import { createDemoRoot } from '../helpers/heatmap-demo.mjs';
import { createDemo } from '../../demos/heatmap-cells.js';
import { adaptHeatmapFrame } from '../../demos/lib/heatmapFrameAdapters.js';
import Flatbush from '../../demos/lib/flatbush.js';
import { minVisibleSpan, paintedEdge, subpixelColumn } from '../helpers/heatmap-edges.mjs';
import { installRasterCanvas } from '../helpers/heatmap-raster-canvas.mjs';
import { checkEmpty, checkPaint, pixel, rasterHit } from '../helpers/heatmap-raster-oracle.mjs';

function linearDemoBounds(u, min, max) {
	const result = rangeY(min, max, u.bbox.height / u.pxRatio);
	return [result?.min ?? null, result?.max ?? null];
}

const empty = () => [null, [[], [], []]];
const emptyFrame = () => ({data: empty(), grid: {x: linearAxis(0, 0), y: linearAxis(0, 0)}});
const linearAxis = (start, bins, align = 1, step = 1) => ({start, bins, align, step});
const enter = u => u.over.dispatchEvent(new MouseEvent('mouseenter'));

function insetBoxes(boxes, gapX, gapY) {
	if (gapX === 0 && gapY === 0) return boxes;
	return boxes.filter(({rect: [, , w, h]}) => w > gapX && h > gapY)
		.map(({id, count, rect: [x, y, w, h]}) => ({id, count, rect: [x + gapX / 2, y + gapY / 2, w - gapX, h - gapY]}));
}

// Fixtures supply upper X and lower Y anchors. The oracle retains the complete edges,
// including empty bins, and the occupied (column, row) pairs in source order.
function sparseFixture(xEdges, yEdges, grid, include, count = (col, row, id) => id + 1) {
	const data = empty(), cells = [];
	const [xs, ys, counts] = data[1];
	for (let col = 0; col < xEdges.length - 1; col++) {
		for (let row = 0; row < yEdges.length - 1; row++) {
			if (!include(col, row)) continue;
			counts.push(count(col, row, cells.length));
			cells.push({col, row});
			xs.push(xEdges[col + 1]);
			ys.push(yEdges[row]);
		}
	}
	return {data, grid, cells, xEdges, yEdges};
}

function fixture({x = {step: 1}, y = {factor: 2}, nx = 7, ny = 6,
	x0 = x.factor ? 1 : 0, y0 = y.factor ? 1 : 0,
	include = (col, row) => col != 2 && row != 2 && (col + row) % 4 != 1, count} = {}) {
	const edges = (lo, bins, {step, factor}) => Array.from({length: bins + 1}, (_, i) =>
		factor ? lo * factor ** i : lo + i * step);
	const xEdges = edges(x0, nx, x), yEdges = edges(y0, ny, y);
	return sparseFixture(xEdges, yEdges, {
		x: {...x, start: x.factor ? x0 * x.factor : x0 + x.step, bins: nx, align: -1},
		y: {...y, start: y0, bins: ny, align: 1},
	}, include, count);
}

// The supplied edges describe the complete runs; a gap between signs is not a source bin.
function edgeFixture(yEdges, spacing, include = (col, row) => col != 2 && (col + row) % 4 != 1, nx = 5) {
	const xEdges = Array.from({length: nx + 1}, (_, i) => i);
	const y = {...spacing, start: yEdges[0], bins: yEdges.length - 1, align: 1};
	const split = spacing.factor && yEdges[0] < 0 ? yEdges.findIndex(edge => edge > 0) : -1;
	if (split > 0) {
		y.nearZero = [yEdges[split - 1], yEdges[split]];
		y.bins--;
	}
	return sparseFixture(xEdges, yEdges, {x: linearAxis(1, nx, -1), y},
		(col, row) => row + 1 !== split && include(col, row));
}

function occupiedBounds(f) {
	return [Math.min(...f.cells.map(({row}) => f.yEdges[row])), Math.max(...f.cells.map(({row}) => f.yEdges[row + 1]))];
}

function watchColumn(column, onRead) {
	return new Proxy(column, {get(target, key) {
		const value = target[key];
		if (/^\d+$/.test(String(key))) onRead(value, Number(key));
		return value;
	}});
}

function withCountReads([, [xs, ys, counts]], onRead) {
	return [null, [xs, ys, watchColumn(counts, onRead)]];
}

// An uncontested cell needs at most one candidate read and one winner read.
// On subpixel grids several bands can share a cell. Offscreen counts stay unread.
function checkReadBudget(reads, visible, limit = 2 * visible.length) {
	assert.deepEqual(new Set(reads), new Set(visible));
	assert.ok(reads.length <= limit, `${reads.length} count reads for ${visible.length} visible cells`);
}

// One read per candidate, plus one per candidate-band intersection (winner
// color or comparison). A fractional edge can split off one band on each side.
function bandReadBudget(boxes) {
	const bands = (lo, hi) => Math.min(Math.ceil(hi) - Math.floor(lo), 1 + (lo % 1 !== 0) + (hi % 1 !== 0));
	return boxes.reduce((n, {rect: [x, y], right, bottom}) => n + 1 + bands(x, right) * bands(y, bottom), 0);
}

function sourceFixture(xs, lo, hi, width) {
	const cols = new Map(), rows = new Map();
	for (let i = 0; i < xs.length; i++) {
		cols.set(xs[i] - width, 0).set(xs[i], 0);
		rows.set(lo[i], 0).set(hi[i], 0);
	}
	function indexEdges(index) {
		const edges = Array.from(index.keys()).sort((a, b) => a - b);
		edges.forEach((edge, i) => index.set(edge, i));
		return edges;
	}
	const xEdges = indexEdges(cols), yEdges = indexEdges(rows);
	const cells = xs.map((v, i) => ({ col: cols.get(v - width), row: rows.get(lo[i]) }));
	return { xEdges, yEdges, cells };
}

function signedEdges(factor = 2, first = -4, last = 4) {
	const positive = [];
	for (let exponent = first; exponent <= last; exponent++)
		positive.push(factor ** exponent);
	return [...positive.map(v => -v).reverse(), ...positive];
}

function recordPrepare(calls) {
	return (u, min, max, threshold) => calls.push([u, min, max, threshold]);
}

function close(actual, expected, tolerance = 1e-9) {
	assert.equal(actual.length, expected.length);
	if (!actual.every((v, i) => Math.abs(v - expected[i]) <= tolerance))
		assert.fail(`${actual} != ${expected} within ${tolerance}`);
}

function projectedBox(u, x0, x1, y0, y1, snapX = true, snapY = true) {
	const x = paintedEdge(u, 'x', x0, snapX), right = paintedEdge(u, 'x', x1, snapX);
	const y = paintedEdge(u, 'y', y1, snapY), bottom = paintedEdge(u, 'y', y0, snapY);
	return { bottom, rect: [x, y, right - x, bottom - y] };
}

function centerColumns(u, xEdges, xs) {
	const raw = xEdges.map(v => u.valToPos(v, 'x', true));
	return xs.slice(1).map((r, col) => subpixelColumn(raw[col], raw[col + 1], xs[col], r));
}

// The oracle uses the fixture's explicit edges, not plugin row IDs or lookup results.
function oracleRects(u, f, gap = 0) {
	const project = (key, edges) => {
		const snap = gap == 0 && minVisibleSpan(u, key, edges) >= 1;
		return edges.map(v => paintedEdge(u, key, v, snap));
	};
	const xs = project('x', f.xEdges), ys = project('y', f.yEdges);
	const centers = gap == 0 ? centerColumns(u, f.xEdges, xs) : [];
	return f.cells.map(({ col, row }, id) => ({ id, centerX: centers[col], right: xs[col + 1], bottom: ys[row],
		rect: [xs[col], ys[row + 1], xs[col + 1] - xs[col], ys[row] - ys[row + 1]],
	})).filter(({ rect }) => rect[2] > 0 && rect[3] > 0)
		.map(box => ({...box, count: (f.counts ?? f.data[1][2])[box.id]}));
}

function gutterHit(boxes, px, py) {
	// If the raster pixel is empty, a gutter can still select the underlying cell.
	for (let i = boxes.length - 1; i >= 0; i--) {
		const { id, rect, right, bottom } = boxes[i];
		if (px >= rect[0] && px <= right && py >= rect[1] && py <= bottom)
			return id;
	}
	return null;
}

function canvasMapping(u) {
	if (u.root == null)
		return { x: 1, y: 1, left: 0, top: 0 };
	const canvas = u.root.querySelector('canvas');
	return {
		x: canvas.width / parseFloat(canvas.parentNode.style.width),
		y: canvas.height / parseFloat(canvas.parentNode.style.height),
		left: parseFloat(u.over.style.left),
		top: parseFloat(u.over.style.top),
	};
}

function pixelQuery(u, px, py, expected, mapping = canvasMapping(u)) {
	u.cursor.left = px / mapping.x - mapping.left;
	u.cursor.top = py / mapping.y - mapping.top;
	const actual = u.series[1].dataIdx(u, 1);
	assert.equal(actual, expected, actual === expected ? undefined : `canvas (${px}, ${py})`);
}

function checkHits(u, boxes) {
	const {left, top, width, height} = u.bbox;
	const cx = left + width / 2, cy = top + height / 2;
	const probes = [[cx, cy], [left - 1, cy], [left + width + 1, cy], [cx, top - 1], [cx, top + height + 1]];
	// Probe every visible source ID. Sample the more expensive edge and corner permutations.
	for (const { rect: [x, y, w, h] } of boxes)
		probes.push([x + w / 2, y + h / 2]);
	const sample = boxes.length <= 4 ? boxes : [boxes[0], boxes[boxes.length >> 1], boxes.at(-1)];
	for (const { rect: [x, y, w, h], right, bottom } of sample) {
		for (const delta of [-1e-7, 0, 1e-7]) {
			probes.push([x + delta, y + h / 2], [right + delta, y + h / 2],
				[x + w / 2, y + delta], [x + w / 2, bottom + delta]);
		}
		probes.push([x, y], [right, y], [x, bottom], [right, bottom]);
	}

	// Geometry is fixed during these probes; refresh the reference on every checkOracle call.
	const mapping = canvasMapping(u);
	const hidden = { left: -10, top: -10, width: 0, height: 0 };
	const hoverBoxes = [];
	for (const { id, rect: [l, t, w, h] } of boxes)
		hoverBoxes[id] = { left: l / mapping.x - mapping.left, top: t / mapping.y - mapping.top,
			width: w / mapping.x, height: h / mapping.y };
	for (const [px, py] of probes) {
		// Match the CSS-to-canvas round trip, including rounded canvas dimensions.
		const x = (mapping.left + (px / mapping.x - mapping.left)) * mapping.x;
		const y = (mapping.top + (py / mapping.y - mapping.top)) * mapping.y;
		const expected = rasterHit(u, boxes, x, y);
		pixelQuery(u, px, py, expected, mapping);
		const box = u.series[1].points.bbox(u, 1);
		assert.deepEqual(box, expected == null ? hidden : hoverBoxes[expected]);
	}
}

function checkOracle(u, f, boxes = oracleRects(u, f)) {
	checkPaint(u, boxes);
	checkHits(u, boxes);
	return boxes;
}

function hover(u, x, y, id) {
	u.setCursor({ left: u.valToPos(x, 'x'), top: u.valToPos(y, 'y') });
	assert.equal(u.cursor.idxs[1], id);
}

function sourceBox(u, f, idx, snap = true) {
	const {col, row} = f.cells[idx];
	return projectedBox(u, f.xEdges[col], f.xEdges[col + 1], f.yEdges[row], f.yEdges[row + 1], snap, snap);
}

// Y-scale and color tests do not need a time axis. The sparse demo test exercises UTC ticks.
function numericCells(values) {
	const source = cellsFrame(values);
	source.schema.fields[0].type = 'number';
	return source;
}
const framesFor = values => [numericCells(values)];
const emptyDemoFrame = () => adaptHeatmapFrame(numericCells([[], [], [], []]));

// Each demo X value is the upper edge of a 60000-wide interval. Keep both original Y edges.
function demoFixture({data: {values: [xs, lo, hi, counts]}}) {
	const {xEdges, yEdges, cells} = sourceFixture(xs, lo, hi, 60000);
	return {xEdges, yEdges, cells, counts};
}

function sparseFrames() {
	const xs = [], lo = [], hi = [], counts = [];
	// Use one half-octave factor so source and reconstructed edges agree at subpixel hover boundaries.
	const edge = row => 2 ** -16 * Math.SQRT2 ** row;
	for (let col = 0; col < 4; col++) {
		for (let row = 0; row < 9; row++) {
			if ((col + row) % 5 == 2) continue;
			xs.push((col + 1) * 60000);
			lo.push(edge(row));
			hi.push(edge(row + 1));
			counts.push((1 + counts.length % 28) / 285);
		}
	}
	return [cellsFrame([xs, lo, hi, counts])];
}

const colorLabels = { linear: 'Count · linear scale', sqrt: 'Count · √ scale', cbrt: 'Count · ∛ scale', log: 'Count · log scale' };
const colorModes = Object.keys(colorLabels);

// Independent reference: retain only the snapped transitions, not a lookup table.
function approximateLogTransitions(min, max, n = 23) {
	const logRange = Math.log(max / min), step = logRange / n;
	const base = 4 * n * n, range = Math.expm1(logRange);
	const minGap = Math.exp(step / 2) * Math.expm1(step) / range;
	const intervals = base * Math.max(1, Math.ceil(1 / minGap / base)) * 4;
	if (intervals > 2 ** 24) return null;
	const transitions = Array.from({ length: n }, (_, i) => Math.ceil(Math.expm1(step * (i + .5)) / range * intervals));
	return { intervals, transitions };
}

function expectedColorIndex(count, mode, min, max, last, grid) {
	if (min == max) return 0;
	if (mode == 'log') {
		const exact = Math.round(last * Math.log(count / min) / Math.log(max / min));
		if (grid == null) return exact;
		const { intervals, transitions } = grid;
		const j = Math.floor((count - min) * (intervals / (max - min)));
		const color = transitions.filter(edge => edge <= j).length;
		assert.ok(Math.abs(color - exact) <= 1, `count ${count}: approximate ${color}, exact ${exact}`);
		return color;
	}
	const t = (count - min) / (max - min);
	return Math.round(last * (mode == 'sqrt' ? Math.sqrt(t) : mode == 'cbrt' ? Math.cbrt(t) : t));
}

function colorBoundaryCounts(mode, min, max) {
	const counts = Array.from({length: 23}, (_, j) => {
		const t = (j + .5) / 23;
		const position = mode == 'sqrt' ? t * t : mode == 'cbrt' ? t ** 3 : t;
		const edge = mode == 'log' ? min * (max / min) ** t : min + (max - min) * position;
		// Exact ties can differ by a few ulps between the direct and inverse formulas.
		const eps = (mode == 'log' ? edge : max - min) * 1e-12;
		return [edge - eps, edge + eps];
	}).flat();
	if (mode == 'log') {
		// Probe true-log boundaries above and snapped transitions below; both use the approximate drawing oracle.
		const { intervals, transitions } = approximateLogTransitions(min, max);
		counts.push(...transitions.flatMap(edge => [-1e-7, 0, 1e-7].map(delta => min + (max - min) * (edge + delta) / intervals)));
	}
	return counts;
}

function checkDemoColors(u, f, mode, min, max, size = 24) {
	const palette = demoPalette(u);
	assert.equal(palette.length, size);
	const grid = mode == 'log' && min != max ? approximateLogTransitions(min, max, size - 1) : null;
	const boxes = oracleRects(u, f);
	for (const box of boxes)
		box.color = palette[expectedColorIndex(box.count, mode, min, max, size - 1, grid)];
	checkPaint(u, boxes);
}

function demoPalette(u) {
	return u.root.closest('#demo').querySelector('#color-ramp').style.background.match(/rgb\([^)]*\)/g);
}

function withoutColorMath(fn) {
	const names = ['log', 'log1p', 'sqrt', 'cbrt', 'exp', 'expm1'];
	const originals = names.map(name => Math[name]);
	try {
		for (const name of names)
			Math[name] = () => { throw new Error(`Repeated drawing must reuse the selected table, not compute Math.${name}`); };
		fn();
	}
	finally { names.forEach((name, i) => { Math[name] = originals[i]; }); }
}

// Isolate plugin work from uPlot's own scans, projections, cursor updates, and allocations.
function isolated(options, canvas = document.createElement('canvas')) {
	const plugin = heatmapPlugin(options);
	const projected = { x: [], y: [] };
	const u = { data: null, axes: [], width: 100, height: 100, pxRatio: 1, bbox: { left: 0, top: 0, width: 100, height: 100 },
		series: [{}, { show: true }], over: { style: { left: '0px', top: '0px' } }, cursor: { left: -10, top: -10, idxs: [null, null] },
		scales: { x: { distr: 1 }, y: { distr: 1, get clamp() { throw new Error('Plugin must not access scale.clamp'); } } },
		ctx: canvas.getContext('2d'),
		valToPos(value, key) { projected[key].push(value); return key == 'x' ? value : 100 - value; },
		posToVal() { assert.fail('heatmap lookup must use projected edges'); },
		setCursor({left, top}, fire = true) {
			this.cursor.left = left;
			this.cursor.top = top;
			this.cursor.idxs[1] = this.series[1].dataIdx(this, 1);
			if (fire) plugin.hooks.setCursor?.(this);
		},
		setData(data) { this.data = data; plugin.hooks.setData(this); }, redraw() {},
	};
	const opts = { series: u.series, cursor: u.cursor };
	plugin.opts(u, opts);
	u.cursor = opts.cursor;
	plugin.hooks.init(u, opts);
	function paint() {
		const w = Math.max(Math.ceil(u.bbox.left + u.bbox.width), Math.round(u.width * u.pxRatio));
		const h = Math.max(Math.ceil(u.bbox.top + u.bbox.height), Math.round(u.height * u.pxRatio));
		if (canvas.width !== w) canvas.width = w;
		if (canvas.height !== h) canvas.height = h;
		u.ctx.clearRect(0, 0, w, h);
		plugin.hooks.drawClear?.(u);
		if (u.series[1].show && u.data?.[1][0].length)
			u.series[1].points.paths(u, 1, 0, u.data[1][0].length - 1);
		plugin.hooks.draw?.(u);
	}
	return { u, plugin, projected, paint };
}

// Happy DOM and bitmap readback use their own Maps and typed arrays. Keep them
// out of the counters when measuring only the plugin's work on draw and hover.
function budgetCanvas() {
	const canvas = {width: 100, height: 100, ownerDocument: {createElement: budgetCanvas}};
	const ctx = {canvas, save() {}, restore() {}, fillRect() {}, clearRect() {}, putImageData() {}, drawImage() {},
		getImageData: (x, y, w, h) => new ImageData(w, h), createImageData: (w, h) => new ImageData(w, h)};
	canvas.getContext = () => ctx;
	return canvas;
}

function trackTyped(run, allocations = []) {
	const names = ['Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float32Array', 'Float64Array'];
	const constructors = names.map(name => globalThis[name]);
	try {
		names.forEach((name, i) => {
			globalThis[name] = class extends constructors[i] {
				constructor(...args) { super(...args); allocations.push([name, this]); }
				set() { throw new Error('Preparation must not copy old typed-buffer entries'); }
			};
		});
		return run(allocations);
	}
	finally { names.forEach((name, i) => { globalThis[name] = constructors[i]; }); }
}

function trackPreparation(plugin, run) {
	const prepare = plugin.hooks.setData, allocations = [];
	plugin.hooks.setData = u => trackTyped(() => prepare(u), allocations);
	try { run(allocations); }
	finally { plugin.hooks.setData = prepare; }
}

function withoutIndexes(run, allowMaps = false) {
	const MapClass = globalThis.Map;
	const methods = ['get', 'set', 'has'];
	const originals = methods.map(name => MapClass.prototype[name]);
	const descriptor = Object.getOwnPropertyDescriptor(Flatbush.prototype, 'numItems');
	const fail = () => { throw new Error('Heatmap must not create or use Map/Flatbush indexes'); };
	try {
		if (!allowMaps) {
			globalThis.Map = class { constructor() { fail(); } };
			methods.forEach(name => { MapClass.prototype[name] = fail; });
		}
		// Flatbush's constructor assigns numItems before allocating its packed buffers.
		Object.defineProperty(Flatbush.prototype, 'numItems', { configurable: true, set: fail });
		run();
	}
	finally {
		globalThis.Map = MapClass;
		methods.forEach((name, i) => { MapClass.prototype[name] = originals[i]; });
		if (descriptor) Object.defineProperty(Flatbush.prototype, 'numItems', descriptor);
		else delete Flatbush.prototype.numItems;
	}
}

describe('heatmap grid axes', () => {
	it('infers a log subdivision only for finite, increasing geometric steps', () => {
		assert.deepEqual(factorInfo(Math.cbrt(2)), {base: 2, exp: 1 / 3, disp: '2^(1/3)'});
		for (const factor of [1 / Math.cbrt(2), 1, NaN, Infinity])
			assert.equal(factorInfo(factor), null);
	});

	it('indexes asymmetric zero buckets by the source alignment and clears reused edges on empty frames', () => {
		const values = [];
		for (const [align, anchors] of [[1, [-8, -1, 4]], [0, [-4, -.25, 8]], [-1, [-2, .5, 16]]]) {
			const axis = {align, start: anchors[0], bins: 3, factor: 4, nearZero: [-2, 4], zeroBucket: [-1, .5]};
			const rows = compileGridAxis(axis, null, values);
			assert.equal(rows.values, values);
			assert.deepEqual(values, [-8, -2, -1, .5, 4, 16]);
			assert.deepEqual(anchors.map(rows.index), [0, 2, 4]);
			assert.equal(rows.zeroRow, 2);
			assert.equal(rows.threshold, 2);
		}
		const empty = compileGridAxis(linearAxis(0, 0), null, values);
		assert.equal(empty.values, values);
		assert.deepEqual(values, []);
		assert.deepEqual([empty.index(0), empty.zeroRow, empty.threshold], [-1, -1, 1]);
	});
});

describe('heatmapPlugin uniform grid', () => {
	let plots;
	beforeEach(t => { plots = []; installRasterCanvas(t); });
	afterEach(() => { plots.forEach(u => u.destroy()); });

	async function mount(f, pxRatio = 1, options = {}, display = {}) {
		const {width = 600, height = 360} = display;
		const plugin = heatmapPlugin(options);
		const u = new uPlot({
			mode: 2, width, height, pxRatio,
			padding: [20, 30, 20, 30], axes: [{ show: false }, { show: false }], legend: { show: false, ...display.legend },
			series: [{}, {}],
			scales: {
				x: { time: false, auto: false, min: f.xEdges[0], max: f.xEdges.at(-1), distr: f.grid.x.factor ? 3 : 1, ...display.x },
				y: { auto: false, min: f.yEdges[0], max: f.yEdges.at(-1), distr: f.grid.y.factor ? 3 : 1, ...display.y },
			},
			plugins: [plugin],
		}, null, document.body);
		plots.push(u);
		applyHeatmapFrame(u, plugin, f);
		await Promise.resolve();
		return {u, plugin};
	}

	function checkGap(u, f, gap) {
		const mapping = canvasMapping(u);
		const gapX = gap * mapping.x, gapY = gap * mapping.y;
		const minWidth = minVisibleSpan(u, 'x', f.xEdges);
		const minHeight = minVisibleSpan(u, 'y', f.yEdges);
		if (!Number.isFinite(minWidth + minHeight) || minWidth <= gapX || minHeight <= gapY ||
			(minWidth - gapX) * (minHeight - gapY) < .9 * minWidth * minHeight) {
			checkOracle(u, f);
			return;
		}
		const boxes = oracleRects(u, f, gap);
		const painted = insetBoxes(boxes, gapX, gapY);
		checkPaint(u, painted, true);
		for (const { rect: [x, y, w, h] } of boxes) {
			for (const [px, py] of [[x + w / 2, y + h / 2], [x + Math.min(w / 4, gapX / 4), y + h / 2],
				[x + w / 2, y + Math.min(h / 4, gapY / 4)], [x, y], [x + w, y + h]]) {
				const canX = (mapping.left + (px / mapping.x - mapping.left)) * mapping.x;
				const canY = (mapping.top + (py / mapping.y - mapping.top)) * mapping.y;
				const id = rasterHit(u, painted, canX, canY) ?? gutterHit(boxes, canX, canY);
				pixelQuery(u, px, py, id, mapping);
				if (id == null) continue;
				const box = u.series[1].points.bbox(u, 1);
				const { rect: [left, top, width, height] } = boxes.find(b => b.id == id);
				const inset = width > gapX && height > gapY ? gap : 0;
				close([box.left, box.top, box.width, box.height], [
					left / mapping.x - mapping.left + inset / 2, top / mapping.y - mapping.top + inset / 2,
					width / mapping.x - inset, height / mapping.y - inset,
				]);
			}
		}
	}


	it('sets cell hit testing and bounds without configuring the chart cursor', () => {
		const plugin = heatmapPlugin();
		const bare = {series: [{}, {}]};
		plugin.opts(null, bare);
		assert.equal(bare.cursor, undefined);
		assert.equal(bare.tooltips, undefined);
		const globalIdx = () => 0, otherIdx = () => 1;
		const globalBox = () => ({left: 1, top: 2, width: 3, height: 4});
		const otherBox = () => ({left: 5, top: 6, width: 7, height: 8});
		const cursor = Object.freeze({x: true, dataIdx: globalIdx, points: Object.freeze({stroke: 'red', width: 3, bbox: globalBox})});
		const opts = {series: [{}, {}, {dataIdx: otherIdx, points: {bbox: otherBox}}], cursor};
		plugin.opts(null, opts);
		assert.equal(opts.cursor, cursor);
		assert.equal(opts.series[2].dataIdx, otherIdx);
		assert.equal(opts.series[1].dataIdx(opts, 1), null);
		assert.equal(opts.series[1].points.bbox(opts, 1).width, 0);
		assert.equal(opts.series[2].points.bbox, otherBox);
	});

	it('omits the cell tooltip when hover is disabled', () => {
		const opts = {series: [{}, {}]};
		heatmapPlugin({hover: false, tooltip: true}).opts(null, opts);
		assert.equal(opts.tooltips, undefined);
	});

	for (const scatterFirst of [false, true]) {
		it(`reports both hits and gives the last plugin tooltip priority (scatter first: ${scatterFirst})`, async () => {
			const f = fixture({nx: 1, ny: 2, y: {step: 1}, include: () => true});
			const hovered = [];
			const heatmap = heatmapPlugin({tooltip: true, onHover: (u, id) => hovered.push([id, u.cursor.idxs[2]])});
			const scatter = scatterPlugin({hover: true, tooltip: true, include: new Set([2]), points: {size: 10}});
			heatmap.config({grid: f.grid});
			const u = new uPlot({
				mode: 2, width: 200, height: 200, axes: [], legend: {show: false},
				tooltip: {show: true}, series: [{}, {}, {fill: 'red'}, {dataIdx: () => null}],
				plugins: scatterFirst ? [scatter, heatmap] : [heatmap, scatter],
			}, [...f.data, [[.5], [1.5]], [[.5], [.5]]], document.body);
			plots.push(u);
			await Promise.resolve();
			assert.equal(u.cursor.points.bbox, undefined);
			assert.deepEqual(u.tooltips.map(tip => tip.transpose), [true, true, false]);
			for (const [y, cell, point] of [[1.5, 1, 0], [.5, 0, null]]) {
				u.setCursor({left: u.valToPos(.5, 'x'), top: u.valToPos(y, 'y')});
				assert.deepEqual(u.cursor.idxs.slice(1), [cell, point, null]);
				assert.deepEqual(hovered.at(-1), [cell, point], 'onHover runs after both series resolve their indices');
				if (point != null) assert.deepEqual(u.tooltip.order, [scatterFirst ? 1 : 2]);
				else assert.deepEqual(u.tooltips[scatterFirst ? 0 : 1].order, [1]);
			}
			u.setLegend({idxs: [null, null, null, 0]});
			assert.deepEqual(u.tooltips[2].order, [3], 'the caller tooltip keeps unrelated series');
		});
	}

	it('reads a dynamic cellGap once per draw, not during hover', () => {
		const f = fixture({ nx: 1, ny: 2, y: {step: 1}, include: () => true });
		let gap = 0, calls = 0;
		const { u, plugin, paint } = isolated({ cellGap: plot => {
			assert.equal(plot, u);
			calls++;
			return gap;
		} });
		try {
			applyHeatmapFrame(u, plugin, f);
			u.valToPos = (v, key) => key == 'x' ? v * 10 : 100 - v * 10;
			for (const value of [0, .25, .5, 0]) {
				gap = value;
				const before = calls;
				paint();
				assert.equal(calls, before + 1);
				const boxes = oracleRects(u, f, gap);
				checkPaint(u, insetBoxes(boxes, gap, gap), gap > 0);
				pixelQuery(u, .1, 99.5, 0);
				pixelQuery(u, .9, 99.5, 0);
				assert.equal(calls, before + 1);
			}
		}
		finally { plugin.hooks.destroy(); }
	});

	it('uses one area decision for the entire draw and restores numeric gap settings as cells grow', () => {
		const f = fixture({ nx: 2, ny: 2, y: {step: 1}, include: () => true });
		for (const ratio of [1, 2]) {
			for (const gap of [.25, .5, 1]) {
				const { u, plugin, paint } = isolated({ cellGap: gap });
				try {
					u.pxRatio = ratio;
					u.bbox.width = u.bbox.height = 100 * ratio;
					applyHeatmapFrame(u, plugin, f);
					for (const [w, h] of [[1, 20], [20, 1], [5, 5], [10, 10], [2, 2], [19.25, 19.25], [19.5, 19.5], [20, 20]]) {
						u.valToPos = (v, key) => (key == 'x' ? v * w : 100 - v * h) * ratio;
						paint();
						const enabled = w > gap && h > gap && (w - gap) * (h - gap) >= .9 * w * h;
						const boxes = oracleRects(u, f, enabled ? gap : 0);
						checkPaint(u, enabled ? insetBoxes(boxes, gap * ratio, gap * ratio) : boxes, enabled);
						u.cursor.left = w / 2;
						u.cursor.top = 100 - h / 2;
						assert.equal(u.series[1].dataIdx(u, 1), 0);
						const top = Math.round((100 - h) * ratio) / ratio;
						assert.deepEqual(u.series[1].points.bbox(u, 1), enabled ?
							{ left: gap / 2, top: 100 - h + gap / 2, width: w - gap, height: h - gap } :
							{ left: 0, top, width: Math.round(w * ratio) / ratio, height: 100 - top });
					}
				}
				finally { plugin.hooks.destroy(); }
			}
		}
	});

	it('uses the smallest row even when the center row is large, without extra projections', () => {
		const f = fixture({ nx: 2, ny: 3, y: {step: 1}, include: () => true });
		const { u, plugin, projected, paint } = isolated({ cellGap: 1 });
		try {
			applyHeatmapFrame(u, plugin, f);
			for (const [edges, enabled] of [[[100, 99, 40, 0], false], [[100, 51, 49, 0], false], [[100, 80, 40, 0], true]]) {
				u.valToPos = (v, key) => { projected[key].push(v); return key == 'x' ? v * 50 : edges[v]; };
				projected.x.length = projected.y.length = 0;
				paint();
				assert.deepEqual(projected, { x: f.xEdges, y: f.yEdges }, 'reuse projected edges without extra projection or source scans');
				const boxes = oracleRects(u, f, enabled ? 1 : 0);
				checkPaint(u, enabled ? insetBoxes(boxes, 1, 1) : boxes, enabled);
			}
		}
		finally { plugin.hooks.destroy(); }
	});

	it('uses full spans of intersecting intervals and ignores offscreen and collapsed intervals', () => {
		const f = fixture({ nx: 3, ny: 3, y: {step: 1}, include: () => true });
		const { u, plugin, paint } = isolated({ cellGap: 1 });
		try {
			applyHeatmapFrame(u, plugin, f);
			for (const [xs, ys, enabled] of [
				[[0, 1, 50, 100], [100, 80, 40, 0], false],
				[[-1, 1, 50, 100], [101, 99, 50, 0], false],
				[[-50, 1, 50, 100], [150, 99, 50, 0], true],
				[[0, 0, 50, 100], [100, 100, 50, 0], true],
				[[-100, -50, -10, 110], [100, 80, 40, 0], true],
				[[0, 30, 60, 100], [200, -10, -20, -30], true],
			]) {
				u.valToPos = (v, key) => (key == 'x' ? xs : ys)[v];
				paint();
				const boxes = oracleRects(u, f, enabled ? 1 : 0);
				checkPaint(u, enabled ? insetBoxes(boxes, 1, 1) : boxes, enabled);
			}
		}
		finally { plugin.hooks.destroy(); }
	});

	it('preserves colors and source hits when uneven X bands expand to device pixels', () => {
		const f = fixture({ nx: 9, ny: 1, y: {step: 1}, include: () => true, count: col => 1 + col % 2 });
		const { u, plugin, paint } = isolated({colors: ['red', 'blue']});
		try {
			applyHeatmapFrame(u, plugin, f);
			u.bbox.width = 10;
			u.valToPos = (v, key) => key == 'x' ? (v == 9 ? 10 : v) : 100 - v * 100;
			paint();
			for (let x = 0; x < 10; x++) {
				const col = Math.min(x, 8);
				assert.deepEqual(pixel(u, x, 50), col % 2 ? [0, 0, 255, 255] : [255, 0, 0, 255]);
				pixelQuery(u, x + .5, 50, col);
			}
		}
		finally { plugin.hooks.destroy(); }
	});

	it('keeps a clipped row shorter than the active gap hoverable without painting it', () => {
		const f = fixture({ nx: 1, ny: 2, y: {step: 1}, include: () => true });
		const { u, plugin, paint } = isolated({ cellGap: 1 });
		try {
			applyHeatmapFrame(u, plugin, f);
			u.valToPos = (v, key) => key == 'x' ? 100 * v : 149.5 - 50 * v;
			paint();
			checkPaint(u, [{rect: [.5, 50, 99, 49]}], true);
			pixelQuery(u, 50, 99.75, 0);
			assert.deepEqual(u.series[1].points.bbox(u, 1), { left: 0, top: 99.5, width: 100, height: .5 });
		}
		finally { plugin.hooks.destroy(); }
	});

	it('retains a quarter-pixel gap when a second zoom leaves no complete row or column', () => {
		const f = fixture({ nx: 2, ny: 2, y: {step: 1}, include: () => true });
		const { u, plugin, paint } = isolated({ cellGap: .25 });
		try {
			applyHeatmapFrame(u, plugin, f);
			for (const size of [50, 100]) {
				u.valToPos = (v, key) => 50 + (v - 1) * (key == 'x' ? size : -size);
				paint();
				checkPaint(u, insetBoxes(oracleRects(u, f, .25), .25, .25), true);
			}
		}
		finally { plugin.hooks.destroy(); }
	});

	it('includes near-zero regular rows in the minimum gap height', () => {
		const f = fixture({ nx: 2, ny: 3, y: {step: 1}, y0: -1, include: () => true });
		const { u, plugin, paint } = isolated({ cellGap: 1 });
		try {
			applyHeatmapFrame(u, plugin, f);
			u.valToPos = (v, key) => key == 'x' ? v * 50 : [100, 99, 98, 0][v + 1];
			paint();
			checkPaint(u, oracleRects(u, f));
			pixelQuery(u, 25, 99.5, 0);
			pixelQuery(u, 25, 50, 2);
		}
		finally { plugin.hooks.destroy(); }
	});

	const checkerboard = () => fixture({ nx: 2, ny: 2, y: {step: 1},
		include: () => true, count: (col, row) => 1 + (col + row) % 2 });
	const checkerColors = { colors: ['navy', 'gold'], colorDomain: [1, 2] };

	function tiles(u, f, xs, ys) {
		const centers = centerColumns(u, f.xEdges, xs);
		return f.cells.map(({col, row}, id) => {
			const count = 1 + (col + row) % 2;
			return {id, count, color: checkerColors.colors[count - 1], right: xs[col + 1], bottom: ys[row],
				centerX: centers[col],
				rect: [xs[col], ys[row + 1], xs[col + 1] - xs[col], ys[row] - ys[row + 1]]};
		});
	}

	it('paints cells and gaps without hover callbacks or an overlay', () => {
		let gap;
		const f = checkerboard(), {u, plugin, paint} = isolated({...checkerColors, hover: false, cellGap: () => gap});
		try {
			assert.equal(u.series[1].dataIdx, undefined);
			assert.equal(u.series[1].points.bbox, undefined);
			assert.equal(plugin.hooks.setCursor, undefined);
			assert.equal(plugin.hooks.drawClear, undefined);
			u.over = null;
			u.valToPos = (v, key) => key === 'x' ? v * 40 : 100 - v * 45;
			applyHeatmapFrame(u, plugin, f);
			for (gap of [0, .5, 0]) {
				paint();
				const boxes = insetBoxes(oracleRects(u, f, gap), gap, gap);
				for (const box of boxes) box.color = checkerColors.colors[box.count - 1];
				checkPaint(u, boxes, gap > 0);
			}
			assert.deepEqual(plugin.cellAt(0), {x0: 0, x1: 1, y0: 0, y1: 1, count: 1});
		}
		finally { plugin.hooks.destroy(); }
	});

	it('tiles different colors on shared device pixels and moves their hover boundaries on zoom', async () => {
		const f = checkerboard(), {u} = await mount(f, 1.25, checkerColors, {width: 317, height: 213});
		const seam = () => ['x', 'y'].map(key => u.valToPos(1, key, true));
		const before = seam().map(Math.round);
		for (const zoom of [false, true]) {
			if (zoom) {
				u.setScale('x', { min: .15, max: 1.55 });
				u.setScale('y', { min: .35, max: 1.85 });
				await Promise.resolve();
			}
			const raw = seam(), [x, y] = raw.map(Math.round);
			assert.ok(raw.every(v => !Number.isInteger(v)), 'both unrounded seams distinguish snap from projection');
			if (zoom) assert.ok(x != before[0] && y != before[1]);
			const { left, top, width, height } = u.bbox;
			checkOracle(u, f, tiles(u, f, [left, x, left + width], [top + height, y, top])); // Probe both sides of each painted edge and the CSS hover bounds.
		}
	});

	it('uses full intersecting spans per axis: one subpixel bucket preserves even its wider neighbors', () => {
		const f = checkerboard(), { u, plugin, paint } = isolated(checkerColors);
		u.bbox = { left: .25, top: .25, width: 99.5, height: 99.5 };
		try {
			applyHeatmapFrame(u, plugin, f);
			for (const [rawX, rawY, xs, ys] of [
				// An exactly one-pixel minimum qualifies; a half-pixel minimum does not.
				[[10.25, 11.25, 80.625], [88.75, 88.25, 30.25], [10, 11, 81], [88.75, 88.25, 30.25]],
				[[10.25, 10.75, 80.625], [88.75, 87.75, 30.25], [10.25, 10.75, 80.625], [89, 88, 30]],
				// The clipped slivers are < 1 px, but their full buckets qualify on both axes.
				[[-4, .75, 104], [112, 99.125, -9], [.25, 1, 99.75], [99.75, 99, .25]],
			]) {
				u.valToPos = (v, key) => (key == 'x' ? rawX : rawY)[v];
				paint();
				checkOracle(u, f, tiles(u, f, xs, ys));
			}
			// The tiny first column and bottom row are now entirely offscreen.
			u.valToPos = (v, key) => (key == 'x' ? [-4.75, -4.5, 12.75] : [101.75, 101.5, 80.25])[v];
			paint();
			checkPaint(u, [{color: 'navy', rect: [.25, 80, 12.75, 19.75]}]);
			pixelQuery(u, 12.875, 80.125, 3);

			// Rounding these fractional clip limits inward would leave a strip of unpainted canvas.
			u.bbox = { left: .75, top: .75, width: 98.5, height: 98.5 };
			u.valToPos = (v, key) => (key == 'x' ? [-10, 50.25, 110] : [110, 50.75, -10])[v];
			paint();
			checkOracle(u, f, tiles(u, f, [.75, 50, 99.25], [99.25, 51, .75]));

			// Fractional plot borders: a wide bin keeps both touched columns even when only half a pixel is visible.
			// For a narrow bin, clipping can move its apparent midpoint into the wrong column.
			for (const rawX of [[-2, 1.25, 1.75], [98.25, 98.75, 101], [.5, 1.375, 2]]) {
				u.valToPos = (v, key) => (key === 'x' ? rawX : [110, 50.75, -10])[v];
				paint();
				checkOracle(u, f);
			}
		}
		finally { plugin.hooks.destroy(); }
	});

	it('paints identical cells with omitted or zero cellGap', async () => {
		const f = fixture({ nx: 2, ny: 4, include: () => true });
		const {u: original} = await mount(f);
		const {u: zero} = await mount(f, 1, { cellGap: 0 });
		const bitmap = u => u.ctx.getImageData(0, 0, u.ctx.canvas.width, u.ctx.canvas.height).data;
		assert.deepEqual(bitmap(zero), bitmap(original));
		checkOracle(zero, f);
	});

	for (const dpr of [1, 1.25, 1.5, 2]) {
		for (const cellGap of [.25, .5, 1]) {
			it(`insets cells by ${cellGap} CSS pixels without changing hits at DPR ${dpr}`, async () => {
				const f = fixture();
				const snapshot = structuredClone(f.data);
				const {u} = await mount(f, dpr, { cellGap });
				checkGap(u, f, cellGap);
				u.setSize({ width: 317, height: 213 });
				u.setScale('x', { min: .3, max: 5.7 });
				u.setScale('y', { min: 1.3, max: 40 });
				await Promise.resolve();
				checkGap(u, f, cellGap);
				u.setPxRatio(dpr == 2 ? 1.25 : 2);
				await Promise.resolve();
				checkGap(u, f, cellGap);
				assert.deepEqual(f.data, snapshot);
				pixelQuery(u, u.bbox.left - 1, u.bbox.top - 1, null);
			});
		}
	}

	it('preserves sparse hover behavior with gaps on signed asinh and linear displays', async () => {
		const f = edgeFixture(signedEdges(2, -3, 3), {factor: 2}, (col, row) => col != 2 && row != 2, 4);
		for (const distr of [1, 4]) {
			const {u, plugin} = await mount(f, 1.25, { cellGap: .5 }, { y: { distr, asinh: 1 } });
			checkGap(u, f, .5);
			hover(u, .5, .75, f.cells.findIndex(c => c.col == 0 && f.yEdges[c.row] == .5));
			hover(u, 2.5, 4, null);
			applyHeatmapFrame(u, plugin, emptyFrame());
			await Promise.resolve();
			checkEmpty(u);
			applyHeatmapFrame(u, plugin, f);
			await Promise.resolve();
			checkGap(u, f, .5);
		}
	});

	it('suppresses gaps and restores full cells when the gap consumes either dimension', () => {
		const f = fixture({ nx: 2, ny: 3, y: {step: 1}, include: () => true });
		for (const cellGap of [1, 2]) {
			const { u, plugin, paint } = isolated({ cellGap });
			try {
				applyHeatmapFrame(u, plugin, f);
				paint();
				checkPaint(u, oracleRects(u, f));
				pixelQuery(u, .5, 99.5, 0);
				assert.deepEqual(u.series[1].points.bbox(u, 1), { left: 0, top: 99, width: 1, height: 1 });
				pixelQuery(u, 1, 99.5, 3);
				u.valToPos = (v, key) => key == 'x' ? v * 10 : 100 - v;
				paint();
				checkPaint(u, oracleRects(u, f));
				pixelQuery(u, 5, 99.5, 0);
				assert.deepEqual(u.series[1].points.bbox(u, 1), { left: 0, top: 99, width: 10, height: 1 });
			}
			finally { plugin.hooks.destroy(); }
		}
	});

	for (const dpr of [1, 1.25, 1.5, 2]) {
		it(`aligns the DOM hover rectangle with painted signed-asinh cells at DPR ${dpr}`, async () => {
			const f = edgeFixture(signedEdges(2, -12, -9), {factor: 2}, () => true, 3);
			const {u} = await mount(f, dpr, {}, { y: { distr: 4, asinh: 2 ** -12 } });
			enter(u);

			function assertOverlay() {
				const id = u.cursor.idxs[1];
				assert.notEqual(id, null);
				const expected = sourceBox(u, f, id).rect;
				const [x, y, w, h] = expected;
				assert.deepEqual(pixel(u, x + w / 2, y + h / 2), [70, 130, 180, 255]);
				const point = u.over.querySelector('.u-cursor-pt');
				assert.ok(!point.classList.contains('u-off'));
				const [left, top] = point.style.transform.match(/-?[\d.]+(?:e[+-]?\d+)?/gi).map(Number);
				const mapping = canvasMapping(u);
				// CSS width/height serialization can round fractional pixels to six decimal places.
				close([(left + mapping.left) * mapping.x, (top + mapping.top) * mapping.y,
					parseFloat(point.style.width) * mapping.x, parseFloat(point.style.height) * mapping.y], expected, 1e-5);
			}

			for (const size of [null, { width: 317, height: 213 }]) {
				if (size) {
					u.setSize(size);
					await Promise.resolve();
				}
				for (const [col, row] of [[0, 0], [1, 4], [2, 2]]) {
					const id = f.cells.findIndex(cell => cell.col == col && cell.row == row);
					const [x, y, w, h] = sourceBox(u, f, id).rect;
					const mapping = canvasMapping(u);
					u.setCursor({ left: (x + w / 2) / mapping.x - mapping.left, top: (y + h / 2) / mapping.y - mapping.top });
					assert.equal(u.cursor.idxs[1], id);
					assertOverlay();
				}
			}
			u.redraw();
			await Promise.resolve();
			assertOverlay();
			const {left, top} = u.cursor, id = u.cursor.idxs[1];
			u.setPxRatio(dpr == 1.25 ? 2 : 1.25);
			await Promise.resolve();
			u.setCursor({left, top});
			assert.equal(u.cursor.idxs[1], id);
			assertOverlay();
		});
	}

	for (const xd of [1, 3, 4]) {
		for (const yd of [1, 3, 4]) {
			for (const dpr of [1, 1.25, 2]) {
				it(`matches the sparse pixel oracle: X ${xd}, Y ${yd}, DPR ${dpr}`, async () => {
					const f = fixture({x: xd == 3 ? {factor: 2} : {step: .5}, x0: xd == 3 ? .5 : -1.5,
						y: yd == 3 ? {factor: 2} : {step: .5}, y0: yd == 3 ? .25 : -1.5});
					const {u} = await mount(f, dpr, {}, {x: {distr: xd, asinh: 2.75}, y: {distr: yd, asinh: .35}});
					assert.ok(oracleRects(u, f).length > 0);
					checkOracle(u, f); // No mouseenter is needed to make lookup ready.
					u.setSize({ width: 317, height: 213 });
					u.setScale('x', { min: (f.xEdges[0] + f.xEdges[1]) / 2, max: f.xEdges[5] });
					u.setScale('y', { min: f.yEdges[1], max: (f.yEdges[4] + f.yEdges[5]) / 2 });
					await Promise.resolve();
					checkOracle(u, f);
				});
			}
		}
	}

	for (const distr of [1, 3, 4]) {
		it(`keeps a positive log Y grid independent of display distribution ${distr}`, async () => {
			const f = fixture({y0: 1 / 128, y: {factor: 1.5}});
			const {u} = await mount(f, 1.25, {}, { y: { distr, asinh: .013 } });
			checkOracle(u, f);
			if (distr == 4) assert.equal(u.scales.y._asinh, .013);
			u.setScale('y', { min: f.yEdges[1], max: f.yEdges[5] });
			await Promise.resolve();
			checkOracle(u, f);
			if (distr == 4) assert.equal(u.scales.y._asinh, .013);
		});
	}

	it('uses geometric X widths on a linear display', async () => {
		const f = fixture({x: {factor: 2}, x0: .25, y: {step: 1}, y0: -3});
		const {u} = await mount(f, 2, {}, {x: {distr: 1}, y: {distr: 4, asinh: 2.3}});
		checkOracle(u, f);
	});

	for (const [label, factor, first, last] of [
		['binary powers', 2, -4, 4],
		['decimal powers', 10, -2, 2],
		['fractional factor', 1.5, -4, 6],
	]) {
		for (const distr of [1, 4]) {
			for (const dpr of [1, 1.25, 2]) {
				it(`matches signed ${label} geometry and hover on display ${distr}, DPR ${dpr}`, async () => {
					const threshold = factor ** first;
					const edges = signedEdges(factor, first, last), center = edges.length / 2 - 1;
					const f = edgeFixture(edges, {factor},
						(col, row) => col != 2 && row != center - 3 && (col + row) % 4 != 1);
					const prepared = [];
					const {u} = await mount(f, dpr, { onPrepare: recordPrepare(prepared) }, { y: { distr, asinh: threshold } });
					assert.equal(prepared.length, 1);
					assert.deepEqual(prepared[0], [u, edges[0], edges.at(-1), threshold]);
					assert.ok(oracleRects(u, f).length > 0);
					checkOracle(u, f);
					for (const [min, max] of [[-edges.at(-1) * .6, edges.at(-1) * .3], [-threshold * 3, threshold * 4]]) {
						u.setSize({ width: 317, height: 213 });
						u.setScale('x', { min: .2, max: 4.7 });
						u.setScale('y', { min, max });
						await Promise.resolve();
						checkOracle(u, f);
					}
					assert.equal(prepared.length, 1, 'zoom, resize, and hover never prepare again');
				});
			}
		}
	}

	for (const distr of [1, 4]) {
		for (const mode of ['missing rows', 'asymmetric gap', 'negative only', 'positive only']) {
			it(`matches signed ${mode} source bounds on display ${distr}`, async () => {
				let edges = signedEdges(2, -2, 3);
				if (mode == 'negative only') edges = edges.slice(0, edges.length / 2);
				if (mode == 'positive only') edges = edges.slice(edges.length / 2);
				const center = edges.length / 2 - 1;
				const f = edgeFixture(edges, {factor: 2}, (col, row) =>
					col != 2 && (mode != 'missing rows' || row % 3 != 1) &&
					(mode != 'asymmetric gap' || row < center - 2 || row > center));
				const prepared = [], selected = [];
				const data = withCountReads(f.data, (_, id) => selected.push(id));
				const {u} = await mount({ ...f, data }, 1.25, { onPrepare: recordPrepare(prepared),
					colors: ['red', 'blue'], colorDomain: [1, f.cells.length] },
					{ y: { distr, asinh: .25, min: Math.min(-1, edges[0]), max: Math.max(1, edges.at(-1)) } });
				const [lower, upper] = occupiedBounds(f);
				const nearest = Math.min(...edges.map(Math.abs));
				assert.deepEqual(prepared[0], [u, lower, upper, nearest]);
				checkOracle(u, f);
				checkReadBudget(selected, oracleRects(u, f).map(b => b.id));
				hover(u, .5, 0, null);
			});
		}

		it(`preserves mirrored row geometry and source IDs on display ${distr}`, async () => {
			const f = edgeFixture(signedEdges(), {factor: 2}, () => true, 2);
			const {u} = await mount(f, 2, {}, { y: { distr, asinh: .3 } });
			checkOracle(u, f);
			const boxes = oracleRects(u, f), rows = f.yEdges.length - 1;
			const centerTwice = 2 * u.bbox.top + u.bbox.height;
			const snapY = minVisibleSpan(u, 'y', f.yEdges) >= 1;
			// At a half-pixel tie both members of a mirrored pair round up.
			const mirrorSum = edge => centerTwice + (snapY && u.valToPos(edge, 'y', true) % 1 == .5 ? 1 : 0);
			for (const { id, rect: [x, y, w, h] } of boxes) {
				const { col, row } = f.cells[id];
				const mirror = boxes.find(b => f.cells[b.id].col == col && f.cells[b.id].row == rows - row - 1).rect;
				assert.equal(x, mirror[0]); assert.equal(w, mirror[2]);
				close([y + mirror[1] + mirror[3], y + h + mirror[1]], [mirrorSum(f.yEdges[row + 1]), mirrorSum(f.yEdges[row])]);
			}
		});

		it(`refreshes signed row origins through redraw, replacement, in-place, and empty frames on display ${distr}`, async () => {
			const make = unit => edgeFixture([-8 * unit, -4 * unit, -2 * unit, -unit, unit, 2 * unit, 4 * unit, 8 * unit],
				{factor: 2}, col => col != 2);
			let f = make(.5);
			const prepared = [];
			const {u, plugin} = await mount(f, 1.25, { onPrepare: recordPrepare(prepared) }, { y: { distr, asinh: .01 } });
			for (const unit of [.5, 1 / 64, 4]) {
				f = make(unit);
				applyHeatmapFrame(u, plugin, f);
				u.setScale('y', { min: -8 * unit, max: 8 * unit });
				await Promise.resolve();
				assert.deepEqual(prepared.at(-1), [u, -8 * unit, 8 * unit, unit]);
				checkOracle(u, f);
				hover(u, .5, 0, null);
				u.redraw(); await Promise.resolve(); checkOracle(u, f);
			}
			f.grid.y.start /= 2;
			f.grid.y.nearZero[0] /= 2;
			f.grid.y.nearZero[1] /= 2;
			f.data[1][1].forEach((v, i, a) => { a[i] = v / 2; });
			f.yEdges = f.yEdges.map(v => v / 2);
			applyHeatmapFrame(u, plugin, f);
			assert.equal(u.series[1].dataIdx(u, 1), null, 'setData invalidates cached hover');
			assert.deepEqual(prepared.at(-1), [u, -16, 16, 2]);
			u.redraw(); await Promise.resolve(); checkOracle(u, f);
			applyHeatmapFrame(u, plugin, emptyFrame()); await Promise.resolve();
			assert.deepEqual(prepared.at(-1), [u, null, null, 1]);
			checkEmpty(u); hover(u, .5, 0, null);
			applyHeatmapFrame(u, plugin, f); await Promise.resolve(); checkOracle(u, f);
		});

		it(`rebuilds signed extents across one-sided and two-sided data on display ${distr}`, async () => {
			const grid = {factor: 2};
			const initial = edgeFixture([-8, -4, -2, -1], grid, () => true);
			const prepared = [];
			const {u, plugin} = await mount(initial, 1.25, { onPrepare: recordPrepare(prepared) },
				{ y: { distr, asinh: .25, min: -16, max: 16 } });
			for (const edges of [[-8, -4, -2, -1], [1, 2, 4, 8], [-16, -8, -4], [.25, .5, 1], [-8, -4, .5, 1, 2]]) {
				const f = edgeFixture(edges, grid, () => true);
				applyHeatmapFrame(u, plugin, f); await Promise.resolve();
				assert.deepEqual(prepared.at(-1), [u, edges[0], edges.at(-1), Math.min(...edges.map(Math.abs))]);
				checkOracle(u, f);
				hover(u, .5, 0, null);
			}
		});

		it(`reports the nearest nonzero bound for signed linear buckets with actual zero edges on display ${distr}`, async () => {
			const f = edgeFixture([-3, -2, -1, 0, 1, 2, 3], {step: 1}, () => true);
			const prepared = [];
			const {u, plugin} = await mount(f, 1.25, { onPrepare: recordPrepare(prepared) }, { y: { distr, asinh: 1 } });
			assert.deepEqual(prepared[0], [u, -3, 3, 1]);
			checkOracle(u, f);
			for (const edges of [[-3, -2, -1, 0], [0, 1, 2, 3]]) {
				const next = edgeFixture(edges, {step: 1}, () => true);
				applyHeatmapFrame(u, plugin, next); await Promise.resolve();
				assert.deepEqual(prepared.at(-1), [u, edges[0], edges.at(-1), 1]);
				checkOracle(u, next);
			}
		});
	}

	for (const [label, edges, gridY, displays] of [
		['sparse signed log', signedEdges(2, -3, 3), {factor: 2}, [1, 4]],
		['sparse positive signed log', [.125, .25, .5, 1, 2, 4, 8], {factor: 2}, [1, 3, 4]],
		['sparse negative signed log', [-8, -4, -2, -1, -.5, -.25, -.125], {factor: 2}, [1, 4]],

		['signed linear', [-4, -3, -2, -1, 0, 1, 2, 3, 4], {step: 1}, [1, 4]],
		['positive linear', [0, 1, 2, 3, 4], {step: 1}, [1, 4]],
		['negative linear', [-4, -3, -2, -1, 0], {step: 1}, [1, 4]],
	]) {
		for (const distr of displays) {
			for (const dpr of [1, 1.25, 2]) {
				it(`draws and hit-tests ${label} buckets on display ${distr}, DPR ${dpr}`, async () => {
					const f = edgeFixture(edges, gridY);
					const snapshot = structuredClone(f.data), prepared = [], selected = [];
					const expected = [...occupiedBounds(f), Math.min(...edges.map(Math.abs).filter(v => v > 0))];
					const data = withCountReads(f.data, (_, id) => selected.push(id));
					const {u} = await mount({ ...f, data }, dpr, { onPrepare: recordPrepare(prepared),
						colors: ['red', 'blue'], colorDomain: [1, f.cells.length] },
						{ y: { distr, asinh: () => prepared.at(-1)?.[3] ?? 1 } });
					assert.deepEqual(prepared, [[u, ...expected]], 'metadata uses source extrema');
					checkReadBudget(selected, oracleRects(u, f).map(b => b.id));
					checkOracle(u, f);
					selected.length = 0;
					u.setSize({ width: 91, height: 61 });
					u.setScale('x', { min: .2, max: 3.7 });
					await Promise.resolve();
					const visible = checkOracle(u, f);
					checkReadBudget(selected, visible.map(b => b.id), bandReadBudget(visible));
					assert.equal(prepared.length, 1, 'resize and hover reuse preparation');
					assert.deepEqual(data, snapshot, 'source cells and counts remain intact');
				});
			}
		}
	}

	const tiny = 1e-128; // Source bound of a snapshot zero bucket, not a regular row edge.
	const markerAxis = (start, bins, nearZero, edge = tiny, factor = 2) =>
		({start, bins, align: 1, factor, ...(nearZero && {nearZero}), zeroBucket: [-edge, edge]});

	function zeroFixture(rows, y = markerAxis(-2, 3, [-1, 1]), nx = 1) {
		const xs = rows.map(r => r[0]), lo = rows.map(r => r[1]), hi = rows.map(r => r[2]);
		const counts = rows.map(([, lo, hi]) => lo < 0 && hi > 0 ? 2 : 1);
		return {data: [null, [xs, lo, counts]], grid: {x: linearAxis(1, nx, -1), y}, ...sourceFixture(xs, lo, hi, 1)};
	}

	it('filters fractional decade ticks against the prepared grid only on a log axis', () => {
		const {u, plugin} = isolated();
		try {
			u.axes.push({scale: 'y'});
			Object.assign(u.scales.y, {distr: 3, log: 10});
			applyHeatmapFrame(u, plugin, fixture({ny: 4, y0: 2, y: {factor: Math.sqrt(10)}}));
			const ticks = Object.freeze([1, 2, Math.sqrt(10), 2 * Math.sqrt(10), 10]);
			const filter = () => plugin.filterLogSplits(u, ticks, 0, 50, .5);
			assert.deepEqual(filter(), [1, 2, null, 2 * Math.sqrt(10), 10]);
			u.scales.y.distr = 1;
			assert.equal(filter(), ticks);
		}
		finally { plugin.hooks.destroy(); }
	});

	it('returns prepared log X and signed Y bounds by source index, even before draw', () => {
		const x1 = 2, x4 = 16;
		const prepared = [], domains = [];
		const { u, plugin, paint } = isolated({onPrepare: recordPrepare(prepared), onColorScale: info => domains.push(info)});
		try {
			paint();
			assert.equal(plugin.cellAt(0), null);
			assert.deepEqual([prepared, domains], [[], []], 'init and draw do not prepare an implicit frame');
			applyHeatmapFrame(u, plugin, {data: [null, [[x1, x1, x4, x4], [-8, -.125, 4, 16], [1, 2, 1, 1]]],
				grid: {x: {start: x1, bins: 4, factor: 2, align: -1}, y: markerAxis(-8, 5, [-4, 4], .125)}});
			assert.deepEqual(prepared, [[u, -8, 32, 4]]);
			assert.equal(domains.length, 1);
			assert.deepEqual(plugin.cellAt(0), {x0: 1, x1: x1, y0: -8, y1: -4, count: 1});
			const cell = plugin.cellAt(1);
			assert.deepEqual(cell, {x0: 1, x1: x1, y0: -.125, y1: .125, count: 2});
			assert.equal(plugin.cellAt(2), cell, 'cellAt reuses its result object');
			assert.deepEqual(cell, {x0: 8, x1: x4, y0: 4, y1: 8, count: 1});
			assert.deepEqual(plugin.cellAt(3), {x0: 8, x1: x4, y0: 16, y1: 32, count: 1});
			assert.equal(plugin.cellAt(null), null);
		}
		finally { plugin.hooks.destroy(); }
		assert.equal(plugin.cellAt(0), null);
	});

	it('clips the first arithmetic histogram bin on log without changing the bounds returned by cellAt', () => {
		const { u, plugin } = isolated({});
		try {
			Object.assign(u.scales.y, {distr: 3, log: 2});
			for (const [align, start, labels] of [[-1, 1, ['-Inf', '1', '3']], [1, -1, ['-1', '1', '+Inf']]]) {
				applyHeatmapFrame(u, plugin, {grid: {x: linearAxis(1, 1, -1), y: {start, bins: 2, step: 2, align, labels}},
					data: [null, [[1], [start], [7]]]});
				assert.deepEqual(plugin.cellAt(0), {x0: 0, x1: 1, y0: -1, y1: 1, count: 7});
			}
		}
		finally { plugin.hooks.destroy(); }
	});

	it('reports source extrema but excludes the signed straddling bucket from the threshold', () => {
		const prepared = [];
		const { u, plugin } = isolated({ onPrepare: recordPrepare(prepared) });
		const regular = .25, zero = tiny;
		try {
			for (const [rows, y, min, max, threshold] of [
				[[[1, -zero, zero]], markerAxis(-zero, 1), -zero, zero, 1],
				[[[1, -zero, zero], [2, regular, 2 * regular]], markerAxis(-zero, 2, [null, regular]), -zero, 2 * regular, regular],
				[[[1, -2 * regular, -regular], [2, -zero, zero]], markerAxis(-2 * regular, 2, [-regular, null]), -2 * regular, zero, regular],
			]) {
				applyHeatmapFrame(u, plugin, zeroFixture(rows, y, 2));
				assert.deepEqual(prepared.at(-1), [u, min, max, threshold]);
			}
		}
		finally { plugin.hooks.destroy(); }
	});

	async function mountZeroBucket(f, zeroHeight, cellGap = 0) {
		const hovered = [];
		const {u, plugin} = await mount(f, 1, { zeroHeight, cellGap, colors: ['blue', 'red'], colorDomain: [1, 2],
			onHover: (u, id) => hovered.push(id) }, { y: { distr: 1, min: -4, max: 4 } });
		enter(u);
		return {u, plugin, hovered, f};
	}

	function checkZeroCursor(u, hovered, px, py, id, rect) {
		const m = canvasMapping(u);
		u.setCursor({ left: px / m.x - m.left, top: py / m.y - m.top });
		assert.equal(u.cursor.idxs[1], id);
		assert.equal(hovered.at(-1), id);
		const { left, top, width, height } = u.series[1].points.bbox(u, 1);
		if (id == null)
			assert.deepEqual([width, height], [0, 0]);
		else
			close([(left + m.left) * m.x, (top + m.top) * m.y, width * m.x, height * m.y], rect);
	}

	it('draws sparse zero and regular buckets without filling missing times', async () => {
		const { u, hovered, f } = await mountZeroBucket(zeroFixture([[1, -2, -1], [1, -1, -.5], [1, -tiny, tiny], [1, .5, 1],
			[1, 1, 2], [3, 1, 2], [4, -tiny, tiny]], markerAxis(-2, 5, [-.5, .5]), 4), 12);
		const regular = [0, 1, 3, 4, 5].map(id => ({...sourceBox(u, f, id), count: 1, color: 'blue'}));
		const zero = [2, 6].map(id => {
			const [x, , w] = sourceBox(u, f, id).rect;
			return [x, u.valToPos(0, 'y', true) - 6, w, 12];
		});
		checkPaint(u, [...regular, ...zero.map(rect => ({rect, count: 2, color: 'red'}))]);
		for (const [i, [x, y, w, h]] of zero.entries()) {
			for (const dy of [1, h - 1])
				checkZeroCursor(u, hovered, x + w / 2, y + dy, [2, 6][i], zero[i]);
			checkZeroCursor(u, hovered, x + w / 2, y - 1, null);
		}
		for (const [x, y] of [[1.5, 0], [2.5, 0], [.5, -.375], [.5, .375]])
			checkZeroCursor(u, hovered, u.valToPos(x, 'x', true), u.valToPos(y, 'y', true), null);
		hover(u, 2.5, 1.5, 5);
	});

	it('uses the projected zero height for cell gaps and the cursor outline', async () => {
		const { u, hovered, f } = await mountZeroBucket(zeroFixture([[1, -2, -1], [1, -tiny, tiny], [1, 1, 2]]), 16, .5);
		const [x, , w] = sourceBox(u, f, 1, false).rect, center = u.valToPos(0, 'y', true);
		const rect = [x + .25, center - 8 + .25, w - .5, 15.5];
		const regular = [0, 2].map(id => ({...sourceBox(u, f, id, false), id, count: 1}));
		checkPaint(u, [...insetBoxes(regular, .5, .5).map(box => ({...box, color: 'blue'})), {rect, count: 2, color: 'red'}], true);
		checkZeroCursor(u, hovered, x + w / 2, center, 1, rect);
	});

	it('clamps an oversized zero bucket between mirrored neighbors and drops it when zoomed wholly away', async () => {
		const { u, hovered, f } = await mountZeroBucket(zeroFixture([[1, -2, -1], [1, -tiny, tiny], [1, 1, 2]]), 500);
		const gap = projectedBox(u, 0, 1, -1, 1).rect;
		checkPaint(u, [...[0, 2].map(id => ({...sourceBox(u, f, id), color: 'blue', count: 1})), {rect: gap, color: 'red', count: 2}]);
		const [x, y, w, h] = gap;
		checkZeroCursor(u, hovered, x + w / 2, y + h - 1, 1, gap);
		checkZeroCursor(u, hovered, x + w / 2, y + h + 1, 0, sourceBox(u, f, 0).rect);
		for (const [min, max, id] of [[.01, 2, 2], [-2, -.01, 0]]) {
			u.setScale('y', { min, max }); await Promise.resolve();
			checkPaint(u, [{...sourceBox(u, f, id), color: 'blue'}]);
			const edge = min > 0 ? u.bbox.top + u.bbox.height - 1 : u.bbox.top + 1;
			checkZeroCursor(u, hovered, x + w / 2, edge, null);
		}
	});

	it('extends a trailing zero marker inward from the top without covering a negative row', async () => {
		const {u, hovered} = await mountZeroBucket(zeroFixture([[1, -2, -1], [1, -tiny, tiny]], markerAxis(-2, 2, [-1, null])), 12);
		for (const min of [-4, -1000]) {
			u.setScale('y', {min, max: 0}); await Promise.resolve();
			const bottom = Math.min(u.bbox.top + 12, u.valToPos(-1, 'y', true));
			const rect = [u.bbox.left, u.bbox.top, u.bbox.width, bottom - u.bbox.top];
			assert.deepEqual(pixel(u, u.bbox.left + u.bbox.width / 2, u.bbox.top), [255, 0, 0, 255]);
			checkZeroCursor(u, hovered, u.bbox.left + u.bbox.width / 2, (u.bbox.top + bottom) / 2, 1, rect);
		}
	});

	it('keeps the fractional CSS zero height across resize and DPR changes but clips it at explicit zoom limits', async () => {
		let height = 12.5;
		const { u, hovered, f } = await mountZeroBucket(zeroFixture([[1, -tiny, tiny]], markerAxis(-tiny, 1)), () => height);
		function checkHeight(clippedEdge) {
			const [x, , w] = sourceBox(u, f, 0).rect;
			const center = u.valToPos(0, 'y', true);
			const half = height * canvasMapping(u).y / 2;
			const top = clippedEdge === 'top' ? u.bbox.top : center - half;
			const bottom = clippedEdge === 'bottom' ? u.bbox.top + u.bbox.height : center + half;
			if (clippedEdge) assert.ok(bottom - top < 2 * half);
			const rect = [x, top, w, bottom - top];
			checkPaint(u, [{rect, color: 'red'}]);
			checkZeroCursor(u, hovered, x + w / 2, top + 1, 0, rect);
			checkZeroCursor(u, hovered, x + w / 2, top - 1, null);
		}
		checkHeight();
		height = 24.25;
		u.redraw(); await Promise.resolve();
		checkHeight();
		u.setSize({ width: 401, height: 241 }); await Promise.resolve();
		checkHeight();
		u.setPxRatio(1.25); await Promise.resolve();
		checkHeight();
		u.setScale('y', { min: -.03125, max: 4 }); await Promise.resolve();
		checkHeight('bottom');
		u.setScale('y', { min: -4, max: .03125 }); await Promise.resolve();
		checkHeight('top');
	});

	for (const clipped of [false, true]) {
		it(`keeps an actual subpixel zero bucket drawable and hoverable ${clipped ? 'at a zoom limit' : 'between large regular rows'}`, async () => {
			const edge = 1 / 256;
			const { u, hovered } = await mountZeroBucket(zeroFixture([[1, -2, -1], [1, -edge, edge], [1, 1, 2]], markerAxis(-2, 3, [-1, 1], edge)), 0);
			if (clipped) {
				u.setScale('y', { min: 0, max: 4 });
				await Promise.resolve();
			}
			const top = u.valToPos(edge, 'y', true), fullBottom = u.valToPos(-edge, 'y', true);
			const bottom = Math.min(fullBottom, u.bbox.top + u.bbox.height);
			assert.ok(bottom > top && fullBottom - top < 1);
			assert.equal(bottom < fullBottom, clipped);
			const rect = [u.bbox.left, top, u.bbox.width, bottom - top];
			const x = u.bbox.left + u.bbox.width / 2, y = (top + bottom) / 2;
			u.setCursor({ left: x - u.bbox.left, top: y - u.bbox.top }); // DPR 1.
			assert.deepEqual(pixel(u, x, y), [255, 0, 0, 255]);
			checkZeroCursor(u, hovered, x, y, 1, rect);
			checkZeroCursor(u, hovered, x, Math.floor(top) - .0625, null);
		});
	}

	it('uses the same regular edges for a zero and a suppressed gap around an explicitly sized zero bucket', async () => {
		let gap = 0;
		const { u, hovered, f } = await mountZeroBucket(zeroFixture([[1, -2, -1], [1, -tiny, tiny], [1, 1, 2]]), .5, () => gap);
		u.setScale('y', { min: -4, max: 3.5 });
		await Promise.resolve();
		const regular = [0, 2].map(id => ({...sourceBox(u, f, id), count: 1, color: 'blue'}));
		const center = u.valToPos(0, 'y', true), { left, width } = u.bbox;
		const marker = [left, center - .25, width, .5];
		const expected = [...regular, {rect: marker, count: 2, color: 'red'}];
		checkPaint(u, expected);
		gap = 1; // Wider than the entire zero marker: no cell can retain a gap on this draw.
		u.redraw(); await Promise.resolve();
		checkPaint(u, expected);
		checkZeroCursor(u, hovered, left + width / 2, center, 1, marker);
	});

	it('does not round neighboring rows across a narrow zero marker', () => {
		const edge = 1 / 64;
		const f = zeroFixture([[1, -1, -edge], [1, -tiny, tiny], [1, edge, 1]], markerAxis(-1, 3, [-edge, edge], tiny, 64));
		const { u, plugin, paint } = isolated({zeroHeight: .5, colors: ['blue', 'red'], colorDomain: [1, 2] });
		u.valToPos = (v, key) => key == 'x' ? 50 * v : 50.125 - 2 * v;
		try {
			applyHeatmapFrame(u, plugin, f);
			paint();
			const top = 50.125 - 2 * edge, bottom = 50.125 + 2 * edge;
			const boxes = [[0, bottom, 50, 52 - bottom], [0, top, 50, bottom - top], [0, 48, 50, top - 48]]
				.map((rect, id) => ({rect, id, count: id === 1 ? 2 : 1, color: id === 1 ? 'red' : 'blue',
					right: 50, bottom: rect[1] + rect[3]}));
			checkOracle(u, f, boxes);
		}
		finally { plugin.hooks.destroy(); }
	});

	it('uses true zero bucket bounds above the minimum and removes the marker on frame replacement', async () => {
		let height = 8;
		const wide = [[1, -2, -1], [1, -.25, .25]];
		const { u, hovered, f, plugin } = await mountZeroBucket(zeroFixture(wide, markerAxis(-2, 2, [-1, null], .25)), () => height);
		function checkWide() {
			const rect = sourceBox(u, f, 1).rect, [x, y, w] = rect;
			checkPaint(u, [{...sourceBox(u, f, 0), count: 1, color: 'blue'}, {rect, count: 2, color: 'red'}]);
			checkZeroCursor(u, hovered, x + w / 2, y + 1, 1, rect);
		}
		checkWide();
		applyHeatmapFrame(u, plugin, zeroFixture([[1, -2, -1]], {start: -2, bins: 1, align: 1, factor: 2})); await Promise.resolve();
		checkPaint(u, [{...sourceBox(u, f, 0), color: 'blue'}]);
		checkZeroCursor(u, hovered, u.valToPos(.5, 'x', true), u.valToPos(0, 'y', true), null);
		height = 0;
		applyHeatmapFrame(u, plugin, zeroFixture([[1, -2, -1], [1, -tiny, tiny]], markerAxis(-2, 2, [-1, null]))); await Promise.resolve();
		checkPaint(u, [{...sourceBox(u, f, 0), color: 'blue'}]);
		hover(u, .5, 0, null);
		applyHeatmapFrame(u, plugin, f); await Promise.resolve();
		checkWide();
	});

	it('rebuilds regular rows across empty and one-sided replacements', async () => {
		const gridY = {factor: 2}, prepared = [];
		const initial = edgeFixture(signedEdges(), gridY);
		initial.data = empty(); initial.cells = [];
		const {u, plugin} = await mount(initial, 1.25, { onPrepare: recordPrepare(prepared) },
			{ y: { distr: 4, asinh: 1 } });
		assert.deepEqual(prepared, [[u, null, null, 1 / 16]]);
		checkOracle(u, initial);
		for (const edges of [[.125, .25, .5, 1], [-8, -4, -2], [-1, -.5, -.25], [2, 4, 8],
			[-4, -2, -1, -.5, .5, 1, 2, 4]]) {
			const f = edgeFixture(edges, gridY);
			applyHeatmapFrame(u, plugin, f); await Promise.resolve();
			assert.deepEqual(prepared.at(-1).slice(1, 3), occupiedBounds(f));
			checkOracle(u, f);
		}
	});

	for (const distr of [1, 4]) {
		it(`prepares signed edges without reading scale.clamp on display ${distr}`, () => {
			const f = edgeFixture(signedEdges(2, -3, 2), {factor: 2}, () => true);
			const prepared = [];
			const { u, plugin, paint } = isolated({
				onPrepare: recordPrepare(prepared) });
			u.scales.y = { distr, get clamp() { throw new Error('Plugin must not access scale.clamp'); } };
			try {
				applyHeatmapFrame(u, plugin, f);
				assert.deepEqual(prepared, [[u, -4, 4, .125]]);
				paint();
				checkPaint(u, oracleRects(u, f));
				pixelQuery(u, .5, 97, f.cells.findIndex(c => c.col == 0 && f.yEdges[c.row] == 2));
			}
			finally { plugin.hooks.destroy(); }
		});
	}

	it('refreshes the nearest regular edge on replacement, in-place edits, and empty frames', async () => {
		// Reevaluate the display threshold on frame commits, even when the visible range stays fixed.
		let f = edgeFixture(signedEdges(2, -3, 3), {factor: 2}, () => true);
		const prepared = [];
		const {u, plugin} = await mount(f, 1.25, { onPrepare: recordPrepare(prepared) },
			{ y: { distr: 4, auto: true, range: () => [-32, 32], asinh: () => prepared.at(-1)?.[3] ?? 1 } });
		assert.deepEqual(prepared, [[u, -8, 8, .125]]);
		assert.equal(u.scales.y._asinh, .125);
		checkOracle(u, f);
		f = edgeFixture([-32, -16, -8, .25, .5, 1], {factor: 2}, () => true);
		applyHeatmapFrame(u, plugin, f); await Promise.resolve();
		assert.deepEqual(prepared.at(-1), [u, -32, 1, .25]);
		checkOracle(u, f);
		f.grid.y.start /= 4;
		f.grid.y.nearZero[0] /= 4;
		f.grid.y.nearZero[1] /= 4;
		f.data[1][1].forEach((v, i, a) => { a[i] = v / 4; });
		f.yEdges = f.yEdges.map(v => v / 4);
		applyHeatmapFrame(u, plugin, f);
		assert.equal(u.series[1].dataIdx(u, 1), null, 'setData invalidates cached hover');
		assert.deepEqual(prepared.at(-1), [u, -8, .25, .0625]);
		u.redraw(); await Promise.resolve();
		assert.equal(prepared.length, 3);
		checkOracle(u, f);
		u.setSize({ width: 317, height: 213 });
		u.setScale('y', { min: -16, max: 16 });
		await Promise.resolve();
		u.redraw(); await Promise.resolve();
		checkOracle(u, f);
		assert.equal(prepared.length, 3);
		const smaller = edgeFixture([-2, -1, -.5, .5, 1, 2], {factor: 2}, () => true);
		applyHeatmapFrame(u, plugin, smaller); await Promise.resolve();
		assert.deepEqual(prepared.at(-1), [u, -2, 2, .5]);
		checkOracle(u, smaller);
		applyHeatmapFrame(u, plugin, emptyFrame()); await Promise.resolve();
		assert.deepEqual(prepared.at(-1), [u, null, null, 1]);
		checkEmpty(u);
		hover(u, .5, -3, null);
		applyHeatmapFrame(u, plugin, f); await Promise.resolve();
		assert.deepEqual(prepared.at(-1), [u, -8, .25, .0625]);
		assert.equal(u.scales.y._asinh, .0625);
		checkOracle(u, f);
	});

	it('bounds signed IDs by actual nearest edges and reuses their buffer through initially empty, grow, shrink, and empty data', () => {
		const prepared = [];
		const { u, plugin, projected, paint } = isolated({onPrepare: recordPrepare(prepared) });
		try {
			trackPreparation(plugin, allocations => {
				applyHeatmapFrame(u, plugin, emptyFrame());
				assert.deepEqual(prepared.at(-1), [u, null, null, 1]);
				for (const [first, last, nx] of [[-8, -5, 1], [2, 8, 5], [-4, 0, 1], [-3, 0, 0], [1, 4, 2]]) {
					const f = edgeFixture(signedEdges(2, first, last), {factor: 2}, () => true, nx);
					applyHeatmapFrame(u, plugin, f);
					const ids = allocations.at(-1)[1];
					assert.equal(ids.length, allocations.length == 1 ? 6 : 60);
					f.cells.forEach(({ row }, i) => assert.equal(ids[i], row, 'monotonic IDs retain only an empty central gap'));
					projected.y.length = 0;
					paint();
					assert.deepEqual(projected.y, nx ? f.yEdges : [], 'no synthetic zero edges or extra exponent rows');
				}
				assert.deepEqual(allocations.map(([name, ids]) => [name, ids.length]), [['Uint32Array', 6], ['Uint32Array', 60]]);
			});
		}
		finally { plugin.hooks.destroy(); }
	});

	it('borrows integer row columns without allocating IDs and accounts for a nonzero first row', () => {
		const {u, plugin} = isolated();
		try {
			trackTyped(allocations => {
				for (const Column of [Uint8Array, Uint8ClampedArray, Uint16Array, Uint32Array, Int8Array, Int16Array, Int32Array]) {
					const ys = new Column([5, 7, 6]);
					allocations.length = 0;
					applyHeatmapFrame(u, plugin, {data: [null, [[0, 0, 1], ys, [1, 2, 3]]],
						grid: {x: linearAxis(0, 2), y: linearAxis(5, 3)}});
					assert.deepEqual(allocations, []);
					assert.deepEqual(plugin.cellAt(1), {x0: 0, x1: 1, y0: 7, y1: 8, count: 2});
					assert.deepEqual(plugin.cellAt(2), {x0: 1, x1: 2, y0: 6, y1: 7, count: 3});
				}
			});
		}
		finally { plugin.hooks.destroy(); }
	});

	it('maps rounded source anchors across sparse jumps, column resets, and a shifted grid', () => {
		const factor = 2 ** (1 / 8);
		const f = fixture({nx: 4, ny: 40, y: {factor}, include: (col, row) => col % 2 === 0 || row % 17 === 0});
		const ys = f.data[1][1];
		// Two producers can round the anchor for the same geometric row differently.
		for (const [i, {col, row}] of f.cells.entries()) if (col & 1) ys[i] = 2 ** (row / 8);
		const { u, plugin } = isolated();
		try {
			for (const shift of [0, 4]) {
				const y = f.grid.y;
				y.start = factor ** -shift;
				y.bins = 40 + shift;
				applyHeatmapFrame(u, plugin, f);
				for (const [i, {row}] of f.cells.entries())
					assert.equal(plugin.cellAt(i).y0, y.start * factor ** (row + shift));
			}
		}
		finally { plugin.hooks.destroy(); }
	});

	it('deduplicates signed transforms and threshold work, retains only row IDs, and projects edges rather than cells', () => {
		const f = edgeFixture(signedEdges(), {factor: 2},
			(col, row) => col != 2 && row != 2, 64);
		const rows = new Set(f.data[1][1]).size;
		const log = Math.log, abs = Math.abs;
		let logs = 0, absolutes = 0, xReads = 0, yReads = 0, countReads = 0;
		const [xs, ys, counts] = f.data[1];
		const data = [null, [watchColumn(xs, () => xReads++), watchColumn(ys, () => yReads++), watchColumn(counts, () => countReads++)]];
		const prepared = [];
		const { u, plugin, projected, paint } = isolated({onPrepare: recordPrepare(prepared)}, budgetCanvas());
		u.scales.y = { distr: 4, get clamp() { throw new Error('Plugin must not access scale.clamp'); } };
		try {
			Math.log = value => { logs++; return log(value); };
			Math.abs = value => { absolutes++; return abs(value); };
			trackPreparation(plugin, allocations => {
				withoutIndexes(() => applyHeatmapFrame(u, plugin, {data, grid: f.grid}), true);
				assert.ok(logs <= rows + 6, 'logarithms scale with unique rows, not cells');
				assert.ok(absolutes <= f.xEdges.length + f.yEdges.length, 'threshold work is bounded by the grid size');
				assert.ok(xReads < f.cells.length, 'run searches avoid a full X scan');
				assert.equal(yReads, f.cells.length, 'one read per Y anchor');
				assert.equal(countReads, 0, 'a solid palette needs no count scan');
				assert.deepEqual(prepared, [[u, -16, 16, .0625]]);
				assert.deepEqual(allocations.map(([name, a]) => [name, a.byteLength]), [['Uint32Array', f.cells.length * 4]]);
				f.cells.forEach(({ row }, i) => assert.equal(allocations[0][1][i], row, 'source cells retain their original grid row IDs'));
				const preparedLogs = logs;
				const preparedReads = [xReads, yReads];
				withoutIndexes(() => {
					for (let repeat = 0; repeat < 3; repeat++) {
						projected.x.length = projected.y.length = 0;
						const beforeAbs = absolutes;
						paint();
						assert.deepEqual(projected.x, f.xEdges);
						assert.deepEqual(projected.y, f.yEdges);
						assert.equal(logs, preparedLogs);
						assert.ok(absolutes - beforeAbs <= f.xEdges.length + f.yEdges.length - 2, 'span checks are per interval, not per cell');
						assert.equal(prepared.length, 1);
					}
					const beforeHoverAbs = absolutes, beforeHoverCounts = countReads;
					pixelQuery(u, 2.5, 99, null); // Missing column.
					assert.deepEqual(u.series[1].points.bbox(u, 1), { left: -10, top: -10, width: 0, height: 0 });
					pixelQuery(u, .5, 97, f.cells.findIndex(c => c.col == 0 && f.yEdges[c.row] == 2));
					assert.equal(u.series[1].dataIdx(u, 1), f.cells.findIndex(c => c.col == 0 && f.yEdges[c.row] == 2));
					assert.equal(logs, preparedLogs, 'hover does not transform grid coordinates');
					assert.equal(absolutes, beforeHoverAbs, 'hover does not transform signed grid coordinates');
					assert.equal(countReads, beforeHoverCounts, 'hover reads the painted winner, not its count');
					trackTyped(redraw => {
						paint();
						pixelQuery(u, 2.5, 99, null);
						assert.equal(redraw.length, 0, 'a warm draw and hover reuse all typed buffers');
					});
				});
				assert.deepEqual([xReads, yReads], preparedReads, 'paint and hover reuse prepared coordinates');
				checkHits(u, oracleRects(u, f));
				for (const next of [emptyFrame(), f, f]) {
					withoutIndexes(() => applyHeatmapFrame(u, plugin, next), true);
					withoutIndexes(() => paint());
					assert.deepEqual(prepared.at(-1), next == f ? [u, -16, 16, .0625] : [u, null, null, 1]);
				}
				assert.equal(allocations.length, 1, 'repeated preparation adds no per-cell typed buffers');
			});
		}
		finally { Math.log = log; Math.abs = abs; plugin.hooks.destroy(); }
	});

	it('configures two mode-2 coordinate facets and paints steelblue cells by default', async () => {
		const f = fixture();
		const {u} = await mount(f);
		assert.deepEqual(u.series[1].facets.map(f => f.scale), ['x', 'y']);
		assert.ok(u.series[1].points._paths == null, 'immediate raster paint leaves no cached point path');
		assert.equal(u.series[1].points.show(u, 1), true);
		checkOracle(u, f, oracleRects(u, f).map(box => ({...box, color: 'steelblue'})));
	});

	describe('palette color scale', () => {
		const colors = ['navy', 'gold', 'red'];
		const countsFixture = counts => fixture({ nx: counts.length, ny: 1, y: {step: 1},
			include: () => true, count: col => counts[col] });

		function checkDraw(u, f, palette, indices) {
			const boxes = oracleRects(u, f);
			for (const box of boxes) box.color = palette[indices[box.id]];
			checkPaint(u, boxes);
		}

		it('uses the observed linear domain and publishes setData changes before draw', async () => {
			const f = countsFixture([12, 10, 20, 14]);
			const events = [];
			const {u, plugin} = await mount(f, 1, { colors, onColorScale: info => events.push(info) });
			assert.equal(events.length, 1);
			const { min, max, stops, scale } = events[0];
			assert.deepEqual({ min, max, stops, scale }, { min: 10, max: 20, scale: 'linear', stops: [[0, 'navy'], [.5, 'gold'], [1, 'red']] });
			checkDraw(u, f, colors, [0, 0, 2, 1]);

			const next = countsFixture([30, 24, 22, 20]);
			applyHeatmapFrame(u, plugin, next);
			assert.equal(events.length, 2);
			assert.deepEqual([events[1].min, events[1].max], [20, 30]);
			await Promise.resolve();
			checkDraw(u, next, colors, [2, 1, 0, 0]);

			next.data[1][2][0] = 40;
			applyHeatmapFrame(u, plugin, next);
			assert.equal(events.length, 3);
			assert.deepEqual([events[2].min, events[2].max], [20, 40]);
			await Promise.resolve();
			checkDraw(u, next, colors, [2, 0, 0, 0]);

			next.data[1][2][1] = 36;
			applyHeatmapFrame(u, plugin, next);
			await Promise.resolve();
			checkDraw(u, next, colors, [2, 2, 0, 0]);
			assert.equal(events.length, 3, 'interior counts can change color without a new domain');

			applyHeatmapFrame(u, plugin, emptyFrame());
			assert.equal(events.length, 4);
			assert.deepEqual([events[3].min, events[3].max], [0, 0]);
			await Promise.resolve();
			checkEmpty(u);
			applyHeatmapFrame(u, plugin, emptyFrame());
			await Promise.resolve();
			assert.equal(events.length, 4);
		});

		for (const [domain, min, max, indices, emptyDomain] of [
			[[0, null], 0, 100, [0, 1, 1, 2], [0, 0]],
			[[4, null], 4, 100, [0, 1, 1, 2], [4, 4]],
			[[null, 64], 1, 64, [0, 1, 2, 2], [64, 64]],
			[[4, 64], 4, 64, [0, 1, 2, 2], [4, 64]],
		]) {
			it(`resolves sqrt domain ${JSON.stringify(domain)} and clamps palette indices`, async () => {
				const f = countsFixture([1, 16, 49, 100]), events = [];
				const {u, plugin} = await mount(f, 1, { colors, colorScale: 'sqrt', colorDomain: domain, onColorScale: info => events.push(info) });
				assert.equal(events.length, 1);
				const info = events[0];
				assert.deepEqual([info.min, info.max, info.scale, info.stops], [min, max, 'sqrt', [[0, 'navy'], [.25, 'gold'], [1, 'red']]]);
				checkDraw(u, f, colors, indices);
				applyHeatmapFrame(u, plugin, emptyFrame());
				assert.equal(events.length, domain.includes(null) ? 2 : 1);
				assert.deepEqual([events.at(-1).min, events.at(-1).max], emptyDomain);
			});
		}

		it('uses the first color when all counts fall beyond the fixed endpoint', async () => {
			const f = countsFixture([1, 16, 49, 100]);
			for (const domain of [[null, .5], [128, null]]) {
				let info;
				const {u} = await mount(f, 1, { colors, colorDomain: domain, onColorScale: value => { info = value; } });
				const bound = domain[0] ?? domain[1];
				assert.deepEqual([info.min, info.max, info.stops], [bound, bound, [[0, 'navy'], [1, 'navy']]]);
				checkDraw(u, f, colors, [0, 0, 0, 0]);
			}
		});

		it('resolves colors and colorScale getters on redraw without rescanning on redraw or zoom', async () => {
			const f = countsFixture([1, 4, 13, 41, 65]), events = [], getterPlots = new Set();
			let palette = ['black'], scale = 'linear';
			const {u} = await mount(f, 1, {
				colors: u => { getterPlots.add(u); return palette; },
				colorScale: u => { getterPlots.add(u); return scale; },
				onColorScale: info => events.push(info),
			});
			checkDraw(u, f, palette, [0, 0, 0, 0, 0]);
			assert.equal(events.length, 1);

			// The first and last columns define the domain but neither is visible after zoom.
			for (const i of [0, 4])
				Object.defineProperty(f.data[1][2], i, { get() { assert.fail(`offscreen count ${i} read after setData`); } });
			u.setScale('x', { min: 1, max: 4 });
			await Promise.resolve();
			assert.equal(events.length, 1);
			checkDraw(u, f, palette, [0, 0, 0, 0, 0]);

			palette = colors;
			for (const [mode, middleStop, indices] of [
				['linear', .5, [0, 0, 0, 1, 2]],
				['sqrt', .25, [0, 0, 1, 2, 2]],
				['cbrt', .125, [0, 1, 1, 2, 2]],
			]) {
				scale = mode;
				const before = events.length;
				u.redraw(); await Promise.resolve();
				assert.equal(events.length, before + 1);
				const info = events.at(-1);
				assert.deepEqual([info.min, info.max, info.scale, info.stops], [1, 65, mode, [[0, 'navy'], [middleStop, 'gold'], [1, 'red']]]);
				checkDraw(u, f, palette, indices);
				u.redraw(); await Promise.resolve();
				assert.equal(events.length, before + 1, 'stable getters must not re-emit');
			}
			assert.deepEqual([...getterPlots], [u]);
		});

		it('paints exact linear/root and bounded log colors on both sides of each transition without per-cell color math', () => {
			const palette = Array.from({length: 24}, (_, i) => `rgb(${i * 10},0,0)`);
			let scale;
			const { u, plugin, paint } = isolated({colors: palette, colorScale: () => scale});
			try {
				// The wider domain requires a finer log grid. Constant counts must all use the first color.
				for (const [min, max, modes] of [[.001, .002, colorModes], [.125, 2048, ['log']], [1.234, 1.234, colorModes]]) {
					for (const mode of modes) {
						scale = mode;
						const counts = min == max ? [min, min] : [min, ...colorBoundaryCounts(scale, min, max), max];
						// One visible unit square per count makes the palette index observable without a chart layout.
						u.width = u.bbox.width = counts.length;
						applyHeatmapFrame(u, plugin, countsFixture(counts));
						const grid = scale == 'log' && min != max ? approximateLogTransitions(min, max) : null;
						withoutColorMath(() => paint());
						counts.forEach((v, x) => assert.deepEqual(pixel(u, x, 99),
							[10 * expectedColorIndex(v, scale, min, max, 23, grid), 0, 0, 255], `${scale} on [${min}, ${max}]`));
					}
				}
			}
			finally { plugin.hooks.destroy(); }
		});

		it('clamps both ends of a large root palette before transforming counts', () => {
			const colors = Array.from({length: 33}, (_, i) => `rgb(${i * 7},0,0)`);
			let scale = 'sqrt';
			const {u, plugin, paint} = isolated({colors, colorScale: () => scale, colorDomain: [2, 66]});
			try {
				applyHeatmapFrame(u, plugin, countsFixture([1, 2, 10, 18, 66, 70]));
				for (scale of ['sqrt', 'cbrt']) {
					paint();
					const indices = scale == 'sqrt' ? [0, 0, 11, 16, 32, 32] : [0, 0, 16, 20, 32, 32];
					indices.forEach((i, x) => assert.deepEqual(pixel(u, x, 99), [i * 7, 0, 0, 255]));
				}
			}
			finally { plugin.hooks.destroy(); }
		});

		it('refreshes a currentColor swatch on theme changes without replacing the palette', () => {
			const canvas = document.body.appendChild(document.createElement('canvas'));
			const {u, plugin, paint} = isolated({colors: ['currentColor']}, canvas);
			try {
				// The recorder lacks the browser's context-dependent fillStyle resolution.
				let fill;
				Object.defineProperty(u.ctx, 'fillStyle', {
					get: () => fill,
					set: color => { fill = color == 'currentColor' ? canvas.style.color : color; },
				});
				applyHeatmapFrame(u, plugin, countsFixture([1]));
				canvas.style.color = 'red';
				paint();
				assert.deepEqual(pixel(u, 0, 99), [255, 0, 0, 255]);
				canvas.style.color = 'blue';
				paint();
				assert.deepEqual(pixel(u, 0, 99), [0, 0, 255, 255]);
			}
			finally { plugin.hooks.destroy(); canvas.remove(); }
		});

		it('maps equal count ratios to equal steps in a log palette', async () => {
			const f = countsFixture([1, 2, 4, 8, 16]), events = [];
			const palette = Array.from({ length: 17 }, (_, i) => `rgb(${i * 15},0,0)`);
			const {u} = await mount(f, 1, { colors: palette, colorScale: 'log', onColorScale: info => events.push(info) });
			assert.equal(events.length, 1);
			const { min, max, scale, stops } = events[0];
			assert.deepEqual([min, max, scale], [1, 16, 'log']);
			assert.deepEqual(stops.map(stop => stop[1]), palette);
			close(stops.map(stop => stop[0]), palette.map((_, i) => (16 ** (i / 16) - 1) / 15));
			checkDraw(u, f, palette, [0, 4, 8, 12, 16]);
		});
	});

	it('retains separate source IDs and sparse holes even when palette entries have the same color', () => {
		const f = fixture({ nx: 4, ny: 7, y: {step: 1},
			include: (col, row) => col != 2 && row != 2,
			count: (col, row) => [1, 2, 0, 3, 11, 4, 5][row] });
		const snapshot = structuredClone(f.data), selected = [], hovered = [];
		const data = withCountReads(f.data, (_, id) => selected.push(id));
		const { u, plugin, paint } = isolated({ colors: ['red', 'red'], colorDomain: [1, 11],
			onHover: (self, id) => hovered.push([self, id]) });
		try {
			applyHeatmapFrame(u, plugin, {data, grid: f.grid});
			paint();
			const boxes = oracleRects(u, f);
			checkReadBudget(selected, boxes.map(box => box.id));
			checkPaint(u, boxes.map(box => ({...box, color: 'red'})));
			for (const { id, rect: [x, y, w, h] } of boxes) {
				u.setCursor({left: x + w / 2, top: y + h / 2});
				assert.equal(u.cursor.idxs[1], id);
				assert.deepEqual(hovered.at(-1), [u, id]);
				assert.deepEqual(u.series[1].points.bbox(u, 1), { left: x, top: y, width: w, height: h });
				for (const py of [y, y + h])
					pixelQuery(u, x + w / 2, py, rasterHit(u, boxes, x + w / 2, py));
			}
			pixelQuery(u, .5, 97.5, null);
			pixelQuery(u, 2.5, 99.5, null);
			pixelQuery(u, 1, 99.5, 6);
			assert.deepEqual(data, snapshot);
		}
		finally { plugin.hooks.destroy(); }
	});

	it('excludes zero-height rows from raster colors and hover even when their edges touch', () => {
		const f = fixture({ nx: 1, ny: 8, y: {step: 1}, y0: -4, include: () => true });
		const selected = [];
		const data = withCountReads(f.data, (_, id) => selected.push(id));
		const { u, plugin, paint } = isolated({ colors: ['red', 'blue'], colorDomain: [1, 17] });
		try {
			applyHeatmapFrame(u, plugin, {data, grid: f.grid});
			for (const [pixels, ids] of [
				[[54, 53, 52, 51, 50, 49, 48, 47, 46], [0, 1, 2, 3, 4, 5, 6, 7]],
				[[100, 99, 98, 97, 97, 97, 96, 96, 95], [0, 1, 2, 5, 7]],
			]) {
				u.valToPos = (v, key) => key == 'x' ? v : pixels[v + 4];
				selected.length = 0;
				paint();
				checkReadBudget(selected, ids);
				const boxes = oracleRects(u, f);
				checkPaint(u, boxes.map(box => ({...box, color: 'red'})));
				for (const { id, rect: [x, y, w, h] } of boxes) {
					pixelQuery(u, x + w / 2, y + h / 2, id);
					assert.deepEqual(u.series[1].points.bbox(u, 1), { left: x, top: y, width: w, height: h });
					for (const py of [y, y + h])
						pixelQuery(u, .5, py, rasterHit(u, boxes, .5, py));
				}
			}
		}
		finally { plugin.hooks.destroy(); }
	});

	it('repaints visible pixels on color redraw, count edits, replacement, in-place, and empty frames', () => {
		// Over [1, 4], counts 1 and 2 are red on linear; sqrt maps 2 to the second color.
		const f = fixture({ nx: 2, ny: 3, y: {step: 1}, include: () => true, count: (col, row, id) => 2 - id % 2 });
		const snapshot = structuredClone(f.data), prepared = [];
		let scale = 'linear';
		const { u, plugin, paint } = isolated({ colors: ['red', 'blue'], colorDomain: [1, 4],
			colorScale: () => scale, onPrepare: () => prepared.push(true) });
		const draw = (frame, colors) => {
			paint();
			if (frame == null) checkEmpty(u);
			else checkPaint(u, oracleRects(u, frame).map(box => ({...box, color: colors[box.id] === 'b' ? 'blue' : 'red'})));
		};
		try {
			applyHeatmapFrame(u, plugin, f);
			draw(f, 'rrrrrr');
			scale = 'sqrt';
			draw(f, 'brbrbr');
			assert.deepEqual(f.data, snapshot, 'color redraw does not mutate source data');
			f.data[1][2].fill(1);
			draw(f, 'rrrrrr');
			pixelQuery(u, .5, 98.5, 1);
			assert.deepEqual(u.series[1].points.bbox(u, 1), { left: 0, top: 98, width: 1, height: 1 });
			assert.equal(prepared.length, 1, 'color and count redraws need no preparation');

			const next = fixture({ nx: 1, ny: 4, y: {step: 1}, include: (col, row) => row != 1, count: () => 2 });
			scale = 'linear';
			applyHeatmapFrame(u, plugin, next);
			pixelQuery(u, .5, 98.5, null);
			draw(next, 'rrr');
			pixelQuery(u, .5, 98.5, null);
			next.data[1][1].forEach((v, i, a) => { a[i] = v + 10; });
			next.grid.y.start += 10;
			applyHeatmapFrame(u, plugin, next);
			next.yEdges = next.yEdges.map(v => v + 10);
			draw(next, 'rrr');
			pixelQuery(u, .5, 86.5, 2);
			applyHeatmapFrame(u, plugin, emptyFrame());
			draw(null);
			pixelQuery(u, .5, 86.5, null);
			applyHeatmapFrame(u, plugin, f);
			draw(f, 'rrrrrr');
			pixelQuery(u, 1.5, 97.5, 5);
			assert.equal(prepared.length, 5);
		}
		finally { plugin.hooks.destroy(); }
	});

	it('keeps original IDs and chooses the painted pixel at shared edges regardless of palette order', async () => {
		const f = fixture({ nx: 3, ny: 3, y: {step: 1}, y0: -1,
			include: (col, row) => !(col >= 1 && row == 1), count: (col, row, id) => 2 - id % 2 });
		const calls = [];
		const {u} = await mount(f, 1, { colors: ['red', 'blue'], colorDomain: [1, 2],
			onHover: (self, id) => calls.push([self, id]) });
		// IDs by column: [0,1,2], [3,4], [5,6]; omitted buckets have no source IDs.
		const m = canvasMapping(u);
		for (const [x, y, id] of [[1, 0, 3], [1, 1, null], [2, 0, 5], [2, 1, null],
			[1, .5, null], [2, .5, null], [1.5, .5, null], [2.5, .5, null]]) {
			u.setCursor({ left: paintedEdge(u, 'x', x) / m.x - m.left, top: paintedEdge(u, 'y', y) / m.y - m.top });
			assert.equal(u.cursor.idxs[1], id);
			assert.deepEqual(calls.at(-1), [u, id]);
		}
		checkPaint(u, oracleRects(u, f).map(box => ({...box, color: box.count === 1 ? 'red' : 'blue'})));
		enter(u);
		hover(u, .5, .5, 1);
		u.redraw(); await Promise.resolve();
		assert.deepEqual(calls.at(-1), [u, 1]);
	});

	it('selects colors only for visible noncollapsed cells on zoom', async () => {
		const f = fixture({ nx: 4, ny: 4, include: () => true });
		const reads = [];
		const data = withCountReads(f.data, (_, id) => reads.push(id));
		// Linear stops center each group of four consecutive counts on one color.
		const {u} = await mount({ ...f, data }, 1.25, { colors: ['red', 'blue', 'green', 'orange'], colorDomain: [2.5, 14.5] });
		u.setScale('x', { min: 1.2, max: 1.8 });
		u.setScale('y', { min: 1.5, max: 3 });
		reads.length = 0;
		await Promise.resolve();
		const boxes = oracleRects(u, f);
		checkReadBudget(reads, boxes.map(box => box.id));
		checkOracle(u, f, boxes.map(box => ({...box, color: 'blue'})));
	});

	it('projects full axis edges once, skips collapsed X runs, and uses no Maps during draw or hover', () => {
		const f = fixture({ y: {step: 1}, nx: 8, ny: 8,
			include: (col, row) => col != 2 && row != 2 });

		let reads = 0;
		const frame = {data: withCountReads(f.data, () => reads++), grid: f.grid};
		withoutIndexes(() => {
			const { u, plugin, projected, paint } = isolated({colors: ['navy', 'gold'], colorDomain: [1, 1e6]}, budgetCanvas());
			try {
				applyHeatmapFrame(u, plugin, frame);
				withoutIndexes(() => {
					paint();
					assert.deepEqual(projected.x, f.xEdges);
					assert.deepEqual(projected.y, f.yEdges);
					pixelQuery(u, .5, 99.5, 0);
					pixelQuery(u, 2.5, 99.5, null);
					pixelQuery(u, .5, 97.5, null);
					checkHits(u, oracleRects(u, f));
					assert.ok(reads >= f.cells.length && reads <= 2 * f.cells.length, 'bounded candidate and winner reads');
					reads = 0;
					u.valToPos = (v, key) => key == 'x' ? v - 8 : 100 - v;
					paint();
					assert.equal(reads, 0, 'fully collapsed columns never enter their cell loop');

					pixelQuery(u, 0, 99.5, null);
				});
				applyHeatmapFrame(u, plugin, frame);
				withoutIndexes(() => paint());
			}
			finally { plugin.hooks.destroy(); }
		}, true);
	});

	for (const spacing of ['linear', 'geometric']) {
		it(`finds X run ends around powers of two, across missing columns, with ${spacing} X`, () => {
			// Exercise every exponential-search boundary in both directions, without hundreds of interior lengths.
			const lengths = [1, 2];
			for (let power = 4; power <= 256; power *= 2)
				lengths.push(power - 1, power, power + 1);
			lengths.push(...lengths.slice().reverse());
			const f = fixture({x: spacing == 'linear' ? {step: 1} : {factor: 2}, y: {step: 1},
				nx: lengths.length * 2 - 1, ny: 257, include: (col, row) => col % 2 == 0 && row < lengths[col / 2] });
			let reads = 0;
			const [xs, ys, counts] = f.data[1];
			const data = [null, [watchColumn(xs, () => reads++), ys, counts]];
			const { u, plugin, paint } = isolated();
			u.bbox.width = 2048;
			u.bbox.height = 300;
			const projectX = spacing == 'geometric' ? Math.log2 : v => v;
			u.valToPos = (v, key) => key == 'x' ? projectX(v) : 300 - v;
			try {
				applyHeatmapFrame(u, plugin, {data, grid: f.grid});
				assert.ok(reads < f.cells.length / 2, 'run search avoids a full X scan');
				paint();
				let start = 0;
				for (let col = 0; col < lengths.length; col++) {
					assert.equal(pixel(u, col * 2, 300 - lengths[col])[3], 255);
					assert.equal(pixel(u, col * 2, 299 - lengths[col])[3], 0);
					pixelQuery(u, col * 2 + .5, 299.5, start);
					pixelQuery(u, col * 2 + .5, 300.5 - lengths[col], start + lengths[col] - 1);
					pixelQuery(u, col * 2 + 1.5, 299.5, null);
					start += lengths[col];
				}
			}
			finally { plugin.hooks.destroy(); }
		});
	}

	it('prepares on setData, retains one four-byte row ID per cell, and reuses capacity through growth/shrink/empty', () => {
		const f = fixture({ y: {step: 1}, nx: 8, ny: 8, include: () => true });
		let reads = 0;
		const onRead = () => reads++;
		const { u, plugin, paint } = isolated({ colors: ['red', 'blue'], colorDomain: [1, 64] });
		try {
			trackPreparation(plugin, allocations => {
				let coordReads = 0;
				const [xs, ys, counts] = f.data[1];
				const frame = {data: [null, [watchColumn(xs, () => coordReads++), watchColumn(ys, () => coordReads++), watchColumn(counts, onRead)]], grid: f.grid};
				applyHeatmapFrame(u, plugin, frame);
				assert.equal(reads, 0, 'a fixed domain needs no count scan');
				assert.equal(allocations.length, 1);
				const [name, rows] = allocations[0];
				assert.equal(name, 'Uint32Array');
				assert.equal(rows.byteLength, f.cells.length * 4);
				for (let i = 0; i < rows.length; i++) assert.equal(rows[i], i % 8);
				// Drawing and hover must use prepared geometry, not source coordinate arrays.
				coordReads = 0;
				for (let i = 0; i < 3; i++) {
					u.bbox.width += 1;
					paint();
					pixelQuery(u, 5.5, 93.5, 5 * 8 + 6);
				}
				assert.equal(coordReads, 0, 'paint and hover did not revisit the source coordinates');
				applyHeatmapFrame(u, plugin, frame);
				assert.equal(allocations.length, 1);
				for (const n of [65, 3, 0, 64, 129]) {
					const next = fixture({ y: {step: 1}, nx: n, ny: 1, include: () => true });
					const before = reads;
					applyHeatmapFrame(u, plugin, {data: withCountReads(next.data, onRead), grid: next.grid});
					assert.equal(reads, before);
					assert.equal(u.series[1].dataIdx(u, 1), null, 'setData invalidates the previous query');
					paint();
					pixelQuery(u, .5, 99.5, n ? 0 : null);
					if (n == 3 || n == 0) pixelQuery(u, 10.5, 99.5, null);
				}
				assert.deepEqual(allocations.map(([name, a]) => [name, a.length]),
					[['Uint32Array', 64], ['Uint32Array', 128], ['Uint32Array', 256]]);
			});
		}
		finally { plugin.hooks.destroy(); }
	});

	it('rebuilds origins and extents after in-place frame updates, including initially empty data', async () => {
		const f = fixture({ nx: 3, ny: 3, include: () => true });
		const original = f.data;
		f.data = empty();
		const {u, plugin} = await mount(f);
		hover(u, .5, 1.5, null);
		f.data = original;
		applyHeatmapFrame(u, plugin, f);
		await Promise.resolve();
		checkOracle(u, f);
		for (let i = 0; i < original[1][0].length; i++) {
			original[1][0][i] += 1;
			original[1][1][i] *= 2;
		}
		f.xEdges = f.xEdges.map(v => v + 1);
		f.yEdges = f.yEdges.map(v => v * 2);
		f.grid.x.start += 1;
		f.grid.y.start *= 2;
		applyHeatmapFrame(u, plugin, f);
		assert.equal(u.series[1].dataIdx(u, 1), null);
		u.redraw();
		await Promise.resolve();
		checkOracle(u, f);
		applyHeatmapFrame(u, plugin, emptyFrame());
		await Promise.resolve();
		checkEmpty(u);
		hover(u, 1.5, 3, null);
	});

	it('draws declared grid extents even when the first cell is not the lowest row', async () => {
		const f = fixture({ nx: 7, ny: 8, x: {step: .5}, y: {step: .5}, x0: -2, y0: -2,
			include: (col, row) => col == 1 && row == 4 || col == 3 && (row == 0 || row == 6) || col == 5 && row == 7 });
		const {u} = await mount(f, 1.25, {}, { x: { distr: 1 }, y: { distr: 1 } });
		assert.equal(checkOracle(u, f).length, 4, 'extents include extreme rows in later runs');
	});

	it('reads updated positive counts on draw without rebuilding geometry', async () => {
		const f = fixture({ nx: 2, ny: 4, include: () => true });
		const reads = [];
		const data = withCountReads(f.data, (_, id) => reads.push(id));
		const {u} = await mount({ ...f, data }, 1, { colors: ['red', 'blue'], colorDomain: [1, 2] });
		for (const values of [[.125, .25, .5, 1, 2, 3, 4, 5], Array(8).fill(1), Array(8).fill(2)]) {
			f.data[1][2].splice(0, 8, ...values);
			reads.length = 0;
			u.redraw();
			await Promise.resolve();
			checkReadBudget(reads, values.map((_, id) => id));
			checkOracle(u, f, oracleRects(u, f).map(box => ({...box, color: values[box.id] >= 1.5 ? 'blue' : 'red'})));
		}
	});

	for (const dpr of [1, 1.25, 2]) {
		it(`resolves peak counts across subpixel cells, shared edges, and sparse holes at DPR ${dpr}`, async () => {
			const f = fixture({ nx: 16, ny: 16, y: {step: 1},
				include: (col, row) => col != 8 && row != 8 && !(col == 5 && row == 5), count: (col, row) => 1 + (col + row) % 5 });
			const {u} = await mount(f, dpr, {}, {width: 64, height: 44});
			const boxes = oracleRects(u, f);
			assert.equal(boxes.length, f.cells.length);
			assert.ok(boxes.every(({ rect: [, , w, h] }) => w < 1 && h < 1));
			checkOracle(u, f, boxes);
			const mapping = canvasMapping(u);
			function probe(x, y, projected) {
				const px = u.valToPos(x, 'x', true), py = u.valToPos(y, 'y', true);
				pixelQuery(u, px, py, rasterHit(u, projected, px, py), mapping);
			}
			for (const [x, y] of [[4, 4], [5, 5.5], [5.5, 5], [8, 8], [5.5, 5.5], [8.5, 4.5], [4.5, 8.5]])
				probe(x, y, boxes);
			u.setScale('x', { min: 2.25, max: 14.25 });
			u.setScale('y', { min: 2.25, max: 14.25 });
			await Promise.resolve();
			const visible = oracleRects(u, f);
			assert.ok(visible.length > 0 && visible.length < boxes.length, 'offscreen runs collapse at the plot edges');
			checkOracle(u, f, visible);
			probe(2.25, 2.25, visible); // Collapsed offscreen edges must not win at the clip limits.
			probe(14.25, 14.25, visible);
		});
	}

	it('reads counts only for visible candidates and winners, not during hover', () => {
		const f = fixture({ nx: 2, ny: 8, y: {step: 1}, include: (col, row) => row != 4 && row != 5 });
		const reads = [];
		const data = withCountReads(f.data, (count, id) => reads.push(id));
		const { u, plugin, paint } = isolated({ colors: ['red', 'blue'], colorDomain: [1, 12] });
		u.valToPos = (v, key) => key == 'x' ? v : 100 - Math.floor(v / 2);
		try {
			applyHeatmapFrame(u, plugin, {data, grid: f.grid});
			assert.deepEqual(reads, [], 'a fixed domain needs no count scan');
			paint();
			checkReadBudget(reads, [1, 3, 5, 7, 9, 11]); // Interior zero-height rows aren't candidates or winners.
			reads.length = 0;
			pixelQuery(u, .5, 99.5, 1);
			pixelQuery(u, .5, 97.5, null);
			pixelQuery(u, 1.5, 96.5, 11);
			assert.deepEqual(reads, [], 'hover uses sparse occupancy, not count values');
		}
		finally { plugin.hooks.destroy(); }
	});

	it('preserves earlier hover bounds before mouse entry and does not query the pointer on repaint', () => {
		const f = fixture({ nx: 4, ny: 4, y: {step: 1}, include: () => true });
		const calls = [];
		let gap = 0, colors = ['red'];
		const { u, plugin, paint } = isolated({cellGap: () => gap, colors: () => colors,
			onHover: (self, id) => { assert.equal(self, u); calls.push(id); }});
		try {
			applyHeatmapFrame(u, plugin, f);
			paint();
			u.setCursor({left: .5, top: 99.5});
			const box = u.series[1].points.bbox(u, 1);
			for (let i = 0; i < 4; i++)
				u.setCursor({left: .5, top: 99.5});
			u.setCursor({left: 1.5, top: 98.5});
			assert.deepEqual(u.series[1].points.bbox(u, 1), {left: 1, top: 98, width: 1, height: 1});
			assert.deepEqual(box, {left: 0, top: 99, width: 1, height: 1});
			assert.deepEqual(calls, [0, 0, 0, 0, 0, 5]);

			// A private lookup can bypass both the series dataIdx and the public setCursor.
			Object.defineProperty(u.cursor, 'top', {get() { assert.fail('paint sampled the pointer'); }});
			colors = ['blue']; paint();
			gap = 1 / 32; paint();
		}
		finally { plugin.hooks.destroy(); }
	});

	it('keys sparse hits by fractional time and geometric bin centers, not source position', async () => {
		const t = 1698437700;
		const f = {
			data: [null, [[t + .125, t + .125, t + .375], [2, 32, 8], [7, 5, 9]]],
			grid: {x: linearAxis(t, 5, 0, .125), y: {start: 2, bins: 3, factor: 4, align: 0}},
			xEdges: [-1, 1, 3, 5, 7, 9].map(n => t + n / 16), yEdges: [1, 4, 16, 64],
			cells: [{col: 1, row: 0}, {col: 1, row: 2}, {col: 3, row: 1}],
		};
		const {u, plugin} = await mount(f);
		checkOracle(u, f);
		for (const [i, {col, row}] of f.cells.entries()) {
			hover(u, f.data[1][0][i], f.data[1][1][i], i);
			assert.deepEqual(plugin.cellAt(u.cursor.idxs[1]), {x0: f.xEdges[col], x1: f.xEdges[col + 1],
				y0: f.yEdges[row], y1: f.yEdges[row + 1], count: f.data[1][2][i]});
		}
	});

	it('defers hover after palette and gap repaints until the next cursor update', async t => {
		let gap = 0, colors = ['red'];
		const hovered = [];
		const f = fixture({nx: 2, ny: 2, y: {step: 1}, include: () => true});
		const {u, plugin} = await mount(f, 1, {cellGap: () => gap, colors: () => colors, onHover: (u, id) => hovered.push(id)});
		enter(u);
		const [x, y, w, h] = sourceBox(u, f, 0).rect;
		const pos = {left: x + w / 2 - u.bbox.left, top: y + h / 2 - u.bbox.top};
		u.setCursor({...pos, left: pos.left + w});
		assert.equal(u.cursor.idxs[1], 2);
		assert.equal(hovered.at(-1), 2);
		hovered.length = 0;

		const point = u.over.querySelector('.u-cursor-pt');
		const move = t.mock.method(u.cursor, 'move');
		async function repaint() {
			const moves = move.mock.callCount();
			u.redraw(false, false); await Promise.resolve();
			assert.deepEqual(hovered, [], 'paint must not report a hover');
			assert.equal(move.mock.callCount(), moves, 'paint must not replay setCursor');
			assert.equal(parseFloat(point.style.width), w);
		}
		colors = ['blue'];
		await repaint();
		assert.deepEqual(pixel(u, x + w / 2, y + h / 2), [0, 0, 255, 255]);
		u.setCursor(pos);
		assert.equal(u.cursor.idxs[1], 0);
		assert.deepEqual(hovered, [0]);
		const beforeGap = u.series[1].points.bbox(u, 1);
		hovered.length = 0;

		gap = 2;
		await repaint();
		assert.equal(pixel(u, x, y + h / 2)[3], 0, 'the painted cell already has its new gap');

		u.setCursor(pos);
		assert.equal(u.cursor.idxs[1], 0);
		assert.deepEqual(hovered, [0], 'the update reports the cell even when its index is unchanged');
		const expected = {left: x - u.bbox.left + 1, top: y - u.bbox.top + 1, width: w - 2, height: h - 2};
		assert.deepEqual(u.series[1].points.bbox(u, 1), expected);
		assert.deepEqual(beforeGap, {left: x - u.bbox.left, top: y - u.bbox.top, width: w, height: h});
		const [left, top] = point.style.transform.match(/-?[\d.]+/g).map(Number);
		assert.deepEqual({left, top, width: parseFloat(point.style.width), height: parseFloat(point.style.height)}, expected);

		applyHeatmapFrame(u, plugin, f); await Promise.resolve();
		assert.equal(move.mock.callCount(), 3, 'setData adds only the native cursor update');
		assert.deepEqual(hovered, [0, 0]);
	});

	it('reports a miss for a hidden cursor or empty frame without a live legend', async () => {
		const f = fixture({nx: 1, ny: 1, y: {step: 1}, include: () => true});
		const hovered = [];
		const {u, plugin} = await mount(f, 1, {onHover: (u, id) => hovered.push(id)}, {legend: {live: false}});
		const pos = {left: u.valToPos(.5, 'x'), top: u.valToPos(.5, 'y')};
		function update(at, expected) {
			hovered.length = 0;
			u.setCursor(at);
			assert.deepEqual(hovered, [expected]);
		}
		update(pos, 0);
		update({left: -10, top: -10}, null);
		assert.equal(u.series[1].points.bbox(u, 1).width, 0);
		update(pos, 0);
		applyHeatmapFrame(u, plugin, emptyFrame()); await Promise.resolve();
		update(pos, null);
	});
});

describe('heatmap cells demo integration', () => {
	beforeEach(t => installRasterCanvas(t));

	function narrowDemoRoot(colorCount) {
		return createDemoRoot({width: 320, colorCount});
	}

	function selectYScale(root, mode) {
		const select = root.querySelector('#y-scale');
		if (select.value !== mode) {
			select.value = mode;
			select.dispatchEvent(new Event('change'));
		}
	}

	// Observe the actual label, grid and tick passes of an already pending draw.
	async function checkYTickMasks(u) {
		const axis = u.axes[1], seen = {};
		const values = axis.values, grid = axis.grid.filter, ticks = axis.ticks.filter;
		axis.values = (...args) => { seen.visible = args[1]; return seen.labels = values(...args); };
		axis.grid.filter = (...args) => { seen.raw = args[1]; return seen.grid = grid(...args); };
		axis.ticks.filter = (...args) => seen.ticks = ticks(...args);
		try {
			await Promise.resolve();
			assert.ok(seen.labels && seen.grid && seen.ticks, 'all Y callbacks run');
			assert.equal(seen.grid, seen.visible, 'grid reuses the label filter result');
			assert.equal(seen.ticks, seen.visible, 'ticks reuse the label filter result');
			const mask = splits => splits.map(v => v != null);
			assert.deepEqual(mask(seen.visible), mask(seen.labels), 'lines follow visible labels');
			const visible = seen.visible.filter(v => v != null);
			assert.ok(visible.length > 1, 'multiple labels remain visible');
			if (u.scales.y.distr === 3) {
				assert.ok(visible.every((v, i) => i === 0 || Math.abs(u.valToPos(v, 'y') - u.valToPos(visible[i - 1], 'y')) >= axis._space));
			}
			return {visible, candidates: seen.raw};
		}
		finally { axis.values = values; axis.grid.filter = grid; axis.ticks.filter = ticks; }
	}

	it('replaces log10 tick masks with mirrored signed-asinh masks that adapt to height', async () => {
		const root = narrowDemoRoot(11), select = root.querySelector('#y-scale'), dataset = root.querySelector('#dataset');
		// Adjacent first bins establish the factor; a distant bin keeps the tick candidates crowded.
		const lo = [2 ** -8, 2 ** -7, 2 ** 8];
		const frames = framesFor([lo.map(() => 60000), lo, lo.map(v => v * 2), lo.map(() => 1)]);
		const signed = numericCells([[60000, 60000, 60000], [-2 * lo.at(-1), lo[0], lo.at(-1)], [-lo.at(-1), 2 * lo[0], 2 * lo.at(-1)], [1, 1, 1]]);
		let demo;
		try {
			root.querySelector('#height').value = '200';
			demo = createDemo(root, frames, {signed});
			assert.equal(select.value, 'log');
			selectYScale(root, 'log10');
			const {visible, candidates} = await checkYTickMasks(demo.plot);
			assert.deepEqual(visible, candidates, 'binary buckets do not mask native Log₁₀ ticks');
			dataset.value = 'signed'; dataset.dispatchEvent(new Event('change'));
			assert.equal(select.value, 'asinh');
			const u = demo.plot;
			async function signedLabelCount() {
				const {visible, candidates} = await checkYTickMasks(u);
				assert.ok(visible.length < candidates.length, 'asinh density is reduced');
				assert.ok(visible.some(v => v < 0) && visible.some(v => v > 0), 'both signed halves have labels');
				assert.ok(visible.includes(0), 'zero stays visible');
				assert.deepEqual(visible, visible.slice().reverse().map(v => v == 0 ? 0 : -v), 'labels are mirrored');
				return visible.length;
			}
			const shortCount = await signedLabelCount();
			u.setSize({width: u.width, height: 500});
			assert.ok(await signedLabelCount() > shortCount, 'taller plots show more labels, grid lines, and ticks');
		}
		finally { demo?.destroy(); root.remove(); }
	});

	it('retains color and controls through Y-scale recreation and removes their listeners on destroy', async () => {
		const frames = framesFor([[60000, 60000, 120000, 120000], [1, 2, 1, 4], [2, 4, 2, 8], [1, 3, 2, 9]]);
		const snapshot = JSON.stringify(frames);
		const root = narrowDemoRoot(11);
		const height = root.querySelector('#height'), button = root.querySelector('#set-data'), select = root.querySelector('#y-scale');
		const color = root.querySelector('#color-scale');
		assert.ok(color, 'the color-scale selector exists');
		assert.equal(color.tagName, 'SELECT');
		assert.deepEqual(Array.from(color.options, o => o.value), ['linear', 'sqrt', 'cbrt', 'log']);
		assert.equal(color.querySelector('option[value="log"]').textContent, 'Log');
		assert.equal(color.value, 'linear');
		assert.equal(root.querySelector('#color-scale-label').textContent, colorLabels.linear);

		assert.deepEqual(Array.from(select.options).filter(o => !o.disabled).map(o => o.value), ['log', 'log10', 'linear', 'asinh']);
		assert.equal(select.value, 'log');
		assert.ok(height.disabled && button.disabled && select.disabled && color.disabled);
		const registrations = [], removals = [], restore = [];
		const colorCount = root.querySelector('#color-count');
		const controls = [[height, 'input'], [button, 'click'], [select, 'change'], [color, 'change'], [window, 'resize'],
			[root.querySelector('#height-5'), 'click'], [root.querySelector('#set-data-5'), 'click'],
			[colorCount, 'input'], [root.querySelector('#cell-gap'), 'input'], [root.querySelector('#dataset'), 'change']];
		for (const [target, type] of controls) {
			for (const [method, records] of [['addEventListener', registrations], ['removeEventListener', removals]]) {
				const original = target[method];
				target[method] = function(name, listener, capture) {
					if (name == type) records.push([target, name, listener, capture]);
					return original.call(this, name, listener, capture);
				};
				restore.push(() => { target[method] = original; });
			}
		}
		let demo;
		try {
			demo = createDemo(root, frames);
			await Promise.resolve();
			const initial = demo.plot, originalData = initial.data, dataSnapshot = structuredClone(originalData);
			const f = demoFixture(frames[0]);
			const minY = f.yEdges[0], maxY = f.yEdges.at(-1);
			const minCount = Math.min(...f.counts), maxCount = Math.max(...f.counts);
			assert.ok(!height.disabled && !button.disabled && !select.disabled && !color.disabled);
			assert.equal(registrations.filter(([target]) => target == color).length, 1);
			assert.equal(color.value, 'linear');
			assert.equal(color.querySelector('option[value="log"]').disabled, false);
			assert.equal(root.querySelector('#color-scale-label').textContent, colorLabels.linear);


			assert.deepEqual([initial.scales.y.distr, initial.scales.y.min, initial.scales.y.max], [3, minY, maxY]);
			assert.equal(initial.height, 560);
			height.value = '320'; height.dispatchEvent(new Event('input'));
			assert.equal(initial.height, 320);
			assert.equal(root.querySelector('#height-value').textContent, '320px');
			let destroyed = 0, dataCalls = 0, sizeCalls = 0;
			initial.setSize({ width: 317, height: 320 });
			initial.setScale('x', { min: 30000, max: 90000 });
			initial.setScale('y', { min: minY * 2, max: maxY / 2 });
			await Promise.resolve();
			const destroyInitial = initial.destroy, redraw = initial.redraw;
			const facets = originalData[1].slice(), status = root.querySelector('#status').textContent;
			const threshold = initial.scales.y._asinh;
			let redraws = 0;
			initial.destroy = () => { destroyed++; destroyInitial(); };
			initial.redraw = (...args) => { redraws++; return redraw(...args); };
			(initial.hooks.setData ??= []).push(() => dataCalls++);
			color.value = 'log'; color.dispatchEvent(new Event('change'));
			await Promise.resolve();
			assert.equal(redraws, 1);
			assert.equal(destroyed, 0);
			assert.equal(dataCalls, 0);
			assert.equal(demo.plot, initial);
			assert.equal(root.querySelectorAll('.uplot').length, 1);
			assert.equal(initial.data, originalData);
			facets.forEach((facet, i) => assert.equal(initial.data[1][i], facet));
			assert.deepEqual(initial.data, dataSnapshot);
			assert.deepEqual([initial.width, initial.height, initial.scales.x.min, initial.scales.x.max], [317, 320, 30000, 90000]);
			assert.deepEqual([initial.scales.y.distr, initial.scales.y.min, initial.scales.y.max, initial.scales.y._asinh], [3, minY * 2, maxY / 2, threshold]);
			assert.equal(select.value, 'log');
			assert.equal(root.querySelector('#status').textContent, status);
			assert.equal(root.querySelector('#color-scale-label').textContent, colorLabels.log);
			checkDemoColors(initial, f, 'log', minCount, maxCount, 11);

			Object.defineProperty(initial.scales.y, 'distr', { configurable: true, get: () => 3,
				set() { throw new Error('Changing display scale must not mutate the existing scale'); } });
			select.value = 'asinh'; select.dispatchEvent(new Event('change'));
			await Promise.resolve();
			const latest = demo.plot, setSize = latest.setSize;
			assert.notEqual(latest, initial);
			assert.equal(destroyed, 1);
			assert.equal(initial.root.isConnected, false);
			assert.equal(root.querySelectorAll('.uplot').length, 1);
			assert.equal(latest.data[1], originalData[1]);
			assert.deepEqual(latest.data, dataSnapshot);
			assert.deepEqual([latest.width, latest.height], [317, 320]);
			assert.equal(select.value, 'asinh');
			assert.equal(color.value, 'log', 'Y recreation retains the color scale');
			assert.equal(root.querySelector('#color-scale-label').textContent, colorLabels.log);
			checkDemoColors(latest, f, 'log', minCount, maxCount, 11);
			assert.deepEqual([latest.scales.x.min, latest.scales.x.max], [0, 120000]);
			assert.deepEqual([latest.scales.y.distr, latest.scales.y.min, latest.scales.y.max], [4, 0, maxY]);
			assert.equal(latest.scales.y._asinh, minY);
			(latest.hooks.setData ??= []).push(plot => {
				assert.notEqual(plot.data[1], originalData[1]);
				facets.forEach((column, i) => assert.equal(plot.data[1][i], column));
				dataCalls++;
			});
			latest.setSize = size => { sizeCalls++; setSize(size); };
			button.click(); await Promise.resolve();
			assert.equal(dataCalls, 1);
			latest.setScale('y', {min: minY * 2, max: maxY / 2});
			window.dispatchEvent(new Event('resize')); await Promise.resolve();
			assert.deepEqual([latest.scales.y.min, latest.scales.y.max, latest.scales.y._asinh], [minY * 2, maxY / 2, minY]);
			assert.deepEqual([latest.width, latest.height], [320, 320]);
			assert.equal(sizeCalls, 1);
			assert.equal(dataCalls, 1, 'resize does not commit data');
			assert.equal(JSON.stringify(frames), snapshot);
			assert.equal(registrations.filter(([target]) => target == color).length, 1, 'recreation does not duplicate color listeners');

			let redrawsAfterDestroy = 0;
			latest.redraw = () => redrawsAfterDestroy++;
			const destroy = latest.destroy;
			latest.destroy = () => { destroyed++; destroy(); };
			demo.destroy();
			assert.equal(destroyed, 2);
			for (const [target] of controls)
				assert.equal(registrations.filter(([el]) => el === target).length, target === height ? 2 : 1);
			assert.equal(removals.length, registrations.length);
			for (const [target, type, listener, capture] of registrations) {
				assert.ok(removals.some(([t, name, fn, flag]) => t === target && name === type && fn === listener && flag === capture),
					`removed ${type} listener from ${target.id || 'window'}`);
			}
			assert.ok(height.disabled && button.disabled && select.disabled && color.disabled);
			height.dispatchEvent(new Event('input')); button.dispatchEvent(new MouseEvent('click'));
			select.dispatchEvent(new Event('change')); window.dispatchEvent(new Event('resize'));
			color.value = 'linear'; color.dispatchEvent(new Event('change')); await Promise.resolve();
			assert.equal(redrawsAfterDestroy, 0);
			assert.equal(root.querySelector('#color-scale-label').textContent, colorLabels.log);
			assert.ok(demo.plot === undefined, 'detached controls do not recreate the destroyed view');
			assert.equal(sizeCalls, 1);
			assert.equal(dataCalls, 1);
			assert.equal(destroyed, 2);
			demo = null;
		}
		finally { demo?.destroy(); restore.forEach(fn => fn()); root.remove(); }
	});

	it('keeps asymmetric signed cells and their colors through zoom and palette changes', async () => {
		const root = narrowDemoRoot(11), color = root.querySelector('#color-scale');
		const frames = framesFor([[60000, 60000, 120000], [-8, 1, 4], [-4, 2, 8], [2, 5, 9]]);
		const f = demoFixture(frames[0]), demo = createDemo(root, frames);
		try {
			const u = demo.plot;
			u.setScale('x', {min: 20000, max: 110000});
			u.setScale('y', {min: -7, max: 7});
			await Promise.resolve();
			for (const mode of ['linear', 'log']) {
				if (color.value != mode) {
					color.value = mode; color.dispatchEvent(new Event('change')); await Promise.resolve();
				}
				assert.equal(demo.plot, u);
				assert.deepEqual([u.scales.x.min, u.scales.x.max, u.scales.y.min, u.scales.y.max], [20000, 110000, -7, 7]);
				checkDemoColors(u, f, mode, 2, 9, 11);
				hover(u, 30000, -6, 0);
				hover(u, 30000, 6, null);
				hover(u, 90000, 6, 2);
			}
		}
		finally { demo.destroy(); root.remove(); }
	});

	it('uses prepared signed replacement ranges and nearest absolute bounds without core scans or stale data on recreation', async () => {
		const root = narrowDemoRoot(11), select = root.querySelector('#y-scale');
		const frames = framesFor([[60000, 60000], [-4, 1], [-2, 2], [1, 1]]);
		let demo;
		try {
			demo = createDemo(root, frames);
			assert.equal(select.value, 'asinh', 'negative source buckets disallow log display');
			const source = numericCells([[300000, 300000, 360000, 360000], [-8, -2, -4, -1], [-4, -1, -2, -.5], [1, 1, 1, 1]]);
			const replacement = adaptHeatmapFrame(source), f = demoFixture(source);
			demo.setFrame(replacement);
			const noReads = new Proxy({}, { get() { throw new Error('Prepared metadata callbacks must not scan the chart'); } });
			for (const mode of ['linear', 'asinh']) {
				select.value = mode; select.dispatchEvent(new Event('change')); await Promise.resolve();
				const u = demo.plot;
				assert.equal(u.data[1], replacement.data[1], 'display changes retain externally replaced cells');
				assert.deepEqual([u.scales.x.min, u.scales.x.max], [240000, 360000]);
				assert.deepEqual([u.scales.y.min, u.scales.y.max], mode == 'linear' ? linearDemoBounds(u, -8, 0) : [-8, 0]);
				assert.equal(u.scales.y.asinh(noReads, 'y'), .5, 'nearest edge is not the signed minimum');
				const xs = u.scales.x.scan(noReads, 'x').slice(0, 2), ys = u.scales.y.scan(noReads, 'y').slice(0, 2);
				assert.deepEqual(xs, [240000, 360000]);
				assert.deepEqual(ys, mode == 'linear' ? [-8, 0] : [-8, -.5]);
				assert.deepEqual(u.scales.x.range(noReads, ...xs, 'x'), xs);
				if (mode != 'linear') assert.deepEqual(u.scales.y.range(noReads, ...ys, 'y'), [-8, 0]);
				if (mode == 'asinh') assert.equal(u.scales.y._asinh, .5);
				checkOracle(u, f);
			}
			const u = demo.plot;
			root.querySelector('#set-data').click(); await Promise.resolve();
			assert.notEqual(u.data[1], replacement.data[1], 'the data button submits a fresh cell tuple');
			replacement.data[1].forEach((column, i) => assert.equal(u.data[1][i], column));
			checkOracle(u, f);
			const [ms, lo, hi, counts] = source.data.values;
			const shifted = numericCells([ms.map(t => t + 60000), lo.map(v => v * 2), hi.map(v => v * 2), counts]);
			const next = adaptHeatmapFrame(shifted);
			demo.setFrame(next); await Promise.resolve();
			assert.deepEqual([u.scales.x.min, u.scales.x.max], [300000, 420000]);
			assert.deepEqual([u.scales.y.min, u.scales.y.max], [-16, 0]);
			assert.equal(u.scales.y._asinh, 1);
			// The declared grid still spans the same range when it has no occupied cells.
			demo.setFrame({...next, data: empty()}); await Promise.resolve();
			assert.deepEqual([u.scales.x.min, u.scales.x.max], [300000, 420000]);
			assert.deepEqual([u.scales.y.min, u.scales.y.max], [-16, 0]);
			assert.equal(u.scales.y.asinh(noReads, 'y'), 1);
			checkEmpty(u);
			demo.setFrame(next); await Promise.resolve();
			checkOracle(u, demoFixture(shifted));
		}
		finally { demo?.destroy(); root.remove(); }
	});

	for (const signed of [false, true]) {
		for (const mode of signed ? ['linear', 'asinh'] : ['log', 'linear', 'asinh']) {
			it(`preserves tiny ${signed ? 'signed' : 'positive'} regular rows on ${mode} display`, async () => {
				const unit = 2 ** -130;
				const lo = (signed ? [-32, -4, 1, 2, 16] : [1, 2, 4, 8, 16]).map(v => v * unit);
				const hi = lo.map(v => v < 0 ? v / 2 : v * 2);
				const frames = framesFor([lo.map(() => 60000), lo, hi, lo.map((_, i) => i + 1)]);
				const f = demoFixture(frames[0]), root = narrowDemoRoot(11);
				let demo;
				try {
					demo = createDemo(root, frames);
					selectYScale(root, mode);
					await Promise.resolve();
					const u = demo.plot;
					assert.equal(u.scales.y.asinh(u, 'y'), unit);
					if (mode == 'asinh') assert.equal(u.scales.y._asinh, unit);
					assert.deepEqual(u.data[1], [lo.map(() => 60000), lo, f.counts]);
					for (const resize of [false, true]) {
						if (resize) {
							u.setSize({width: u.width, height: 413});
							await Promise.resolve();
						}
						const boxes = checkOracle(u, f);
						// On a linear scale such small source intervals can project to zero height.
						if (mode != 'linear') assert.equal(boxes.length, lo.length);
						checkDemoColors(u, f, 'linear', 1, lo.length, 11);
					}
				}
				finally { demo?.destroy(); root.remove(); }
			});
		}
	}

	it('refreshes the cached asinh threshold on replacement, in-place, and empty frame updates', async () => {
		const root = createDemoRoot({width: 256, height: 240});
		const frames = framesFor([[60000, 60000, 120000, 120000], [1, 2, 1, 4], [2, 4, 2, 8], [1, 1, 1, 1]]);
		let demo;
		try {
			demo = createDemo(root, frames);
			selectYScale(root, 'asinh');
			await Promise.resolve();
			const u = demo.plot;
			const before = u.valToPos(1, 'y');
			const noReads = new Proxy(u, { get() { throw new Error('Threshold callback must use prepared metadata'); } });
			const checkThreshold = (threshold, max = 8) => {
				assert.equal(u.scales.y.asinh(noReads, 'y'), threshold);
				assert.equal(u.scales.y._asinh, threshold);
				assert.deepEqual(u.scales.y.scan(noReads, 'y').slice(0, 2), [max == null ? null : threshold, max]);
				assert.deepEqual([u.scales.y.min, u.scales.y.max], [max == null ? null : 0, max]);
			};
			checkThreshold(1);
			// The lowest row is in a later column; the display range includes zero.
			const next = adaptHeatmapFrame(numericCells([[60000, 60000, 120000, 120000], [2, 4, .25, 1], [4, 8, .5, 2], [1, 1, 1, 1]]));
			demo.setFrame(next); await Promise.resolve();
			checkThreshold(.25);
			assert.notEqual(u.valToPos(1, 'y'), before, 'the new threshold changes projection despite unchanged scale bounds');
			function scaleRows(factor) {
				next.grid.y.start *= factor;
				next.data[1][1].forEach((v, i, col) => { col[i] = v * factor; });
				demo.setFrame(next);
			}
			scaleRows(.5); await Promise.resolve();
			checkThreshold(.125, 4);
			for (const change of [() => u.redraw(), () => u.setSize({ width: 231, height: 261 })]) {
				change(); await Promise.resolve();
				checkThreshold(.125, 4);
			}
			scaleRows(2);
			assert.equal(u.scales.y.asinh(noReads, 'y'), .25, 'setFrame prepares the threshold before the next draw');
			assert.deepEqual(u.scales.y.scan(noReads, 'y').slice(0, 2), [.25, 8], 'the scanner already has the restored grid bounds');
			await Promise.resolve();
			checkThreshold(.25);
			demo.setFrame(emptyDemoFrame()); await Promise.resolve();
			checkThreshold(1, null);
			checkEmpty(u);
			demo.setFrame(next); await Promise.resolve();
			checkThreshold(.25);
		}
		finally { demo?.destroy(); root.remove(); }
	});

	for (const mode of ['log', 'linear', 'asinh']) {
		it(`uses prepared ${mode} bounds for auto-range and visible ticks without scanning source columns`, async () => {
			const root = narrowDemoRoot(11);
			root.querySelector('#height').value = '240';
			const frames = framesFor([[60000, 120000, 120000], [1, 2, 128], [2, 4, 256], [1, 1, 1]]);
			let demo;
			try {
				demo = createDemo(root, frames);
				selectYScale(root, mode);
				const u = demo.plot;
				let scanning = false;
				const scanned = new Set();
				let prepared = {x: [0, 120000], y: [mode == 'linear' ? 0 : 1, 256]};
				function guardColumns(data) {
					data[1].forEach((col, i, cols) => {
						cols[i] = new Proxy(col, { get(target, key) {
							if (scanning) throw new Error('Core scanner must not read heatmap columns');
							return target[key];
						} });
					});
				}
				guardColumns(u.data);
				for (const key of ['x', 'y']) {
					const scan = u.scales[key].scan;
					u.scales[key].scan = (...args) => {
						scanning = true;
						scanned.add(key);
						try {
							const result = scan(...args);
							assert.deepEqual(result.slice(0, 2), prepared[key]);
							return result;
						}
						finally { scanning = false; }
					};
				}
				const checkRange = () => {
					assert.deepEqual([u.scales.x.min, u.scales.x.max], [0, 120000]);
					assert.deepEqual([u.scales.y.min, u.scales.y.max], mode == 'linear' ? linearDemoBounds(u, 0, 256) : [mode == 'log' ? 1 : 0, 256]);
					if (mode == 'asinh') assert.equal(u.scales.y._asinh, 1);
					checkPaint(u, oracleRects(u, demoFixture(frames[0])));
					assert.deepEqual(scanned, new Set(['x', 'y']));
				};
				const {visible} = await checkYTickMasks(u);
				if (mode == 'log') assert.ok(visible.length < 9, 'crowded power-of-two bucket edges are omitted');
				checkRange();
				scanned.clear();
				u.setSize({ width: 317, height: 320 });
				u.setScale('x', { min: 20000, max: 100000 });
				u.setScale('y', { min: 1.25, max: 3 });
				await Promise.resolve();
				assert.deepEqual([u.scales.x.min, u.scales.x.max], [20000, 100000]);
				assert.deepEqual([u.scales.y.min, u.scales.y.max], [1.25, 3]);
				root.querySelector('#set-data').click(); await Promise.resolve();
				checkRange();
				scanned.clear();
				const source = numericCells([[300000, 300000, 420000, 420000], [4, 8, .25, 2], [8, 16, .5, 4], [1, 1, 1, 1]]);
				const next = adaptHeatmapFrame(source);
				guardColumns(next.data);
				prepared = {x: [240000, 420000], y: [mode == 'linear' ? 0 : .25, 16]};
				demo.setFrame(next); await Promise.resolve();
				assert.deepEqual([u.scales.x.min, u.scales.x.max], [240000, 420000]);
				assert.deepEqual([u.scales.y.min, u.scales.y.max], mode == 'linear' ? linearDemoBounds(u, 0, 16) : [mode == 'log' ? .25 : 0, 16]);
				assert.equal(u.scales.y.asinh(u, 'y'), .25);
				assert.deepEqual(scanned, new Set(['x', 'y']));
				checkPaint(u, oracleRects(u, demoFixture(source)));
				prepared = {x: [null, null], y: [null, null]};
				demo.setFrame(emptyDemoFrame()); await Promise.resolve();
				assert.deepEqual([u.scales.x.min, u.scales.x.max], [null, null]);
				assert.deepEqual([u.scales.y.min, u.scales.y.max], [null, null]);
				assert.equal(u.scales.y.asinh(u, 'y'), 1);
				checkEmpty(u);
			}
			finally { demo?.destroy(); root.remove(); }
		});
	}

	it('redraws a direct log palette for a huge count range without a lookup table or another commit', async () => {
		const counts = [1, 10, 1700, 1.1e6, 1.7e9, 1e12];
		const frames = framesFor([counts.map((_, i) => (i + 1) * 60000), counts.map(() => 1), counts.map(() => 2), counts]);
		const f = demoFixture(frames[0]), root = narrowDemoRoot();
		const color = root.querySelector('#color-scale'), slider = root.querySelector('#color-count');
		const Bytes = globalThis.Uint8Array;
		let demo;
		try {
			demo = createDemo(root, frames); await Promise.resolve();
			const u = demo.plot;
			let commits = 0;
			(u.hooks.setData ??= []).push(() => commits++);
			// Reject a byte LUT before allocation, even if its size guard regresses.
			globalThis.Uint8Array = class extends Bytes { constructor() { assert.fail('direct log must not allocate a byte LUT'); } };
			color.value = 'log'; color.dispatchEvent(new Event('change')); await Promise.resolve();
			for (const size of [24, 11, 32]) {
				assert.equal(approximateLogTransitions(1, 1e12, size - 1), null);
				if (size != 24) {
					slider.value = `${size}`; slider.dispatchEvent(new Event('input'));
					await Promise.resolve();
				}
				assert.equal(demo.plot, u);
				assert.equal(root.querySelector('#color-ramp').style.background.match(/rgb\(/g)?.length, size);
				checkDemoColors(u, f, 'log', 1, 1e12, size);
			}
			assert.equal(commits, 0);
		}
		finally { globalThis.Uint8Array = Bytes; demo?.destroy(); root.remove(); }
	});


	it('refreshes count extrema on setFrame and reuses them on color-only redraws without scanning or preparing geometry', async () => {
		const root = narrowDemoRoot(11), color = root.querySelector('#color-scale');
		root.querySelector('#height').value = '240';
		const initial = [1, 2, 4, 8, 32, 64];
		const frames = framesFor([initial.map((_, i) => (i + 1) * 60000), initial.map(() => 1), initial.map(() => 2), initial]);
		let demo;
		try {
			demo = createDemo(root, frames); await Promise.resolve();
			const u = demo.plot;
			let drawing = false, commits = 0, redraws = 0;
			let reads = [], f = demoFixture(frames[0]);
			const redraw = u.redraw;
			u.redraw = (...args) => { redraws++; return redraw(...args); };
			(u.hooks.setData ??= []).push(() => commits++);

			function watchData(data) {
				// Accessors also observe the original arrays retained by createDemo closures.
				data[1].forEach((facet, fi) => facet.forEach((value, i) => {
					Object.defineProperty(facet, i, { configurable: true, enumerable: true,
						get() {
							if (drawing) {
								assert.equal(fi, 2, 'redraw must use prepared geometry, not read source coordinates');
								reads.push(i);
							}
							return value;
						},
						set(next) { value = next; },
					});
				}));
			}

			async function checkRedraw(mode, select, min, max) {
				const data = u.data, beforeCommits = commits, beforeRedraws = redraws;
				const visible = oracleRects(u, f).map(box => box.id);
				reads = []; drawing = true;
				try {
					if (select) {
						color.value = mode;
						color.dispatchEvent(new Event('change'));
					}
					else u.redraw();
					await Promise.resolve();
					assert.equal(redraws, beforeRedraws + 1);
					checkReadBudget(reads, visible);
				}
				finally { drawing = false; }
				assert.equal(demo.plot, u); assert.equal(u.data, data);
				assert.equal(commits, beforeCommits);
				assert.equal(root.querySelector('#color-scale-label').textContent, colorLabels[mode]);
				assert.equal(root.querySelector('#color-min').textContent, `${min}`);
				assert.equal(root.querySelector('#color-max').textContent, `${max}`);
				checkDemoColors(u, f, mode, min, max, 11);
			}

			watchData(u.data);
			for (const [phase, [min, max]] of [[1, 64], [2, 32], [4, 64]].entries()) {
				if (phase == 1) {
					const counts = [min, 3, 5, 8, 20, max];
					const source = numericCells([counts.map((_, i) => (i + 1) * 60000), counts.map(() => 1), counts.map(() => 2), counts]);
					const next = adaptHeatmapFrame(source);
					f = demoFixture(source);
					watchData(next.data);
					demo.setFrame(next);
					assert.equal(u.data[1], next.data[1]);
				}
				else if (phase == 2) {
					f.counts = f.counts.slice().reverse().map(v => v * 2);
					const counts = u.data[1][2];
					counts.reverse();
					for (let i = 0; i < counts.length; i++) counts[i] *= 2;
					root.querySelector('#set-data').click();
				}
				// Keep both extrema offscreen so a full-domain scan cannot masquerade as drawing.
				u.setScale('x', { min: 90000, max: u.data[1][0].at(-2) });
				await Promise.resolve();
				assert.equal(commits, phase);
				// Both frame updates must refresh the log domain without another color selection.
				await checkRedraw('log', phase == 0, min, max);
				if (phase == 2) await checkRedraw('cbrt', true, min, max);
			}
		}
		finally { demo?.destroy(); root.remove(); }
	});

	it('prepares cell ranges without passing whole columns to Math.min or Math.max', () => {
		const xs = Array.from({length: 64}, (_, i) => (1 + Math.floor(i / 8)) * 60000);
		const lo = xs.map((_, i) => 2 ** (i % 8));
		const source = cellsFrame([xs, lo, lo.map(v => 2 * v), xs.map((_, i) => i + 1)]);
		let domain;
		const { u, plugin } = isolated({onColorScale: ({min, max}) => { domain = [min, max]; }});
		const {min, max} = Math;
		// Allow bounded spacing probes, but catch a column-sized argument list without exhausting the stack.
		const bounded = fn => (...args) => {
			if (args.length >= xs.length) assert.fail(`Math.${fn.name} received ${args.length} cell values`);
			return fn(...args);
		};
		try {
			Math.min = bounded(min);
			Math.max = bounded(max);
			applyHeatmapFrame(u, plugin, adaptHeatmapFrame(source));
		}
		finally { Math.min = min; Math.max = max; }
		assert.deepEqual(domain, [1, 64]);
		assert.deepEqual(plugin.cellAt(63), {x0: 420000, x1: 480000, y0: 128, y1: 256, count: 64});
	});

	it('renders a deterministic sparse fixture with its full source count, ranges, and per-color coverage', async () => {
		const root = narrowDemoRoot();
		let demo;
		try {
			const frames = sparseFrames(), f = demoFixture(frames[0]);
			demo = createDemo(root, frames);
			await Promise.resolve();
			const u = demo.plot;
			assert.equal(u.mode, 2);
			assert.deepEqual(u.data[1].map(facet => facet.length), [29, 29, 29]);
			const [ms, lo, , counts] = frames[0].data.values;
			assert.deepEqual(u.data[1], [ms, lo, counts]);
			const boxes = checkOracle(u, f);
			assert.equal(boxes.length, 29);
			assert.equal(new Set(u.data[1][0]).size, 4);
			assert.deepEqual(u.scales.y.scan(u, 'y').slice(0, 2), [2 ** -16, f.yEdges.at(-1)]);
			const sampled = boxes.map(({rect: [x, y, w, h]}) => pixel(u, x + w / 2, y + h / 2).join(','));
			assert.equal(new Set(sampled).size, 24, 'all linear palette entries are visible');
			const colorChanges = demoPalette(u).map(color => color.replaceAll(' ', ''));
			assert.equal(colorChanges.length, 24);
			assert.equal(new Set(colorChanges).size, 24);
			assert.equal(colorChanges[0], 'rgb(94,79,162)');
			assert.equal(colorChanges[23], 'rgb(158,1,66)');
			const min = counts.reduce((a, b) => Math.min(a, b), Infinity);
			const max = counts.reduce((a, b) => Math.max(a, b), -Infinity);
			const color = root.querySelector('#color-scale');
			const format = v => Number(v.toPrecision(5)).toString();
			for (const mode of colorModes) {
				if (mode != 'linear') {
					color.value = mode; color.dispatchEvent(new Event('change')); await Promise.resolve();
				}
				assert.equal(demo.plot, u);
				assert.equal(u.data[1][2], counts);
				checkDemoColors(u, f, mode, min, max);
				assert.deepEqual(demoPalette(u).map(color => color.replaceAll(' ', '')), colorChanges,
					'all modes retain the same ordered Spectral palette');
				assert.equal(root.querySelector('#color-scale-label').textContent, colorLabels[mode]);
				assert.equal(root.querySelector('#color-min').textContent, format(min));
				assert.equal(root.querySelector('#color-max').textContent, format(max));
			}
			assert.deepEqual([u.scales.x.min, u.scales.x.max], [0, 240000]);
			assert.deepEqual(u.axes[0].values(u, [0, 60000], 0, 0, 60000), ['12:00am\n1/1/70', '12:01am']);
			assert.deepEqual([u.scales.y.min, u.scales.y.max], [2 ** -16, 2 ** -11]);
			assert.equal(u.scales.y.distr, 3);
			assert.equal(u.scales.y.log, 2);
			assert.match(root.querySelector('#status').textContent, /^29 cells · 4 one-minute intervals .*peak-per-pixel hover/);
		}
		finally { demo?.destroy(); root.remove(); }
	});
});
