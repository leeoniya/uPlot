import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import '../scripts/instrument.mjs';
import uPlot from '../src/uPlot.js';

function tracked(values) {
	const reads = [];
	return {
		values,
		reads,
		data: new Proxy(values, {
			get(target, key, receiver) {
				if (typeof key == 'string' && /^(0|[1-9]\d*)$/.test(key))
					reads.push(+key);
				return Reflect.get(target, key, receiver);
			},
		}),
		reset() { reads.length = 0; },
	};
}

function toData(mode, values) {
	const pair = [Array.from({ length: values.length }, (_, i) => i), values];
	return mode == 1 ? pair : [null, pair];
}

function makePlot(mode, values, scale = {}, series = {}, extraFacets = []) {
	const data = toData(mode, values);
	if (mode == 2)
		data[1].push(...extraFacets);
	return new uPlot({
		width: 400,
		height: 200,
		mode,
		drawOrder: [],
		axes: [],
		dom: { uplot: false },
		scales: {
			x: { time: false },
			// A static range array defaults asinh to 1, bypassing adaptive selection.
			y: { distr: 4, range: () => [-100, 100], ...scale },
			other: { range: [-1000, 1000] },
		},
		series: [{}, { paths: () => null, points: { show: false }, ...series }],
	}, data, document.body);
}

function makeTogglePlot(mode, inputs, hidden = []) {
	const x = Array.from({ length: inputs[0].values.length }, (_, i) => i);
	return new uPlot({
		width: 400,
		height: 200,
		mode,
		drawOrder: [],
		axes: [],
		dom: { uplot: false },
		scales: {
			x: { time: false, range: (u, min, max) => [min, max] },
			y: { distr: 4, range: () => [-100, 100] },
		},
		series: [{}, ...inputs.map((_, i) => ({
			show: !hidden.includes(i + 1),
			paths: () => null,
			points: { show: false },
		}))],
	}, mode == 1 ? [x, ...inputs.map(input => input.data)] : [null, ...inputs.map(input => [x, input.data])], document.body);
}

const owner = u => u.mode == 1 ? u.series[1] : u.series[1].facets[1];
const bounds = s => [s.min, s.max];
const cacheSnapshot = u => u.series.flatMap(s => [s, ...(s.facets ?? [])]).map(s => ({
	min: s.min,
	max: s.max,
	minAbs: s.minAbs,
}));

function assertCutoff(u, key, cutoff) {
	assert.equal(u.scales[key]._absCut, cutoff, 'the live scale retains its captured cutoff');
	assert.equal('minAbs' in u.scales[key], false, 'scales must not publish aggregate statistics');
}

function assertOnePass(input, i0 = 0, i1 = input.values.length - 1) {
	assert.deepEqual(input.reads.slice().sort((a, b) => a - b),
		Array.from({ length: Math.max(0, i1 - i0 + 1) }, (_, i) => i0 + i),
		'each requested value must be read exactly once');
}

function customScan(result) {
	return u => {
		[owner(u).min, owner(u).max] = result;
		[u.series[1].min, u.series[1].max] = result;
		return result;
	};
}

