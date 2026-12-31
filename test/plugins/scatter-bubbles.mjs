import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import uPlot from '../helpers/with-path-cache.mjs';
import Flatbush from '../../demos/lib/flatbush.js';
import { scatterPlugin } from '../../demos/lib/scatterPlugin.js';
import { readText } from '../../demos/demoResources.js';

const tick = () => Promise.resolve();
const ops = log => log.flatMap(([name, ...entries]) => entries.map(args => ({name, args})));
const close = (actual, expected, tolerance = 1e-8) => assert.ok(Math.abs(actual - expected) < tolerance, `${actual} != ${expected}`);
const columns = rows => [0, 1, 2, 3].map(i => rows.map(row => row[i]));
const dataFor = (...regions) => [null, ...Array.from({length: 4}, (_, i) => columns(regions[i] ?? []))];
const fixture = () => dataFor(
	[[20, -80, 100, 'A']],
	[[40, 60, 25, 'B']],
	[[60, 40, 100, 'C']],
	[[80, 20, 100, 'E']],
);

// Compile once, but evaluate with a new tracked index and demo scope on each mount.
const pluginSource = readFileSync(new URL('../../demos/lib/scatterPlugin.js', import.meta.url), 'utf8')
	.replace(/^import[^\n]+;\s*$/gm, '').replace('export function scatterPlugin', 'function scatterPlugin');
const createTrackedPlugin = new Function('uPlot', 'Flatbush', pluginSource + '\nreturn scatterPlugin;');
const html = readFileSync(new URL('../../demos/scatter.html', import.meta.url), 'utf8');
const script = html.match(/<script\b[^>]*type="module"[^>]*>([^]*?)<\/script>/)?.[1];
assert.ok(script, 'scatter demo has an inline module');
const source = script.replace(/^\s*import\s+[^\n]+;\s*$/gm, '').replace(/let points\s*=\s*10000\s*;/, 'let points = 4;');
const AsyncFunction = Object.getPrototypeOf(async function() {}).constructor;
const runDemo = new AsyncFunction('uPlot', 'scatterPlugin', 'readText', 'ResizeObserver', source + '\nreturn {u: u2, shapeToggle, host};');

async function createDemo(data = fixture(), {pxRatio = 1, nodeSize, scatterData, levels = false, weightHeight = false, configure = () => {}} = {}) {
	const indexes = [], titles = [];
	let scatter = null;
	let levelPlot = null;
	let weightHeightPlot = null;

	class TrackedFlatbush extends Flatbush {
		constructor(numItems, ...args) {
			assert.ok(Number.isInteger(numItems) && numItems > 0, 'do not allocate an empty index');
			super(numItems, nodeSize ?? args[0], args[1]);
			this.reset();
		}
		reset() {
			super.reset();
			this.slots = [];
			this.draw = {bounds: [], finishes: 0, searches: []};
			indexes.push(this.draw);
		}
		add(...bounds) {
			assert.equal(this.draw.finishes, 0);
			assert.equal(bounds.length, 4);
			assert.ok(bounds.every(Number.isFinite));
			const id = super.add(...bounds);
			this.slots[id] = bounds;
			// Compare painted geometry across draws, not the index padding or object identity.
			if (bounds[2] > bounds[0] && bounds[3] > bounds[1]) this.draw.bounds.push(bounds);
			return id;
		}
		finish() {
			assert.equal(this.slots.length, this.numItems);
			assert.equal(++this.draw.finishes, 1, 'finish at most once per draw');
			return super.finish();
		}
		search(minX, minY, maxX, maxY, filter) {
			assert.equal(this.draw.finishes, 1, 'finish before searching');
			assert.equal(typeof filter, 'function');
			const search = {box: [minX, minY, maxX, maxY], visits: []};
			this.draw.searches.push(search);
			const result = super.search(minX, minY, maxX, maxY, (...args) => {
				assert.equal(args.length, 5, 'Flatbush passes id and four bounds');
				assert.deepEqual(args.slice(1), this.slots[args[0]]);
				search.visits.push(args);
				const accepted = filter(...args);
				assert.equal(accepted, false, 'select hover without accumulating results');
				return accepted;
			});
			assert.deepEqual(result, []);
			return result;
		}
	}

	function DemoPlot(opts, demoData, target) {
		titles.push(opts.title);
		if (opts.title == 'Scatter Plot') {
			if (scatterData == null)
				return {};
			Object.assign(opts, {width: 400, height: 300, pxRatio, axes: []});
			opts.scales.x.range = opts.scales.y.range = [0, 100];
			return scatter = new uPlot(opts, scatterData, target);
		}
		if (opts.title == 'Scatter Plot by Level') {
			if (!levels)
				return {};
			Object.assign(opts, {width: 400, height: 300, pxRatio, axes: []});
			opts.scales.x.range = opts.scales.y.range = [0, 500];
			return levelPlot = new uPlot(opts, demoData, target);
		}
		if (opts.title == 'Weight vs. Height') {
			if (!weightHeight)
				return {};
			opts.pxRatio = pxRatio;
			return weightHeightPlot = new uPlot(opts, demoData, target);
		}
		assert.equal(opts.title, 'Bubble Plot');
		Object.assign(opts, {width: 400, height: 300, pxRatio, pxAlign: 0, padding: [12, 18, 24, 30]});
		opts.axes.forEach(axis => { axis.show = false; });
		for (const [key, range] of Object.entries({x: [0, 100], y: [0, 100], y2: [-100, 0]}))
			opts.scales[key].range = range;
		configure(opts);

		return new uPlot(opts, data, target);
	}
	Object.assign(DemoPlot, uPlot);
	const plugin = createTrackedPlugin(uPlot, TrackedFlatbush);
	const sizeCalls = [];
	function trackedPlugin(opts) {
		const size = opts.disp?.size;
		if (size != null) {
			const {values} = size;
			size.values = function(...args) {
				const si = args[1];
				sizeCalls[si] = (sizeCalls[si] ?? 0) + 1;
				return values.apply(this, args);
			};
		}
		return plugin(opts);
	}
	let resize;
	const {u, shapeToggle, host} = await runDemo(DemoPlot, trackedPlugin, weightHeight ? readText : () => '', class {
		constructor(callback) {
			resize = (width, height) => callback([{contentRect: new DOMRect(0, 0, width, height)}]);
		}
		observe(el) { assert.ok(el.matches('#weight-height .u-wrap')); }
		disconnect() {}
	});
	assert.deepEqual(titles, ['Scatter Plot', 'Bubble Plot', 'Scatter Plot by Level', 'Weight vs. Height']);
	return {
		u, scatter, get levelPlot() { return levelPlot; }, weightHeightPlot, shapeToggle, indexes, sizeCalls, resize,
		latest(count) {
			const index = indexes.at(-1);
			assert.ok(index, 'draw creates an index');

			assert.equal(index.bounds.length, count);
			return index;
		},
		destroy() { try { u.destroy(); } finally { scatter?.destroy(); levelPlot?.destroy(); weightHeightPlot?.destroy(); host.remove(); shapeToggle.parentElement.remove(); } },
	};
}

function center(u, seriesIdx, dataIdx = 0) {
	return {
		left: u.valToPos(u.data[seriesIdx][0][dataIdx], 'x'),
		top: u.valToPos(u.data[seriesIdx][1][dataIdx], u.series[seriesIdx].facets[1].scale),
	};
}

const marker = (u, si) => u.over.querySelectorAll('.u-cursor-pt')[u.cursor.points.one ? 0 : si - 1];

