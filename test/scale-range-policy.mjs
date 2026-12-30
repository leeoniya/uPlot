import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import '../scripts/instrument.mjs';
import uPlot from '../src/uPlot.js';

const data = [[0, 1, 2], [10, 20, 30]];

const nextCommit = () => Promise.resolve();

function makePlot({ data: plotData = data, scales = {}, mode = 1, interactive = false, axes } = {}) {
	return new uPlot({
		width: 400,
		height: 300,
		mode,
		dom: { uplot: interactive },
		axes,
		scales: {
			x: { time: false, ...scales.x },
			y: { ...scales.y },
		},
		series: [{}, { stroke: 'blue' }],
	}, plotData, document.body);
}

function paddedRange(calls) {
	return (u, min, max) => {
		calls.push([min, max]);
		return min == null ? [-100, 100] : [min - 1, max + 1];
	};
}

describe('scale range policy', () => {
	describe('default numeric padding', () => {
		const cases = [
			[undefined, [8, 32]],
			[{ min: {}, max: {} }, [8, 32]],
			[{ min: { pad: .1 }, max: { pad: .1 } }, [8, 32]],
			[{ min: { pad: 0 }, max: {} }, [10, 32]],
			[{ min: {}, max: { pad: 0 } }, [8, 30]],
			[{ min: { pad: 0 }, max: { pad: 0 } }, [10, 30]],
		];

		for (const [range, expected] of cases) {
			if (range != null) {
				it(`uses 10% for omitted rangeNum padding: ${JSON.stringify(range)}`, () => {
					assert.deepEqual(uPlot.rangeNum(10, 30, range), expected);
				});
			}
			for (const mode of [1, 2]) {
				it(`uses 10% for omitted padding in mode ${mode}: ${JSON.stringify(range)}`, async () => {
					const u = makePlot({ mode, data: mode == 1 ? data : [null, data], scales: { y: { range } } });
					try {
						await nextCommit();
						assert.deepEqual([u.scales.y.min, u.scales.y.max], expected);
					}
					finally {
						u.destroy();
					}
				});
			}
		}
	});

	describe('logarithmic limits (#769)', () => {
		for (const mode of [1, 2]) {
			for (const logExp of [false, true]) {
				it(`reevaluates each soft limit against the raw data (mode ${mode}, logExp: ${logExp})`, async t => {
					const range = { min: { soft: 5 }, max: { soft: 80 } };
					const toData = values => mode == 1 ? [[0, 1], values] : [null, [[0, 1], values]];
					const u = makePlot({
						mode, data: toData([1, 100]),
						scales: { y: { distr: 3, range } },
						axes: [{}, { logExp }],
					});
					t.after(() => u.destroy());
					await nextCommit();
					const { y } = u.scales;
					assert.deepEqual([y.min, y.max], [1, 100]);
					if (!logExp)
						assert.equal(u.axes[1]._splits.length, 19);

					for (const [values, expected] of [
						[[6, 70], [5, 80]],
						[[2, 70], [1, 80]],
						[[6, 90], [5, 100]],
						[[1, 100], [1, 100]],
					]) {
						u.setData(toData(values));
						await nextCommit();
						assert.deepEqual([y.min, y.max], expected);
						assert.ok(u.axes[1]._splits.length > 0);
						for (const v of values)
							assert.ok(Number.isFinite(u.valToPos(v, 'y')));
					}
				});
			}

			it(`applies log limits on both axes (mode ${mode})`, async t => {
				const values = [[3, 31], [3, 31]];
				for (const [range, expected] of [
					[{}, [2, 32]],
					[{ zeroIf: 1, min: { pad: 1 }, max: { pad: 1 } }, [2, 32]],
					[[null, null], [2, 32]],
					[[null, 24], [2, 24]],
					[[5, null], [5, 32]],
					[{ min: { soft: 0 }, max: { soft: 45 } }, [2, 45]],
					[{ min: { hard: 4, soft: 1 }, max: { hard: 25, soft: 50 } }, [4, 25]],
				]) {
					const scale = { distr: 3, log: 2, range };
					const u = makePlot({ mode, data: mode == 1 ? values : [null, values], scales: { x: scale, y: scale } });
					t.after(() => u.destroy());
					await nextCommit();
					for (const key of ['x', 'y']) {
						const sc = u.scales[key];
						assert.deepEqual([sc.min, sc.max], expected, `${key}: ${JSON.stringify(range)}`);
						assert.ok(Number.isFinite(u.valToPos(8, key)));
					}
				}
			});
		}

		it('keeps noise at a power of ten from filling half the plot below a soft maximum', async t => {
			const values = [100, 100.000001];
			const range = { max: { soft: 100.000002 } };
			const u = makePlot({ data: [[0, 1], values], scales: { y: { distr: 3, range } } });
			t.after(() => u.destroy());
			await nextCommit();
			const { y } = u.scales;
			assert.deepEqual([y.min, y.max], [10, 100.000002]);
			assert.ok(Math.abs(u.valToPos(values[1], 'y') - u.valToPos(values[0], 'y')) < 1);

			// The raw maximum crosses the soft limit even though the midpoint still rounds to 100.
			u.setData([[0, 1], [100, 100.000003]]);
			await nextCommit();
			assert.deepEqual([y.min, y.max], [10, 1000]);
		});

		for (const base of [2, 10]) {
			it(`uses the relative flat threshold for base ${base} without the linear cutoff`, async t => {
				for (const [range, values, expected] of [
					[undefined, [1, 1.00000001], [1 / base, base]],
					[{}, [1, 1.00000001], [1 / base, base]],
					[{ flat: 0 }, [1, 1.00000001], [1, base]],
					[{ flat: 0.01 }, [1, 1.001], [1 / base, base]],
					[{ flat: 0.01 }, [1, 1.02], [1, base]],
					[{ flat: 0.99 }, [1, 100], base == 10 ? [1, 100] : [1, 128]],
					[{ min: { hard: 0.75 }, max: { soft: 1.01 } }, [1, 1.00000001], [0.75, 1.01]],
					[{ min: { soft: 1 }, max: { soft: 1.01 } }, [1, 1.00000001], [1, 1.01]],
					[{}, [1e-30, 1e-29], base == 10 ? [1e-30, 1e-29] : [2 ** -100, 2 ** -96]],
				]) {
					const u = makePlot({ data: [[0, 1], values], scales: { y: { distr: 3, log: base, range } } });
					t.after(() => u.destroy());
					await nextCommit();
					assert.deepEqual([u.scales.y.min, u.scales.y.max], expected, `${values}: ${JSON.stringify(range)}`);
				}
			});
		}

		it('expands coincident log positions unless hard limits prevent it', async t => {
			const values = [100000, 100000.00000000003];
			for (const limit of ['soft', 'hard']) {
				const range = { min: { [limit]: values[0] }, max: { [limit]: values[1] } };
				const u = makePlot({ data: [[0, 1], values], scales: { y: { distr: 3, range } } });
				t.after(() => u.destroy());
				await nextCommit();
				if (limit == 'soft')
					assert.ok(Number.isFinite(u.valToPos(values[0], 'y')));
				else
					assert.deepEqual([u.scales.y.min, u.scales.y.max], [null, null]);
			}
		});

		it('clears log bounds for a nonpositive scan minimum or hard maximum', async t => {
			for (const y of [
				{ distr: 3, range: {}, scan: () => [0, 30] },
				{ distr: 3, range: { max: { hard: 0 } } },
			]) {
				const u = makePlot({ scales: { y } });
				t.after(() => u.destroy());
				await nextCommit();
				assert.deepEqual([u.scales.y.min, u.scales.y.max], [null, null]);
			}
		});

		it('keeps flat and fully clipped ranges usable and clears empty log data', async t => {
			const range = { min: { hard: 2 }, max: { hard: 60 } };
			const u = makePlot({ scales: { y: { distr: 3, range } } });
			t.after(() => u.destroy());
			await nextCommit();
			for (const values of [[10, 10], [200, 300], [0.1, 0.2], [0, -1]]) {
				u.setData([[0, 1], values]);
				await nextCommit();
				const { min, max } = u.scales.y;
				if (values[1] <= 0)
					assert.deepEqual([min, max], [null, null]);
				else
					assert.ok(2 <= min && min < max && max <= 60, `${values}: ${min}, ${max}`);
			}
		});
	});

	describe('setRange', () => {
		for (const key of ['x', 'y']) {
			for (const auto of [true, false]) {
				for (const [min, max] of [[-10, 40], [-10, null], [null, 40], [null, null]]) {
					it(`applies ${key} bounds [${min}, ${max}] with auto: ${auto}`, async () => {
						const calls = [];
						const u = makePlot({ scales: { [key]: { auto, scan: true, range: paddedRange(calls) } } });
						try {
							await nextCommit();
							calls.length = 0;

							u.setRange(key, min, max);
							await nextCommit();

							const extrema = key == 'x' ? [0, 2] : [10, 30];
							assert.deepStrictEqual(calls, min == null || max == null ? [extrema] : []);
							assert.deepStrictEqual([u.scales[key].min, u.scales[key].max], [
								min ?? extrema[0] - 1,
								max ?? extrema[1] + 1,
							]);
							assert.equal(u.scales[key].auto(u, false), auto);
						}
						finally {
							u.destroy();
						}
					});
				}
			}
		}
	});

	describe('explicit range locks', () => {
		const bounds = scale => [scale.min, scale.max];

		for (const mode of [1, 2]) {
			it(`#755 mode ${mode}: hiding and showing the last series preserves a manual zoom`, async t => {
				const u = makePlot({mode, data: mode == 1 ? data : [null, data], interactive: true});
				t.after(() => u.destroy());
				await nextCommit();
				const {x, y} = u.scales;
				const label = [...u.root.querySelectorAll('.u-label')].at(-1);
				u.setRange('x', .25, 1.75);
				u.setScale('y', {min: 12, max: 24});
				await nextCommit();
				for (const show of [false, true]) {
					label.click();
					await nextCommit();
					assert.equal(u.series[1].show, show);
					assert.deepEqual(bounds(x), [.25, 1.75]);
					assert.deepEqual(bounds(y), [12, 24]);
				}
			});

			it(`mode ${mode}: pending bounds take priority over visibility in either order`, async t => {
				const u = makePlot({mode, data: mode == 1 ? data : [null, data]});
				t.after(() => u.destroy());
				await nextCommit();
				for (const hideFirst of [false, true]) {
					u.batch(() => {
						if (hideFirst) u.setSeries(1, {show: false});
						u.setRange('y', 12, 24);
						if (!hideFirst) u.setSeries(1, {show: false});
					});
					assert.deepEqual(bounds(u.scales.y), [12, 24]);
					u.setRange('y', null, null);
					u.setSeries(1, {show: true});
					await nextCommit();
					assert.deepEqual(bounds(u.scales.y), [8, 32]);
				}
			});
		}

		for (const [min, max] of [[null, 40], [0, null], [null, null]]) {
			it(`unlocks Y with [${min}, ${max}] even when the lock did not change its bounds`, async t => {
				const u = makePlot({scales: {y: {range: paddedRange([])}}});
				t.after(() => u.destroy());
				await nextCommit();
				const {y} = u.scales;
				u.setRange('y', y.min, y.max);
				await nextCommit();
				u.setRange('x', 0, 1);
				await nextCommit();
				assert.deepEqual(bounds(y), [9, 31]);
				u.setScale('y', {min, max});
				await nextCommit();
				assert.deepEqual(bounds(y), [min ?? 9, max ?? 21]);
				u.setRange('x', 1, 2);
				await nextCommit();
				assert.deepEqual(bounds(y), [19, 31]);
			});
		}

		it('retains the last accepted lock after rejected requests', async t => {
			const u = makePlot({scales: {y: {min: 12, max: 24}}});
			t.after(() => u.destroy());
			await nextCommit();
			u.setRange('y', null, 0);
			await nextCommit();
			u.setRange('x', 0, 1);
			await nextCommit();
			assert.deepEqual(bounds(u.scales.y), [12, 24]);
			u.setRange('y', null, null);
			await nextCommit();
			u.setRange('y', 30, 10);
			u.setRange('x', 1, 2);
			await nextCommit();
			assert.deepEqual(bounds(u.scales.y), [19, 31]);
		});

		it('mode 2: a redraw or reused X range does not lock X, and facet invalidation does not reset Y', async t => {
			const u = new uPlot({
				width: 400, height: 300, mode: 2,
				dom: { uplot: false },
				scales: {x: {time: false, auto: false, scan: true}, y: {min: 11, max: 22}},
				series: [{}, {}, {}],
			}, [null, data, [[3, 4], [100, 200]]], document.body);
			t.after(() => u.destroy());
			await nextCommit();
			const {x, y} = u.scales;
			u.setData(u.data);
			await nextCommit();
			u.redraw();
			await nextCommit();
			for (const show of [false, true]) {
				u.redraw();
				u.setSeries(2, {show});
				await nextCommit();
				assert.deepEqual(bounds(x), show ? [0, 4] : [0, 2]);
				assert.deepEqual(bounds(y), [11, 22]);
			}
		});
	});

	describe('X scale', () => {
		it('ranges automatic bounds but not fully concrete public bounds', async () => {
			const calls = [];
			const u = makePlot({ scales: { x: { range: paddedRange(calls) } } });
			try {
				await nextCommit();
				assert.deepStrictEqual(calls, [[0, 2]]);
				assert.deepStrictEqual([u.scales.x.min, u.scales.x.max], [-1, 3]);

				calls.length = 0;
				u.setScale('x', { min: 0.25, max: 1.75 });
				await nextCommit();
				assert.deepStrictEqual(calls, []);
				assert.deepStrictEqual([u.scales.x.min, u.scales.x.max], [0.25, 1.75]);

			}
			finally {
				u.destroy();
			}
		});

		it('sets concrete bounds through setRange without calling scale.range', async () => {
			const calls = [];
			const u = makePlot({ scales: { x: { range: paddedRange(calls) } } });
			try {
				await nextCommit();
				calls.length = 0;

				u.setRange('x', 0.25, 1.75);
				await nextCommit();
				assert.deepStrictEqual(calls, []);
				assert.deepStrictEqual([u.scales.x.min, u.scales.x.max], [0.25, 1.75]);
			}
			finally {
				u.destroy();
			}
		});

		it('calculates only null or undefined bounds', async () => {
			const calls = [];
			const u = makePlot({ scales: { x: { range: paddedRange(calls) } } });
			try {
				await nextCommit();
				calls.length = 0;

				u.setScale('x', { min: -10, max: null });
				await nextCommit();
				assert.deepStrictEqual(calls, [[0, 2]]);
				assert.deepStrictEqual([u.scales.x.min, u.scales.x.max], [-10, 3]);

				calls.length = 0;
				u.setScale('x', { min: undefined, max: 10 });
				await nextCommit();
				assert.deepStrictEqual(calls, [[0, 2]]);
				assert.deepStrictEqual([u.scales.x.min, u.scales.x.max], [-1, 10]);

				calls.length = 0;
				u.setScale('x', { min: null, max: null });
				await nextCommit();
				assert.deepStrictEqual(calls, [[0, 2]]);
				assert.deepStrictEqual([u.scales.x.min, u.scales.x.max], [-1, 3]);
			}
			finally {
				u.destroy();
			}
		});

		it('ranges setData autoscaling and double-click reset, but not an explicit zoom', async () => {
			const calls = [];
			const u = makePlot({ scales: { x: { range: paddedRange(calls) } }, interactive: true });
			try {
				await nextCommit();
				calls.length = 0;

				u.setData([[10, 20, 30], [1, 2, 3]]);
				await nextCommit();
				assert.deepStrictEqual(calls, [[10, 30]]);
				assert.deepStrictEqual([u.scales.x.min, u.scales.x.max], [9, 31]);

				calls.length = 0;
				u.setScale('x', { min: 12, max: 18 });
				await nextCommit();
				assert.deepStrictEqual(calls, []);
				assert.deepStrictEqual([u.scales.x.min, u.scales.x.max], [12, 18]);

				u.over.dispatchEvent(new MouseEvent('dblclick', {
					bubbles: true,
					cancelable: true,
					button: 0,
				}));
				await nextCommit();
				assert.deepStrictEqual(calls, [[10, 30]]);
				assert.deepStrictEqual([u.scales.x.min, u.scales.x.max], [9, 31]);
			}
			finally {
				u.destroy();
			}
		});

		for (const [method, xs, min, max] of [
			['setRange', [10], -0.5, 0.5],
			['setScale', [10, 30, 90], -0.25, 2.75],
		]) {
			it(`${method} preserves fractional ordinal bounds outside the data`, async () => {
				const u = makePlot({ data: [xs, xs], scales: { x: { distr: 2 } } });
				try {
					await nextCommit();
					if (method == 'setRange')
						u.setRange('x', min, max);
					else
						u.setScale('x', { min, max });
					await nextCommit();
					assert.deepStrictEqual([u.scales.x.min, u.scales.x.max], [min, max]);
					assert.deepStrictEqual(u.axes[0]._splits, xs.map((_, i) => i));
					assert.deepStrictEqual(u.axes[0]._values, xs.map(String));

					u.setRange('x', max + 1, max + 2);
					u.setRange('x', 0, 0);
					await nextCommit();
					assert.deepStrictEqual([u.scales.x.min, u.scales.x.max], [max + 1, max + 2]);
					assert.deepStrictEqual(u.axes[0]._splits, []);
				}
				finally {
					u.destroy();
				}
			});
		}

		it('uses the automatic ordinal bound only on the null side', async () => {
			const calls = [];
			const u = makePlot({ scales: { x: { distr: 2, range: paddedRange(calls) } } });
			try {
				await nextCommit();
				calls.length = 0;

				u.setRange('x', 0.75, null);
				await nextCommit();
				assert.deepStrictEqual(calls, [[0, 2]]);
				assert.deepStrictEqual([u.scales.x.min, u.scales.x.max], [0.75, 3]);

				calls.length = 0;
				u.setScale('x', { min: null, max: 1.25 });
				await nextCommit();
				assert.deepStrictEqual(calls, [[0, 2]]);
				assert.deepStrictEqual([u.scales.x.min, u.scales.x.max], [-1, 1.25]);
			}
			finally {
				u.destroy();
			}
		});
	});

	describe('Y scale', () => {
		it('bypasses range for concrete bounds and calculates each null side', async () => {
			const calls = [];
			const u = makePlot({ scales: { y: { range: paddedRange(calls) } } });
			try {
				await nextCommit();
				assert.deepStrictEqual(calls, [[10, 30]]);
				assert.deepStrictEqual([u.scales.y.min, u.scales.y.max], [9, 31]);

				calls.length = 0;
				u.setScale('y', { min: 11, max: 22 });
				await nextCommit();
				assert.deepStrictEqual(calls, []);
				assert.deepStrictEqual([u.scales.y.min, u.scales.y.max], [11, 22]);

				u.setScale('y', { min: 0, max: null });
				await nextCommit();
				assert.deepStrictEqual(calls, [[10, 30]]);
				assert.deepStrictEqual([u.scales.y.min, u.scales.y.max], [0, 31]);

				calls.length = 0;
				u.setScale('y', { min: undefined, max: 40 });
				await nextCommit();
				assert.deepStrictEqual(calls, [[10, 30]]);
				assert.deepStrictEqual([u.scales.y.min, u.scales.y.max], [9, 40]);

				calls.length = 0;
				u.setScale('y', { min: null, max: null });
				await nextCommit();
				assert.deepStrictEqual(calls, [[10, 30]]);
				assert.deepStrictEqual([u.scales.y.min, u.scales.y.max], [9, 31]);
			}
			finally {
				u.destroy();
			}
		});

		it('supports partial bounds in faceted mode', async () => {
			const calls = [];
			const u = makePlot({
				mode: 2,
				data: [null, data],
				scales: { y: { range: paddedRange(calls) } },
			});
			try {
				await nextCommit();
				calls.length = 0;

				u.setScale('y', { min: 0, max: null });
				await nextCommit();
				assert.deepStrictEqual(calls, [[10, 30]]);
				assert.deepStrictEqual([u.scales.y.min, u.scales.y.max], [0, 31]);

				calls.length = 0;
				u.setScale('y', { min: null, max: 40 });
				await nextCommit();
				assert.deepStrictEqual(calls, [[10, 30]]);
				assert.deepStrictEqual([u.scales.y.min, u.scales.y.max], [9, 40]);
			}
			finally {
				u.destroy();
			}
		});
	});

	it('rejects crossed partial ranges without swapping the explicit side', async () => {
		const xCalls = [];
		const yCalls = [];
		const u = makePlot({
			scales: {
				x: { range: paddedRange(xCalls) },
				y: { range: paddedRange(yCalls) },
			},
		});
		try {
			await nextCommit();
			const initialX = [u.scales.x.min, u.scales.x.max];
			const initialY = [u.scales.y.min, u.scales.y.max];
			xCalls.length = yCalls.length = 0;

			u.setScale('x', { min: 10, max: null });
			await nextCommit();
			assert.deepStrictEqual(xCalls, [[0, 2]]);
			assert.deepStrictEqual([u.scales.x.min, u.scales.x.max], initialX);

			yCalls.length = 0;
			u.setScale('y', { min: null, max: 0 });
			await nextCommit();
			assert.deepStrictEqual(yCalls, [[10, 30]]);
			assert.deepStrictEqual([u.scales.y.min, u.scales.y.max], initialY);
		}
		finally {
			u.destroy();
		}
	});

	it('applies the same concrete and partial rules with empty data', async () => {
		const concreteCalls = [];
		const concrete = makePlot({
			data: [[], []],
			scales: {
				x: { min: 1, max: 2, range: paddedRange(concreteCalls) },
				y: { min: 3, max: 4, range: paddedRange(concreteCalls) },
			},
		});
		try {
			await nextCommit();
			assert.deepStrictEqual(concreteCalls, []);
			assert.deepStrictEqual([concrete.scales.x.min, concrete.scales.x.max], [1, 2]);
			assert.deepStrictEqual([concrete.scales.y.min, concrete.scales.y.max], [3, 4]);
		}
		finally {
			concrete.destroy();
		}

		const partialCalls = { x: [], y: [] };
		const partial = makePlot({
			data: [[], []],
			scales: {
				x: {
					min: -10,
					max: null,
					range: (u, min, max) => {
						partialCalls.x.push([min, max]);
						return [-100, 100];
					},
				},
				y: {
					min: null,
					max: 10,
					range: (u, min, max) => {
						partialCalls.y.push([min, max]);
						return [-100, 100];
					},
				},
			},
		});
		try {
			await nextCommit();
			assert.deepStrictEqual(partialCalls, { x: [[null, null]], y: [[null, null]] });
			assert.deepStrictEqual([partial.scales.x.min, partial.scales.x.max], [-10, 100]);
			assert.deepStrictEqual([partial.scales.y.min, partial.scales.y.max], [-100, 10]);
		}
		finally {
			partial.destroy();
		}
	});
});
