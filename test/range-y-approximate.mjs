import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import '../scripts/instrument.mjs';
import { rangeY, rangeYCount } from '../src/rangeY.js';
import { numAxisSplits, numIncrs, yAxisSpace } from '../src/opts.js';

const noAffinity = { zeroIf: 0, min: { soft: null }, max: { soft: null } };
// Keep increment-selection regressions independent of padding.
const unpadded = { min: { pad: 0 }, max: { pad: 0 } };
const unpaddedNoAffinity = { zeroIf: 0, min: { pad: 0, soft: null }, max: { pad: 0, soft: null } };

function checked(data, height = 400, policy, ramp = 1) {
	const result = rangeY(...data, height, policy, ramp, false);
	assert.ok(result, `supported range: ${data}, height ${height}, ramp ${ramp}`);
	const { min, max, incr, count } = result;
	assert.ok(Number.isFinite(min) && Number.isFinite(max) && min < max);
	assert.ok(Number.isSafeInteger(count) && count > 0);
	const ticks = numAxisSplits(null, 0, min, max, incr, 0, true);
	if (rangeYCount(height, ramp) > 1) {
		assert.ok(numIncrs.includes(incr), `standard increment: ${incr}`);
		const first = min / incr;
		if (Math.abs(first - Math.round(first)) > 1e-8) {
			assert.ok(numIncrs.includes(incr / 2), `standard underlying increment: ${incr / 2}`);
			assert.ok(Math.abs(2 * first - Math.round(2 * first)) < 1e-8, `not a half-step offset: ${ticks}`);
			assert.ok(count <= 2 && height * ramp < 2 * count * yAxisSpace, `unexpected offset without thinning: ${ticks}`);
		}
		if (min <= 0 && max >= 0)
			assert.ok(ticks.includes(0), `missing zero: ${ticks}`);
	}
	assert.equal(ticks.length, count + 1);
	assert.deepEqual([ticks[0], ticks.at(-1)], [min, max]);
	for (let i = 0; i < ticks.length; i++) {
		assert.ok(Math.abs((ticks[i] - min) / (max - min) - i / count) < 1e-10);
		if (i > 0)
			assert.ok(ticks[i] > ticks[i - 1]);
	}
	return result;
}

const bounds = result => [result.min, result.max];

