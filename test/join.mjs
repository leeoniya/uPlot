import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { join } from '../src/utils.js';

const NULL_REMOVE = 0;
const NULL_RETAIN = 1;
const NULL_EXPAND = 2;

function referenceJoin(tables, nullModes) {
	const aligned = [...new Set(tables.flatMap(([xs]) => Array.from(xs)))].sort((a, b) => a - b);
	const data = [aligned];
	const header = tables[0][0];
	const matching = tables.every(([xs]) => xs.length === header.length && xs.every((x, i) => x === header[i]));

	for (const [ti, [xs, ...series]] of tables.entries()) {
		for (const [si, ys] of series.entries()) {
			const vals = aligned.map(x => ys[xs.indexOf(x)]);
			const mode = nullModes?.[ti][si + 1];

			if (mode == NULL_REMOVE) {
				data.push(vals.map(v => v === null ? undefined : v));
				continue;
			}

			if (!matching && mode == NULL_EXPAND) {
				for (let i = 1; i < vals.length; i++) {
					if (vals[i] === undefined && vals[i - 1] === null)
						vals[i] = null;
				}
				for (let i = vals.length - 2; i >= 0; i--) {
					if (vals[i] === undefined && vals[i + 1] === null)
						vals[i] = null;
				}
			}

			data.push(vals);
		}
	}

	return data;
}

