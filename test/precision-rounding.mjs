import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import '../scripts/instrument.mjs';
import { incrRound, incrRoundUp, incrRoundDn, roundDec, rangeNum, rangeLog, rangeAsinh, fixedDec } from '../src/utils.js';
import { numIncrs } from '../src/opts.js';


const rounders = [incrRound, incrRoundUp, incrRoundDn];

// Historical fixtures now exercise grid-aware rounding without a private cleanup helper.
describe('precision: increment and decimal rounding', () => {
	// Maintainer-provided expected results, not snapshots of the current implementation:
	// https://github.com/leeoniya/uPlot/issues/771#issuecomment-1340294297
	for (const [value, increment, expected] of [
		[-0.6, 0.1, [-0.6, -0.6, -0.6]],
		[-0.6, 0.2, [-0.6, -0.6, -0.6]],
		[-0.7, 0.1, [-0.7, -0.7, -0.7]],
		[-0.7, 0.2, [-0.8, -0.6, -0.8]],
	]) {
		it(`#771 rounds ${value} by ${increment} before and after integer snapping`, () => {
			assert.deepEqual(rounders.map(round => round(value, increment)), expected);
		});
	}

	// Derived cases: positive counterparts and a quotient with multiplication residue.
	for (const [value, increment, expected] of [
		[0.6, 0.1, [0.6, 0.6, 0.6]],
		[0.6, 0.2, [0.6, 0.6, 0.6]],
		[0.7, 0.1, [0.7, 0.7, 0.7]],
		[0.7, 0.2, [0.8, 0.8, 0.6]],
		[0.3, 0.1, [0.3, 0.3, 0.3]],
	]) {
		it(`preserves the derived signed-grid contract for ${value} / ${increment}`, () => {
			assert.deepEqual(rounders.map(round => round(value, increment)), expected);
		});
	}

	// The input is the fixFloat comment's example in b2433b4. The increment is derived.
	// https://github.com/leeoniya/uPlot/commit/b2433b4c2de735e88917f7cfefcfe24b0aa0f3e9
	it('b2433b4 cleans 17999.204999999998 on a 0.001 grid', () => {
		assert.deepEqual(rounders.map(round => round(17999.204999999998, 0.001)), [17999.205, 17999.205, 17999.205]);
	});

	it('b2433b4 preserves tiny decimal increments instead of rounding to 14 places', () => {
		for (const value of [1e-15, 1e-20, 1e-24, 1e-32, 2.5e-32]) {
			assert.ok(numIncrs.includes(value));
			assert.ok(fixedDec.has(value));
			for (const sign of [-1, 1])
				for (const round of rounders)
					assert.equal(round(sign * value, value), sign * value);
		}
	});

	it('b2433b4 cleans the exponent-form residue from its source comment', () => {
		// Use the literal: Math.pow(10, -24) varies between JavaScript engines.
		for (const round of rounders)
			assert.equal(round(1.0000000000000001e-24, 1e-25), 1e-24);
	});

	it('b2433b4 generates canonical decimal increments and precision metadata', () => {
		// Independent decimal literals/metadata, including the 2.5 multiplier's extra digit.
		for (const [value, places] of [[1e-24, 24], [2.5e-24, 25], [2.5e-3, 4], [0.25, 2], [2.5, 1], [25, 0]]) {
			assert.ok(numIncrs.includes(value));
			assert.equal(fixedDec.get(value), places);
		}
	});

	// Derived decimal tie cases for the half-away-from-zero contract added in c801838d.
	// https://github.com/leeoniya/uPlot/commit/c801838d4611eec62a532b5b728c72ee8a5cf4d0
	it('c801838d rounds decimal ties away from zero on both signs', () => {
		for (const [value, expected] of [[1.005, 1.01], [1.255, 1.26], [2.675, 2.68]]) {
			assert.equal(roundDec(value, 2), expected);
			assert.equal(roundDec(-value, 2), -expected);
		}
		assert.equal(roundDec(3.5), 4);
		assert.equal(roundDec(-3.5), -4);
	});

	it('c801838d leaves integers unchanged at excessive decimal precision', () => {
		for (const value of [0, -0, 1, -1, 1e14, Number.MAX_SAFE_INTEGER])
			assert.equal(roundDec(value, 24), value);
	});


	// Existing #1135 endpoint, with the increment observed during its chart probe.
	// This must remain a cheap test: running all the misplaced ticks exhausts memory.
	it('#1135 does not move the first tick far below the requested minimum', () => {
		const min = 2.7000000476837114;
		const start = roundDec(incrRoundUp(min, 1e-15), 15);
		assert.ok(start >= min && start <= min + 2e-15, `misplaced first tick: ${start}`);
	});
});

const grafanaRange = {
	flat: 1e-12,
	zeroIf: 0.1,
	min: { pad: 0.1, hard: -Infinity },
	max: { pad: 0.1, hard: Infinity },
};

function contains(bounds, values) {
	assert.ok(bounds.every(Number.isFinite), `nonfinite range: ${bounds}`);
	assert.ok(bounds[1] > bounds[0], `collapsed range: ${bounds}`);
	assert.ok(bounds[0] <= Math.min(...values) && bounds[1] >= Math.max(...values), `range excludes data: ${bounds}`);
}

