// node scripts/bench-heatmap-asinh.mjs [--quick]; bun scripts/bench-heatmap-asinh.mjs [--quick]
// CPU-only: real uPlot and RGBA buffer generation, no browser transfers, GPU or coverage.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cpus } from 'node:os';
import { checksumContext, rasterSignature } from './bench-heatmap-checksum-canvas.mjs';
import { generatedFixture, sparseFrame } from './bench-heatmap-frames.mjs';
import uPlot from '../src/uPlot.js';
import { heatmapPlugin } from '../demos/lib/heatmapPlugin.js';

HTMLCanvasElement.prototype.getContext = checksumContext;
assert.equal(globalThis.__coverage__, undefined, 'Run without coverage instrumentation');
const args = process.argv.slice(2);
assert.ok(args.every(arg => arg == '--quick'), 'Only --quick is supported');
const quick = args.includes('--quick');
const warmups = quick ? 2 : 5, samples = quick ? 5 : 15, repeats = quick ? 2 : 6;

const root = new URL('../', import.meta.url);
// Same renderer in both arms. Only the scale's threshold provider changes.
const variants = [
	{ name: 'plugin-threshold', adaptive: false },
	{ name: 'core-threshold', adaptive: true },
];


function fixture(columns, signed = false) {
	const {bounds: cells, frame} = generatedFixture(columns, signed);
	let minY = Infinity, maxY = -Infinity, threshold = Infinity;
	for (let i = 0; i < cells[0].length; i++) {
		minY = Math.min(minY, cells[1][i]);
		maxY = Math.max(maxY, cells[2][i]);
		threshold = Math.min(threshold, Math.abs(cells[1][i]), Math.abs(cells[2][i]));
	}
	assert.ok(threshold > 0 && Number.isFinite(threshold), 'Fixtures contain only nonzero regular edges');
	return {
		name: `${columns}-columns-${signed ? 'mirrored' : 'positive'}`,
		frame, shifted: sparseFrame([cells[0], cells[1].map(v => v / 2), cells[2].map(v => v / 2), cells[3]], frame.grid.x.step),
		xRange: [cells[0][0] - frame.grid.x.step, cells[0].at(-1)],
		minY, maxY, threshold, rows: new Set(cells[1]).size,
	};
}

async function mount(f, variant) {
	let threshold = 1, prepared = 0, draws = 0;
	const xRange = f.xRange;
	const yRange = [0, 1];
	const plugin = heatmapPlugin({
		colors: ['#4682b4'],
		onPrepare(u, minY, maxY, value) {
			prepared++;
			threshold = value;
			yRange[0] = Math.min(0, minY);
			yRange[1] = Math.max(0, maxY);
		},
	});
	const y = { distr: 4, log: 2, scan: false, range: () => yRange };
	// Explicitly request core scanning: scan:false now defaults omitted asinh to 1.
	y.asinh = variant.adaptive ? (u, key) => uPlot.scan(u, key, null, null, true)[2] ?? 1 : () => threshold;
	plugin.config({grid: f.frame.grid});
	assert.equal(prepared, 0, 'Config does not prepare a frame');
	const u = new uPlot({
		mode: 2, width: 1000, height: 560, pxRatio: 1,
		axes: [], padding: [0, 0, 0, 0], legend: { show: false },
		scales: { x: { time: false, scan: false, range: () => xRange }, y },
		series: [{}, {}], plugins: [plugin], hooks: { draw: [() => { draws++; }] },
	}, f.frame.data, document.body);
	await Promise.resolve();
	assert.equal(prepared, 1);
	assert.ok(draws > 0, 'Initial draw completed');
	return {
		u,
		update({grid, data}) {
			plugin.config({grid});
			u.setData(data);
		},
		get prepared() { return prepared; }, get draws() { return draws; },
	};
}

function validate(state, f, shifted = false) {
	const { u } = state, factor = shifted ? .5 : 1;
	assert.equal(u.scales.y._asinh, f.threshold * factor);
	// The geometric grid reconstructs upper edges from the ratio rather than storing them per cell.
	for (const [value, expected] of [[u.scales.y.min, Math.min(0, f.minY) * factor], [u.scales.y.max, f.maxY * factor]])
		assert.ok(Math.abs(value - expected) <= Math.abs(expected) * 1e-10);
	assert.deepEqual([u.scales.x.min, u.scales.x.max], f.xRange);
	return rasterSignature(u.ctx);
}

function invalidateThreshold(u) {
	for (const facet of u.series[1].facets.slice(1)) {
		facet.min = facet.max = null;
		facet.minAbs = undefined;
	}
}

let sink = 0;
const median = values => [...values].sort((a, b) => a - b)[values.length >> 1];
function summarize(values) {
	const sorted = [...values].sort((a, b) => a - b);
	return { medianMs: median(values), p10Ms: sorted[Math.floor(sorted.length * .1)], p90Ms: sorted[Math.floor(sorted.length * .9)], samplesMs: values };
}

