import { it } from 'node:test';
import assert from 'node:assert/strict';
import '../scripts/instrument.mjs';
import uPlot from '../src/uPlot.js';

function chart(t, opts) {
	const u = new uPlot({ width: 400, height: 200, ...opts });
	t.after(() => u.destroy());
	u.batch(() => {});
	return u;
}

it('fills required slots without filling optional holes', t => {
	const u = chart(t, { series: Array(1), axes: Array(3), tooltips: [], drawOrder: [] });
	assert.equal(u.series[0].scale, 'x');
	assert.equal(u.axes[0].scale, 'x');
	assert.equal(u.axes[1].scale, 'y');
	assert.equal(u.axes.length, 3);
	assert.equal(2 in u.axes, false);
	assert.equal(u.tooltips.length, 1);
	assert.equal(u.tooltip.show, false);
});

it('derives point defaults from the series width and preserves explicit overrides', t => {
	const u = chart(t, { series: [{}, { width: 0.5 }, { width: 1.5624 }] });
	u.addSeries({ width: 2, points: { size: 9, width: 0, space: 4 } });
	const dims = ({ points: p }) => [p.size, p.width, p.space];
	assert.deepEqual(dims(u.series[1]), [5, 1, 10]);
	assert.deepEqual(dims(u.series[2]), [6.125, 1.225, 12.25]);
	assert.deepEqual(dims(u.series[3]), [9, 0, 4]);
});

it('keeps the same property order for common overrides and added series', t => {
	const opts = { label: 'A', width: 2, stroke: 'red', dash: [2, 4], points: { size: 7 } };
	const u = chart(t, {
		series: [{}, opts, { dash: [3, 5], stroke: 'blue', fill: 'green', label: 'B' }],
		axes: [{}, { size: 42, label: 'A' }, { label: 'B', values: () => [], size: 50 }],
	});
	u.addSeries(opts);
	const [, a, b, added] = u.series;
	assert.deepEqual(Object.keys(a), Object.keys(b));
	assert.deepEqual(Object.keys(a), Object.keys(added));
	assert.deepEqual(Object.keys(u.axes[1]), Object.keys(u.axes[2]));
	assert.deepEqual(added.dash, opts.dash);
	assert.notEqual(added.dash, opts.dash);
	assert.equal(added.points.show, a.points.show);
	assert.equal(added.points.size, 7);
	assert.notEqual(added.points, a.points);
	assert.notEqual(added.points, opts.points);
	assert.deepEqual(opts.points, { size: 7 });
});


it('keeps the same axis property order with emphasis and exponent ticks', t => {
	const u = chart(t, {
		series: [{}, {}],
		data: [[0, 3600], [1, 100]],
		scales: { y: { distr: 3 } },
		axes: [{ emph: { show: true } }, {}, { side: 1, logExp: true }],
	});
	const [emph, plain, log] = u.axes;
	assert.deepEqual(Object.keys(emph), Object.keys(plain));
	assert.deepEqual(Object.keys(log), Object.keys(plain));
});

it('keeps data series keys stable when drawing bars, asinh scales and bands', t => {
	const u = chart(t, {
		scales: { x: { time: false }, z: { distr: 4 } },
		series: [{}, {}, {}],
		bands: [{ series: [1, 2], fill: 'blue' }],
	});
	u.addSeries({ scale: 'z', paths: uPlot.paths.bars(), fill: 'red' });
	const [, upper, lower, bars] = u.series;
	const keys = Object.keys(upper);
	assert.deepEqual(Object.keys(bars), keys);
	assert.equal('path' in bars, false);
	assert.equal('clip' in bars, false);

	u.batch(() => u.setData([[0, 2, 3], [4, 5, 6], [1, 2, 3], [8, -2, 4]]));
	assert.equal('_barSpan' in bars, false);
	assert.equal(bars.minAbs, 2);
	assert.equal(upper._band, 0);
	assert.equal(upper._bandFill, -1);
	assert.ok(lower._bandClip);
	for (const s of [upper, lower, bars])
		assert.deepEqual(Object.keys(s), keys);
});

it('merges nested overrides without sharing mutable defaults', t => {
	const opts = {
		axes: [{ grid: { width: 3 }, nice: { first: true } }],
		cursor: { dataIdx: () => null, drag: { x: false } },
		tooltips: [{ markers: { show: false } }, {}],
	};
	const a = chart(t, opts), b = chart(t, opts);
	assert.equal(a.axes[0].nice.dst, true);
	assert.equal(a.axes[0].grid.width, 3);
	assert.equal(a.axes[0].ticks.width, 2);
	assert.equal(a.axes[1].grid.width, 2);
	for (const key of ['grid', 'ticks', 'border', 'nice']) {
		assert.notEqual(a.axes[0][key], a.axes[1][key]);
		assert.notEqual(a.axes[0][key], b.axes[0][key]);
	}
	for (const key of ['points', 'bind', 'drag', 'focus', 'hover'])
		assert.notEqual(a.cursor[key], b.cursor[key]);
	assert.notEqual(a.cursor.hover.skip, b.cursor.hover.skip);
	assert.equal(a.cursor.drag.click, b.cursor.drag.click);
	assert.equal(a.cursor.focus.dist, b.cursor.focus.dist);
	assert.equal(a.cursor.drag.y, false);
	assert.equal(a.tooltip.markers.show, false);
	assert.equal(a.tooltips[1].markers.show, true);
	assert.equal(a.legend.markers.show, true);
	assert.notEqual(a.legend.markers, b.legend.markers);
});

it('ignores mode 2 slot zero and creates independent facets for each series', t => {
	const u = chart(t, { mode: 2, series: [{ label: 'ignored' }, {}, {}] });
	assert.equal(u.series[0].label, undefined);
	assert.equal(u.cursor.drag.y, true);
	u.addSeries({});
	const facets = u.series.slice(1).map(s => s.facets);
	assert.equal(new Set(facets.flat()).size, 6);
	for (const pair of facets)
		assert.deepEqual(pair.map(f => f.scale), ['x', 'y']);
});
