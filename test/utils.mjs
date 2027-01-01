import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { asinh, assign, cmpObj, getMinMax, numDigits, positiveIdxs, sinh } from '../src/utils.js';

describe('numeric helpers', () => {
	it('finds positive endpoints only inside the requested window', () => {
		const data = [8, null, -1, 0, 4, -2, 1, undefined, 0, 9];
		assert.deepEqual(positiveIdxs(data, 1, 8), [4, 6]);
		assert.deepEqual(positiveIdxs(data, 4, 5), [4, 4]);
		assert.deepEqual(positiveIdxs(data, 1, 3), [-1, -1]);
		assert.deepEqual(getMinMax(data, 1, 8), [-2, 4]);
		assert.deepEqual(getMinMax(data, 1, 8, 0, true), [1, 4]);
		assert.deepEqual(getMinMax(data, 1, 3, 0, true), [Infinity, -Infinity]);
	});

	it('agrees with a full scan for ascending and descending sparse log data', () => {
		const data = [null, -5, 0, 2, undefined, 7, null];
		for (const [values, order] of [[data, 1], [data.slice().reverse(), -1]]) {
			for (const sorted of [0, order])
				assert.deepEqual(getMinMax(values, 0, values.length - 1, sorted, true), [2, 7]);
		}
	});

	it('uses a unit linear threshold by default in both directions', () => {
		for (const v of [-10, -.5, 0, .5, 10]) {
			assert.equal(asinh(v), Math.asinh(v));
			assert.equal(sinh(v), Math.sinh(v));
		}
	});

	it('counts decimal digits without the sign at integer boundaries', () => {
		for (const n of [0, 9, 10, 99, 100, 999999999, 1000000000, 2147483647, -2147483648])
			assert.equal(numDigits(n), String(Math.abs(n)).length, String(n));
	});
});

describe('option helpers', () => {
	it('compares the requested keys without requiring an exact key set', () => {
		const opts = { show: true, width: 2 };
		assert.equal(cmpObj(opts, { ...opts, fill: 'red' }), true);
		assert.equal(cmpObj(opts, { ...opts, width: 3 }), false);
		assert.equal(cmpObj(opts, { show: true }), false);
	});

	it('copies options and typed arrays from another realm but retains class instances', () => {
		const source = runInNewContext('({ nested: { data: new Float32Array([1, 2]) }, instance: new class {} })');
		const result = assign({}, source);
		assert.notEqual(result.nested, source.nested);
		assert.notEqual(result.nested.data.buffer, source.nested.data.buffer);
		assert.deepEqual([...result.nested.data], [1, 2]);
		assert.equal(result.instance, source.instance);
	});

	it('merges nested options without sharing typed array storage or accepting prototype keys', () => {
		const source = JSON.parse('{"__proto__":{"outer":true},"points":{"__proto__":{"inner":true},"size":4}}');
		source.series = [null, { values: new Float32Array([1, 2]) }];
		const target = { width: 5 };
		assert.equal(assign(target, source), target);
		assert.equal(Object.getPrototypeOf(target), Object.prototype);
		assert.equal(Object.getPrototypeOf(target.points), Object.prototype);
		assert.deepEqual(target, { width: 5, points: { size: 4 }, series: [null, { values: new Float32Array([1, 2]) }] });
		target.series[1].values[0] = 9;
		assert.equal(source.series[1].values[0], 1);
	});

	it('replaces nested options with non-object values instead of merging into them', () => {
		assert.deepEqual(assign({ range: { min: { soft: 5 } } }, { range: null }), { range: null });
		assert.deepEqual(assign({ points: { size: 4 } }, { points: false }), { points: false });
		assert.deepEqual(assign({ label: { text: 'a' } }, { label: 'hi' }), { label: 'hi' });
		assert.deepEqual(assign({ range: { min: 0 } }, { range: [0, 10] }), { range: [0, 10] });
	});

	it('deep-copies containers that follow primitive array entries', () => {
		const source = { series: [null, 1, { points: { size: 4 } }, new Float32Array([1, 2])] };
		const result = assign({}, source);
		assert.notEqual(result.series[2], source.series[2]);
		assert.notEqual(result.series[2].points, source.series[2].points);
		assert.notEqual(result.series[3].buffer, source.series[3].buffer);
		result.series[2].points.size = 9;
		result.series[3][0] = 9;
		assert.equal(source.series[2].points.size, 4);
		assert.equal(source.series[3][0], 1);
	});
});
