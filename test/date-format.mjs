import { it } from 'node:test';
import assert from 'node:assert/strict';
import '../scripts/instrument.mjs';
import uPlot from '../src/uPlot.js';

it('formats all 24 hours on a 12-hour clock without masking an invalid date', () => {
	const stamp = uPlot.fmtDate('{h}:{mm}{aa}');
	for (let h = 0; h < 24; h++)
		assert.equal(stamp(new Date(2024, 0, 1, h, 5)), `${h % 12 || 12}:05${h < 12 ? 'am' : 'pm'}`);
	assert.equal(uPlot.fmtDate('{h}')(new Date(NaN)), 'NaN');
});

it('compiles a static time-axis template once with the chart formatter', async () => {
	let axisCompiles = 0;
	const u = new uPlot({
		width: 500, height: 300,
		cursor: { show: false },
		fmtDate: tpl => {
			if (tpl == 'axis') axisCompiles++;
			return d => `${tpl}:${d.getTime()}`;
		},
		axes: [{ values: 'axis', splits: () => [1, 2] }],
		series: [{ value: 'legend' }, {}],
	}, [[1, 2], [10, 20]], document.body);
	try {
		await Promise.resolve();
		assert.deepEqual(u.axes[0]._values, ['axis:1000', 'axis:2000']);
		u.setLegend({ idx: 1 });
		assert.equal(u.legend.values[0]._, 'legend:2000');
		u.redraw(false, true);
		await Promise.resolve();
		assert.equal(axisCompiles, 1);
	}
	finally { u.destroy(); }
});
