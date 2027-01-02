import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { asinh, assign, cmpObj, getMinMax, getMinMaxAsinh, hasData, numDigits, positiveIdxs, sinh } from '../src/utils.js';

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

	it('preserves negative zero when a new sample sets either extremum', () => {
		assert.deepEqual(getMinMax([1, null, -0], 0, 2), [-0, 1]);
		assert.deepEqual(getMinMax([-1, undefined, -0], 0, 2), [-1, -0]);
		assert.deepEqual(getMinMax(new Float32Array([1, NaN, -0]), 0, 2), [-0, 1]);
		assert.deepEqual(getMinMax(new Float64Array([-1, NaN, -0]), 0, 2), [-1, -0]);
	});

	it('agrees with a full scan for ascending and descending sparse log data', () => {
		const data = [null, -5, 0, 2, undefined, 7, null];
		for (const [values, order] of [[data, 1], [data.slice().reverse(), -1]]) {
			for (const sorted of [0, order])
				assert.deepEqual(getMinMax(values, 0, values.length - 1, sorted, true), [2, 7]);
		}
	});

	for (const Type of [Float32Array, Float64Array]) {
		it(`#1045 skips NaN at the edges of ${Type.name} scans`, () => {
			assert.deepEqual(getMinMax(new Type([NaN, 2, 5, 3]), 0, 3), [2, 5]);
			assert.deepEqual(getMinMax(new Type([2, NaN, 5]), 0, 2), [2, 5]);
			assert.deepEqual(getMinMax(new Type([NaN, 2, 5]), 0, 2, 1), [2, 5]);
			assert.deepEqual(getMinMax(new Type([2, 5, NaN]), 0, 2, 1), [2, 5]);
			assert.deepEqual(getMinMax(new Type([NaN, 5, 2]), 0, 2, -1), [2, 5]);
			assert.deepEqual(getMinMax(new Type([NaN, 4, 9]), 0, 2), [4, 9]);

			const ys = new Type([-8, NaN, NaN, 0, 2, NaN, 5, NaN, 12]);
			assert.deepEqual(getMinMax(ys, 1, 2), [Infinity, -Infinity]);
			assert.equal(hasData(ys, 1, 2), false);
			assert.equal(hasData(ys, 1, 3), true);
			assert.deepEqual(getMinMax(ys, 1, 7, 1, true), [2, 5]);
			assert.deepEqual(getMinMaxAsinh(ys, 1, 7), [0, 5, 2]);
		});
	}

	it('keeps plain NaN distinct from null and undefined', () => {
		assert.deepEqual(getMinMax([NaN, 2, 5], 0, 2), [NaN, NaN]);
		assert.deepEqual(getMinMax([2, 5, NaN], 0, 2, 1), [2, NaN]);
		assert.equal(hasData([null, undefined, NaN]), true);
		assert.equal(hasData([null, undefined]), false);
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
});