describe('precision: logarithmic range boundaries', () => {
	it('keeps exact decimal endpoints on their grids', () => {
		for (const [min, max] of [[0.3, 0.7], [3e-5, 7e-5], [3e-24, 7e-24]]) {
			assert.deepEqual(rangeLog(min, max, 10, false), [min, max]);
			assert.deepEqual(rangeAsinh(-max, -min, 10, false), [-max, -min]);
		}
	});

	it('preserves zero and signed asinh endpoints on decimal grids', () => {
		for (const [min, max] of [[0, 0.7], [-0.7, 0], [-0.7, 0.3]])
			assert.deepEqual(rangeAsinh(min, max, 10, false), [min, max]);
	});

	it('snaps arithmetic residue but not a genuine grid crossing', () => {
		assert.deepEqual(rangeLog(0.2, 0.1 + 0.2, 10, false), [0.2, 0.3]);
		assert.deepEqual(rangeLog(1.9, 3.0000000000000004, 10, false), [1, 3]);
		assert.deepEqual(rangeLog(1.9, 3.000000000000002, 10, false), [1, 4]);
	});

	it('uses the smaller grid just below a decade even if log10 rounds up', () => {
		assert.deepEqual(rangeLog(99999.99999999991, 100001, 10, false), [90000, 200000]);
		assert.deepEqual(rangeAsinh(-100001, -99999.99999999991, 10, false), [-200000, -90000]);
	});

	// precision-scales.mjs covers the original #1052 series and their scaled versions.
	it('#1052 also preserves partial decades on the negative side of asinh', () => {
		assert.deepEqual(rangeAsinh(-1000001, -990000, 10, false), [-2000000, -900000]);
		assert.deepEqual(rangeAsinh(-100000.001, -99000, 10, false), [-200000, -90000]);
	});

	it('expands constant data before rounding to the grid', () => {
		assert.deepEqual(rangeLog(3.5, 3.5, 10, false), [0.3, 40]);
		assert.deepEqual(rangeAsinh(-3.5, -3.5, 10, true), [-100, -0.1]);
	});

	for (const [base, center] of [[10, 3], [10, 1e5], [10, 1e-24], [2, 1024]]) {
		it(`keeps distinct bounds around ${center} in base ${base}`, () => {
			const lo = center * (1 - Number.EPSILON), hi = center * (1 + Number.EPSILON);
			for (const fullMags of [false, true]) {
				const pos = rangeLog(lo, hi, base, fullMags);
				const neg = rangeAsinh(-hi, -lo, base, fullMags);
				contains(pos, [lo, hi]);
				contains(neg, [-hi, -lo]);
				assert.ok(pos[0] > 0 && neg[1] < 0);
			}
		});
	}
});

function preservesVariation(values) {
	const min = Math.min(...values), max = Math.max(...values);
	const bounds = rangeNum(min, max, grafanaRange);
	contains(bounds, values);
	// Derived acceptance limit for these fixtures, NOT a general rangeNum promise.
	assert.ok(bounds[1] - bounds[0] < 2 * (max - min), `range ${bounds} hides variation ${max - min}`);
}

describe('precision: linear range history and Grafana #116559', () => {
	// a4edb297 lowered the flat-data floor from 1e-9 to 1e-24 and raised precision to 24.
	// These decimal ranges are derived from that change, not issue-provided datasets.
	// https://github.com/leeoniya/uPlot/commit/a4edb297a9b80baf781f4d05a40fb52fae737bff
	for (const values of [[1e-12, 2e-12], [-2e-12, -1e-12], [1e-20, 2e-20]])
		it(`a4edb297 preserves a nonflat range ${values}`, () => preservesVariation(values));

	// Exact inputs from the five-panel dashboard:
	// https://github.com/grafana/grafana/issues/116559#issuecomment-4111259061
	it('Grafana #116559 ordinary-range control remains [34, 53]', () => {
		assert.deepEqual(rangeNum(36, 51, grafanaRange), [34, 53]);
	});

	it('Grafana #116559 genuinely constant control still has a usable range', () => {
		assert.deepEqual(rangeNum(10, 10, grafanaRange), [0, 20]);
	});

	it('Grafana #116559 preserves the reported 9.999999 to 10.000001 control', () => {
		preservesVariation([9.999999, 10.000001]);
	});

	// Do not freeze the wide fallback as the desired precision-preserving answer.
	// Require only its original safety contract: finite, nonzero, containing bounds.
	// https://github.com/leeoniya/uPlot/commit/6a3de08db3976fb0348f9ee57839f85599748b35
	// https://github.com/grafana/grafana/issues/122055
	it('6a3de08 / Grafana #122055 never returns collapsed bounds around +/-1 or +/-10', () => {
		for (const values of [[0.9999999, 1], [0.9999999, 1.0000001], [9.9999999, 10.0000001], [-1, -0.9999999]])
			contains(rangeNum(Math.min(...values), Math.max(...values), grafanaRange), values);
	});

	// True data variations must not be mistaken for runs of arithmetic noise.
	it('Grafana #116559 preserves 9.9999999 to 10.0000001 rather than expanding to [0, 20]', () => {
		preservesVariation([9.9999999, 10.0000001]);
	});

	// Exact frequency triplet from the snapshot dashboard. The 60-row snapshot repeats it.
	// https://github.com/grafana/grafana/issues/116559#issuecomment-4013257350
	it('Grafana #116559 preserves the original 10 MHz measurements', () => {
		preservesVariation([10000000.000027, 9999999.999959, 9999999.999753]);
	});

	// Derived fidelity checks from the same sourced measurements. Requested precision
	// exceeds meaningful decimal digits; the EPSILON multiplication currently moves them.
	for (const value of [9.9999999, 10.0000001, 10000000.000027]) {
		it(`Grafana #116559 roundDec(${value}, 24) does not add float drift`, () => {
			assert.equal(roundDec(value, 24), value);
		});
	}
});
