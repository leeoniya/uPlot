import assert from 'node:assert/strict';
import {it} from 'node:test';
import {checksumContext, rasterSignature} from '../../scripts/bench-heatmap-checksum-canvas.mjs';
import {pixelWinners} from '../../scripts/bench-heatmap-lookup-oracle.mjs';
import {heatmapPlugin} from '../../demos/lib/heatmapPlugin.js';
import uPlot from '../../src/uPlot.js';

it('validates the submitted raster and pixel winners on the auxiliary benchmark canvas', async t => {
	const proto = HTMLCanvasElement.prototype, original = proto.getContext;
	proto.getContext = checksumContext;
	t.after(() => { proto.getContext = original; });
	const axis = bins => ({start: 0, step: 1, align: 1, bins});
	const frame = {grid: {x: axis(6), y: axis(1)}, data: [null, [[0, 1, 2, 3], [0, 0, 0, 0], [1, 9, 1, 1]]]};
	const plugin = heatmapPlugin({colors: ['#0000ff', '#ff0000']});
	const u = new uPlot({mode: 2, width: 3, height: 1, pxRatio: 1, padding: [0, 0, 0, 0],
		axes: [{show: false}, {show: false}], series: [{}, {}], legend: {show: false},
		scales: {x: {range: [0, 6]}, y: {range: [0, 1]}}, plugins: [plugin]}, null, document.body);
	t.after(() => u.destroy());
	plugin.config({grid: frame.grid});
	u.setData(frame.data);
	await Promise.resolve();
	const {ctx} = u;
	assert.deepEqual(rasterSignature(ctx).slice(0, 4), [3, 1, 1, 2]);
	assert.deepEqual([...ctx.upload.image.data.slice(0, 12)], [255, 0, 0, 255, 0, 0, 255, 255, 0, 0, 0, 0]);
	const winner = pixelWinners(u, frame);
	// Not nearest-cell hover: a larger count owns the whole pixel, ties keep the first source.
	for (const [px, id] of [[.1, 1], [1.9, 2], [2.5, null], [3, null], [-1, null]]) {
		assert.equal(winner(px, .5), id);
		Object.assign(u.cursor, {left: px, top: .5});
		assert.equal(u.series[1].dataIdx(u, 1), id);
	}
	ctx.upload.image.data.fill(0);
	assert.throws(() => rasterSignature(ctx), /transparent/);
	ctx.clearRect(0, 0, 3, 1);
	assert.throws(() => rasterSignature(ctx), /No heatmap bitmap/);
});
