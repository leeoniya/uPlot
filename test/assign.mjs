import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { assign } from '../src/utils.js';

describe('assign', () => {
	it('deep-merges plain objects', () => {
		assert.deepEqual(
			assign({ a: { x: 1, y: 1 } }, { a: { y: 2 } }),
			{ a: { x: 1, y: 2 } }
		);
	});

	it('replaces a plain object with a non-object value', () => {
		assert.deepEqual(assign({ a: { x: 1 } }, { a: 5 }), { a: 5 });
		assert.deepEqual(assign({ a: { x: 1 } }, { a: null }), { a: null });
		assert.deepEqual(assign({ a: { x: 1 } }, { a: [1, 2] }), { a: [1, 2] });

		let fn = () => 5;
		assert.equal(assign({ a: { x: 1 } }, { a: fn }).a, fn);
	});

	it('copies objects nested after primitives in arrays', () => {
		let shared = { v: 1 };
		let out = assign({}, { a: [0, shared] });

		assert.notEqual(out.a[1], shared);
		out.a[1].v = 2;
		assert.equal(shared.v, 1);
	});
});