function cssBox(u, [x0, y0, x1, y1]) {
	const canvas = u.root.querySelector('canvas');
	const sx = parseFloat(canvas.parentNode.style.width) / canvas.width;
	const sy = parseFloat(canvas.parentNode.style.height) / canvas.height;
	return {
		left: x0 * sx - parseFloat(u.over.style.left), top: y0 * sy - parseFloat(u.over.style.top),
		width: (x1 - x0) * sx, height: (y1 - y0) * sy,
	};
}

function expectBox(u, si, expected) {
	const pt = marker(u, si);
	assert.equal(pt.classList.contains('u-off'), expected == null);
	if (expected == null) return;
	const {left, top, width, height} = expected;
	const [, x, y] = pt.style.transform.match(/^translate\(([^,]+)px,\s*([^,]+)px\)$/);
	close(+x, left);
	close(+y, top);
	// CSS serializes fractional dimensions to six decimal places in the test DOM.
	close(parseFloat(pt.style.width), width, 1e-6);
	close(parseFloat(pt.style.height), height, 1e-6);
	assert.equal(pt.style.marginLeft, '0px');
	assert.equal(pt.style.marginTop, '0px');
}

function selected(u, seriesIdx = null, dataIdx = 0) {
	assert.deepEqual(u.cursor.idxs.slice(1), [1, 2, 3, 4].map(si => si == seriesIdx ? dataIdx : null));
	assert.equal(u.tooltip.idxs, u.cursor.idxs);
	assert.deepEqual(u.tooltip.order, seriesIdx == null ? [] : [seriesIdx]);
	if (seriesIdx != null)
		assert.equal(u.tooltip.values[seriesIdx].Country, u.data[seriesIdx][3][dataIdx]);
}