describe('join', () => {
	it('uses the cheap path for identical X values and retains column references', () => {
		const xs = new Float64Array([1, 2, 3]);
		const ys1 = [10, null, undefined];
		const ys2 = new Float32Array([40, NaN, 60]);
		const result = join([[xs, ys1], [xs.slice(), ys2]]);
		assert.deepStrictEqual(result, [xs, ys1, ys2]);
		assert.equal(result[0], xs);
		assert.equal(result[1], ys1);
		assert.equal(result[2], ys2);
	});

	it('preserves row alignment and references for matching sparse X columns', () => {
		for (const xs of [[null, undefined, null], [null, 2, null], [1, null, 3]]) {
			const a = [10, 20, 30], b = [40, 50, 60];
			const result = join([[xs, a], [xs.slice(), b]]);
			assert.equal(result[0], xs);
			assert.equal(result[1], a);
			assert.equal(result[2], b);
			assert.deepEqual(result.slice(1), [[10, 20, 30], [40, 50, 60]]);
		}
	});

	it('never inspects Y on matching X for default, Retain, Expand, or typed Remove', () => {
		const unreadable = column => new Proxy(column, {
			get: () => assert.fail('read an unchanged Y column'),
			has: () => assert.fail('probed an unchanged Y column'),
		});
		const xs = [1, 2, 3];
		const ys = unreadable([null, undefined, 0]);
		const typed = unreadable(new Float64Array([0, NaN, 2]));
		for (const otherX of [xs, xs.slice()]) {
			const tables = [[xs, ys, ys], [otherX, typed]];
			for (const modes of [undefined, [[1, NULL_RETAIN, NULL_EXPAND], [1, NULL_REMOVE]]]) {
				const result = join(tables, modes);
				assert.equal(result[0], xs);
				assert.equal(result[1], ys);
				assert.equal(result[2], ys);
				assert.equal(result[3], typed);
			}
		}
	});

	it('Remove needs at most one probe and no copy for a null-free matching Y column', () => {
		const xs = [1, 2, 3, 4];
		const reads = new Uint8Array(xs.length);
		class Column extends Array {
			static get [Symbol.species]() { assert.fail('copied a null-free Y column'); }
		}
		const ys = new Proxy(Column.of(0, undefined, NaN, 3), {
			get(target, key, receiver) {
				if (typeof key === 'string' && /^\d+$/.test(key))
					assert.ok(++reads[key] <= 1, 'read a null-free Y value more than once');
				return Reflect.get(target, key, receiver);
			},
		});
		assert.equal(join([[xs, ys], [xs, ys]], [[1, NULL_REMOVE], [1, NULL_RETAIN]])[1], ys);
	});

	it('applies all three modes independently to one table without mutating a shared Y column', () => {
		const xs = [1, 2, 3, 4, 5, 6, 7];
		const ys = Object.freeze([undefined, undefined, null, undefined, undefined, 0, undefined]);
		const table = Object.freeze([xs, ys, ys, ys]);
		const result = join([table], [[NULL_RETAIN, NULL_REMOVE, NULL_RETAIN, NULL_EXPAND]]);
		assert.deepStrictEqual(result, [xs,
			[undefined, undefined, undefined, undefined, undefined, 0, undefined],
			ys,
			ys,
		]);
		assert.equal(result[0], xs);
		assert.notEqual(result[1], ys);
		assert.equal(result[2], ys);
		assert.equal(result[3], ys);
	});

	it('reuses unchanged columns when matching tables have different modes', () => {
		const xs = [1, 2, 3, 4];
		const typed = new Float32Array([1, NaN, 3, 4]);
		const unchanged = [null, 0, undefined, 4];
		const ys = Object.freeze([null, 2, null, undefined]);
		const tables = [[xs, typed, ys], [xs.slice(), unchanged, ys]];
		const result = join(tables, [[NULL_RETAIN, NULL_REMOVE, NULL_EXPAND], [NULL_RETAIN, NULL_EXPAND, NULL_REMOVE]]);
		assert.deepStrictEqual(result, [xs, typed, ys, unchanged, [undefined, 2, undefined, undefined]]);
		assert.equal(result[0], xs);
		assert.equal(result[1], typed);
		assert.equal(result[2], ys);
		assert.equal(result[3], unchanged);
	});

	it('reorders identical unordered headers without expanding existing undefined values', () => {
		const xs = [3, 1, 4, 2];
		const ys = [30, undefined, undefined, null];
		const tables = [[xs, ys], [xs, ys]];
		const before = structuredClone(tables);
		assert.deepStrictEqual(join(tables, [[NULL_RETAIN, NULL_EXPAND], [NULL_RETAIN, NULL_REMOVE]]), [
			[1, 2, 3, 4], [undefined, null, 30, undefined], [undefined, undefined, 30, undefined],
		]);
		assert.deepStrictEqual(tables, before);
	});

	it('sorts identical unsorted X columns with their Y values', () => {
		assert.deepStrictEqual(join([
			[[3, 1, 2], [30, 10, 20]],
			[[3, 1, 2], [33, 11, 22]],
		]), [
			[1, 2, 3],
			[10, 20, 30],
			[11, 22, 33],
		]);
	});

	it('sorts differing unsorted X columns before merging', () => {
		assert.deepStrictEqual(join([
			[[5, 1, 3], [50, 10, 30]],
			[[4, 3, 2], [40, 33, 20]],
		]), [
			[1, 2, 3, 4, 5],
			[10, undefined, 30, undefined, 50],
			[undefined, 20, 33, 40, undefined],
		]);
	});

	it('supports typed X and Y columns', () => {
		const xs1 = new Float64Array([1, 3]);
		const ys1 = new Float32Array([10, 30]);
		const xs2 = new Float64Array([2, 3]);
		const ys2 = new Float32Array([20, 33]);
		assert.deepStrictEqual(join([[xs1, ys1], [xs2, ys2]]), [
			[1, 2, 3],
			[10, undefined, 30],
			[undefined, 20, 33],
		]);
	});

	it('aligns multiple series from partially overlapping tables', () => {
		assert.deepStrictEqual(join([
			[[1, 3, 5], [10, 30, 50], [11, 31, 51]],
			[[2, 3, 6], [20, 33, 60]],
			[[1, 4, 6], [101, 40, 66]],
		]), [
			[1, 2, 3, 4, 5, 6],
			[10, undefined, 30, undefined, 50, undefined],
			[11, undefined, 31, undefined, 51, undefined],
			[undefined, 20, 33, undefined, undefined, 60],
			[101, undefined, undefined, 40, undefined, 66],
		]);
	});


	it('aligns dense and sparse tables with independent null modes', () => {
		const xs = Float64Array.from({length: 256}, (_, i) => i + 0.5);
		const tables = [
			[xs, xs],
			[[1.5, 127.5, 255.5], [10, null, 20], [null, 30, 40]],
			[[3.5, 5.5], [50, 60]],
			[[0.5, 63.5, 95.5, 254.5], [70, 80, 90, 100]],
		];
		const modes = [
			[NULL_RETAIN, NULL_RETAIN],
			[NULL_RETAIN, NULL_EXPAND, NULL_REMOVE],
			[NULL_RETAIN, NULL_RETAIN],
			[NULL_RETAIN, NULL_RETAIN],
		];
		assert.deepStrictEqual(join(tables, modes), referenceJoin(tables, modes));
	});

	it('keeps last-index alignment for repeated X values', () => {
		assert.deepStrictEqual(join([
			[[1, 2, 2, 4], [10, 20, 21, 40]],
			[[2, 3], [22, 30]],
		]), [
			[1, 2, 2, 3, 4],
			[10, undefined, 21, undefined, 40],
			[undefined, undefined, 22, 30, undefined],
		]);
	});

	it('keeps Y values with their X keys when the order sample misses a swap', () => {
		const xs = Array.from({ length: 400 }, (_, i) => i);
		[xs[5], xs[6]] = [xs[6], xs[5]];
		const ys = xs.map(x => x * 10);
		const [x, y] = join([[xs, ys], [[-1], [42]]]);
		assert.equal(y[x.indexOf(5)], 50);
		assert.equal(y[x.indexOf(6)], 60);
	});

	it('retains explicit nulls and leaves alignment gaps undefined by default', () => {
		assert.deepStrictEqual(join([
			[[1, 3, 5], [null, undefined, 50]],
			[[2, 4], [20, null]],
		]), [
			[1, 2, 3, 4, 5],
			[null, undefined, undefined, undefined, 50],
			[undefined, 20, undefined, null, undefined],
		]);
	});

	it('applies null modes independently to each series', () => {
		const tables = [
			[[1, 3, 5, 7], [10, null, 50, 70], [null, 30, null, 70], [10, null, 50, 70]],
			[[2, 4, 6], [20, 40, 60]],
		];
		assert.deepStrictEqual(join(tables, [
			[NULL_RETAIN, NULL_RETAIN, NULL_REMOVE, NULL_EXPAND],
			[NULL_RETAIN, NULL_RETAIN],
		]), [
			[1, 2, 3, 4, 5, 6, 7],
			[10, undefined, null, undefined, 50, undefined, 70],
			[undefined, undefined, 30, undefined, undefined, undefined, 70],
			[10, null, null, null, 50, undefined, 70],
			[undefined, 20, undefined, 40, undefined, 60, undefined],
		]);
	});

	it('expands nulls through adjacent undefined values and alignment gaps in both directions', () => {
		assert.deepStrictEqual(join([
			[[1, 3, 4, 7], [10, undefined, null, 70]],
			[[2, 3, 5, 6], [20, 30, 50, 60]],
		], [
			[NULL_RETAIN, NULL_EXPAND],
			[NULL_RETAIN, NULL_RETAIN],
		]), [
			[1, 2, 3, 4, 5, 6, 7],
			[10, null, null, null, null, null, 70],
			[undefined, 20, 30, undefined, 50, 60, undefined],
		]);
	});

	it('handles empty tables, empty series, and disjoint ranges', () => {
		assert.deepStrictEqual(join([
			[[], []],
			[[1, 2], [10, 20]],
			[[5, 6], [50, 60]],
		]), [
			[1, 2, 5, 6],
			[undefined, undefined, undefined, undefined],
			[10, 20, undefined, undefined],
			[undefined, undefined, 50, 60],
		]);
	});

	it('merges many tables through the same sorted path', () => {
		const tables = Array.from({ length: 100 }, (_, ti) => [
			[ti, ti + 100],
			[ti * 10, ti * 10 + 1],
		]);
		assert.deepStrictEqual(join(tables), referenceJoin(tables));
	});

	it('matches a reference outer join across randomized matching and differing headers and null modes', () => {
		let seed = 0x12345678;
		const random = () => {
			seed = Math.imul(seed ^ seed >>> 15, 1 | seed);
			seed ^= seed + Math.imul(seed ^ seed >>> 7, 61 | seed);
			return ((seed ^ seed >>> 14) >>> 0) / 4294967296;
		};

		const makeXs = () => {
			let x = Math.floor(random() * 3);
			return Array.from({ length: Math.floor(random() * 20) }, () => x += 1 + Math.floor(random() * 3));
		};
		const makeYs = xs => xs.map(() => {
			const pick = Math.floor(random() * 6);
			return pick == 0 ? null : pick == 1 ? undefined : Math.floor(random() * 100);
		});

		for (let caseIdx = 0; caseIdx < 100; caseIdx++) {
			const tables = [];
			const nullModes = [];
			const tableCount = 1 + Math.floor(random() * 6);

			for (let ti = 0; ti < tableCount; ti++) {
				const xs = ti > 0 && caseIdx % 2 == 0 ? tables[0][0].slice() : makeXs();
				tables.push([xs, makeYs(xs), makeYs(xs)]);
				nullModes.push([NULL_RETAIN, Math.floor(random() * 3), Math.floor(random() * 3)]);
			}

			const expected = referenceJoin(tables, nullModes);
			assert.deepStrictEqual(join(tables, nullModes), expected, `case ${caseIdx}`);
		}
	});

	it('does not mutate input tables or columns', () => {
		const tables = [
			[[1, 3], [10, null]],
			[[2, 3], [20, 30]],
		];
		const before = structuredClone(tables);
		join(tables, [[NULL_RETAIN, NULL_EXPAND], [NULL_RETAIN, NULL_RETAIN]]);
		assert.deepStrictEqual(tables, before);
	});
});
