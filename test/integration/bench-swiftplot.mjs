import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Window} from 'happy-dom';

import * as adapter from '../../bench/swiftplot.mjs';
import * as dashboard from '../../bench/dashboard/swiftplot.mjs';
import {dashboardData} from '../../bench/dashboard/common.mjs';
import {smallLifecycleData} from '../../bench/lifecycle-data.mjs';

// Observe the public mark and chart calls, not an adapter-owned copy of the options.
function vendor(t) {
	const window = new Window(), host = window.document.createElement('div');
	window.document.body.append(host);
	const plots = [];
	const api = {
		line: options => ({type: 'line', options, label: options.label, yAxis: options.yAxis,
			points: options.x.length, channels: {x: [options.x], y: [options.y]}}),
		time: options => ({...options, scale: 'time'}),
		legend: () => () => {},
		hover: options => () => { plots.at(-1).hover = options; },
		plot(element, options) {
			const plot = {options, updates: 0, destroys: 0};
			plots.push(plot);
			const canvas = window.document.createElement('canvas');
			element.append(canvas);
			const marks = () => plot.options.marks;
						for (const feature of options.use ?? []) feature({marks, listed: marks});
			return {
				update(patch) { plot.options = {...plot.options, ...patch}; plot.updates++; },
				destroy() { canvas.remove(); plot.destroys++; },
			};
		},
	};
	for (const [key, value] of Object.entries({benchmarkSwiftplot: api, devicePixelRatio: 2, document: window.document})) {
		const original = Object.getOwnPropertyDescriptor(globalThis, key);
		Object.defineProperty(globalThis, key, {configurable: true, value});
		t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]);
	}
	t.after(() => window.happyDOM.close());
	return {host, plots};
}

function checkLines(marks, x, ys) {
	assert.equal(marks.length, ys.length);
	for (const [i, mark] of marks.entries()) {
		assert.equal(mark.type, 'line');
		assert.equal(mark.channels.x[0], x, 'pass the shared x column to line()');
		assert.equal(mark.channels.y[0], ys[i], 'leave reduction to the native line renderer');
	}
}

describe('SwiftPlot benchmark adapters', () => {
	it('preserves irregular epoch milliseconds and computes each typed column from the packed fields', () => {
		const packed = Object.freeze([7, 'epoch', 'idl', 'recv', 'send', 'writ', 'used', 'free',
			28000000, 87.6543, 99, 7, 5, 1, 2,
			28000003, 0, 90, 0, 4, 2, 8,
			28000017, 100, 80, 9, 3, 7, 1]);
		const input = adapter.prepData(packed);
		const expected = {x: [1680000000000, 1680000180000, 1680001020000], cpu: [12.346, 100, 0], ram: [33.33, 20, 87.5], tcp: [7, 0, 9]};
		assert.deepEqual(Object.keys(input).sort(), Object.keys(expected).sort());
		for (const [key, values] of Object.entries(expected)) {
			assert.ok(ArrayBuffer.isView(input[key]), key);
			assert.deepEqual(Array.from(input[key]), values, key);
		}
	});

	it('uses one plot for the small and full fixtures and gives its three lines the full columns', async t => {
		const {host, plots} = vendor(t);
		const packed = Object.freeze(JSON.parse(readFileSync(new URL('../../bench/data.json', import.meta.url))));
		const small = adapter.prepData(smallLifecycleData(packed)), full = adapter.prepData(packed);
		const chart = await adapter.makeChart(small, host);
		const [plot] = plots;
		assert.equal(small.x.length, 2);
		checkLines(plot.options.marks, small.x, [small.cpu, small.ram, small.tcp]);
		assert.equal(plot.options.x.scale, 'time');
		assert.ok(plot.options.y2, 'TCP Out needs its own axis');
		assert.deepEqual(plot.options.marks.map(mark => mark.yAxis ?? 'y'), ['y', 'y', 'y2']);
		await adapter.updateChart(chart, full, host);
		assert.equal(plot.updates, 1);
		for (const key of ['x', 'cpu', 'ram', 'tcp']) assert.equal(full[key].length, 55550, key);
		checkLines(plot.options.marks, full.x, [full.cpu, full.ram, full.tcp]);
		// The hover feature is installed once. It must snap against the updated column, not the two initial rows.
		assert.equal(plot.hover.snap(full.x[100] + 1), full.x[100]);
		await adapter.resizeChart(chart, {width: 1200, height: 400}, host);
		assert.deepEqual([plot.options.width, plot.options.height], [1200, 376]);
		assert.equal(plots.length, 1, 'update and resize must retain the native plot');
		checkLines(plot.options.marks, full.x, [full.cpu, full.ram, full.tcp]);
		adapter.destroyChart(chart);
		assert.equal(plot.destroys, 1);
		assert.equal(host.children.length, 0);
	});

	it('matches the visible tooltip cells to the series and timestamp, not the hidden copies', t => {
		const {host} = vendor(t);
		const x = Array.from({length: 12}, (_, i) => i);
		const native = {root: host, xPx: Number, xValue: Number, yPx: Number,
			margin: () => ({top: 0, bottom: 0}), size: () => ({height: 100})};
		const plan = adapter.getHoverPlan({native}, {x, cpu: x, ram: x, tcp: x});
		const target = plan.targets[2];
		host.ownerDocument.head.innerHTML = '<style>* { opacity: 1 }</style>';
		host.innerHTML = `<div><div>${new Date(3).toISOString()}</div><div style="display:contents">
			<div>TCP Out</div><div>3.00 MB</div>
			<div style="visibility:hidden">TCP Out</div><div style="visibility:hidden">3.00 MB</div>
		</div></div>`;
		for (const cell of host.querySelectorAll('div')) cell.getBoundingClientRect = () => ({width: 80, height: 20});
		assert.deepEqual(plan.verify(target), {index: 3, seriesIndex: 2, value: 3, text: 'TCP Out: 3.00 MB'});
		const [title, row] = host.firstElementChild.children;
		row.children[1].textContent = '4.00 MB';
		assert.equal(plan.verify(target), null);
		row.children[1].textContent = '3.00 MB';
		title.textContent = new Date(4).toISOString();
		assert.equal(plan.verify(target), null);
	});

	it('updates the five dashboard lines and rejects stale native marks', async t => {
		const {host, plots} = vendor(t);
		const [small, full] = [2, 300].map(rows => {
			const frame = dashboardData(rows)[0];
			const input = dashboard.prepData(frame);
			assert.deepEqual(input, frame);
			assert.notEqual(input.x, frame.x);
			input.ys.forEach((y, i) => assert.notEqual(y, frame.ys[i]));
			return input;
		});
		const chart = await dashboard.makeChart(small, host);
		assert.equal(dashboard.validateChart(chart, small, {rows: 2}), true);
		const [plot] = plots, stale = plot.options.marks;
		await dashboard.updateChart(chart, full, host);
		assert.equal(plots.length, 1);
		assert.equal(full.ys.length, 5);
		checkLines(plot.options.marks, full.x, full.ys);
		assert.equal(dashboard.validateChart(chart, full, {rows: 300}), true);
		plot.options.marks = stale;
		assert.throws(() => dashboard.validateChart(chart, full, {rows: 300}));
		dashboard.destroyChart(chart);
		assert.equal(plot.destroys, 1);
	});
});