describe('scatter plugin', () => {
	it('preserves caller scales, facets, legend, hooks, and per-series point options', () => {
		const scales = {x: {time: false}, y: {range: [0, 100]}};
		const hooks = {draw: [() => {}]};
		const legend = {live: false};
		const cursor = {show: false};
		const facets = [{scale: 'x'}, {scale: 'y'}];
		const value = () => 'custom', dataIdx = () => 1;
		const opts = {
			scales, hooks, legend, cursor,
			series: [null, {facets, fill: 'red', value, dataIdx, pxAlign: 1, points: {size: 12, fill: 'blue'}}],
		};
		const plugin = scatterPlugin({points: {size: 5, width: 0}, tooltip: true});
		plugin.opts({mode: 2}, opts);
		assert.equal(opts.tooltips, undefined, 'a tooltip requires hover');
		assert.equal(opts.scales, scales);
		assert.equal(opts.hooks, hooks);
		assert.equal(opts.legend, legend);
		assert.equal(opts.cursor, cursor);
		assert.deepEqual(plugin.hooks, {}, 'hover is opt-in');
		const series = opts.series[1];
		assert.equal(series.facets, facets);
		assert.equal(series.value, value);
		assert.equal(series.dataIdx, dataIdx);
		assert.equal(series.pxAlign, 1);
		assert.equal(series.paths(), null);
		assert.equal(series.points.show, true);
		assert.equal(series.points.size, 12);
		assert.equal(series.points.width, 0);
		assert.equal(series.points.fill, 'blue');
		assert.equal(typeof series.points.paths, 'function');
	});

	for (const [name, filter, expected] of [
		['default', undefined, [1, 2, 3]],
		['empty options', {}, [1, 2, 3]],
		['include', {include: new Set([0, 2])}, [2]],
		['exclude', {exclude: new Set([1, 3])}, [2]],
		['empty include', {include: new Set()}, []],
		['empty exclude', {exclude: new Set()}, [1, 2, 3]],
		['include takes precedence', {include: new Set([2]), exclude: new Set([2])}, [2]],
	]) {
		it(`configures only the selected series (${name})`, () => {
			const paths = () => ({}), points = {show: false};
			const opts = {series: [null, ...Array.from({length: 3}, () => ({paths, points}))]};
			scatterPlugin({...filter, hover: true, tooltip: true}).opts({}, opts);
			if (expected.length)
				assert.deepEqual([0, 1, 2, 3].filter(si => opts.tooltips[0].series(opts, si)), expected);
			else
				assert.equal(opts.tooltips, undefined);
			for (let si = 1; si < opts.series.length; si++) {
				if (expected.includes(si)) assert.equal(opts.series[si].paths(), null);
				else {
					assert.deepEqual(opts.series[si], {paths, points});
					assert.equal(opts.series[si].points, points);
				}
			}
		});
	}

	it('selects scatter hits across gaps and preserves cursor callbacks for other series', async () => {
		const globalIdx = () => 0, otherIdx = () => null, size = (u, si) => si + 1;
		const u = new uPlot({
			mode: 2, width: 400, height: 300, pxRatio: 1, axes: [],
			scales: {x: {time: false, range: [0, 100]}, y: {range: [0, 100]}},
			series: [null, {dataIdx: otherIdx}, {fill: 'red'}, {}, {fill: 'blue'}],
			cursor: {dataIdx: globalIdx, points: {size}},
			tooltips: [{show: true}],
			plugins: [scatterPlugin({hover: true, tooltip: {gap: 5}, include: new Set([4, 2]), points: {size: 10, width: 0}})],
		}, [null, ...[20, 40, 60, 80].map(x => [[x], [50]])], document.body);
		try {
			await tick();
			assert.equal(u.cursor.dataIdx, globalIdx);
			assert.equal(u.series[1].dataIdx, otherIdx);
			assert.equal(u.cursor.points.size, size);
			assert.equal(u.tooltip.gap, 5);
			for (const si of [2, 4, 1]) {
				u.setCursor(center(u, si));
				assert.deepEqual(u.cursor.idxs.slice(1), [null, si === 2 ? 0 : null, 0, si === 4 ? 0 : null]);
				assert.equal(marker(u, 3).style.width, '4px');
				assert.equal(marker(u, 3).style.marginLeft, '-2px');
				for (const i of [2, 4]) {
					const {left, top} = center(u, i);
					expectBox(u, i, i == si ? {left: left - 5, top: top - 5, width: 10, height: 10} : null);
				}
			}

			assert.deepEqual(u.tooltip.order, [2, 4]);
			assert.deepEqual(u.tooltips[1].order, [1, 3]);
			u.delSeries(1);
			u.setData([null, ...u.data.slice(2)]);
			await tick();
			u.setCursor(center(u, 3));
			assert.deepEqual(u.cursor.idxs.slice(1), [null, 0, 0]);
			assert.deepEqual(u.tooltip.order, [1, 3]);

			u.addSeries({}, 2);
			u.setData([null, u.data[1], [[50], [50]], ...u.data.slice(2)]);
			await tick();
			u.setCursor(center(u, 4));
			assert.deepEqual(u.tooltip.order, [1, 4]);
		}
		finally { u.destroy(); }
	});

	it('installs hover on the series without adding chart-wide cursor options', () => {
		const opts = {series: [null, {fill: 'red'}]};
		scatterPlugin({hover: true}).opts({mode: 2}, opts);
		assert.equal(opts.cursor, undefined);
		assert.equal(opts.tooltips, undefined);
		assert.equal(typeof opts.series[1].dataIdx, 'function');
		assert.equal(typeof opts.series[1].points.bbox, 'function');
	});

	for (const useChartBBox of [false, true]) {
		it(`preserves caller bbox callbacks on scatter hits (chart bbox: ${useChartBBox})`, async t => {
			const a = {left: 2.25, top: 7, width: 8, height: 12};
			const b = {left: 9, top: 3.75, width: 17, height: 5};
			const chartBBox = () => a, seriesBBox = () => b;
			const u = new uPlot({
				mode: 2, width: 400, height: 300, pxRatio: 1, axes: [],
				scales: {x: {time: false, range: [0, 100]}, y: {range: [0, 100]}},
				series: [null, {fill: 'red'}, {fill: 'blue', points: {bbox: seriesBBox}}],
				cursor: {points: {one: true, bbox: useChartBBox ? chartBBox : undefined}},
				plugins: [scatterPlugin({hover: true, points: {size: 10, width: 0}})],
			}, [null, [[25], [50]], [[75], [50]]], document.body);
			t.after(() => u.destroy());
			await tick();
			assert.equal(u.series[2].points.bbox, seriesBBox);
			for (const si of [1, 2]) {
				const {left, top} = center(u, si);
				u.setCursor({left, top});
				assert.equal(u.cursor.idxs[si], 0);
				expectBox(u, si, si == 2 ? b : useChartBBox ? a : {left: left - 5, top: top - 5, width: 10, height: 10});
			}
		});
	}

	for (const batch of [undefined, false, true]) {
		it(`uses ordered uniform scatter painting unless batching is enabled (${batch})`, async () => {
			const u = new uPlot({
				mode: 2, width: 400, height: 300, pxRatio: 1, axes: [],
				scales: {x: {time: false, range: [0, 100]}, y: {range: [0, 100]}},
				series: [null, {fill: 'rgba(255,0,0,0.3)'}],
				plugins: [scatterPlugin({batch, points: {size: 10, width: 0}})],
			}, [null, [[50, 50, 50], [50, 50, 50]]], document.body);
			try {
				await tick();
				const start = u.ctx.log.length;
				u.redraw(true);
				await tick();
				const fills = ops(u.ctx.log.slice(start)).filter(e => e.name == 'fill');
				assert.equal(fills.length, batch === true ? 1 : 3);
				assert.ok(fills.every(e => batch === true ? e.args[0]?.log : e.args.length == 0));
			}
			finally { u.destroy(); }
		});
	}

	for (const batch of [false, true]) {
		it(`selects square corners but rejects circle corners (batch ${batch})`, async () => {
			const u = new uPlot({
				mode: 2, width: 400, height: 300, pxRatio: 2, axes: [],
				scales: {x: {time: false, range: [0, 100]}, y: {range: [0, 100]}},
				series: [null, {fill: 'red', points: {shape: 1}}, {fill: 'blue', points: {shape: 2}}],
				cursor: {focus: {alpha: 1, prox: -1}},
				plugins: [scatterPlugin({batch, hover: true, points: {size: 10, width: 0}})],
			}, [null, [[25], [50]], [[75], [50]]], document.body);
			try {
				await tick();
				for (const si of [1, 2]) {
					const pos = center(u, si);
					u.setCursor({left: pos.left + 4, top: pos.top + 4});
					await tick();
					assert.deepEqual(u.cursor.idxs.slice(1), si == 1 ? [null, null] : [null, 0]);
					u.setCursor(pos);
					await tick();
					assert.equal(u.cursor.idxs[si], 0, 'both shapes include their centers');
				}
			}
			finally { u.destroy(); }
		});
	}

	it('ranks filtered hits by size, distance and paint order, then returns the source index', async t => {
		const plugin = scatterPlugin({hover: true, points: {width: 0}, disp: {
			size: {values: () => [12, 12, 24, 12, 12, 12]},
		}});
		const u = new uPlot({
			mode: 2, width: 100, height: 100, pxRatio: 1, axes: [{show: false}, {show: false}], padding: [0, 0, 0, 0],
			scales: {x: {time: false, range: [0, 100]}, y: {range: [0, 100]}},
			series: [null, {fill: 'red', points: {filter: () => [4, 3, 0, 2, 1]}}], plugins: [plugin],
		}, [null, [[52, 100, 50, null, 48, 80], [50, 100, 50, 50, 50, 50]]], document.body);
		t.after(() => u.destroy());
		await tick();
		for (const [left, top, expected] of [
			[48, 50, 4], [50, 50, 0], [60, 50, 2],
			[80, 50, null], // Filtered out.
			[0, 0, null],   // Zero-width index padding.
			[100, 0, 1], [101, 0, null], [100, -1, null],
		]) {
			u.setCursor({left, top});
			assert.equal(u.cursor.idxs[1], expected, `hit at ${left},${top}`);
		}
	});

	it('composes with caller hooks and keeps hover state independent between plugin instances', async () => {
		const plots = [];
		const calls = [];
		try {
			for (const value of [25, 75]) {
				plots.push(new uPlot({
					mode: 2, width: 400, height: 300, pxRatio: 1, axes: [],
					scales: {x: {time: false, range: [0, 100]}, y: {range: [0, 100]}},
					series: [null, {stroke: 'red', fill: 'red'}],
					cursor: {x: false, points: {fill: 'blue'}, focus: {alpha: 1, prox: -1}},
					hooks: {
						init: [() => calls.push(['init', value])],
						destroy: [() => calls.push(['destroy', value])],
					},
					plugins: [scatterPlugin({hover: true, points: {size: 10, width: 0}})],
				}, [null, [[value], [value]]], document.body));
			}
			await tick();
			assert.deepEqual(calls, [['init', 25], ['init', 75]]);
			for (const u of plots) {
				u.setCursor(center(u, 1));
				await tick();
				assert.equal(u.cursor.idxs[1], 0);
				assert.equal(marker(u, 1).style.width, '10px');
				assert.equal(u.cursor.x, false);
				assert.equal(u.cursor.points.fill(u, 1), 'blue');
				assert.equal(u.focus.alpha, 1);
				assert.equal(u.focus.prox, -1);
				assert.equal(u.focus.idx, null);
			}
			plots[0].setCursor({left: -10, top: -10});
			assert.equal(plots[0].cursor.idxs[1], null);
			assert.equal(plots[1].cursor.idxs[1], 0);
			plots[0].destroy();
			plots[1].redraw(true);
			await tick();
			assert.equal(plots[1].cursor.idxs[1], 0, 'destroying one chart does not clear the other index');
		}
		finally { plots.forEach(u => u.destroy()); }
		assert.deepEqual(calls, [['init', 25], ['init', 75], ['destroy', 25], ['destroy', 75]]);
	});

});

