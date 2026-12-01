// node --expose-gc scripts/bench-heatmap-frame-adapters.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { adaptHeatmapFrame, inferHeatmapGrid } from '../demos/lib/heatmapFrameAdapters.js';
import { generateHeatmapCells } from '../demos/lib/heatmapCellsData.js';

const [classic] = JSON.parse(readFileSync(new URL('../demos/data/heatmap-classic.json', import.meta.url)));
const start = performance.now();
const first = adaptHeatmapFrame(classic);
const firstMs = performance.now() - start;
assert.equal(first.data[1][2].length, 3494);
console.log(`${process.release.name} ${process.version}, ${cpus()[0].model}; first classic adapter call: ${firstMs.toFixed(3)} ms`);

// Same shape and counts, but lower-bound labels. This is a benchmark fixture, not a second export.
const [time, ...fields] = classic.schema.fields;
const ge = { ...classic, schema: { ...classic.schema, fields: [time, ...fields.map((f, i) => ({ ...f,
	labels: { ge: i === 0 ? '-Inf' : fields[i - 1].labels.le },
}))] } };
const [synthetic] = generateHeatmapCells({ seed: 1, xGapProbability: .02 });
const [xs, lo, hi, counts] = synthetic.data.values;
const interval = synthetic.schema.fields[0].config.interval;
const times = Array.from({ length: (xs.at(-1) - xs[0]) / interval + 1 }, (_, i) => xs[0] + interval * i);
const bounds = [...new Set(hi)].sort((a, b) => a - b);
const ids = new Map(bounds.map((v, i) => [v, i]));
const rows = bounds.map(() => Array(times.length).fill(0));
for (let i = 0; i < xs.length; i++) rows[ids.get(hi[i])][(xs[i] - xs[0]) / interval] = counts[i];
const syntheticRows = {
	schema: { meta: { type: 'heatmap-rows' }, fields: [{ type: 'time', config: { interval } }, ...bounds.map(v => ({ labels: { le: String(v) } }))] },
	data: { values: [times, ...rows] },
};

// One time field and one value field per bucket, all on the classic fixture's time domain.
const wide = { schema: { fields: classic.schema.fields, meta: { type: 'timeseries-wide' } }, data: classic.data };


function measure(run, batch) {
	let sink = 0;
	function sample() {
		const before = performance.now();
		for (let i = 0; i < batch; i++) sink += run();
		return (performance.now() - before) / batch;
	}
	const warmEnd = performance.now() + 300;
	do { sample(); } while (performance.now() < warmEnd);
	const samples = [];
	const end = performance.now() + 700;
	do { samples.push(sample()); } while (performance.now() < end || samples.length < 100);
	assert.ok(sink > 0);
	samples.sort((a, b) => a - b);
	const quantile = q => samples[Math.ceil(q * samples.length) - 1].toFixed(4);
	return `n=${samples.length}, batch=${batch}; p50 ${quantile(.5)} ms; p95 ${quantile(.95)} ms per call`;
}

function bench(name, inputCells, populated, source) {
	const run = () => adaptHeatmapFrame(source);
	const infer = () => inferHeatmapGrid(source);
	const initial = run();
	const expected = initial.data[1][2];
	assert.equal(expected.length, populated);
	assert.deepEqual(infer(), initial.grid, name);
	const gridOnly = measure(() => infer().y.bins, 16);
	const adapter = measure(() => run().data[1][2].at(-1), 1);
	let retained = 'n/a';
	if (globalThis.gc) {
		// Measure live output only. The input frame is already live on both sides of GC.
		globalThis.gc();
		const before = process.memoryUsage().heapUsed;
		const live = Array.from({ length: 8 }, run);
		globalThis.gc();
		retained = ((process.memoryUsage().heapUsed - before) / live.length / 1024).toFixed(0);
		assert.equal(live.at(-1).data[1][2].at(-1), expected.at(-1));
	}
	console.log(`${name}: ${inputCells} in / ${populated} out\n  grid only: ${gridOnly}\n  full adapter: ${adapter}; retained ~${retained} KiB/result`);
}
const slots = fields.length * classic.data.values[0].length;
bench('classic rows (le)', slots, 3494, classic);
bench('classic shape (ge)', slots, 3494, ge);
bench(`synthetic as rows (${times.length} × ${bounds.length})`, times.length * bounds.length, counts.length, syntheticRows);
bench('synthetic sparse cells', lo.length, counts.length, synthetic);
bench('classic as wide time series', slots, 3494, wide);

