import assert from 'node:assert/strict';
import {it} from 'node:test';
import {prepData as uplot} from '../../bench/uplot.mjs';
import {prepRows, prepArrayRows, prepDateRows, prepColumns, dashboardData, SERIES} from '../../bench/dashboard/common.mjs';
import {prepData as kendo} from '../../bench/dashboard/kendo.mjs';

// Fractional percentages, a zero and irregular minute spacing expose unit or indexing errors.
const packed = Object.freeze([7, 'epoch', 'idl', 'recv', 'send', 'writ', 'used', 'free',
	10000, 83.12345, 2, 87.95, 1, 25, 74, 10001, 99, 0, 0, 1, 50, 50, 10009, 80, 0, 3.4, 1, 25, 50]);
const [seconds, cpu, ram, tcp] = uplot(packed);
const expected = seconds.map((t, i) => [t * 1000, cpu[i], ram[i], tcp[i]]);
const sharedAxis = expected.map(([t, c, r, v]) => [t, c, r, v * 0.48]);
const fromPoints = series => series[0].map((p, i) => [+p.x, ...series.map(points => points[i].y)]);
const formats = {
	c3: columns => columns[0].slice(1).map((_, i) => columns.map(column => column[i + 1])),
	chartist: ({series}) => fromPoints(series.map(s => s.data)),
	'echarts-gl': series => series[0].map(([x], i) => [x, ...series.map(points => points[i][1])]),
	graph2d: items => items.filter((_, i) => i % 3 === 0).map(({x}, i) => [x, ...items.slice(i * 3, i * 3 + 3).map(p => p.y)]),
	nivo: series => fromPoints(series.map(s => s.data)),
	'observable-plot': rows => rows.map(({time, cpu, ram, scaledTcp}) => [time, cpu, ram, scaledTcp]),
	timechart: ({baseTime, series}) => fromPoints(series.map(s => s.data)).map(([t, ...ys]) => [baseTime + t, ...ys]),
	vertexa: traces => traces[0].x.map((x, i) => [x, ...traces.map(trace => trace.y[i])]),
	victory: fromPoints,
};
for (const [id, rowsOf] of Object.entries(formats)) {
	it(`${id}: prepares all plotted values with the original time spacing`, async () => {
		const {prepData} = await import(`../../bench/${id}.mjs`);
		const data = prepData(packed);
		assert.deepEqual(rowsOf(data), ['nivo', 'observable-plot', 'timechart'].includes(id) ? sharedAxis : expected);
		if (id === 'graph2d') assert.ok(data.every((item, i) => item.id === i));
	});
}

it('initializes each dashboard tile with its two middle rows', () => {
	const full = dashboardData();
	for (const [i, frame] of dashboardData(2).entries()) {
		const middle = column => column.slice(column.length / 2 - 1, column.length / 2 + 1);
		assert.deepEqual(frame.x, middle(full[i].x));
		assert.deepEqual(frame.ys, full[i].ys.map(middle));
	}
});

it('dashboard row, column and pair inputs preserve every timestamp and series value', () => {
	for (const count of [2, 300]) {
		const frame = dashboardData(count)[7];
		const rows = prepRows(frame), dated = prepDateRows(frame), arrays = prepArrayRows(frame), columns = prepColumns(frame), pairs = kendo(frame);
		assert.notEqual(columns.x, frame.x);
		for (const [s, {id}] of SERIES.entries()) {
			assert.notEqual(columns[id], frame.ys[s]);
			for (let i = 0; i < count; i++) {
				const x = frame.x[i], y = frame.ys[s][i];
				assert.deepEqual([rows[i].time, rows[i][id], columns.x[i], columns[id][i]], [x, y, x, y]);
				assert.ok(dated[i].time instanceof Date && pairs[s][i][0] instanceof Date);
				assert.deepEqual([+dated[i].time, dated[i][id], arrays[i][0], arrays[i][s + 1], +pairs[s][i][0], pairs[s][i][1]], [x, y, x, y, x, y]);
			}
		}
	}
});