describe('approximate Y interval counts', () => {
	// Nine intervals of 10 fit the data more closely than eight intervals of 20.
	for (const [data, approximate, exact] of [
		[[9, 81], { min: 0, max: 90, incr: 10, count: 9 }, { min: 0, max: 160, incr: 20, count: 8 }],
		[[-81, -9], { min: -90, max: 0, incr: 10, count: 9 }, { min: -160, max: 0, incr: 20, count: 8 }],
	]) {
		it(`defaults omitted exactCount to the tighter approximate range for ${data}`, () => {
			const omitted = rangeY(...data, 400);
			assert.deepEqual(omitted, approximate);
			assert.deepEqual(omitted, checked(data));
			const optedIn = rangeY(...data, 400, undefined, 1, true);
			assert.deepEqual(optedIn, exact);
			assert.notEqual(omitted.count, optedIn.count);
			assert.ok(omitted.max - omitted.min < optedIn.max - optedIn.min);
		});
	}

	it('tightens bounds without new increments', () => {
		assert.deepEqual(checked([13, 87]), { min: 10, max: 90, incr: 10, count: 8 });
		assert.deepEqual(checked([13, 87], 400, noAffinity), checked([13, 87], 400, unpaddedNoAffinity));
		assert.deepEqual(checked([-87, -13]), { min: -90, max: -10, incr: 10, count: 8 });
	});

	// Omit zeroIf, but disable padding and soft anchors to expose its 10% threshold.
	for (const [data, expected] of [
		[[10, 110], { min: 0, max: 110, incr: 5, count: 22 }],
		[[11, 111], { min: 10, max: 115, incr: 5, count: 21 }],
		[[-110, -10], { min: -110, max: 0, incr: 5, count: 22 }],
		[[-111, -11], { min: -115, max: -10, incr: 5, count: 21 }],
	]) {
		it(`uses the default zero affinity threshold for ${data}`, () => {
			const policy = { min: { pad: 0, soft: null }, max: { pad: 0, soft: null } };
			assert.deepEqual(checked(data, 1000, policy), expected);
		});
	}

	it('allows counts above and below the target for independent ranges', () => {
		assert.equal(checked([9, 81]).count, 9);
		assert.equal(checked([112, 126]).count, 7);
	});

	for (const [data, expected] of [
		[[-880, -240], { min: -1000, max: 0, incr: 1000, count: 1 }],
		[[240, 880], { min: 0, max: 1000, incr: 1000, count: 1 }],
		[[-6e6, 2e6], { min: -1e7, max: 1e7, incr: 1e7, count: 2 }],
		[[-2e6, 6e6], { min: -1e7, max: 1e7, incr: 1e7, count: 2 }],
	]) {
		for (const mag of [1e-6, 1, 1e6]) {
			it(`thins aligned grids but preserves zero for ${data} scaled by ${mag} at 51px`, () => {
				assert.equal(rangeYCount(51), 2);
				const scaled = data.map(value => value * mag);
				for (const policy of [undefined, noAffinity]) {
					assert.deepEqual(checked(scaled, 51, policy), {
						min: expected.min * mag,
						max: expected.max * mag,
						incr: expected.incr * mag,
						count: expected.count,
					});
				}
			});
		}
	}

	it('prefers one interval (two ticks) over three intervals on a count-error tie', () => {
		assert.equal(rangeYCount(51), 2);
		// Step 5 gives three intervals; the hard limit rejects two-interval grids before step 25.
		const positive = { zeroIf: 0, min: { soft: null }, max: { hard: 25, soft: null } };
		assert.deepEqual(checked([11, 24], 51, positive), { min: 0, max: 25, incr: 25, count: 1 });
		const negative = { zeroIf: 0, min: { hard: -25, soft: null }, max: { soft: null } };
		assert.deepEqual(checked([-24, -11], 51, negative), { min: -25, max: 0, incr: 25, count: 1 });
	});

	it('retains the closest dense fallback when hard limits reject all sparse grids', () => {
		assert.equal(rangeYCount(51), 2);
		const policy = { zeroIf: 0, min: { hard: -10, soft: null }, max: { hard: 5, soft: null } };
		assert.deepEqual(checked([-6, 2], 51, policy), { min: -10, max: 5, incr: 5, count: 3 });
		const mirrored = { zeroIf: 0, min: { hard: -5, soft: null }, max: { hard: 10, soft: null } };
		assert.deepEqual(checked([-2, 6], 51, mirrored), { min: -5, max: 10, incr: 5, count: 3 });
	});

	for (const [height, target] of [[40, 2], [51, 2], [54, 2], [71, 2], [72, 3], [75, 3], [95, 3], [96, 4], [100, 4], [149, 4], [150, 5], [160, 5], [210, 5]]) {
		it(`uses at most ${target} intervals for unconstrained data at ${height}px`, () => {
			const values = [-880, -600, -240, -200, -60, 0, 60, 200, 240, 600, 880];
			for (const mag of [1e-6, 1, 1e4]) {
				for (let i = 0; i < values.length; i++) {
					for (let j = i + 1; j < values.length; j++) {
						const data = [values[i] * mag, values[j] * mag];
						for (const policy of [undefined, noAffinity]) {
							const r = checked(data, height, policy);
							const context = `${data}, height ${height}, policy ${JSON.stringify(policy)}`;
							assert.ok(r.min <= data[0] && r.max >= data[1], `encloses ${context}`);
							assert.ok(r.count <= target, `${r.count} intervals exceed target ${target}: ${context}`);
							if (target == 5) {
								const shorter = checked(data, 149, policy);
								assert.deepEqual(bounds(r), bounds(shorter), context);
								assert.equal(r.count, shorter.count == 1 ? 5 : shorter.count, context);
							}
						}
					}
				}
			}
		});
	}

	it('fits four ticks at 72px and permits a fifth at 96px only when it tightens the grid', () => {
		assert.deepEqual(checked([56, 59], 71), { min: 56, max: 60, incr: 2, count: 2 });
		for (const h of [72, 75])
			assert.deepEqual(checked([56, 59], h), { min: 56, max: 59, incr: 1, count: 3 });
		assert.deepEqual(checked([11, 18], 95), { min: 10, max: 20, incr: 5, count: 2 });
		assert.deepEqual(checked([11, 18], 96), { min: 10, max: 18, incr: 2, count: 4 });
		for (const h of [75, 96, 100, 119])
			assert.deepEqual(checked([101, 102], h), { min: 101, max: 102, incr: .5, count: 2 });
		assert.deepEqual(checked([101, 102], 160), { min: 101, max: 102, incr: .25, count: 4 });
	});

	it('scales compact density with the ramp without rounding up partial intervals', () => {
		const height = 4 * yAxisSpace;
		for (const [data, ramp, below, at] of [
			[[56, 59], .6, 2, 3],
			[[11, 18], .8, 2, 4],
			[[20.45, 22.48], 1.25, 1, 5],
		]) {
			assert.equal(checked(data, height, undefined, ramp - Number.EPSILON).count, below);
			assert.equal(checked(data, height, undefined, ramp).count, at);
		}
	});

	it('lets two endpoint ticks straddle a grid line without expanding to the next aligned interval', () => {
		for (const [data, expected] of [
			[[99.9, 100.1], [99.9, 100.1]],
			[[1.998, 2.002], [1.998, 2.002]],
			[[-2.002, -1.998], [-2.002, -1.998]],
			// One step of 25 is tighter than two steps of 20.
			[[-250, -229], [-250, -225]],
		]) {
			for (const exact of [false, true]) {
				const { min, max, incr, count } = rangeY(...data, 35, undefined, 1, exact);
				assert.equal(count, 1);
				assert.equal(incr, max - min);
				assert.deepEqual(numAxisSplits(null, 0, min, max, incr, 0, true), expected);
			}
		}
	});

	it('respects padding when only the endpoints are visible', () => {
		const policy = { min: { pad: .005 }, max: { pad: .005 } };
		assert.deepEqual(bounds(checked([1.998, 2.002], 35, policy)), [1.9975, 2.0025]);
		// Padding pushes the upper endpoint past 1, requiring three steps instead of two.
		assert.deepEqual(checked([-.001, .999], 400, policy, 0), { min: -1, max: 2, incr: 3, count: 1 });
	});

	it('keeps the middle tick once the ramp allows 30px per interval', () => {
		const edges = { min: 40, max: 60, incr: 20, count: 1 };
		const full = { min: 40, max: 60, incr: 10, count: 2 };
		for (const policy of [undefined, { min: { pad: .005 }, max: { pad: .005 } }]) {
			for (const h of [35, 36, 59])
				assert.deepEqual(checked([41, 59], h, policy), edges);
			for (const h of [60, 75, 119])
				assert.deepEqual(checked([41, 59], h, policy), full);
			assert.deepEqual(checked([41, 59], 75, policy, .75), edges);
			assert.deepEqual(checked([41, 59], 40, policy, 1.5), full);
			assert.deepEqual(rangeY(41, 59, 36, policy, 1, true), full);
		}
	});

	it('thins only even interval counts when a large ramp gives an odd search budget', () => {
		const height = 6e-15, ramp = 8e15;
		// Rounding the exponential term gives a target of three at an effective height of 48px.
		assert.equal(rangeYCount(height, ramp), 3);
		assert.deepEqual(checked([41, 59], height, null, ramp), { min: 40, max: 60, incr: 20, count: 1 });
		assert.deepEqual(checked([0, 30], height, null, ramp), { min: 0, max: 30, incr: 10, count: 3 });
	});

	it('allows half-step offsets without admitting a five-tick grid below 60px', () => {
		for (const h of [36, 59])
			assert.deepEqual(checked([13, 27], h), { min: 10, max: 30, incr: 20, count: 1 });
		assert.deepEqual(checked([13, 27], 60), { min: 10, max: 30, incr: 10, count: 2 });
		assert.deepEqual(checked([19, 31], 75), { min: 15, max: 35, incr: 10, count: 2 });
		assert.deepEqual(checked([37, 63], 95), { min: 30, max: 70, incr: 20, count: 2 });
	});

	it('fits shifted five-tick grids into three visible ticks before checking the budget', () => {
		for (const h of [60, 75, 95, 96, 119]) {
			assert.deepEqual(checked([79.95, 90.11], h), { min: 75, max: 95, incr: 10, count: 2 });
			assert.deepEqual(checked([-90.11, -79.95], h), { min: -95, max: -75, incr: 10, count: 2 });
			assert.deepEqual(checked([.7995, .9011], h), { min: .75, max: .95, incr: .1, count: 2 });
		}
		assert.deepEqual(checked([79.95, 90.11], 120), { min: 75, max: 95, incr: 5, count: 4 });
	});

	it('rejects thinning that drops zero or doubles 2 to a nonstandard step of 4', () => {
		assert.deepEqual(checked([56, 59], 36), { min: 56, max: 60, incr: 2, count: 2 });
		assert.deepEqual(checked([-3, 7], 35), { min: -10, max: 10, incr: 20, count: 1 });
		assert.deepEqual(checked([-3, 7], 36), { min: -10, max: 10, incr: 10, count: 2 });
		assert.deepEqual(checked([-3, 13], 95), { min: -10, max: 20, incr: 10, count: 3 });
		assert.deepEqual(checked([-3, 13], 96), { min: -5, max: 15, incr: 5, count: 4 });
		assert.deepEqual(checked([-13, 3], 96), { min: -15, max: 5, incr: 5, count: 4 });
		assert.deepEqual(checked([-7, 7], 96), { min: -10, max: 10, incr: 10, count: 2 });
	});

	it('keeps five ticks once the ramp allows 30px per interval', () => {
		const sparse = { min: 48, max: 52, incr: 2, count: 2 };
		const full = { min: 48, max: 52, incr: 1, count: 4 };
		assert.deepEqual(checked([48, 52], 119), sparse);
		assert.deepEqual(checked([48, 52], 120), full);
		assert.deepEqual(checked([48, 52], 160), full);
		assert.deepEqual(checked([48, 52], 160, undefined, .7), sparse);
		assert.deepEqual(checked([48, 52], 160, undefined, .75), full);
		assert.deepEqual(checked([48, 52], 100, undefined, 1.2), full);
	});

	it('subdivides a single 2.5 step when five intervals fit at 30px each', () => {
		const edges = { min: 20, max: 22.5, incr: 2.5, count: 1 };
		const full = { min: 20, max: 22.5, incr: .5, count: 5 };
		const data = [20.45, 22.48];
		assert.deepEqual(checked(data, 149), edges);
		for (const h of [150, 210, 212, 213])
			assert.deepEqual(checked(data, h), full);
		assert.deepEqual(checked(data, 200, undefined, .7), edges);
		assert.deepEqual(checked(data, 200, undefined, .75), full);
		assert.deepEqual(checked([-22.48, -20.45], 210), { min: -22.5, max: -20, incr: .5, count: 5 });
		assert.deepEqual(checked([0, .023], 210), { min: 0, max: .025, incr: .005, count: 5 });
		assert.deepEqual(checked([.2, 4.6], 210), { min: 0, max: 5, incr: 2.5, count: 2 });
		assert.deepEqual(checked([0, 30], 210), { min: 0, max: 30, incr: 10, count: 3 });
		assert.deepEqual(checked([20.51, 22.99], 210), { min: 20, max: 23, incr: 1, count: 3 });
		assert.equal(rangeY(...data, 210, undefined, 1, true).count, 4);
		assert.deepEqual(rangeY(...data, 210, undefined, 1, false, 50), { min: 20, max: 23, incr: 1, count: 3 });
	});

	it('keeps the 40–60 grid at 135px with and without a small padding request', () => {
		for (const policy of [undefined, { min: { pad: .005 }, max: { pad: .005 } }]) {
			assert.deepEqual(checked([41, 59], 135, policy), { min: 40, max: 60, incr: 5, count: 4 });
			assert.deepEqual(rangeY(41, 59, 135, policy, 1, true), { min: 40, max: 70, incr: 10, count: 3 });
		}
	});

	const pad3 = { min: { pad: .03 }, max: { pad: .03 } };

	it('uses the tightest grid that preserves the requested clearance at 75px', () => {
		const padHalf = { min: { pad: .005 }, max: { pad: .005 } };
		assert.deepEqual(checked([51, 99], 75, padHalf), { min: 50, max: 100, incr: 25, count: 2 });
		// The tighter 40–120 grid needs five ticks: doubling 20 to 40 is not allowed.
		assert.deepEqual(checked([51, 99], 75, pad3), { min: 25, max: 125, incr: 50, count: 2 });
		assert.deepEqual(checked([998, 1013], 75, pad3), { min: 995, max: 1015, incr: 10, count: 2 });
		assert.deepEqual(checked([27, 98], 75, pad3), { min: 0, max: 150, incr: 50, count: 3 });
	});

	for (const [data, expected, at160 = expected] of [
		[[101, 102], { min: 100.5, max: 102.5, incr: 1, count: 2 }, { min: 100.5, max: 102.5, incr: .5, count: 4 }],
		[[51, 99], { min: 40, max: 120, incr: 20, count: 4 }],
		[[23, 77], { min: 20, max: 80, incr: 20, count: 3 }],
		[[.2, 4.6], { min: 0, max: 5, incr: 2.5, count: 2 }],
		[[41, 59], { min: 40, max: 60, incr: 10, count: 2 }, { min: 40, max: 60, incr: 5, count: 4 }],
		[[-3, 7], { min: -5, max: 10, incr: 5, count: 3 }],
		[[-48, 48], { min: -100, max: 100, incr: 100, count: 2 }, { min: -100, max: 100, incr: 50, count: 4 }],
	]) {
		it(`uses the tightest grid at each target for ${data}`, () => {
			for (const height of [96, 100])
				assert.deepEqual(checked(data, height, pad3), expected);
			assert.deepEqual(checked(data, 160, pad3), at160);
		});
	}

	it('keeps the tighter padded grid until it would more than double the tick spacing', () => {
		for (const height of [160, 250])
			assert.deepEqual(checked([48, 52], height, pad3), { min: 47.5, max: 52.5, incr: 2.5, count: 2 });
		for (const height of [300, 400])
			assert.deepEqual(checked([48, 52], height, pad3), { min: 47, max: 53, incr: 1, count: 6 });
		assert.deepEqual(checked([998, 1013], 300, pad3), { min: 997.5, max: 1015, incr: 2.5, count: 7 });
	});

	it('prefers density on tall axes when a coarser grid saves less than one interval', () => {
		assert.deepEqual(checked([3, 15], 400), { min: 2, max: 16, incr: 2, count: 7 });
		assert.deepEqual(checked([13, 27], 400), { min: 12, max: 28, incr: 2, count: 8 });
		assert.deepEqual(checked([27, 98], 400), { min: 20, max: 100, incr: 10, count: 8 });
		assert.deepEqual(checked([-48, 23], 400), { min: -50, max: 30, incr: 10, count: 8 });
		assert.deepEqual(checked([-50, 75], 600), { min: -50, max: 80, incr: 10, count: 13 });
	});

	it('keeps a full interval of savings across decimal scales', () => {
		assert.deepEqual(checked([950, 1150], 500), { min: 950, max: 1150, incr: 25, count: 8 });
		assert.deepEqual(checked([36.4, 37.2], 400, pad3), { min: 36.25, max: 37.25, incr: .25, count: 4 });
		assert.deepEqual(checked([364, 372], 400, pad3), { min: 362.5, max: 372.5, incr: 2.5, count: 4 });
	});

	for (const [data, policy] of [
		[[27, 98]],
		[[-48, 23]],
		[[950, 1150]],
		[[980, 1040], pad3],
	]) {
		it(`only widens the range for more ticks and never loses ticks as the plot grows for ${data}`, () => {
			let prev = checked(data, 75, policy);
			for (let height = 76; height <= 600; height++) {
				const next = checked(data, height, policy);
				assert.ok(next.count >= prev.count, `fewer ticks at ${height}px`);
				if (next.count == prev.count)
					assert.ok(next.max - next.min <= prev.max - prev.min, `wider range without more ticks at ${height}px`);
				prev = next;
			}
		});
	}

	it('does not trade a tighter grid for a count-error tie during the extra 2.5 step check', () => {
		assert.deepEqual(checked([23, 77], 250), { min: 20, max: 80, incr: 10, count: 6 });
	});

	it('retains ramp control, exact counts and horizontal spacing on short axes', () => {
		assert.deepEqual(checked([101, 102], 75, pad3, .5), { min: 100, max: 102.5, incr: 2.5, count: 1 });
		assert.deepEqual(checked([101, 102], 51, pad3, 2), { min: 100.5, max: 102.5, incr: 1, count: 2 });
		assert.deepEqual(rangeY(101, 102, 75, pad3, 1, true), { min: 100, max: 104, incr: 2, count: 2 });
		assert.deepEqual(rangeY(101, 102, 75, pad3, 1, false, 50), { min: 100, max: 104, incr: 2, count: 2 });
		assert.deepEqual(checked([-10, 10], 75, pad3, 0), { min: -20, max: 20, incr: 40, count: 1 });
	});

	for (const height of [1, 40, 125, 333, 400, 525, 1000]) {
		for (const ramp of [0, .25, 1, 2]) {
			it(`encloses data with endpoint ticks at ${height}px and ramp ${ramp}`, () => {
				for (const mag of [1e-12, .001, 1, 1000]) {
					for (const data of [[13, 87], [-87, -13], [-9, 71], [113, 127], [0, 0], [50, 50]]) {
						const scaled = data.map(value => value * mag);
						for (const policy of [undefined, noAffinity]) {
							const r = checked(scaled, height, policy, ramp);
							assert.ok(r.min <= scaled[0] && r.max >= scaled[1]);
							if (ramp == 0 || height == 1)
								assert.equal(r.count, 1);
						}
					}
				}
			});
		}
	}

	it('tries the smaller neighbor when the preferred increment crosses hard limits', () => {
		const policy = { zeroIf: 0, min: { hard: 15, soft: null }, max: { hard: 85, soft: null } };
		assert.deepEqual(checked([15, 85], 400, policy), { min: 15, max: 85, incr: 5, count: 14 });
		const negative = { zeroIf: 0, min: { hard: -85, soft: null }, max: { hard: -15, soft: null } };
		assert.deepEqual(checked([-85, -15], 400, negative), { min: -85, max: -15, incr: 5, count: 14 });
	});

	it('tries the smaller neighbor when a raw soft anchor rejects the preferred increment', () => {
		// The anchor requires step 5 even though step 10 would fit the interval budget.
		const policy = { zeroIf: 0, min: { soft: 5 }, max: { soft: null } };
		assert.deepEqual(checked([16, 69], 400, policy), { min: 5, max: 70, incr: 5, count: 13 });
		const negative = { zeroIf: 0, min: { soft: null }, max: { soft: -5 } };
		assert.deepEqual(checked([-69, -16], 400, negative), { min: -70, max: -5, incr: 5, count: 13 });
	});

	it('retains the unpadded natural grid when zero affinity is already satisfied', () => {
		assert.deepEqual(checked([1, 54], 400, unpadded), { min: 0, max: 60, incr: 10, count: 6 });
		assert.deepEqual(checked([1, 54], 400, unpadded), checked([1, 54], 400, unpaddedNoAffinity));
		assert.deepEqual(checked([-54, -1], 400, unpadded), { min: -60, max: 0, incr: 10, count: 6 });
	});

	it('uses the finer increment required by raw soft anchors on one or both sides', () => {
		assert.deepEqual(checked([6, 59], 400, unpaddedNoAffinity), { min: 0, max: 60, incr: 10, count: 6 });
		assert.deepEqual(checked([-59, -6], 400, unpaddedNoAffinity), { min: -60, max: 0, incr: 10, count: 6 });
		// Raw data stays inside 5 (or -5); the exact endpoint requires step 5.
		for (const max of [{ pad: 0, soft: null }, { pad: 0, soft: 60 }]) {
			const policy = { zeroIf: 0, min: { pad: 0, soft: 5 }, max };
			assert.deepEqual(checked([6, 59], 400, policy), { min: 5, max: 60, incr: 5, count: 11 });
		}
		const negative = { zeroIf: 0, min: { pad: 0, soft: null }, max: { pad: 0, soft: -5 } };
		assert.deepEqual(checked([-59, -6], 400, negative), { min: -60, max: -5, incr: 5, count: 11 });
	});

	it('retains hard limits without forcing data to reach them', () => {
		assert.deepEqual(bounds(checked([13, 87], 400, { min: { hard: 0 }, max: { hard: 200 } })), [10, 90]);
		assert.deepEqual(bounds(checked([-20, 80], 400, { min: { hard: 0 }, max: { hard: 50 } })), [0, 50]);
	});

	it('keeps active soft anchors ahead of zero affinity', () => {
		assert.equal(checked([13, 87], 400, { min: { soft: -10 } }).min, -10);
		assert.equal(checked([-87, -13], 400, { max: { soft: 10 } }).max, 10);
		assert.deepEqual(bounds(checked([13, 87], 400, { min: { soft: 0 }, max: { soft: 100 } })), [0, 100]);
	});

	it('activates soft zero from raw data even when the unanchored grid stays away from zero', () => {
		assert.equal(checked([30, 50], 400, unpaddedNoAffinity).min, 30);
		assert.equal(checked([-50, -30], 400, unpaddedNoAffinity).max, -30);
		assert.equal(checked([30, 50], 400, { zeroIf: 0, min: { pad: 0, soft: 0 }, max: { pad: 0 } }).min, 0);
		assert.equal(checked([-50, -30], 400, { zeroIf: 0, min: { pad: 0 }, max: { pad: 0, soft: 0 } }).max, 0);
	});

	it('restores padding after raw extrema cross soft zero', () => {
		const positive = { zeroIf: 0, min: { soft: 0, pad: .1 } };
		const negative = { zeroIf: 0, max: { soft: 0, pad: .1 } };
		assert.equal(checked([20, 100], 400, positive).min, 0);
		assert.equal(checked([-100, -20], 400, negative).max, 0);
		assert.ok(checked([-20, 100], 400, positive).min <= -32);
		assert.ok(checked([-100, 20], 400, negative).max >= 32);
		assert.deepEqual(checked([-20, 100], 400, positive), checked([-20, 100], 400, { zeroIf: 0, min: { pad: .1 } }));
		assert.deepEqual(checked([-100, 20], 400, negative), checked([-100, 20], 400, { zeroIf: 0, max: { pad: .1 } }));
	});

	it('ignores crossed nonzero soft limits instead of constraining the increment', () => {
		const positive = { zeroIf: 0, min: { pad: 0, soft: 5 }, max: { pad: 0 } };
		const negative = { zeroIf: 0, min: { pad: 0 }, max: { pad: 0, soft: -5 } };
		assert.deepEqual(checked([4, 59], 400, positive), { min: 0, max: 60, incr: 10, count: 6 });
		assert.deepEqual(checked([-59, -4], 400, negative), { min: -60, max: 0, incr: 10, count: 6 });
	});

	it('retains unsupported-input and empty-range behavior', () => {
		for (const data of [
			[null, 1], [1, null], [undefined, 1], [1, undefined],
			[NaN, 1], [1, Infinity], [2, 1], [-Number.MAX_VALUE, Number.MAX_VALUE],
		])
			assert.equal(rangeY(...data, 400, undefined, 1, false), null);
		assert.deepEqual(rangeY(null, null, 400, undefined, 1, false), { min: null, max: null, incr: 0, count: 0 });
		const limit = { pad: Number.MAX_VALUE };
		assert.equal(rangeY(0, 1, 400, { zeroIf: 0, min: limit, max: limit }), null, 'finite endpoints can have an infinite padded span');
		assert.equal(rangeY(-20, -10, 400, { min: { hard: 0 } }, 1, false), null);
		assert.equal(rangeY(20, 80, 400, { min: { soft: 1 / 3 } }, 1, false), null);
	});
});
