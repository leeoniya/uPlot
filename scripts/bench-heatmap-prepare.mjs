// node scripts/bench-heatmap-prepare.mjs [positive|sparse|signed|borrowed]
import assert from 'node:assert/strict';
import { getHeapStatistics } from 'node:v8';
import { heatmapPlugin } from '../demos/lib/heatmapPlugin.js';
import { bindPreparation, generatedFixture } from './bench-heatmap-frames.mjs';

const kind = process.argv[2] ?? 'positive';
assert(['positive', 'sparse', 'signed', 'borrowed'].includes(kind));
const {frame: {grid, data}} = generatedFixture(2569, kind === 'signed', kind === 'signed');
let facets = data[1];
if (kind === 'sparse') facets = facets.map(col => col.filter((_, i) => !(i & 1)));
if (kind === 'borrowed') {
	const {start, factor, bins} = grid.y;
	facets = [facets[0], Uint16Array.from(facets[1], v => Math.round(Math.log(v / start) / Math.log(factor))), facets[2]];
	grid.y = {start: 0, step: 1, bins, align: 1};
}
const colors = Array.from({length: 24}, (_, i) => `hsl(${i * 15} 100% 50%)`);
const plugin = heatmapPlugin({colors: () => colors});
const u = bindPreparation(plugin, kind === 'signed' ? 4 : kind === 'borrowed' ? 1 : 3);
plugin.config({grid});
const update = () => u.setData([null, facets.slice()]);
for (let i = 0; i < 20; i++) update();
const ms = [], frames = 40;
const before = getHeapStatistics().total_allocated_bytes;
for (let i = 0; i < frames; i++) {
	const start = performance.now();
	update();
	ms.push(performance.now() - start);
}
const after = getHeapStatistics().total_allocated_bytes;
assert.equal(u.data[1][0], facets[0]);
ms.sort((a, b) => a - b);
console.log({kind, cells: facets[0].length, frames, medianMs: (ms[frames / 2 - 1] + ms[frames / 2]) / 2,
	allocatedKiBPerFrame: before == null ? null : (after - before) / frames / 1024});
