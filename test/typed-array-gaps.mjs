import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import uPlot from './helpers/with-path-cache.mjs';

function plot(t, data, opts) {
	const u = new uPlot({
		width: 180, height: 120, pxRatio: 1, padding: [0, 0, 0, 0],
		axes: [{ show: false }, { show: false }], scales: { x: { time: false } },
		cursor: { show: false }, legend: { show: false },
		series: [{}, { stroke: 'red' }], ...opts,
	}, data, document.body);
	t.after(() => u.destroy());
	return u;
}

// Convert after rounding to the input precision. Keep the two charts' builders independent.
async function comparePaths(t, columns, { mode = 1, dir = 1, width = 180, path = 'linear', spanGaps = false, bands, disp, zoom } = {}) {
	const xs = columns[0].map((_, i) => i);
	const make = ([x, ...ys]) => plot(t, mode == 1 ? [x, ...ys] : [null, ...ys.map(y => [x, y])], {
		mode, width, bands, scales: { x: { time: false, dir }, y: { range: [0, 10] } },
		series: [{}, ...ys.map(() => ({
			...(mode == 2 ? { facets: [{ scale: 'x', sorted: 1 }, { scale: 'y' }] } : {}),
			paths: uPlot.paths[path](disp && { disp }), spanGaps,
			stroke: 'red', fill: 'blue', points: { show: true },
		}))],
	});
	const data = [xs, ...columns];
	const reference = make(data.map(col => Array.from(col, v => Number.isNaN(v) ? null : v)));
	const actual = make(data);
	const paths = u => u.series.slice(1).map(s => [s._paths, s.points._paths]);
	async function check() {
		await Promise.resolve();
		assert.ok(reference.series[1]._paths);
		assert.deepEqual(paths(actual), paths(reference));
		assert.deepEqual(actual.ctx.log.splice(0), reference.ctx.log.splice(0));
	}
	await check();
	if (zoom) {
		actual.setScale('x', zoom);
		reference.setScale('x', zoom);
		await check();
	}
}

