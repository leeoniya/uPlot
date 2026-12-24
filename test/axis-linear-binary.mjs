import { it } from 'node:test';
import assert from 'node:assert/strict';
import '../scripts/instrument.mjs';
import uPlot from '../src/uPlot.js';

function chart(values, axis, scale = {}, height = 200) {
	return new uPlot({
		width: 400, height, pxRatio: 1, padding: [0, 0, 0, 0],
		legend: {show: false}, cursor: {show: false},
		scales: {x: {time: false}, y: {axis: 1, ...scale}},
		axes: [{show: false}, {size: 60, ...axis}], series: [{}, {}],
	}, [[0, 1], values], document.body);
}

function check(u, values) {
	const ticks = u.axes[1]._splits;
	assert.ok(ticks.length > 1);
	const step = ticks[1] - ticks[0];
	assert.ok(Number.isInteger(Math.log2(step)), 'tick step must be a power of two');
	assert.deepEqual([ticks[0], ticks.at(-1)], [u.scales.y.min, u.scales.y.max]);
	assert.ok(ticks[0] <= values[0] && ticks.at(-1) >= values[1]);
	for (let i = 1; i < ticks.length; i++)
		assert.equal(ticks[i] - ticks[i - 1], step);
	const [a, b] = values;
	assert.ok(Math.abs(u.valToPos((a+b)/2, 'y') - (u.valToPos(a, 'y') + u.valToPos(b, 'y'))/2) < 1e-8);
}

for (const values of [[4,3070], [-3000,-15], [-1020,2050], [-.125,.75], [9.7,10.1], [0,0]]) {
	it('fits binary linear ticks to ' + values, async () => {
		const u = chart(values, {tickBase: 2});
		try {
			await Promise.resolve();
			check(u, values);
			u.setSize({width:400, height:310});
			await Promise.resolve();
			check(u, values);
		} finally { u.destroy(); }
	});
}

it('preserves the requested interval count while fitting binary increments', async () => {
	const u = chart([4,3070], {tickBase: 2, exact: true});
	try {
		await Promise.resolve();
		assert.deepEqual(u.axes[1]._splits, [0,1024,2048,3072,4096]);
	} finally { u.destroy(); }
});

it('does not override the user’s explicit tick increments or range', async () => {
	const u = chart([4,3070], {tickBase: 2, incrs: [1000]}, {range:[0,4000]});
	try {
		await Promise.resolve();
		assert.deepEqual(u.axes[1]._splits, [0,1000,2000,3000,4000]);
	} finally { u.destroy(); }
});

it('preserves ordinary decimal ticks when the option is absent', async () => {
	const u = chart([4,3070], {});
	try {
		await Promise.resolve();
		assert.deepEqual(u.axes[1]._splits, [0,1000,2000,3000,4000]);
	} finally { u.destroy(); }
});

it('uses binary steps inside user-supplied bounds without changing them', async () => {
	const u = chart([4,3070], {tickBase: 2}, {range:[3,3074]});
	try {
		await Promise.resolve();
		assert.deepEqual([u.scales.y.min,u.scales.y.max], [3,3074]);
		const ticks = u.axes[1]._splits;
		assert.ok(ticks.length >= 2 && ticks.every(v => v >= 3 && v <= 3074));
		assert.ok(Number.isInteger(Math.log2(ticks[1] - ticks[0])));
	} finally { u.destroy(); }
});

it('does not change logarithmic tick placement or transformed coordinates', async () => {
	const scale = {distr: 3, log: 10, range: [1,1000]};
	const a = chart([1,1000], {}, scale);
	const b = chart([1,1000], {tickBase: 2}, scale);
	try {
		await Promise.resolve();
		assert.deepEqual(a.axes[1]._splits, b.axes[1]._splits);
		assert.equal(a.valToPos(10, 'y'), b.valToPos(10, 'y'));
	} finally { a.destroy(); b.destroy(); }
});
