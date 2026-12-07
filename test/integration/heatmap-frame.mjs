import {it} from 'node:test';
import assert from 'node:assert/strict';
import '../../scripts/instrument.mjs';
import uPlot from '../../src/uPlot.js';
import {heatmapPlugin} from '../../demos/lib/heatmapPlugin.js';
import {installRasterCanvas} from '../helpers/heatmap-raster-canvas.mjs';
import {aggregateHeatmap} from '../../demos/lib/heatmapAggregation.js';

it('preserves fractional aggregateHeatmap bounds and uses the original columns', async t => {
	installRasterCanvas(t);
	const xs = [], ys = [];
	for (let i = 0; i <= 500; i++) {
		xs.push(1234.5 + i / 47);
		ys.push(-123.45 + i / 31);
	}
	const agg = aggregateHeatmap(xs, ys, 173, 259);
	const columns = agg.data[1].slice();
	const plugin = heatmapPlugin();
	const u = new uPlot({mode: 2, width: 400, height: 250, series: [{}, {}], plugins: [plugin]}, null, document.body);
	t.after(() => u.destroy());
	await new Promise(requestAnimationFrame);
	plugin.config({grid: agg.grid});
	u.setData(agg.data);
	await new Promise(requestAnimationFrame);

	assert.equal(u.data[1], agg.data[1]);
	columns.forEach((column, i) => assert.equal(u.data[1][i], column));
	const {x0, y0} = plugin.cellAt(0);
	const {x1, y1} = plugin.cellAt(agg.data[1][2].length - 1);
	assert.ok(Math.abs(x0 - xs[0]) < 1e-12);
	assert.ok(Math.abs(y0 - ys[0]) < 1e-12);
	assert.ok(Math.abs(x1 - xs.at(-1)) < 1e-12);
	assert.ok(Math.abs(y1 - ys.at(-1)) < 1e-12);
});