async function benchmark(f) {
	const states = [], timings = {};
	try {
		for (const variant of variants) states.push(await mount(f, variant));
		for (const shifted of [false, true, false]) {
			const geometry = [];
			for (const state of states) {
				state.update(shifted ? f.shifted : f.frame);
				await Promise.resolve();
				geometry.push(validate(state, f, shifted));
			}
			assert.deepEqual(geometry[0], geometry[1], 'Same threshold, ranges, and submitted bitmap');
		}
		for (const stage of ['cold-threshold', 'warm-threshold', 'setData', 'redraw', 'initialization']) {
			const values = [[], []];
			const iterations = stage == 'warm-threshold' ? 20000 : stage == 'initialization' ? 1 : repeats;
			for (let sample = -warmups; sample < samples; sample++) {
				for (const vi of sample % 2 == 0 ? [0, 1] : [1, 0]) {
					const state = states[vi], u = state.u;
					let elapsed = 0;
					const beforeDraws = state.draws, beforePrepare = state.prepared;
					if (stage == 'warm-threshold') {
						const start = performance.now();
						for (let i = 0; i < iterations; i++) sink += u.scales.y.asinh(u, 'y');
						elapsed = performance.now() - start;
					}
					else for (let i = 0; i < iterations; i++) {
						if (stage == 'cold-threshold') invalidateThreshold(u);
						const start = performance.now();
						let fresh;
						if (stage == 'cold-threshold') sink += u.scales.y.asinh(u, 'y');
						else if (stage == 'initialization') fresh = await mount(f, variants[vi]);
						else {
							if (stage == 'setData') state.update(i % 2 == 0 ? f.shifted : f.frame);
							else u.redraw();
							await Promise.resolve();
						}
						elapsed += performance.now() - start;
						if (fresh) { validate(fresh, f); fresh.u.destroy(); }
					}
					if (stage == 'setData' || stage == 'redraw') {
						assert.equal(state.draws - beforeDraws, iterations, 'Every update completed a draw');
						assert.equal(state.prepared - beforePrepare, stage == 'setData' ? iterations : 0);
						validate(state, f);
					}
					if (sample >= 0) values[vi].push(elapsed / iterations);
				}
			}
			timings[stage] = Object.fromEntries(variants.map((v, i) => [v.name, summarize(values[i])]));
		}
	}
	finally { states.forEach(s => s.u.destroy()); }
	return { name: f.name, cells: f.frame.data[1][0].length, distinctYRows: f.rows, threshold: f.threshold, timings };
}

async function probeReads(f) {
	// Run after ALL cases: proxy feedback must not deoptimize subsequent timed scans.
	const reads = [];
	for (const variant of variants) {
		let readsY = 0;
		const [xs, ys, counts] = f.frame.data[1];
		const anchors = new Proxy(ys, {
			get(target, key, receiver) {
				if (typeof key == 'string' && /^(0|[1-9]\d*)$/.test(key)) readsY++;
				return Reflect.get(target, key, receiver);
			},
		});
		const frame = {...f.frame, data: [null, [xs, anchors, counts]]};
		const {u} = await mount({...f, frame}, variant);
		try {
			readsY = 0; // Exclude preparation and the initial draw.
			invalidateThreshold(u);
			assert.equal(u.scales.y.asinh(u, 'y'), f.threshold);
			const cold = readsY;
			readsY = 0;
			assert.equal(u.scales.y.asinh(u, 'y'), f.threshold);
			assert.equal(readsY, 0, 'Warm threshold must not reread anchors');
			assert.equal(cold, variant.adaptive ? ys.length : 0);
			reads.push({ variant: variant.name, cold, warm: readsY });
		}
		finally { u.destroy(); }
	}
	return reads;
}

const started = performance.now();
const sha256 = text => createHash('sha256').update(text).digest('hex');
const report = {
	metadata: {
		runtime: process.versions.bun ? `Bun ${process.versions.bun}` : `Node ${process.versions.node}`,
		cpu: cpus()[0]?.model,
		head: execFileSync('git', ['--no-pager', 'rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
		sourceHashes: Object.fromEntries(['src/uPlot.js', 'src/utils.js', 'src/opts.js', 'demos/lib/heatmapPlugin.js', 'demos/lib/heatmapPaint.js', 'demos/lib/heatmapColorLut.js', 'demos/lib/heatmapFrame.js', 'demos/lib/heatmapGrid.js', 'demos/lib/heatmapCellsData.js']
			.map(file => [file, sha256(readFileSync(new URL(file, root)))])),
	},
	protocol: { warmups, samples, repeats, alternatingOrder: true, width: 1000, height: 560, pxRatio: 1,
		generationTimed: false, coverage: false, drawing: 'CPU raster preparation and RGBA writes; canvas uploads and blits stubbed',
		notes: 'Both arms use the same sparse plugin and fixed range providers. Compare the prepared grid threshold with an explicit cached core scan of the Y anchors. These positive and mirrored fixtures have the same nearest nonzero edge and anchor. Cold invalidation and chart destruction are outside timing. Updates alternate prebuilt original/halved grids and await each commit. Initialization includes mount and first frame. Read probes run after timing.' },
	cases: [],
};
const columns = quick ? 160 : 2569;
const fixtures = [fixture(64), fixture(columns), fixture(columns, true)];
for (const f of fixtures) {
	const result = await benchmark(f);
	report.cases.push(result);
	console.log(`\n${result.name}: ${result.cells} cells, ${result.distinctYRows} Y rows`);
	console.table(Object.entries(result.timings).map(([stage, values]) => ({ stage,
		pluginMs: +values['plugin-threshold'].medianMs.toFixed(4), coreMs: +values['core-threshold'].medianMs.toFixed(4),
		deltaMs: +(values['core-threshold'].medianMs - values['plugin-threshold'].medianMs).toFixed(4),
	})));
}
for (let i = 0; i < fixtures.length; i++) report.cases[i].reads = await probeReads(fixtures[i]);
report.elapsedMs = performance.now() - started;
assert.ok(Number.isFinite(sink) && sink > 0);
const output = new URL('test/output/', root);
mkdirSync(output, { recursive: true });
const filename = new URL(`heatmap-asinh-${process.versions.bun ? 'bun' : 'node'}${quick ? '-quick' : ''}.json`, output);
writeFileSync(filename, JSON.stringify(report, null, 2) + '\n');
console.log(`Validation passed. Report: ${filename.pathname}`);