describe('asinh scale scan', () => {
	for (const mode of [1, 2]) {
		for (const [name, values, cutoff, expected] of [
			['signed and nullish', [null, -9, undefined, -2, 0, 3, 8], 0, [-9, 8, 2]],
			['positive', [8, 2, 4], 0, [2, 8, 2]],
			['negative', [-8, -2, -4], 0, [-8, -2, 2]],
			['strict cutoff', [-8, -2, 0, 2, 3], 2, [-8, 3, 3]],
			['just above cutoff', [-2, 2, 2 * (1 + Number.EPSILON)], 2, [-2, 2 * (1 + Number.EPSILON), 2 * (1 + Number.EPSILON)]],
			['tiny values', [-1e-129, 0, 1e-128], 0, [-1e-129, 1e-128, 1e-129]],
			['no qualifying value', [-2, 0, 2], 2, [-2, 2, null]],
			['zero only', [0, 0], 0, [0, 0, null]],
			['nullish only', [null, undefined], 0, [null, null, null]],
			['empty', [], 0, [null, null, null]],
		]) {
			it(`mode ${mode}: returns a triple for ${name}, with fallback only in the adaptive threshold`, async () => {
				const u = makePlot(mode, values, { scan: { minAbs: cutoff } });
				try {
					await Promise.resolve();
					assert.deepEqual(uPlot.scan(u, 'y'), expected);
					assert.deepEqual(uPlot.scan(u, 'y', null, null, true), expected);
					assert.equal(u.scales.y._asinh, expected[2] ?? 1);
					assert.deepEqual(uPlot.scan(u, 'missing'), [null, null]);
				}
				finally { u.destroy(); }
			});
		}

		it(`mode ${mode}: keeps a zero scan statistic without using it as a divisor`, async () => {
			const u = makePlot(mode, [-2, 0, 2], { scan: { minAbs: -1 } });
			try {
				await Promise.resolve();
				assert.deepEqual(uPlot.scan(u, 'y'), [-2, 2, 0]);
				assert.equal(u.scales.y.valToPct(0), 0.5);
				assert.equal(u.scales.y.asinh(u, 'y'), 1, 'cached adaptive selection');
			}
			finally { u.destroy(); }
		});

		for (const asinh of [2, () => 2]) {
			it(`mode ${mode}: public scans include minAbs with ${typeof asinh} asinh`, async () => {
				const u = makePlot(mode, [-9, -2, 0, 3, 8], { asinh, scan: { minAbs: 2 } });
				try {
					await Promise.resolve();
					assert.equal(u.scales.y._asinh, 2);
					assert.deepEqual(uPlot.scan(u, 'y'), [-9, 8, 3]);
					assert.deepEqual(uPlot.scan(u, 'y', null, null, true), [-9, 8, 3]);
					assert.deepEqual(uPlot.scan(u, 'y', 1, 3, false), [-2, 3, 3]);
				}
				finally { u.destroy(); }
			});
		}

		it(`mode ${mode}: pure scans do not mutate extrema, minAbs caches, bounds, or data`, async () => {
			const values = [-9, -2, 0, 3, 8];
			const u = makePlot(mode, values, { asinh: 2 });
			try {
				await Promise.resolve();
				u.setData(toData(mode, values), false);
				for (const warm of [false, true]) {
					if (warm) {
						u.redraw();
						await Promise.resolve();
						assert.deepEqual(uPlot.scan(u, 'y', null, null, true), [-9, 8, 2]);
					}
					assert.equal(owner(u).minAbs, warm ? 2 : undefined);
					const before = cacheSnapshot(u);
					const scale = { ...u.scales.y };
					assert.deepEqual(uPlot.scan(u, 'y', 3, 4), [3, 8, 3]);
					assert.deepEqual(uPlot.scan(u, 'y', 4, 2), [null, null, null]);
					assert.deepEqual(cacheSnapshot(u), before);

					assert.deepEqual(u.scales.y, scale);
					assert.deepEqual(values, [-9, -2, 0, 3, 8]);
				}
			}
			finally { u.destroy(); }
		});

		for (const [name, values, cutoff, expected] of [
			['numeric minAbs', [-9, -2, 0, 3, 8], 2, [-9, 8, 3]],
			['no qualifying value', [-2, 0, 2], 2, [-2, 2, null]],
			['null extrema', [null, undefined], 0, [null, null, null]],
		]) {
			it(`mode ${mode}: reuses a matching scalar cache with ${name}`, async () => {
				const input = tracked(values);
				const u = makePlot(mode, input.data, { scan: { minAbs: cutoff } });
				try {
					await Promise.resolve();
					assertOnePass(input);
					assert.equal(owner(u).minAbs, expected[2]);
					assert.equal(u.series[1].minAbs, expected[2], 'series mirrors the primary facet statistic, including null');
					assertCutoff(u, 'y', cutoff);
					assert.deepEqual(bounds(owner(u)), expected.slice(0, 2));
					assert.deepEqual(bounds(u.series[1]), expected.slice(0, 2));
					input.reset();
					for (let repeat = 0; repeat < 2; repeat++) {
						if (mode == 2)
							u.series[1].minAbs = undefined;
						assert.deepEqual(uPlot.scan(u, 'y', 0, values.length - 1, true), expected);
						assert.equal(u.series[1].minAbs, expected[2], 'cache hits also update the series mirror');
						u.redraw();
						await Promise.resolve();
						assert.deepEqual(input.reads, [], 'computed null is reusable even when extrema are null');
						assert.equal(u.scales.y._asinh, expected[2] ?? 1);
						assert.equal(u.series[1].minAbs, expected[2]);
						assertCutoff(u, 'y', cutoff);
					}
				}
				finally { u.destroy(); }
			});
		}

		it(`mode ${mode}: normalizes inclusive intervals and returns an empty triple outside them`, async () => {
			const u = makePlot(mode, [-9, -2, 0, 3, 8]);
			try {
				await Promise.resolve();
				assert.deepEqual(uPlot.scan(u, 'y', -10, 100, false), [-9, 8, 2]);
				assert.deepEqual(uPlot.scan(u, 'y', 0.2, 3.8, false), [-2, 3, 2]);
				assert.deepEqual(uPlot.scan(u, 'y', 2, 2, false), [0, 0, null]);
				for (const [i0, i1] of [[4, 2], [5, 10], [-5, -1]])
					assert.deepEqual(uPlot.scan(u, 'y', i0, i1, false), [null, null, null]);
			}
			finally { u.destroy(); }
		});

		for (const asinh of [undefined, 2, () => 2]) {
			for (const sorted of [0, 1, -1]) {
				it(`mode ${mode}: fuses ${typeof asinh} asinh extrema and minAbs into N reads, ignoring sort hint ${sorted}`, async () => {
					const input = tracked(Array.from({ length: 257 }, (_, i) => i % 7 == 0 ? null : i % 2 ? -i : i));
					const series = mode == 1 ? { sorted } : { facets: [{ scale: 'x' }, { scale: 'y', sorted }] };
					const u = makePlot(mode, input.data, { asinh, scan: { minAbs: 2 } }, series);
					try {
						await Promise.resolve();
						assertOnePass(input);
						assert.deepEqual(bounds(owner(u)), [-255, 256]);
						assert.equal(owner(u).minAbs, 3);
						assert.equal(u.scales.y._asinh, asinh === undefined ? 3 : 2);
						input.reset();
						assert.deepEqual(uPlot.scan(u, 'y', null, null, true), [-255, 256, 3]);
						u.redraw();
						await Promise.resolve();
						assert.deepEqual(input.reads, [], 'internal triples must be reusable for every threshold type');
						assert.deepEqual(uPlot.scan(u, 'y'), [-255, 256, 3]);
						assertOnePass(input);
					}
					finally { u.destroy(); }
				});
			}
		}

		it(`mode ${mode}: invalidates on replacement and in-place setData(false) plus redraw`, async () => {
			let input = tracked([-8, -2, 0, 3, 8]);
			const u = makePlot(mode, input.data);
			try {
				await Promise.resolve();
				assert.equal(u.scales.y._asinh, 2);
				input = tracked([-8, -4, 0, 5, 8]);
				const data = toData(mode, input.data);
				u.setData(data);
				await Promise.resolve();
				assertOnePass(input);
				assert.equal(u.scales.y._asinh, 4);
				input.values[1] = -6;
				input.values[3] = 7;
				input.reset();
				u.setData(data, false);
				assert.equal(owner(u).minAbs, undefined, 'min/max invalidation also invalidates minAbs');
								assert.equal(u.series[1].minAbs, undefined, 'invalidation also clears the series mirror');
				assert.deepEqual(input.reads, [], 'setData(false) defers the scan');
				u.redraw();
				await Promise.resolve();
				assertOnePass(input);
				assert.equal(u.scales.y._asinh, 6);
				assert.equal(u.series[1].minAbs, 6);
				assert.deepEqual(bounds(owner(u)), [-8, 8]);
				input.reset();
				u.redraw(true, true);
				await Promise.resolve();
				assert.deepEqual(input.reads, []);
				u.setData(toData(mode, []));
				await Promise.resolve();
				assert.equal(u.scales.y._asinh, 1);
				assert.deepEqual(uPlot.scan(u, 'y', null, null, true), [null, null, null]);
			}
			finally { u.destroy(); }
		});

		for (const scale of [{}, { min: -20, max: 20 }]) {
			it(`mode ${mode}: default adaptive asinh works with ${JSON.stringify(scale)}`, async () => {
				const input = tracked([-8, -2, 0, 3, 8]);
				const u = makePlot(mode, input.data, scale);
				try {
					await Promise.resolve();
					assert.equal(u.scales.y._asinh, 2);
					assertOnePass(input);
					u.setScale('y', { min: -30, max: 30 });
					await Promise.resolve();
					assert.equal(u.scales.y._asinh, 2);
					input.reset();
					u.redraw();
					await Promise.resolve();
					assert.equal(u.scales.y._asinh, 2);
					assert.deepEqual(input.reads, [], 'unchanged data reuses the scalar cache');
				}
				finally { u.destroy(); }
			});
		}

		for (const bounds of [{}, { min: -20, max: 20 }]) {
			for (const asinh of [undefined, 4, () => 4]) {
				it(`mode ${mode}: scan:false avoids threshold reads with ${JSON.stringify(bounds)} and ${typeof asinh} asinh`, async () => {
					const input = tracked([-8, -2, 0, 3, 8]);
					const u = makePlot(mode, input.data, { ...bounds, scan: false, asinh });
					const expected = asinh == null ? 1 : 4;
					try {
						await Promise.resolve();
						assert.equal(u.scales.y._asinh, expected);
						assert.equal(owner(u).minAbs, undefined);
						assert.deepEqual(input.reads, []);
						assert.equal(u.scales.y.asinh(u, 'y'), expected);
						u.setScale('y', { min: -30, max: 30 });
						await Promise.resolve();
						u.redraw();
						await Promise.resolve();
						input.values[1] = -5;
						u.setData(toData(mode, input.data));
						await Promise.resolve();
						assert.equal(u.scales.y._asinh, expected);
						assert.equal(owner(u).minAbs, undefined);
						assert.deepEqual(input.reads, [], 'initialization, zoom, redraw, and setData must not scan Y');
						assert.deepEqual(uPlot.scan(u, 'y', null, null, true), [-8, 8, 3]);
						assertOnePass(input);
						assert.equal(owner(u).minAbs, 3, 'explicit scans still populate the statistic');
						input.reset();
						u.redraw();
						await Promise.resolve();
						assert.equal(u.scales.y._asinh, expected, 'a cached statistic must not enable adaptive selection');
						assert.deepEqual(input.reads, []);
					}
					finally { u.destroy(); }
				});
			}
		}

		it(`mode ${mode}: captures scan configuration before the first scan and retains it after invalidation`, async () => {
			const scan = { minAbs: 2 };
			const scale = { scan };
			const input = tracked([-8, -2, 0, 3, 8]);
			const u = makePlot(mode, input.data, scale);
			try {
				assertCutoff(u, 'y', 2);
				scan.minAbs = 100;
				scale.scan = { minAbs: 0 };
				await Promise.resolve();
				assertOnePass(input);
				assert.equal(typeof u.scales.y.scan, 'function');
				assertCutoff(u, 'y', 2);
				assert.equal(u.series[1].minAbs, 3);
				assert.equal(u.scales.y._asinh, 3);
				input.reset();
				assert.deepEqual(uPlot.scan(u, 'y', null, null, true), [-8, 8, 3]);
				assert.deepEqual(input.reads, []);
				assert.deepEqual(uPlot.scan(u, 'y'), [-8, 8, 3]);
				assertOnePass(input);
				input.values[3] = 4;
				input.reset();
				u.setData(toData(mode, input.data));
				await Promise.resolve();
				assertOnePass(input);
				assert.equal(u.scales.y._asinh, 4);
				assert.equal(u.series[1].minAbs, 4);
				assertCutoff(u, 'y', 2);
				assert.deepEqual(uPlot.scan(u, 'y'), [-8, 8, 4]);
				input.values.splice(0, input.values.length, -2, 0, 2);
				u.setData(toData(mode, input.data));
				await Promise.resolve();
				assert.equal(u.scales.y._asinh, 1);
				assert.equal(owner(u).minAbs, null);
				assert.equal(u.series[1].minAbs, null);
				assertCutoff(u, 'y', 2);
			}
			finally { u.destroy(); }
		});

		for (const [name, fixed, threshold] of [
			['explicit bounds', { min: -20, max: 20 }, 3],
			['auto callback false', { auto: () => false, min: -20, max: 20 }, 3],
			['auto false', { auto: false, min: -20, max: 20 }, 3],
			['static range', { range: [-20, 20] }, 1],
		]) {
			it(`mode ${mode}: honors scan.minAbs with ${name}`, async () => {
				const input = tracked([-8, -2, 0, 3, 8]);
				const u = makePlot(mode, input.data, { ...fixed, scan: { minAbs: 2 } });
				try {
					await Promise.resolve();
					assert.equal(u.scales.y._asinh, threshold);
					assert.deepEqual(bounds(u.scales.y), [-20, 20]);
					assert.deepEqual(uPlot.scan(u, 'y', null, null, true), [-8, 8, 3]);
					assertOnePass(input);
					input.reset();
					assert.deepEqual(u.scales.y.scan(u, 'y'), [-8, 8, 3]);
					assert.deepEqual(input.reads, [], 'object configuration selects the cached scanner even with auto:false');
					assert.deepEqual(uPlot.scan(u, 'y', 1, 3), [-2, 3, 3]);
					assertOnePass(input, 1, 3);
					u.setData(toData(mode, [-8, -2, 0, 5, 8]), false);
					u.setScale('y', { min: -30, max: 30 });
					await Promise.resolve();
					assert.equal(u.scales.y._asinh, threshold == 1 ? 1 : 5, 'explicit bounds must not use the copied cutoff as a result');
					assertCutoff(u, 'y', 2);
				}
				finally { u.destroy(); }
			});
		}

		it(`mode ${mode}: inherits the captured cutoff unless a dependent scale overrides scan`, async () => {
			const scan = { minAbs: 2 };
			const scales = {
				x: { time: false },
				y: { distr: 4, scan, range: () => [-20, 20] },
				inherited: { from: 'y' },
				overridden: { from: 'y', scan: { minAbs: 4 } },
				empty: { from: 'y', scan: {} },
				enabled: { from: 'y', scan: true },
				disabled: { from: 'y', scan: false },
			};
			const keys = Object.keys(scales).slice(1);
			const x = [0, 1, 2, 3, 4];
			const values = [-8, -2, 0, 3, 8];
			const data = mode == 1 ? [x, ...keys.map(() => values)] : [null, ...keys.map(() => [x, values])];
			const u = new uPlot({
				width: 400, height: 200, mode, scales,
				axes: [], drawOrder: [], dom: { uplot: false },
				series: [{}, ...keys.map(scale => mode == 1 ? { scale } : { facets: [{ scale: 'x' }, { scale }] })],
			}, data, document.body);
			try {
				scan.minAbs = 100;
				await Promise.resolve();
				for (const [key, expected, cutoff] of [['y', 3, 2], ['inherited', 3, 2], ['overridden', 8, 4], ['empty', 2, 0], ['enabled', 2, 0], ['disabled', 2, 0]]) {
					assertCutoff(u, key, cutoff);
					assert.equal(u.scales[key]._asinh, key == 'disabled' ? 1 : expected, 'derived-scale fallback must honor scan:false and ignore the copied cutoff');
					assert.equal(typeof u.scales[key].scan, 'function');
					assert.deepEqual(uPlot.scan(u, key), [-8, 8, expected]);
					assert.deepEqual(uPlot.scan(u, key, null, null, true), [-8, 8, expected]);
					assert.equal(u.scales[key].asinh(u, key), key == 'disabled' ? 1 : expected);
				}
				assert.equal(u.scales.inherited.scan, u.scales.y.scan);
				assert.deepEqual(u.scales.disabled.scan(u, 'disabled'), [null, null]);
				values[3] = 5;
				u.setData(data);
				await Promise.resolve();
				for (const key of ['y', 'inherited', 'overridden']) {
					assert.equal(u.scales[key]._asinh, 5);
					assertCutoff(u, key, key == 'overridden' ? 4 : 2);
				}
			}
			finally { u.destroy(); }
		});

		for (const minAbs of [4, null]) {
			it(`mode ${mode}: consumes custom scan minAbs ${minAbs} without fallback reads`, async () => {
				const input = tracked([-8, -2, 0, 3, 8]);
				const result = [-8, 8, minAbs];
				const u = makePlot(mode, input.data, { scan: customScan(result) });
				try {
					await Promise.resolve();
					assert.equal(u.scales.y._asinh, minAbs ?? 1);
					assertCutoff(u, 'y', 0);
					assert.deepEqual(input.reads, []);
					result[2] = minAbs == null ? 5 : null;
					u.redraw();
					await Promise.resolve();
					assert.equal(u.scales.y._asinh, result[2] ?? 1);
					assertCutoff(u, 'y', 0);
					assert.deepEqual(input.reads, [], 'custom null is a result, not a missing threshold');
				}
				finally { u.destroy(); }
			});
		}

		it(`mode ${mode}: preserves custom triple extrema on initialization and redraw without reading data`, async () => {
			const input = tracked([-8, -2, 0, 3, 8]);
			const u = makePlot(mode, input.data, {
				scan: customScan([-100, 100, 3]),
				range: (u, min, max) => [min, max],
			});
			try {
				for (const redraw of [false, true]) {
					if (redraw)
						u.redraw();
					await Promise.resolve();
					assert.deepEqual(bounds(owner(u)), [-100, 100]);
					assert.deepEqual(bounds(u.series[1]), [-100, 100]);
					assert.deepEqual(bounds(u.scales.y), [-100, 100]);
					assert.equal(u.scales.y._asinh, 3);
					assert.deepEqual(input.reads, [], 'custom extrema and minAbs must not trigger a data scan');
				}
			}
			finally { u.destroy(); }
		});


		for (const distr of [1, 3]) {
			for (const sorted of [1, -1]) {
				it(`mode ${mode}: distr ${distr} preserves pairs, sorted ${sorted} shortcuts, and matching caches`, async () => {
					const values = Array.from({ length: 1024 }, (_, i) => sorted == 1 ? i + 1 : 1024 - i);
					const input = tracked(values);
					const series = mode == 1 ? { sorted } : { facets: [{ scale: 'x' }, { scale: 'y', sorted }] };
					const u = makePlot(mode, input.data, { distr, range: [1, 1024] }, series);
					try {
						await Promise.resolve();
						input.reset();
						assert.deepEqual(uPlot.scan(u, 'y', 0, 1023, true), [1, 1024]);
						assert.deepEqual([...new Set(input.reads)].sort((a, b) => a - b), [0, 1023]);
						assert.ok(input.reads.length <= 8);
						input.reset();
						assert.deepEqual(uPlot.scan(u, 'y', 0, 1023, true), [1, 1024]);
						assert.deepEqual(input.reads, [], 'non-asinh cache semantics remain unchanged');
						assert.deepEqual(uPlot.scan(u, 'y', 1, 1022), [2, 1023]);
					}
					finally { u.destroy(); }
				});
			}
		}
	}

	it('aligned zoom refreshes adaptive minAbs for the visible interval', async () => {
		const input = tracked([-9, -2, 0, 3, 8]);
		const u = makePlot(1, input.data);
		try {
			await Promise.resolve();
			for (const [min, max, expected] of [[2, 4, [0, 8, 3]], [0, 1, [-9, -2, 2]], [0, 4, [-9, 8, 2]]]) {
				input.reset();
				u.setScale('x', { min, max });
				await Promise.resolve();
				assertOnePass(input, min, max);
				assert.deepEqual(bounds(owner(u)), expected.slice(0, 2));
				assert.equal(u.scales.y._asinh, expected[2]);
				input.reset();
				assert.deepEqual(uPlot.scan(u, 'y', min, max, true), expected);
				assert.deepEqual(input.reads, [], 'the refreshed current-window cache requires no Y reads');
			}
		}
		finally { u.destroy(); }
	});

	it('mode 1: explicit Y update refreshes minAbs after an X zoom suppresses automatic Y ranging', async () => {
		const input = tracked([-9, -2, 0, 3, 8]);
		const u = makePlot(1, input.data, { auto: (u, viaAutoScaleX) => viaAutoScaleX });
		try {
			await Promise.resolve();
			assertOnePass(input);
			assert.equal(u.scales.y._asinh, 2);
			assert.equal(owner(u).minAbs, 2);
			assert.deepEqual(bounds(owner(u)), [-9, 8]);
			const yBounds = bounds(u.scales.y);

			input.reset();
			u.setScale('x', { min: 2, max: 4 });
			await Promise.resolve();
			assert.deepEqual(bounds(u.scales.x), [2, 4]);
			assert.deepEqual(bounds(u.scales.y), yBounds, 'suppressed Y ranging leaves the scale unchanged');
			assert.equal(u.scales.y._asinh, 2);
			assert.equal(owner(u).minAbs, undefined, 'X zoom invalidates minAbs even without a pending Y update');
			assert.deepEqual(bounds(owner(u)), [null, null]);
			assert.deepEqual(input.reads, [], 'suppressed Y ranging must not read Y data');

			u.setScale('y', { min: -20, max: 20 });
			await Promise.resolve();
			assert.deepEqual(bounds(u.scales.y), [-20, 20]);
			assert.equal(u.scales.y._asinh, 3);
			assert.equal(owner(u).minAbs, 3);
			assert.deepEqual(bounds(owner(u)), [0, 8]);
			assertOnePass(input, 2, 4);
			input.reset();
			assert.deepEqual(uPlot.scan(u, 'y', 2, 4, true), [0, 8, 3]);
			assert.deepEqual(input.reads, [], 'the explicit Y update caches the current-window triple');
		}
		finally { u.destroy(); }
	});

	for (const keys of [['a', 'b'], ['b', 'a']]) {
		it(`shares the scan result across threshold callbacks in scale order ${keys}`, async t => {
			const a = tracked([2, 7, 8]);
			const hookValues = [];
			let stat = 7;
			const u = new uPlot({
				width: 400, height: 200, drawOrder: [], axes: [], dom: { uplot: false },
				series: [{}, ...keys.map(scale => ({ scale }))],
				scales: {
					x: { time: false },
					a: { distr: 4, scan(u, key, lo, hi) {
						const [min, max] = uPlot.scan(u, key, lo, hi, true);
						return [min, max, stat];
					} },
					b: { distr: 4, asinh: u => u.scales.a.asinh(u, 'a') },
				},
				hooks: { setScale: [(u, key) => {
					if (key == 'a')
						hookValues.push(u.scales.a.asinh(u, 'a'));
				}] },
			}, [[0, 1, 2], ...keys.map(key => key == 'a' ? a.data : [4, 8, 9])]);
			t.after(() => u.destroy());
			await Promise.resolve();
			assert.deepEqual(keys.map(key => u.scales[key]._asinh), [7, 7]);
			stat = null;
			u.batch(() => u.redraw());
			assert.deepEqual(keys.map(key => u.scales[key]._asinh), [1, 1]);
			assert.deepEqual(hookValues, [2, 2], 'the temporary results expire before setScale');
			assertOnePass(a);
		});
	}

	it('defers only fully automatic tick-aware bounds in the pending range map', async t => {
		const pending = [];
		const u = new uPlot({
			width: 400, height: 200, drawOrder: [], axes: [{}, { size: 50 }],
			series: [{}, {}, { scale: 'a' }],
			scales: {
				x: { time: false }, y: { axis: 1 },
				a: { distr: 4, asinh(u) { pending.push(u._ranges.y); return 1; } },
			},
		}, [[0, 1, 2], [10, 20, 30], [-2, 0, 2]]);
		t.after(() => u.destroy());
		await Promise.resolve();
		assert.deepEqual(pending, [null]);
		assert.deepEqual(u.scales.y._raw, [10, 30]);
		u.batch(() => {
			u.setRange('y', 5, null);
			u.setRange('a', -4, 4);
		});
		assert.equal(pending[1].min, 5);
		assert.equal(pending[1].max, u.scales.y.max);
		assert.equal(u.scales.y._raw, null);
		assert.equal(u._ranges, null);
	});

	it('shared X consumes custom triples without a fallback scan or persistent aggregate', async () => {
		const result = [-9, 8, 7], calls = [];
		const u = new uPlot({
			width: 400,
			height: 200,
			drawOrder: [],
			axes: [],
			dom: { uplot: false },
			scales: {
				x: { time: false, distr: 4, range: (u, min, max) => [min, max], scan: (...args) => {
					calls.push(args);
					[args[0].series[0].min, args[0].series[0].max] = result;
					return result;
				} },
				y: { range: [0, 10] },
			},
			series: [{}, { paths: () => null, points: { show: false } }],
		}, [[-9, -2, 0, 3, 8], [1, 2, 3, 4, 5]], document.body);
		try {
			for (const minAbs of [7, null, 5]) {
				if (minAbs != 7) {
					result[2] = minAbs;
					u.setScale('x', { min: null, max: null });
				}
				await Promise.resolve();
				assert.equal(u.scales.x._asinh, minAbs ?? 1);
				assertCutoff(u, 'x', 0);
				assert.equal(u.series[0].minAbs, undefined, 'custom triples do not trigger the built-in cache scan');
				assert.deepEqual(calls.at(-1).slice(1, 4), ['x', undefined, undefined]);
				assert.equal(typeof calls.at(-1)[4], 'boolean', 'the scanner receives viaAutoScaleX');
			}
			assert.equal(calls.length, 3);
		}
		finally { u.destroy(); }
	});

	for (const asinh of [undefined, 2]) {
		it(`shared X preserves full cached extrema after zoom and auto reset (asinh ${asinh ?? 'adaptive'})`, async () => {
			const input = tracked([-9, -2, 0, 3, 8]);
			const u = new uPlot({
				width: 400,
				height: 200,
				drawOrder: [],
				axes: [],
				dom: { uplot: false },
				scales: {
					x: { time: false, distr: 4, asinh, scan: { minAbs: 2 }, range: (u, min, max) => [min, max] },
					y: { range: [0, 10] },
				},
				series: [{}, { paths: () => null, points: { show: false } }],
			}, [input.data, [1, 2, 3, 4, 5]], document.body);
			try {
				await Promise.resolve();
				assert.deepEqual(uPlot.scan(u, 'x', null, null, true), [-9, 8, 3]);
				for (const scanBeforeReset of [false, true]) {
					u.setScale('x', { min: -2, max: 3 });
					await Promise.resolve();
					assert.deepEqual(bounds(u.scales.x), [-2, 3]);

					const before = cacheSnapshot(u);
					assert.deepEqual(uPlot.scan(u, 'x'), [-9, 8, 3]);
					assert.deepEqual(cacheSnapshot(u), before, 'pure full-X scans must leave caches unchanged');
					if (scanBeforeReset) {
						input.reset();
						assert.deepEqual(uPlot.scan(u, 'x', null, null, true), [-9, 8, 3]);
						assert.deepEqual([...new Set(input.reads)].sort((a, b) => a - b), [0, 4]);
						assert.ok(input.reads.length <= 8, 'cached nearest must not require another absolute-value pass');
						assert.equal(u.series[0].minAbs, 3);
					}
					// Reset must also work without a preceding cached scan repairing the extrema.
					u.setScale('x', { min: null, max: null });
					await Promise.resolve();
					assert.deepEqual(bounds(u.scales.x), [-9, 8]);
					assert.equal(u.scales.x._asinh, asinh ?? 3);
					assert.deepEqual(uPlot.scan(u, 'x', null, null, true), [-9, 8, 3]);
				}
				for (const [i0, i1] of [[4, 2], [5, 10], [-5, -1]]) {
					input.reset();
					assert.deepEqual(uPlot.scan(u, 'x', i0, i1, false), [null, null, null]);
					assert.deepEqual(input.reads, [], 'pure invalid intervals must not read endpoints');
				}
			}
			finally { u.destroy(); }
		});
	}

	for (const mode of [1, 2]) {
		it(`mode ${mode}: public X scans include minAbs even with an explicit threshold`, async () => {
			const data = [[-9, -2, 0, 3, 8], [1, 2, 3, 4, 5]];
			const u = new uPlot({
				width: 400,
				height: 200,
				mode,
				drawOrder: [],
				axes: [],
				dom: { uplot: false },
				scales: {
					x: { time: false, distr: 4, asinh: 2, scan: { minAbs: 2 }, range: () => [-10, 10] },
					y: { range: [0, 10] },
				},
				series: [{ scan: false }, { paths: () => null, points: { show: false } }],
			}, mode == 1 ? data : [null, data], document.body);
			try {
				await Promise.resolve();
				for (const cache of [false, true])
					assert.deepEqual(uPlot.scan(u, 'x', null, null, cache), [-9, 8, 3]);
				assert.deepEqual(uPlot.scan(u, 'x', 0, 2, false), [-9, 0, 9]);
			}
			finally { u.destroy(); }
		});

		for (const [name, values, expected] of [
			['numeric minAbs', [-20, -2, 0, 3, 20], [-20, 20, 2]],
			['null minAbs', [0, 0, 0, 0, 0], [-8, 8, 4]],
			['null extrema and minAbs', [null, null, null, null, null], [-8, 8, 4]],
		]) {
			it(`mode ${mode}: toggles cached series with ${name} without Y reads and scans only an initially hidden series`, async () => {
				const inputs = [tracked([-8, -4, 0, 5, 8]), tracked(values), tracked([-30, -1, 0, 2, 30])];
				const u = makeTogglePlot(mode, inputs, [3]);
				try {
					await Promise.resolve();
					assertOnePass(inputs[0]);
					assertOnePass(inputs[1]);
					assert.deepEqual(inputs[2].reads, []);
					const cached = mode == 1 ? u.series[2] : u.series[2].facets[1];
					const hidden = mode == 1 ? u.series[3] : u.series[3].facets[1];
					const minAbs = name == 'numeric minAbs' ? 2 : null;
					assert.equal(cached.minAbs, minAbs);
					assert.equal(hidden.minAbs, undefined);
					for (const show of [false, true, false, true]) {
						for (const input of inputs) input.reset();
						u.setSeries(2, { show });
						await Promise.resolve();
						assert.deepEqual(uPlot.scan(u, 'y', null, null, true), show ? expected : [-8, 8, 4]);
						assert.equal(u.scales.y._asinh, show ? expected[2] : 4);
						assert.equal(cached.minAbs, minAbs, 'visibility changes must preserve computed caches');
						for (const input of inputs)
							assert.deepEqual(input.reads, [], 'toggling a cached series must not read any Y array');
					}

					u.setSeries(3, { show: true });
					await Promise.resolve();
					assert.deepEqual(uPlot.scan(u, 'y', null, null, true), [-30, 30, 1]);
					assert.equal(u.scales.y._asinh, 1);
					assert.equal(hidden.minAbs, 1);
					assert.deepEqual(inputs[0].reads, [], 'showing a cold series must not rescan visible series');
					assert.deepEqual(inputs[1].reads, []);
					assertOnePass(inputs[2]);

					for (const show of [false, true]) {
						for (const input of inputs) input.reset();
						u.setSeries(3, { show });
						await Promise.resolve();
						assert.deepEqual(uPlot.scan(u, 'y', null, null, true), show ? [-30, 30, 1] : expected);
						assert.equal(u.scales.y._asinh, show ? 1 : expected[2]);
						for (const input of inputs) assert.deepEqual(input.reads, []);
					}
				}
				finally { u.destroy(); }
			});
		}

		for (const change of ['replacement', 'in-place', 'window']) {
			const retainsCache = mode == 2 && change == 'window';
			it(`mode ${mode}: ${retainsCache ? 'retains hidden caches across window changes and reshow' : `invalidates hidden caches after ${change} changes and scans them only on reshow`}`, async () => {
				const visible = tracked([-8, -4, 0, 5, 8]);
				let hidden = tracked(change == 'replacement' ? [0, 0, 0, 0, 0] : [-20, -2, 0, 3, 20]);
				const u = makeTogglePlot(mode, [visible, hidden]);
				try {
					await Promise.resolve();
					const facet = mode == 1 ? u.series[2] : u.series[2].facets[1];
					assert.equal(facet.minAbs, change == 'replacement' ? null : 2);
					u.setSeries(2, { show: false });
					await Promise.resolve();
					visible.reset();
					hidden.reset();

					if (change == 'window')
						u.setScale('x', { min: 2, max: 4 });
					else {
						if (change == 'replacement')
							hidden = tracked([-30, -1, 0, 6, 30]);
						else {
							hidden.values[0] = -30;
							hidden.values[1] = -1;
							hidden.values[3] = 6;
							hidden.values[4] = 30;
						}
						const x = [0, 1, 2, 3, 4];
						const data = mode == 1 ? [x, visible.data, hidden.data] : [null, [x, visible.data], [x, hidden.data]];
						u.setData(data, change == 'replacement');
						assert.equal(facet.minAbs, undefined);
						assert.equal(u.series[2].minAbs, undefined);
						if (change == 'in-place') {
							assert.deepEqual(visible.reads, [], 'setData(false) defers all scans');
							assert.deepEqual(hidden.reads, []);
							u.redraw();
						}
					}
					await Promise.resolve();
					const i0 = change == 'window' && mode == 1 ? 2 : 0;
					if (retainsCache) {
						assert.deepEqual(visible.reads, [], 'mode 2 window changes reuse full-facet Y caches');
						assert.equal(owner(u).minAbs, 4);
						assert.deepEqual(bounds(owner(u)), [-8, 8]);
						assert.equal(facet.minAbs, 2, 'mode 2 window changes also retain hidden caches');
						assert.deepEqual(bounds(facet), [-20, 20]);
					}
					else {
						assertOnePass(visible, i0, 4);
						assert.equal(facet.minAbs, undefined, 'hidden minAbs remains uncomputed until reshow');
						assert.deepEqual(bounds(facet), [null, null]);
					}
					assert.deepEqual(hidden.reads, [], 'data and window changes must not scan hidden data');

					visible.reset();
					u.setSeries(2, { show: true });
					await Promise.resolve();
					// Mode 2 scans full facets even when the X display window changes.
					const expected = change != 'window' ? [-30, 30, 1] : mode == 1 ? [0, 20, 3] : [-20, 20, 2];
					assert.deepEqual(uPlot.scan(u, 'y', i0, 4, true), expected);
					assert.equal(u.scales.y._asinh, expected[2]);
					assert.equal(facet.minAbs, expected[2]);
					assert.equal(u.series[2].minAbs, expected[2]);
					assert.deepEqual(bounds(facet), expected.slice(0, 2));
					assert.deepEqual(bounds(u.series[2]), expected.slice(0, 2));
					if (retainsCache)
						assert.deepEqual(hidden.reads, [], 'mode 2 reshow reuses the hidden full-facet cache after zoom');
					else
						assertOnePass(hidden, i0, 4);
					assert.deepEqual(visible.reads, [], 'reshow must not rescan the valid visible series');
					hidden.reset();
					for (const show of [false, true]) {
						u.setSeries(2, { show });
						await Promise.resolve();
						assert.deepEqual(visible.reads, []);
						assert.deepEqual(hidden.reads, [], 'the refreshed hidden cache is reusable');
					}
				}
				finally { u.destroy(); }
			});
		}

		it(`mode ${mode}: excludes hidden, scan:false, and nonmatching series from all three results`, async () => {
			const u = makePlot(mode, [-8, 4]);
			try {
				await Promise.resolve();
				const excluded = [tracked([-100, 0.1]), tracked([-200, 0.2]), tracked([-300, 0.3])];
				u.addSeries({ show: false, paths: () => null, points: { show: false } });
				u.addSeries({ scan: false, paths: () => null, points: { show: false } });
				u.addSeries({ paths: () => null, points: { show: false }, ...(mode == 1 ? { scale: 'other' } : {
					facets: [{ scale: 'x' }, { scale: 'other' }],
				}) });
				u.setData([...toData(mode, [-8, 4]), ...excluded.map(input => mode == 1 ? input.data : [[0, 1], input.data])]);
				await Promise.resolve();
				for (const input of excluded) input.reset();
				for (const cache of [false, true])
					assert.deepEqual(uPlot.scan(u, 'y', null, null, cache), [-8, 4, 4]);
				assert.equal(u.scales.y._asinh, 4);
				for (const input of excluded) assert.deepEqual(input.reads, []);
				u.setSeries(2, { show: true });
				await Promise.resolve();
				assert.equal(u.scales.y._asinh, 0.1);
				assert.deepEqual(uPlot.scan(u, 'y'), [-100, 4, 0.1]);
				u.setSeries(2, { show: false });
				await Promise.resolve();
				assert.equal(u.scales.y._asinh, 4);
				assert.deepEqual(uPlot.scan(u, 'y', null, null, true), [-8, 4, 4]);
			}
			finally { u.destroy(); }
		});
	}

	it('mode 2 aggregates matching participating facets and mirrors only the primary Y facet statistics', async () => {
		const excluded = tracked([-100, 0.01]);
		const other = tracked([-200, 0.02]);
		const u = makePlot(2, [-8, 4], {}, {
			facets: [{ scale: 'x' }, { scale: 'y' }, { scale: 'y' }, { scale: 'y', scan: false }, { scale: 'other' }],
		}, [[-2, 10], excluded.data, other.data]);
		try {
			await Promise.resolve();
			excluded.reset();
			other.reset();
			const excludedFacet = u.series[1].facets[3];
			excludedFacet.min = -100;
			excludedFacet.max = 0.01;
			excludedFacet.minAbs = 0.01;
			for (const cache of [false, true])
				assert.deepEqual(uPlot.scan(u, 'y', null, null, cache), [-8, 10, 2]);
			assert.equal(u.scales.y._asinh, 2);
			assert.deepEqual(bounds(u.series[1]), [-8, 4]);
			assert.equal(u.series[1].minAbs, 4, 'series mirrors facet 1, not the aggregate or another facet');
			assert.equal(u.series[1].facets[1].minAbs, 4);
			assert.equal(u.series[1].facets[2].minAbs, 2);
			assert.deepEqual(bounds(u.series[1].facets[2]), [-2, 10]);
			assert.deepEqual(excluded.reads, []);
			assert.deepEqual(other.reads, []);
			assert.deepEqual(bounds(excludedFacet), [-100, 0.01]);
			assert.equal(excludedFacet.minAbs, 0.01);
		}
		finally { u.destroy(); }
	});
});
