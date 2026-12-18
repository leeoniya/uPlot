import assert from 'node:assert/strict';
import {it} from 'node:test';
import {makeChart, updateChart} from '../../bench/timechart.mjs';

it('TimeChart uses native line strips one device pixel wide for all three series', async t => {
	const globals = {
		TimeChart: class {
			static LineType = {NativeLine: 1};
			constructor(element, options) { this.options = options; }
		},
		document: {createElement: () => ({style: {}})},
		d3: {scaleUtc() {}}, devicePixelRatio: 2, requestAnimationFrame: queueMicrotask,
	};
	for (const [key, value] of Object.entries(globals)) {
		const previous = Object.getOwnPropertyDescriptor(globalThis, key);
		t.after(() => {
			if (previous) Object.defineProperty(globalThis, key, previous);
			else delete globalThis[key];
		});
		globalThis[key] = value;
	}
	const series = Array.from({length: 3}, () => ({data: [{x: 0, y: 0}, {x: 1, y: 1}]}));
	const {chart} = await makeChart({baseTime: 0, series}, {append() {}});
	assert.equal(chart.options.lineWidth, 0.5);
	assert.deepEqual(chart.options.series.map(s => s.lineType), [1, 1, 1]);
});

// Observe the public mutations that TimeChart uses to track GPU uploads.
class TrackedPoints extends Array {
	clears = 0;
	batches = [];
	splice(start, count, ...points) {
		assert.deepEqual([start, count], [0, this.length]);
		this.clears++;
		return super.splice(start, count, ...points);
	}
	push(...points) {
		this.batches.push(points.length);
		return super.push(...points);
	}
}

it('TimeChart transfers successive multi-chunk replacements into the same tracked buffers before drawing', async t => {
	const buffers = Array.from({length: 3}, () => new TrackedPoints({x: 0, y: 0}, {x: 1, y: 1}));
	let expected, updates = 0;
	const chart = {
		options: {series: buffers.map(data => ({data}))},
		update() {
			updates++;
			for (const [i, data] of buffers.entries()) {
				assert.equal(this.options.series[i].data, data);
				assert.equal(data.clears, updates);
				assert.ok(data.batches.filter(n => n > 1).length >= 2, 'use multiple bulk pushes');
				assert.equal(data.batches.reduce((sum, n) => sum + n, 0), expected[i].data.length);
				assert.equal(data.length, expected[i].data.length);
				for (let j = 0; j < data.length; j++) assert.equal(data[j], expected[i].data[j]);
				data.batches.length = 0;
			}
		},
	};
	const frames = [], previous = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame');
	Object.defineProperty(globalThis, 'requestAnimationFrame', {configurable: true, value: cb => frames.push(cb)});
	t.after(() => {
		if (previous) Object.defineProperty(globalThis, 'requestAnimationFrame', previous);
		else delete globalThis.requestAnimationFrame;
	});

	for (const [generation, length] of [20_003, 18_007].entries()) {
		expected = buffers.map((_, s) => ({data: Object.freeze(Array.from({length}, (_, x) =>
			({x, y: generation * 100_000 + s * length + x})))}));
		const wait = {textContent: 'Rendering...'};
		const pending = updateChart({chart}, {series: expected}, null, wait);
		assert.equal(updates, generation + 1);
		assert.equal(frames.length, 1);
		assert.equal(wait.textContent, 'Rendering...');
		frames.shift()();
		await pending;
		assert.equal(wait.textContent, 'Done!');
	}
});
