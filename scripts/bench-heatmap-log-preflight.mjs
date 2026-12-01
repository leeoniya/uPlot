// node scripts/bench-heatmap-log-preflight.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { snapshot1, snapshot2 } from '../demos/data/heatmap-snapshots.js';
import { generateHeatmapCells } from '../demos/lib/heatmapCellsData.js';
import { hasNonPositiveYBucket } from '../demos/lib/heatmapFrameAdapters.js';

function bench(name, source) {
	const column = name => source.data.values[source.schema.fields.findIndex(f => f.name === name)];
	const lo = column('yMin'), hi = column('yMax');
	const first = hi.findIndex((v, i) => (v ?? Infinity) <= 0 && (lo[i] ?? -Infinity) < v);
	const visited = first < 0 ? hi.length : first + 1;
	// Batch short scans so clock overhead does not dominate the per-call time.
	const batch = Math.ceil(250_000 / visited);
	function sample() {
		let hits = 0;
		const start = performance.now();
		for (let i = 0; i < batch; i++) hits += hasNonPositiveYBucket(source);
		const us = (performance.now() - start) * 1000 / batch;
		assert.equal(hits, first < 0 ? 0 : batch);
		return us;
	}
	const warm = performance.now() + 250;
	do { sample(); } while (performance.now() < warm);
	const samples = [], end = performance.now() + 500;
	do { samples.push(sample()); } while (performance.now() < end || samples.length < 50);
	samples.sort((a, b) => a - b);
	const q = p => samples[Math.ceil(p * samples.length) - 1].toFixed(3);
	console.log(`${name}: ${visited}/${hi.length} visited, match=${first >= 0}; p50 ${q(.5)}, p95 ${q(.95)} µs/call (batch ${batch})`);
}

console.log(`${process.version}, ${cpus()[0].model}; warm batches, generation and file reads excluded`);
const [synthetic] = generateHeatmapCells({xGapProbability: .02});
bench('synthetic', synthetic);
const [xs, lo, hi] = synthetic.data.values;
const lastColumn = xs.indexOf(xs.at(-1));
// Controlled matches on the same large input; the reflected bin stays first in its X column.
for (const [name, i] of [['first column', 0], ['last column', lastColumn]]) {
	const a = lo[i], b = hi[i];
	lo[i] = -b; hi[i] = -a;
	bench(`synthetic with negative bin in ${name}`, synthetic);
	lo[i] = a; hi[i] = b;
}
bench('snapshot 1', snapshot1);
bench('snapshot 2', snapshot2);
for (const name of ['parity', 'parity-zero', 'otel-nhcb']) {
	const [source] = JSON.parse(readFileSync(new URL(`../demos/data/heatmap-${name}.json`, import.meta.url)));
	bench(name, source);
}
