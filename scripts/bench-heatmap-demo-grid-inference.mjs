// node scripts/bench-heatmap-demo-grid-inference.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { snapshot1, snapshot2 } from '../demos/data/heatmap-snapshots.js';
import { generateHeatmapCells } from '../demos/lib/heatmapCellsData.js';
import { adaptHeatmapFrame, inferHeatmapGrid } from '../demos/lib/heatmapFrameAdapters.js';
import { canLog, factorInfo } from '../demos/lib/heatmapGrid.js';

const load = name => JSON.parse(readFileSync(new URL(`../demos/data/heatmap-${name}.json`, import.meta.url)));
const [synthetic] = generateHeatmapCells({seed: 1, xGapProbability: .02});
const [xyDense, xySparse, xyBounds] = load('numeric-xy');
// This source is inline in the cells demo rather than a JSON fixture.
const categorical = {
	schema: {fields: [{name: 'Method', type: 'string'}, {name: '2xx'}, {name: '4xx'}, {name: '5xx'}]},
	data: {values: [['GET', 'POST', 'DELETE'], [25, 18, 6], [4, 3, 0], [1, 0, 2]]},
};
const sources = {
	synthetic, snapshot1, snapshot2, classic: load('classic')[0], caddy: load('caddy')[0],
	classicLog: load('classic-log')[0], classicMemory: load('classic-memory')[0],
	otelClassic: load('otel-classic')[0], otelNhcb: load('otel-nhcb')[0],
	parity: load('parity')[0], parityZero: load('parity-zero')[0],
	categorical, timeseries: load('timeseries')[0], xyDense, xySparse, xyBounds,
};

const warmMs = 500, samples = 51;
console.log(`${process.release.name} ${process.version}; ${cpus()[0].model}`);
console.log(`inferHeatmapGrid(source, true); ${warmMs} ms warmup per source; ${samples} serial batches. Times are µs/call (batch means).`);
console.log('dataset\tinput slots\tY spacing\tY factor\tlog Y\tbatch\tp50\tp95');
for (const [name, source] of Object.entries(sources)) {
	const grid = inferHeatmapGrid(source, true);
	assert.deepEqual(grid, adaptHeatmapFrame(source, true).grid, name);
	const expected = grid.x.bins + grid.y.bins;
	const {values} = source.data;
	const slots = values[0].length * (source.schema.meta?.type === 'heatmap-cells' ? 1 : values.length - 1);
	const batch = source === synthetic ? 4 : 256;
	function sample() {
		let sum = 0;
		const start = performance.now();
		for (let i = 0; i < batch; i++) {
			const {x, y} = inferHeatmapGrid(source, true);
			sum += x.bins + y.bins;
		}
		const us = (performance.now() - start) * 1000 / batch;
		assert.equal(sum, expected * batch);
		return us;
	}
	const end = performance.now() + warmMs;
	do { sample(); } while (performance.now() < end);
	const times = Array.from({length: samples}, sample).sort((a, b) => a - b);
	const q = p => times[Math.ceil(p * samples) - 1].toFixed(2);
	const {y} = grid, spacing = y.ordinal ? 'ordinal' : y.factor != null ? 'geometric' : 'arithmetic';
	console.log([name, slots, spacing, factorInfo(y.factor)?.disp ?? '—', canLog(y), batch, q(.5), q(.95)].join('\t'));
}
