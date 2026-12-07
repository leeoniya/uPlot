// node (or bun) scripts/bench-heatmap-minmax.mjs [--quick] [--reverse]
// Sparse frames declare their grid. The remaining per-cell extrema are the count domain,
// not the old nearest-edge scan. Keep isolated producer scans separate from plugin timings.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { checksumContext, rasterSignature } from './bench-heatmap-checksum-canvas.mjs';
import uPlot from '../src/uPlot.js';
import { heatmapPlugin } from '../demos/lib/heatmapPlugin.js';
import { generatedFixture, bindPreparation } from './bench-heatmap-frames.mjs';

HTMLCanvasElement.prototype.getContext = checksumContext;
const args = process.argv.slice(2);
assert.ok(args.every(a => ['--quick', '--reverse'].includes(a)), 'Unknown argument');
const quick = args.includes('--quick'), reverse = args.includes('--reverse');
const warmups = quick ? 2 : 6, samples = quick ? 5 : 17, repeats = quick ? 3 : 12;

function math(counts) {
	let min = Infinity, max = -Infinity;
	for (let i = 0; i < counts.length; i++) {
		min = Math.min(min, counts[i]); max = Math.max(max, counts[i]);
	}
	return [min, max];
}
function conditions(counts) {
	let min = Infinity, max = -Infinity;
	for (let i = 0; i < counts.length; i++) {
		const v = counts[i];
		if (v < min) min = v;
		if (v > max) max = v;
	}
	return [min, max];
}

function measure(arms, expected) {
	const names = Object.keys(arms), ms = Object.fromEntries(names.map(name => [name, []]));
	for (let sample = -warmups; sample < samples; sample++) {
		for (const name of (sample & 1) ^ Number(reverse) ? names.slice().reverse() : names) {
			let sum = 0;
			const start = performance.now();
			for (let i = 0; i < repeats; i++) {
				const [min, max] = arms[name]();
				sum += min + max;
			}
			const elapsed = performance.now() - start;
			assert.ok(Math.abs(sum / repeats - (expected[0] + expected[1])) < 1e-10);
			if (sample >= 0) ms[name].push(elapsed / repeats);
		}
	}
	return Object.fromEntries(names.map(n => [n, {samplesMs: ms[n], medianMs: [...ms[n]].sort((a,b) => a-b)[samples >> 1]}]));
}

function framePhase(frame, expected, paint) {
	const states = [undefined, expected].map(colorDomain => {
		let domain, prepares = 0, draws = 0, bounds;
		const plugin = heatmapPlugin({colors: ['#0000ff', '#ffd700'], colorDomain,
			onColorScale({min, max}) { domain = [min, max]; },
			onPrepare(u, ...args) { prepares++; bounds = args; },
		});
		const u = paint ? new uPlot({
			mode: 2, width: 1000, height: 560, pxRatio: 1, axes: [], padding: [0, 0, 0, 0], legend: {show: false},
			scales: {y: {distr: 4, asinh: () => bounds?.[2] ?? 1}},
			series: [{}, {}], plugins: [plugin], hooks: {draw: [() => draws++]},
		}, null, document.body) : bindPreparation(plugin, 4);
		const install = () => {
			// Both arms reuse the tuple. Restage the grid so each sample measures preparation.
			plugin.config({grid: frame.grid});
			u.setData(frame.data);
		};
		const update = paint ? () => u.batch(install) : install;
		function run() { update(); return domain; }
		assert.equal(prepares, 0);
		assert.deepEqual(run(), expected);
		assert.equal(u.data, frame.data);
		return {u, plugin, run, bounds, get prepares() { return prepares; }, get draws() { return draws; }};
	});
	try {
		assert.deepEqual(states[0].bounds, states[1].bounds);
		const [lo, hi, threshold] = states[0].bounds;
		assert.ok(hi > lo && threshold > 0);
		assert.deepEqual(states[0].bounds.slice(3), frame.grid.y.zeroBucket ?? [undefined, undefined]);
		const result = measure({inferred: states[0].run, supplied: states[1].run}, expected);
		for (const s of states) {
			assert.equal(s.prepares, 1 + (warmups + samples) * repeats);
			assert.equal(s.draws, paint ? s.prepares : 0);
		}
		if (paint) {
			const [a, b] = states.map(s => rasterSignature(s.u.ctx));
			assert.deepEqual(b, a, 'Inferred and supplied domains must submit the same bitmap');
		}
		return result;
	}
	finally { for (const s of states) paint ? s.u.destroy() : s.plugin.hooks.destroy(); }
}

function run(columns, signed, zero) {
	const {frame} = generatedFixture(columns, signed, zero), counts = frame.data[1][2];
	assert.equal(!!frame.grid.y.zeroBucket, zero);
	const expected = math(counts);
	assert.deepEqual(conditions(counts), expected);
	const producer = measure({math: () => math(counts), conditions: () => conditions(counts)}, expected);
	const preparation = framePhase(frame, expected, false), updateAndDraw = framePhase(frame, expected, true);
	return {columns, signed, zero, cells: counts.length, domain: expected, producer, preparation, updateAndDraw};
}

const size = quick ? 160 : 2569;
const cases = [[64, false, false], [size, false, false], [size, true, false], [size, true, true]].map(args => run(...args));
console.table(cases.flatMap(({cells, signed, zero, producer, preparation, updateAndDraw}) =>
	Object.entries({producer, preparation, updateAndDraw}).map(([phase, arms]) => ({cells, signed, zero, phase,
		...Object.fromEntries(Object.entries(arms).map(([k, v]) => [k + 'Ms', v.medianMs])),
	}))));
const out = new URL('../test/output/heatmap-minmax/', import.meta.url);
mkdirSync(out, {recursive: true});
const runtime = process.versions.bun ? 'bun' : 'node';
const path = new URL(`${runtime}-${Date.now()}${quick ? '-quick' : ''}.json`, out);
writeFileSync(path, JSON.stringify({runtime, version: process.versions.bun ?? process.version, warmups, samples, repeats, reverse,
	drawing: 'CPU raster preparation and RGBA writes; canvas uploads and blits stubbed', cases}, null, 2) + '\n');
console.log(`Validation passed. Report: ${path.pathname}`);