describe('scatter demo bubbles', () => {
	let demo;
	afterEach(() => { demo?.destroy(); demo = null; });
	async function plot(...args) {
		demo = await createDemo(...args);
		await tick();
		return demo.u;
	}

	it('counts a series with both callbacks wrapped, even after its index changes', async () => {
		const u = await plot();
		const s = u.series[3], dataIdx = s.dataIdx, paths = s.points.paths;
		s.dataIdx = (...args) => dataIdx(...args);
		s.points.paths = (...args) => paths(...args);
		u.redraw();
		await tick();
		demo.latest(4);
		u.setCursor(center(u, 3));
		selected(u, 3);

		u.delSeries(2);
		u.setData([null, u.data[1], ...u.data.slice(3)]);
		await tick();
		const index = demo.latest(3);
		u.setCursor(center(u, 2));
		assert.deepEqual(u.cursor.idxs.slice(1), [null, 0, null]);
		expectBox(u, 2, cssBox(u, index.bounds[1]));
	});

	it('does not query the old index on a retained chart after destroy', async () => {
		const u = await plot(undefined, {configure: opts => { opts.series[1].points = {filter: () => [0]}; }});
		u.setCursor(center(u, 1));
		selected(u, 1);
		const index = demo.latest(4), searches = index.searches.length;
		u.destroy();
		u.cursor.left++;
		assert.equal(u.series[1].dataIdx(u, 1), null);
		assert.equal(index.searches.length, searches);
		assert.equal(u.series[1].points.bbox(u, 1).width, 0);
	});

	it('updates bubble hover across series without dimming, painting or index rebuilds', async t => {
		t.mock.getter(document.documentElement, 'clientWidth', () => 1024);
		t.mock.getter(document.documentElement, 'clientHeight', () => 768);
		const u = await plot();
		// Happy DOM does not lay out the overlay or viewport.
		t.mock.method(u.over, 'getBoundingClientRect', () => new DOMRect(0, 0, u.bbox.width, u.bbox.height));
		u.syncRect();
		const legend = u.root.querySelector('.u-legend');
		const tooltip = u.over.querySelector('.u-tooltip');
		const stats = structuredClone(u.legend.values);
		const legendHTML = legend.innerHTML;
		assert.equal(u.legend.live, false);
		assert.equal(legend.classList.contains('u-transpose'), false);
		assert.equal(tooltip.classList.contains('u-transpose'), true);
		assert.equal(tooltip.style.display, 'none');
		assert.equal(u.cursor.lock, true);
		assert.equal(u.focus.prox, -1);
		const index = demo.latest(4);
		const indexCount = demo.indexes.length;
		const start = u.ctx.log.length;
		let builds = 0;
		for (const series of u.series.slice(1)) {
			const paths = series.points.paths;
			series.points.paths = (...args) => { builds++; return paths(...args); };
		}
		for (const si of [1, 2, 3, 4]) {
			u.setCursor(center(u, si));
			await tick();
			selected(u, si);
			assert.equal(tooltip.style.display, '');
			assert.equal(tooltip.querySelector('tbody .u-label').textContent, u.series[si].label);
			assert.equal(tooltip.querySelector('.u-value').textContent, u.data[si][3][0]);
			assert.deepEqual(u.legend.values, stats);
			assert.equal(legend.innerHTML, legendHTML);
			expectBox(u, si, cssBox(u, index.bounds[si - 1]));
			assert.equal(u.focus.idx, null);
			assert.ok(u.series.slice(1).every(s => s.alpha == 1));
		}
		u.setCursor({left: -10, top: -10});
		await tick();
		selected(u);
		assert.equal(tooltip.style.display, 'none');
		assert.deepEqual(u.legend.values, stats);
		assert.equal(legend.innerHTML, legendHTML);
		assert.equal(builds, 0);
		assert.equal(u.ctx.log.length, start);
		assert.equal(demo.indexes.length, indexCount);
		assert.equal(demo.latest(4), index);
		assert.equal(index.finishes, 1);
		assert.ok(index.searches.length >= 4);
	});

	it('loads the CSV into separate male and female height/weight columns', async () => {
		await plot(undefined, {weightHeight: true});
		const u = demo.weightHeightPlot;
		assert.deepEqual(u.series.slice(1).map(s => s.label), ['Male', 'Female']);
		for (const [heights, weights] of u.data.slice(1)) {
			assert.equal(heights.length, 5000);
			assert.equal(weights.length, 5000);
			assert.ok(heights.every(Number.isFinite) && weights.every(Number.isFinite));
		}
		assert.deepEqual(u.data[1].map(col => col[0]), [73.847017017515, 241.893563180437]);
		assert.deepEqual(u.data[2].map(col => col[0]), [58.9107320370127, 102.088326367840]);
	});

	it('shows only the hovered weight-height record in the native tooltip, including after resize', async t => {
		t.mock.getter(document.documentElement, 'clientWidth', () => 1024);
		t.mock.getter(document.documentElement, 'clientHeight', () => 768);
		await plot(undefined, {weightHeight: true});
		const u = demo.weightHeightPlot;
		assert.equal(u.status, 0, 'wait for the grid before drawing');
		demo.resize(640, 400);
		await tick();
		assert.deepEqual([u.width, u.height], [640, 400]);
		t.mock.method(u.over, 'getBoundingClientRect', () => new DOMRect(0, 0, u.bbox.width, u.bbox.height));
		u.syncRect();
		const tooltip = u.over.querySelector('.u-tooltip');

		for (const [si, label, height, weight] of [[1, 'Male', '73.8', '241.9'], [2, 'Female', '58.9', '102.1']]) {
			u.setCursor(center(u, si));
			await tick();
			assert.deepEqual(u.tooltip.order, [si]);
			assert.equal(tooltip.style.display, '');
			assert.equal(tooltip.querySelector('tbody .u-label').textContent, label);
			assert.deepEqual([...tooltip.querySelectorAll('.u-value')].map(el => el.textContent), [height, weight]);
			if (si == 1) {
				demo.resize(800, 480);
				await tick();
				assert.deepEqual([u.width, u.height], [800, 480]);
			}
		}
		u.setCursor({left: 1, top: 1});
		await tick();
		assert.deepEqual(u.tooltip.order, []);
		assert.equal(tooltip.style.display, 'none');
	});

	it('colors 300 points from the third level facet in a single series', async () => {
		await plot(undefined, {levels: true});
		const u = demo.levelPlot;
		const level = u.data[1][2];
		assert.equal(u.series.length, 2);
		assert.deepEqual(u.data[1].map(values => values.length), [300, 300, 300]);
		assert.deepEqual([0, 1, 2].map(value => level.filter(v => v == value).length), [265, 25, 10]);
		assert.equal(u.series[1]._paths, null, 'no connecting line');

		const start = u.ctx.log.length;
		u.redraw(true);
		await tick();
		const events = ops(u.ctx.log.slice(start));
		const fills = events.filter(e => e.name == 'fill');
		assert.equal(fills.length, 3, 'one fill per level color');
		assert.deepEqual(events.filter(e => e.name == 'fillStyle').map(e => e.args), ['green', 'orange', 'red']);
		const arcs = fills.map(e => ops(e.args[0].log).filter(e => e.name == 'arc'));
		assert.deepEqual(arcs.map(group => group.length), [265, 25, 10]);
		assert.ok(arcs.flat().every(e => e.args[2] === 5));
		for (const i of [0, 265, 290]) {
			assert.deepEqual(u.series[1].values(u, 1, i), {
				x: u.data[1][0][i], y: u.data[1][1][i], level: level[i],
			});
		}
	});

	for (const shape of [1, 2]) {
		it(`updates level hover without series focus, painting or index rebuilds (shape ${shape})`, async () => {
			await plot(undefined, {levels: true});
			if (shape == 2) {
				demo.shapeToggle.click();
				await tick();
			}
			const u = demo.levelPlot;
			assert.equal(u.series[1].points.shape, shape);
			assert.equal(u.focus.prox, -1, 'hover preserves the default disabled series focus');
			u.setData([null, [[125, 375], [250, 250], [0, 2]]]);
			await tick();
			const index = demo.indexes.at(-1);
			const indexCount = demo.indexes.length;
			const start = u.ctx.log.length;
			let builds = 0;
			const paths = u.series[1].points.paths;
			u.series[1].points.paths = (...args) => { builds++; return paths(...args); };
			const first = center(u, 1, 0);
			for (const [pos, di] of [
				[first, 0],
				[{left: first.left + 30, top: first.top + 30}, null],
				[center(u, 1, 1), 1],
				[{left: -10, top: -10}, null],
			]) {
				u.setCursor(pos);
				await tick();
				assert.equal(u.cursor.idxs[1], di);
				expectBox(u, 1, di == null ? null : cssBox(u, index.bounds[di]));
				if (di != null)
					assert.equal(u.legend.values[1].level, u.data[1][2][di]);
				assert.equal(u.focus.idx, null);
				assert.equal(u.series[1].alpha, 1);
			}
			assert.equal(builds, 0, 'hover must not invoke the points path builder');
			assert.equal(u.ctx.log.length, start, 'hover must not repaint the canvas');
			assert.equal(demo.indexes.length, indexCount);
			assert.equal(demo.indexes.at(-1), index);
			assert.equal(index.finishes, 1, 'finish the existing spatial index once');
			assert.ok(index.searches.length > 0, 'point selection still queries the spatial index');
		});
	}

	it('rebuilds the level chart with the same zoom and tests the new shape at the same corner', async () => {
		await plot(undefined, {levels: true});
		let u = demo.levelPlot;
		const toggle = demo.shapeToggle;
		assert.equal(toggle.type, 'checkbox');
		assert.equal(toggle.checked, false);
		assert.equal(u.root.nextElementSibling, toggle.parentElement, 'control follows the level chart');
		u.setData([null, [[250], [250], [0]]]);
		u.setRange('x', 100, 400);
		await tick();
		const data = u.data;
		const pos = center(u, 1);
		const corner = {left: pos.left + 4, top: pos.top + 4};
		u.setCursor(corner);
		await tick();
		assert.equal(u.cursor.idxs[1], null, 'circle excludes bounding-box corner');

		for (const square of [true, false, true]) {
			const previous = u;
			toggle.checked = square;
			toggle.dispatchEvent(new Event('change', {bubbles: true}));
			await tick();
			u = demo.levelPlot;
			assert.notEqual(u, previous);
			assert.equal(previous.root.isConnected, false);
			assert.equal(u.root.nextElementSibling, toggle.parentElement);
			assert.equal(u.series[1].points.shape, square ? 2 : 1);
			assert.equal(u.data, data);
			assert.deepEqual([u.scales.x.min, u.scales.x.max], [100, 400]);
			if (square)
				u.over.dispatchEvent(new MouseEvent('mousemove', {clientX: u.rect.left + corner.left, clientY: u.rect.top + corner.top}));
			else
				u.setCursor(corner);
			assert.equal(u.cursor.idxs[1], square ? 0 : null);
			expectBox(u, 1, square ? cssBox(u, demo.indexes.at(-1).bounds[0]) : null);
			const fills = ops(u.ctx.log).filter(e => e.name == 'fill');
			assert.ok(fills.length > 0);
			for (const fill of fills) {
				const geometry = ops(fill.args[0].log);
				assert.equal(geometry.filter(e => e.name == (square ? 'rect' : 'arc')).length, 1);
				assert.equal(geometry.filter(e => e.name == (square ? 'arc' : 'rect')).length, 0);
			}
		}
	});

	for (const pxRatio of [1, 2]) {
		it(`uses native opaque 5px scatter points through redraw, resize, zoom, and data changes at DPR ${pxRatio}`, async () => {
			const scatterData = [null, ...Array.from({length: 4}, () => [[25, 75], [25, 75]])];
			await plot(undefined, {pxRatio, scatterData});
			const u = demo.scatter;
			const colors = ['red', 'green', 'blue', 'magenta'];
			function checkPoints(count) {
				for (let si = 1; si <= 4; si++) {
					const s = u.series[si];
					assert.equal(s._paths, null, 'no connecting line');
					assert.equal(s.points.width, 0);
					assert.equal(s.points._fill, colors[si - 1]);
					assert.equal(s.points._paths.stroke, null);
					const arcs = ops(s.points._paths.fill.log).filter(e => e.name == 'arc');
					assert.equal(arcs.length, count);
					assert.ok(arcs.every(e => e.args[2] === 2.5 * pxRatio));
				}
			}
			checkPoints(2);
			for (const change of [
				() => u.redraw(true),
				() => u.setSize({width: 500, height: 340}),
				() => u.setScale('x', {min: 10, max: 90}),
				() => u.setScale('y', {min: 10, max: 90}),
			]) {
				const start = u.ctx.log.length;
				change();
				await tick();
				checkPoints(2);
				const fills = ops(u.ctx.log.slice(start)).filter(e => e.name == 'fill');
				assert.equal(fills.length, 4, 'one batched fill per scatter series');
				assert.ok(fills.every(e => e.args[0]?.log), 'native point paths reach the canvas');
			}
			u.setData([null, ...Array.from({length: 4}, () => [[20, 50, 80], [20, 50, 80]])]);
			await tick();
			checkPoints(3);
		});
	}

	for (const pxRatio of [1, 2]) {
		it(`keeps scatter non-live and unindexed while bubble hover works at DPR ${pxRatio}`, async () => {
			const scatterData = [null, ...[20, 40, 60, 80].map(v => [[v], [v]])];
			const bubble = await plot(undefined, {pxRatio, scatterData});
			const scatter = demo.scatter;
			function mouse(u, type, pos = {left: 0, top: 0}) {
				u.over.getBoundingClientRect = () => new DOMRect(101, 203, u.bbox.width / pxRatio, u.bbox.height / pxRatio);
				u.over.dispatchEvent(new MouseEvent(type, {
					bubbles: type == 'mousemove',
					clientX: 101 + pos.left,
					clientY: 203 + pos.top,
				}));
			}
			assert.equal(scatter.legend.live, false);
			assert.equal(demo.indexes.length, 1, 'only the bubble chart allocates a spatial index');
			const index = demo.latest(4);
			mouse(scatter, 'mouseenter');
			for (const si of [1, 2, 3, 4]) {
				mouse(scatter, 'mousemove', center(scatter, si));
				await tick();
				assert.ok(scatter.cursor.idxs.slice(1).every(i => i == null));
				assert.equal(scatter.focus.idx, null);
				assert.ok(scatter.series.slice(1).every(s => s.alpha === 1));
			}
			scatter.redraw(true);
			await tick();
			assert.equal(demo.indexes.length, 1, 'scatter redraw does not build an index');
			assert.equal(index.finishes, 0, 'scatter entry does not finish the bubble index');
			assert.equal(index.searches.length, 0);
			mouse(scatter, 'mouseleave');
			mouse(bubble, 'mouseenter');
			mouse(bubble, 'mousemove', center(bubble, 2));
			await tick();
			selected(bubble, 2);
			expectBox(bubble, 2, cssBox(bubble, index.bounds[1]));
			mouse(bubble, 'mouseleave');
			mouse(scatter, 'mouseenter');
			mouse(scatter, 'mousemove', center(scatter, 1));
			await tick();
			assert.ok(scatter.cursor.idxs.slice(1).every(i => i == null));
			mouse(scatter, 'mouseleave');
			await tick();
			selected(bubble);
		});
	}

	it('formats bubble tooltip values by index and legend totals with a null index', async () => {
		const u = await plot();
		assert.deepEqual(u.series[2].values(u, 2, 0), {
			Country: 'B', Population: 25, GDP: '$40', Income: '$60',
		});
		u.setCursor(center(u, 1));
		selected(u, 1);
		assert.equal(u.series[2].values(u, 2, 0).Country, 'B');
		const totals = {Countries: 1, 'Total Population': '25', 'Total GDP': '$40', 'Avg Income': '$60'};
		assert.deepEqual(u.series[2].values(u, 2, null), totals);
		assert.deepEqual(u.legend.values[2], totals);
		assert.equal(u.legend.idx, null);
		assert.deepEqual(u.legend.idxs, [null, null, null, null, null]);
	});

	it('finishes each index only on its first query inside the plot', async () => {
		const u = await plot();
		const first = demo.latest(4);
		assert.equal(first.finishes, 0);
		assert.equal(first.searches.length, 0);
		for (const cursor of [{left: 20, top: -1}, {left: -1, top: 20}]) {
			u.setCursor(cursor);
			assert.equal(first.finishes, 0, 'both cursor coordinates must be inside');
			assert.equal(first.searches.length, 0);
		}
		u.setCursor(center(u, 1));
		selected(u, 1);
		assert.equal(first.finishes, 1);
		u.setCursor({left: -10, top: -10});
		u.redraw(true);
		await tick();
		const second = demo.latest(4);
		assert.notEqual(second, first);
		assert.equal(second.finishes, 0, 'rebuilding outside does not sort the new index');
		assert.equal(second.searches.length, 0);
		u.setCursor(center(u, 2));
		selected(u, 2);
		assert.equal(second.finishes, 1);
		assert.equal(first.finishes, 1);
	});

	it('does not call setCursor after a redraw and uses the new index at the same position', async t => {
		const u = await plot(dataFor([[50, -50, 100, 'before']]));
		const cursor = center(u, 1);
		u.setCursor(cursor);
		selected(u, 1);
		assert.equal(demo.latest(1).finishes, 1, 'setCursor does not need a mouseenter event');
		await tick();
		const setCursor = t.mock.method(u, 'setCursor');
		for (const [data, expected] of [
			[dataFor([[85, -50, 100, 'moved']]), null],
			[dataFor([], [[50, 50, 100, 'replacement']]), 2],
		]) {
			const previous = demo.latest(1);
			setCursor.mock.resetCalls();
			u.setData(data, false);
			u.redraw(true);
			await tick();
			const index = demo.latest(1);
			assert.notEqual(index, previous);
			assert.equal(setCursor.mock.callCount(), 0);
			u.setCursor(cursor);
			selected(u, expected);
			expectBox(u, expected ?? 1, expected == null ? null : cssBox(u, index.bounds[0]));
		}
	});

	it('rejects rectangle corners outside the true circle and resets the old hover', async () => {
		const u = await plot(dataFor([[50, -50, 100, 'circle']]));
		const index = demo.latest(1);
		const [x0, y0, x1, y1] = index.bounds[0];
		u.setCursor(center(u, 1));
		selected(u, 1);
		u.setCursor({left: (x1 - u.bbox.left) / u.pxRatio - 1, top: (y1 - u.bbox.top) / u.pxRatio - 1});
		selected(u);
		expectBox(u, 1, null);
		const {width, height} = u.series[1].points.bbox(u, 1);
		assert.deepEqual([width, height], [0, 0]);
		assert.equal(index.searches.at(-1).visits.length, 1, 'rectangle hit reaches the circle filter');
		u.setCursor({
			left: ((x0 + x1) / 2 + (x1 - x0) * .49 - u.bbox.left) / u.pxRatio,
			top: ((y0 + y1) / 2 - u.bbox.top) / u.pxRatio,
		});
		selected(u, 1);
	});

	it('prefers smaller circles even when a larger circle has a closer center', async () => {
		const u = await plot(dataFor([[50, -50, 100, 'large']], [[53, 50, 25, 'small']]));
		u.setCursor(center(u, 1));
		selected(u, 2);
		assert.equal(demo.latest(2).searches.at(-1).visits.length, 2);
		expectBox(u, 2, cssBox(u, demo.latest(2).bounds[1]));
	});

	it('prefers the nearest center for equal diameters', async () => {
		const u = await plot(dataFor([[50, -50, 100, 'near A']], [[54, 50, 100, 'near B']]));
		for (const si of [1, 2, 1]) {
			u.setCursor(center(u, si));
			selected(u, si);
			assert.equal(demo.latest(2).searches.at(-1).visits.length, 2);
		}
	});

	it('breaks exact ties by last-added id, not Flatbush traversal order', async () => {
		const u = await plot(dataFor(
			[[50, -50, 100, 'A0'], [50, -50, 100, 'A1']],
			[[50, 50, 100, 'B0'], [50, 50, 100, 'B1']],
		), {nodeSize: 2});
		for (let i = 0; i < 2; i++) {
			u.setCursor(center(u, 1));
			selected(u, 2, 1);
			const visits = demo.latest(4).searches.at(-1).visits;
			assert.equal(visits.length, 4);
			assert.notEqual(visits.at(-1)[0], 3, 'fixture exercises non-insertion traversal order');
			u.redraw(true);
			await tick();
		}
	});

	for (const alpha of [0.3, 1]) {
		it(`maps hover and exact ties after focusing the first series at alpha ${alpha}`, async () => {
			const u = await plot(dataFor(
				[[50, -50, 100, 'A']],
				[[50, 50, 100, 'B']],
				[[20, 20, 100, 'C']],
			), {configure: opts => {
							opts.focus = {alpha, promote: true};
							opts.cursor = {focus: {prox: -1}};
						}});
			const first = demo.latest(3);
			u.setCursor(center(u, 1));
			selected(u, 2);
			u.setSeries(1, {focus: true});
			await tick();
			const focused = demo.latest(3);
			assert.notEqual(focused, first, 'focus alone rebuilds the index, including at alpha 1');
			assert.deepEqual(focused.bounds, [first.bounds[1], first.bounds[2], first.bounds[0]]);
			u.setCursor(center(u, 1));
			selected(u, 1, 0);
			u.setCursor(center(u, 3));
			selected(u, 3);
			u.setCursor(center(u, 1));
			selected(u, 1);
			u.setSeries(null, {focus: true});
			await tick();
			assert.deepEqual(demo.latest(3).bounds, first.bounds);
			u.setCursor(center(u, 1));
			selected(u, 2);
		});
	}

	it('maps filtered and missing points with a promoted series and an unvisited series', async () => {
		const indices = [3, 1, 0];
		const u = await plot(dataFor(
			[[10, -10, 100, 'disabled'], [30, -30, 100, 'disabled'], [40, -40, 100, 'disabled']],
			[[50, 50, 100, 'last-painted'], [null, 50, 100, 'missing'], [80, 20, 100, 'filtered out'], [50, 50, 100, 'first-painted']],
			[[null, 20, 100, 'missing'], [20, 20, 100, 'C'], [20, null, 100, 'missing tail']],
			[[80, 80, 100, 'D']],
		), {nodeSize: 2, configure: opts => {
			opts.focus = {alpha: 1, promote: true};
			opts.cursor = {focus: {prox: -1}};
			opts.series[1].points = {show: false};
			opts.series[2].points = {filter: () => indices};
		}});
		const before = demo.latest(4).bounds;
		u.setSeries(2, {focus: true});
		await tick();
		for (let redraw = 0; redraw < 2; redraw++) {
			assert.equal(u.focus.idx, 2);
			const index = demo.latest(4);
			assert.deepEqual(index.bounds, [before[2], before[3], before[0], before[1]], 'series 2 paints after series 3 and 4');
			assert.deepEqual(index.bounds.map(b => b[2] - b[0]), [61, 61, 61, 61]);
			for (const si of [3, 4, 2]) {
				const di = si == 3 ? 1 : 0;
				u.setCursor(center(u, si, di));
				selected(u, si, di);
			}
			u.setCursor(center(u, 2, 2));
			selected(u);
			u.setCursor(center(u, 1));
			selected(u);
			u.setCursor(center(u, 2));
			selected(u, 2);
			u.redraw(true);
			await tick();
			u.setCursor(center(u, 2));
			selected(u, 2);
		}
	});

	it('uses native cached sizes, immediate translucent painting, and a strict plot clip', async () => {
		const u = await plot(dataFor(
			[[50, -50, 100, 'A0'], [50, -50, 25, 'A1']],
			[[50, 50, 100, 'B']],
		));
		assert.deepEqual(demo.sizeCalls.slice(1, 3), [1, 1]);
		for (const si of [1, 2]) {
			assert.equal(u.series[si].points.width, 1);
			assert.equal(u.series[si].points._paths, null, 'native display points paint immediately');
		}
		const first = demo.latest(3);
		assert.deepEqual(first.bounds.map(b => b[2] - b[0]), [61, 31, 61]);
		const start = u.ctx.log.length;
		u.redraw(true);
		await tick();
		const events = ops(u.ctx.log.slice(start));
		const paint = events.filter(e => e.name == 'fill' || e.name == 'stroke');
		assert.deepEqual(paint.map(e => e.name), ['fill', 'stroke', 'fill', 'stroke', 'fill', 'stroke']);
		assert.ok(paint.every(e => e.args.length == 0), 'do not batch overlapping alpha circles into Path2D');
		assert.deepEqual(events.filter(e => e.name == 'fillStyle').map(e => e.args),
			['rgba(255,0,0,0.3)', 'rgba(255,0,0,0.3)', 'rgba(0,255,0,0.3)']);
		assert.deepEqual(events.filter(e => e.name == 'arc').map(e => e.args[2]), [30, 15, 30]);
		const box = [u.bbox.left, u.bbox.top, u.bbox.width, u.bbox.height];
		const beforePaint = events.slice(0, events.findIndex(e => e.name == 'arc'));
		assert.ok(beforePaint.some((event, i) => event.name == 'clip' &&
			(event.args[0]?.log ? ops(event.args[0].log) : beforePaint.slice(0, i))
				.some(e => e.name == 'rect' && e.args.every((v, j) => v === box[j]))), 'clip to the plot, not the expanded native point clip');
		u.setSize({width: 500, height: 340});
		await tick();
		assert.deepEqual(demo.sizeCalls.slice(1, 3), [1, 1], 'redraw and resize reuse raw sizes');
		assert.notDeepEqual(demo.latest(3).bounds, first.bounds);
		assert.deepEqual(demo.latest(3).bounds.map(b => b[2] - b[0]), [61, 31, 61]);

		// Replace the column, not its elements: a stale callback result would still contain 25.
		u.data[1][2] = [100, 4];
		u.setData(u.data, false);
		u.redraw(true);
		await tick();
		assert.deepEqual(demo.sizeCalls.slice(1, 3), [2, 2]);
		assert.deepEqual(demo.latest(3).bounds.map(b => b[2] - b[0]), [61, 13, 61]);
		const replacement = u.data.map(region => region?.map(values => values.slice()) ?? null);
		replacement[1][2][1] = 100;
		u.setData(replacement, false);
		u.redraw(true);
		await tick();
		assert.deepEqual(demo.sizeCalls.slice(1, 3), [3, 3]);
		assert.deepEqual(demo.latest(3).bounds.map(b => b[2] - b[0]), [61, 61, 61]);
	});

	it('uses a shared native sqrt scale and updates sizes when its domain changes', async () => {
		const u = await plot(dataFor(
			[[50, -50, 100, 'large']],
			[[50, 50, 25, 'small']],
		));
		const scale = u.scales.size;
		assert.equal(scale.distr, 100);
		assert.deepEqual([scale.min, scale.max], [0, 100]);
		assert.equal(scale.bwd(scale.fwd(25)), 25);
		for (const si of [1, 2]) {
			assert.equal(u.series[si].facets[2].scale, 'size');
			close(u.posToVal(u.valToPos(25, 'size'), 'size'), 25);
		}
		const widths = count => demo.latest(count).bounds.map(b => b[2] - b[0]);
		assert.deepEqual(widths(2), [61, 31]);
		assert.equal(demo.sizeCalls[2], 1);

		u.setSeries(1, {show: false});
		await tick();
		assert.deepEqual([scale.min, scale.max], [0, 25]);
		assert.deepEqual(widths(1), [61]);
		assert.equal(demo.sizeCalls[2], 1, 'domain changes reuse raw display values');

		u.setSeries(1, {show: true});
		await tick();
		assert.deepEqual([scale.min, scale.max], [0, 100]);
		assert.deepEqual(widths(2), [61, 31]);

		u.setScale('size', {min: 0, max: 400});
		await tick();
		assert.deepEqual(widths(2), [31, 16]);
		assert.deepEqual(demo.sizeCalls.slice(1, 3), [1, 1], 'visibility and scale changes reuse raw sizes');
		u.setCursor(center(u, 2));
		selected(u, 2);
		assert.equal(marker(u, 2).style.width, '16px');

		u.setData(dataFor([[50, -50, 400, 'new maximum']], [[50, 50, 100, 'new small']]));
		await tick();
		assert.deepEqual([scale.min, scale.max], [0, 400]);
		assert.deepEqual(widths(2), [61, 31]);
		assert.deepEqual(demo.sizeCalls.slice(1, 3), [2, 2]);
	});

	it('keeps an empty or zero-population size domain finite without drawing zero-size bubbles', async () => {
		const u = await plot(dataFor([[50, -50, 0, 'zero']]));
		assert.deepEqual([u.scales.size.min, u.scales.size.max], [0, 1]);
		assert.equal(demo.indexes.length, 0);
		u.setData(dataFor());
		await tick();
		assert.deepEqual([u.scales.size.min, u.scales.size.max], [0, 1]);
		assert.equal(demo.indexes.length, 0, 'empty data allocates no index');
	});

	for (const pxRatio of [1, 1.25, 2]) {
		it(`matches the painted bounds of partially clipped bubbles at all edges (DPR ${pxRatio})`, async () => {
			const u = await plot(dataFor([
				[-1, -50, 100, 'left'], [101, -50, 100, 'right'],
				[50, 1, 100, 'top'], [50, -101, 100, 'bottom'],
				[-100, -50, 100, 'far outside'],
			]), {pxRatio, configure: opts => {
				Object.assign(opts, {width: 401, height: 303, pxAlign: 1, padding: [11.5, 17.25, 23.75, 30.5]});
				opts.series[1].points = {width: 1.003}; // The builder rounds canvas stroke widths to three decimals.
			}});
			const index = demo.latest(4);
			assert.equal(index.finishes, 0);
			// The native builder paints these four arcs under one translation and stroke width.
			const paint = ops(u.ctx.log);
			const arcs = paint.filter(e => e.name == 'arc');
			assert.equal(arcs.length, 4);
			const before = paint.slice(0, paint.indexOf(arcs[0]));
			const [dx, dy] = before.findLast(e => e.name == 'translate').args;
			const width = before.findLast(e => e.name == 'lineWidth').args;
			const hits = [];
			for (let di = 0; di < 4; di++) {
				const pos = center(u, 1, di);
				u.setCursor({
					left: Math.max(0, Math.min(parseFloat(u.over.style.width), pos.left)),
					top: Math.max(0, Math.min(parseFloat(u.over.style.height), pos.top)),
				});
				selected(u, 1, di);
				const [x, y, radius] = arcs[di].args;
				const r = radius + width / 2;
				const expected = cssBox(u, [x + dx - r, y + dy - r, x + dx + r, y + dy + r]);
				hits.push([u.series[1].points.bbox(u, 1), expected]);
				expectBox(u, 1, expected);
			}
			for (const [bounds, expected] of hits)
				for (const key in expected) close(bounds[key], expected[key]);
			assert.equal(index.finishes, 1);
			assert.deepEqual([u.scales.x.min, u.scales.x.max], [0, 100]);
			assert.deepEqual([u.scales.y2.min, u.scales.y2.max], [-100, 0]);
		});
	}

	it('preserves data indices across gaps, including a painted point at the origin', async () => {
		const u = await plot(dataFor(
			[[null, -50, 100, 'null'], [-100, -50, 100, 'outside window'], [0, 0, 100, 'origin'], [50, -50, 0, 'zero'], [50, -50, 100, 'A4']],
			[[1000, 50, 100, 'outside'], [75, 75, 25, 'B1']],
		), {nodeSize: 2, configure: opts => { opts.padding = [0, 0, 0, 0]; }});
		demo.latest(3);
		u.setCursor({left: 0, top: 0});
		selected(u, 1, 2);

		u.setCursor(center(u, 1, 4));
		selected(u, 1, 4);
		u.setCursor(center(u, 2, 1));
		selected(u, 2, 1);
		u.setSeries(1, {show: false});
		await tick();
		demo.latest(1);
		u.setCursor(center(u, 2, 1));
		selected(u, 2, 1);
		u.setCursor({left: 0, top: 0});
		selected(u);
	});

	it('keeps filtered paint order and data indices across skipped entries', async () => {
		const indices = [4, 2, 1, 0];
		const u = await plot(dataFor(
			[[50, -50, 100, 'last-painted'], [null, -50, 100, 'null'], [-100, -50, 100, 'offscreen'], [80, -80, 100, 'filtered out'], [50, -50, 100, 'first-painted']],
			[[75, 75, 100, 'B']],
		), {nodeSize: 2, configure: opts => {
			opts.series[1].points = {filter: () => indices};
		}});
		demo.latest(3);
		u.setCursor(center(u, 1, 0));
		selected(u, 1, 0);
		u.setCursor(center(u, 1, 3));
		selected(u);
		u.setCursor(center(u, 2));
		selected(u, 2);
	});

	it('excludes suppressed colors and disabled points from hover', async () => {
		const plugin = scatterPlugin({hover: true, points: {width: 0}, disp: {
			fill: {values: () => [null, 'red', null]},
		}});
		const u = new uPlot({
			mode: 2, width: 400, height: 300, pxRatio: 1, axes: [],
			scales: {x: {time: false, range: [0, 100]}, y: {range: [0, 100]}},
			series: [null, {}, {points: {show: false}}], plugins: [plugin],
		}, [null, [[25, 50, 75], [25, 50, 75]], [[20], [20]]], document.body);
		try {
			await tick();
			u.setCursor({left: 0, top: 0});
			assert.deepEqual(u.cursor.idxs.slice(1), [null, null]);
			u.setCursor(center(u, 1, 1));
			assert.deepEqual(u.cursor.idxs.slice(1), [1, null]);
			for (const [si, di] of [[1, 0], [1, 2], [2, 0]]) {
				u.setCursor(center(u, si, di));
				assert.deepEqual(u.cursor.idxs.slice(1), [null, null]);
			}
		}
		finally { u.destroy(); }
	});

	it('excludes hidden series and rebuilds when visibility or data changes', async () => {
		const u = await plot();
		u.setCursor(center(u, 1));
		selected(u, 1);
		u.setSeries(1, {show: false});
		await tick();
		demo.latest(3);
		u.setCursor(center(u, 1));
		selected(u);
		u.setSeries(1, {show: true});
		await tick();
		demo.latest(4);
		u.setCursor(center(u, 1));
		selected(u, 1);
		for (let si = 1; si <= 4; si++) u.setSeries(si, {show: false});
		const count = demo.indexes.length;
		await tick();
		assert.equal(demo.indexes.length, count, 'all-hidden draw creates no index');
		u.setCursor(center(u, 1));
		selected(u);
		u.setData(dataFor([[50, -50, 100, 'new A']]), false);
		u.setSeries(1, {show: true});
		await tick();
		demo.latest(1);
		u.setCursor(center(u, 1));
		selected(u, 1);
	});

	for (const [name, empty] of [
		['empty', () => dataFor()],
		['null coordinates', () => dataFor([[null, -50, 100, 'null x'], [50, null, 100, 'null y']])],
		['offscreen', () => dataFor([[1000, -1000, 100, 'far away']])],
	]) {
		it(`skips the hover index for ${name} data`, async () => {
			const u = await plot(empty());
			assert.equal(demo.indexes.length, 0);
			u.setCursor({left: 0, top: 0});
			selected(u);
			u.setCursor({left: 100, top: 100});
			selected(u);
			u.setData(fixture(), false);
			u.redraw(true);
			await tick();
			u.setCursor(center(u, 1));
			selected(u, 1);
			const old = demo.latest(4);
			const count = demo.indexes.length;
			const searches = old.searches.length;
			u.setData(empty(), false);
			u.redraw(true);
			await tick();
			u.setCursor({left: 100, top: 100});
			selected(u);
			assert.equal(demo.indexes.length, count);
			assert.equal(old.searches.length, searches, 'do not search stale bounds after an empty draw');
		});
	}

	for (const pxRatio of [1, 1.5, 2]) {
		it(`uses absolute canvas index bounds and CSS cursor coordinates at DPR ${pxRatio}`, async () => {
			const u = await plot(fixture(), {pxRatio});
			const index = demo.latest(4);
			assert.ok(u.bbox.left > 0 && u.bbox.top > 0, 'exercise nonzero plot offsets');
			assert.equal(u.series[1].facets[1].scale, 'y2');
			for (let si = 1; si <= 4; si++) {
				if (si > 1) assert.equal(u.series[si].facets[1].scale, 'y');
				const cursor = center(u, si);
				const [x0, y0, x1, y1] = index.bounds[si - 1];
				close((x0 + x1) / 2, u.bbox.left + cursor.left * pxRatio);
				close((y0 + y1) / 2, u.bbox.top + cursor.top * pxRatio);
				const diameter = si == 2 ? 31 : 61;
				close(x1 - x0, diameter * pxRatio);
				close(y1 - y0, diameter * pxRatio);
				u.setCursor(cursor);
				selected(u, si);
				expectBox(u, si, cssBox(u, index.bounds[si - 1]));
				const query = index.searches.at(-1).box;
				close(query[0], u.bbox.left + cursor.left * pxRatio);
				close(query[1], u.bbox.top + cursor.top * pxRatio);
				assert.deepEqual(query.slice(2), query.slice(0, 2));
			}
			u.setCursor({left: 0, top: 0});
			selected(u);
			expectBox(u, 4, null);

			const searches = index.searches.length;
			for (const cursor of [
				{left: -1, top: 0}, {left: 0, top: -1},
				{left: u.bbox.width / pxRatio + 1, top: 0},
				{left: 0, top: u.bbox.height / pxRatio + 1},
			]) {
				u.setCursor(cursor);
				selected(u);
			}
			assert.equal(index.searches.length, searches, 'outside cursors do not query the index');
			assert.equal(index.finishes, 1);
		});
	}

});