for (const Type of [Float32Array, Float64Array]) {
	describe(`${Type.name} Y gaps`, () => {
		it('retains the input buffers and rescans after in-place edits', async t => {
			const xs = new Type([0, 1, 2, 3, 4]);
			const ys = new Type([NaN, 2, 5, 3, NaN]);
			const data = [xs, ys];
			const u = plot(t, data);
			await Promise.resolve();
			const s = u.series[1];
			assert.equal(u.data[1], ys);
			assert.deepEqual([s.min, s.max], [2, 5]);

			ys.set([1, NaN, NaN, 6, 4]);
			u.setData(data);
			await Promise.resolve();
			assert.deepEqual([s.min, s.max], [1, 6]);
			assert.equal(s._paths.gaps.length, 1);
			ys.fill(NaN);
			u.setData(data, false);
			u.redraw();
			await Promise.resolve();
			assert.equal(s._paths, null);

			ys.set([3, 2, 1, 0, 4]);
			u.setData(data);
			await Promise.resolve();
			assert.equal(u.data[0], xs);
			assert.equal(u.data[1], ys);
			assert.deepEqual([...ys], [3, 2, 1, 0, 4]);
			assert.deepEqual([s.min, s.max], [0, 4]);
			assert.deepEqual(s._paths.gaps, []);
		});

		for (const path of ['linear', 'stepped', 'spline', 'bars']) {
			it(`${path}: matches null gaps, fills and points at both zoom edges`, async t => {
				const ys = new Type([NaN, 5, NaN, NaN, 2.35, 5, NaN, 0, NaN, NaN, 7, NaN]);
				for (const mode of [1, 2]) {
					for (const spanGaps of [false, true])
						await comparePaths(t, [ys], { path, mode, spanGaps, zoom: { min: 3.5, max: 7.5 } });
				}
			});
		}

		for (const dir of [1, -1]) {
			it(`keeps dense extrema and exits across interior, boundary and empty buckets (dir ${dir})`, async t => {
				const ys = new Type([
					5, 9, NaN, 2, 4, 3, NaN, NaN,
					NaN, 1, 8, NaN, 2, 7, 3, 6,
					NaN, NaN, NaN, NaN, NaN, NaN, NaN, NaN,
					NaN, 4, NaN, 6, 9, 3, NaN, 2, 5,
				]);
				for (const spanGaps of [false, true])
					await comparePaths(t, [ys], { dir, width: 4, spanGaps });
			});
		}

		it('handles missing values on either band edge and in bar intervals', async t => {
			const hi = new Type([8, NaN, 7, NaN, 8, 9, NaN, 6]);
			const lo = new Type([2, 1, NaN, 3, NaN, 2, 1, 2]);
			for (const path of ['linear', 'bars'])
				await comparePaths(t, [hi, lo], { path, bands: [{ series: [1, 2], fill: 'green' }] });
			await comparePaths(t, [hi, lo], { path: 'bars', disp: {
				y0: { values: u => u.data[2] }, y1: { values: u => u.data[1] },
			} });
		});

		for (const percent of [false, true]) {
			it(`excludes gaps from signed stack totals and bases (percent ${percent})`, async t => {
				const lower = new Type([2, NaN, -4, NaN]);
				const u = plot(t, [new Type([0, 1, 2, 3]), lower, new Type([6, 3, -4, -2])], {
					series: [{}, { stroke: 'red' }, { stroke: 'blue' }],
					stack: { groups: [{ series: [1, 2], dir: 0 }], percent },
				});
				await Promise.resolve();
				assert.deepEqual(u._data[1], percent ? [.25, null, -.5, null] : [2, null, -4, null]);
				assert.deepEqual(u._data[2], percent ? [1, 1, -1, -1] : [8, 3, -8, -2]);
				assert.deepEqual(u._base[2], percent ? [.25, 0, -.5, 0] : [2, 0, -4, 0]);
				assert.equal(u.data[1], lower);
				assert.deepEqual([...lower], [2, NaN, -4, NaN]);
			});
		}

		it('selects gaps by default but hides the marker and leaves the formatted value blank', async t => {
			for (const tooltip of [false, true]) {
				const u = plot(t, [new Type([0, 1, 2]), new Type([2, NaN, 4])], {
					cursor: { focus: { prox: 100 } }, legend: { show: true }, tooltip: { show: tooltip },
				});
				await Promise.resolve();
				u.setCursor({ left: u.valToPos(1, 'x'), top: u.valToPos(3, 'y') });
				await Promise.resolve();
				assert.equal(u.cursor.idxs[1], 1);
				assert.ok(u.over.querySelector('.u-cursor-pt').classList.contains('u-off'));
				assert.equal((tooltip ? u.tooltip : u.legend).values[1]._, '');
			}
		});

		it('clears the faceted marker and passes null to the value formatter after setData', async t => {
			const xs = new Type([0, 1, 2]);
			let value;
			const u = plot(t, [null, [xs, new Type([2, 3, 4])]], {
				mode: 2, cursor: { dataIdx: () => 1 }, legend: { show: true },
				series: [{}, {
					facets: [{ scale: 'x' }, { scale: 'y' }], stroke: 'red',
					value: (u, v) => { value = v; return String(v); },
				}],
			});
			await Promise.resolve();
			u.setCursor({ left: u.valToPos(1, 'x'), top: u.valToPos(3, 'y') });
			await Promise.resolve();
			const marker = u.over.querySelector('.u-cursor-pt');
			assert.equal(marker.classList.contains('u-off'), false);
			assert.equal(value, 3);

			const ys = new Type([2, NaN, 4]);
			u.setData([null, [xs, ys]]);
			await Promise.resolve();
			assert.equal(u.data[1][1], ys);
			assert.equal(ys[1], NaN);
			assert.equal(marker.classList.contains('u-off'), true);
			assert.equal(value, null);
		});

		it('skips consecutive gaps with either null or NaN in the hover skip set', async t => {
			for (const skip of [[null], [null, 0], [NaN]]) {
				const u = plot(t, [new Type([0, 1, 2, 3]), new Type([2, NaN, NaN, 4])], { cursor: { hover: { skip } } });
				await Promise.resolve();
				assert.equal(u.cursor.dataIdx(u, 1, 1, 1), 0);
				assert.equal(u.cursor.dataIdx(u, 1, 2, 2), 3);
			}
		});
	});
}

it('keeps raw NaN, null and alignment holes distinct in plain arrays', async t => {
	const data = [[0, 1, 2, 3, 4, 5, 6], [1, NaN, 2, null, 4, undefined, 6]];
	for (const [skip, expected] of [[[null], [1, 2, 4]], [[NaN], [0, 3, 4]]]) {
		const u = plot(t, data, { cursor: { hover: { skip } } });
		await Promise.resolve();
		assert.deepEqual([1, 3, 5].map(i => u.cursor.dataIdx(u, 1, i, i)), expected);
		assert.equal(u.series[1]._paths.gaps.length, 1);
	}
});
