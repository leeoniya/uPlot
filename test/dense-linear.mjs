import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import '../scripts/instrument.mjs';
import uPlot from '../src/uPlot.js';

async function draw(ys, { xs = ys.map((_, i) => i), pixels = 2, x = {}, ori = 0, dir = 1, mode = 1, series = {}, bands } = {}) {
	const u = new uPlot({
		mode, bands,
		width: ori == 0 ? pixels : 10, height: ori == 0 ? 10 : pixels,
		pxRatio: 1, padding: [0, 0, 0, 0], axes: [{ show: false }, { show: false }],
		cursor: { show: false }, legend: { show: false },
		scales: {
			x: { time: false, range: [0, 16], ori, dir, ...x },
			y: { range: [0, 10], ori: 1 - ori },
		},
		series: [{}, { paths: uPlot.paths.linear(), pxAlign: 1, stroke: 'black', points: { show: false },
			...(mode == 2 ? { facets: [{ scale: 'x' }, { scale: 'y' }] } : {}), ...series,
		}],
	}, mode == 2 ? [null, [xs, ys]] : [xs, ys], document.body);
	try {
		await Promise.resolve();
		return u.series[1]._paths;
	}
	finally { u.destroy(); }
}

describe('dense linear paths', () => {
	it('emits entry, data minimum, data maximum, exit, including in the final bucket', async () => {
		// Eight X values per pixel. Both maxima arrive before their minima; Y increases upwards.
		const paths = await draw([5, 9, 8, 2, 4, 3, 7, 5,   4, 7, 3, 1, 6]);
		assert.deepEqual(paths.stroke.log, [['lineTo',
			[0, 5], [0, 8], [0, 1], [0, 5],
			[1, 6], [1, 9], [1, 3], [1, 4],
		]]);
	});

	it('suppresses extrema that round to the endpoints and emits a pixel-flat bucket only once', async () => {
		const paths = await draw([
			2.2, 1.8, 8.4, 4, 3, 5, 2.3, 7.8,
			5.2, 4.8, 5.4, 5.1, 5.3, 4.9, 5, 5.2,
			3,
		]);
		assert.deepEqual(paths.stroke.log, [['lineTo', [0, 8], [0, 2], [1, 5], [2, 7]]]);
	});

	it('decimates the two sides of a null independently inside a bucket', async () => {
		const paths = await draw([null, 8, undefined, 3, 6, 9, 5, null, 4, 2, 7, undefined], {
			x: { range: [0, 32] },
		});
		assert.deepEqual(paths.stroke.log, [
					['lineTo', [0, 2], [0, 7], [0, 1], [0, 5]], ['moveTo', [1, 6]], ['lineTo', [1, 8], [1, 3]],
				]);
		assert.deepEqual(paths.gaps, [[0, 1]]);
	});

	for (const missing of [null, undefined]) {
		it(`skips an entire ${missing} bucket and restarts at the next finite sample`, async () => {
			// Five X values per pixel. Trim both ends; the third bucket also starts missing.
			const paths = await draw([
				null, undefined, 4, 8, 5,
				missing, missing, missing, missing, missing,
				missing, 3, 9, undefined, 6,
				7, 7, 7, 7, 7,
				null,
			], { pixels: 4, x: { range: [0, 20] } });
			const left = [[0, 6], [0, 2], [0, 5]], right = [[2, 1], [2, 4], [3, 3]];
			assert.deepEqual(paths.stroke.log, missing === null ? [
				['lineTo', ...left], ['moveTo', [2, 7]], ['lineTo', ...right],
			] : [['lineTo', ...left, [2, 7], ...right]]);
			assert.deepEqual(paths.gaps, missing === null ? [[1, 2]] : []);
			assert.equal(paths.clip, null);
		});
	}

	for (const [name, ori, dir, expected] of [
		['reversed X', 0, -1, [[1, 4], [1, 8], [1, 2], [1, 6], [2, 5], [2, 9], [2, 1], [2, 8]]],
		['vertical X', 1, 1, [[6, 1], [2, 1], [8, 1], [4, 1], [5, 2], [1, 2], [9, 2], [2, 2]]],
	]) {
		it(`traverses from the last sample and draws in screen coordinates with ${name}`, async () => {
			const paths = await draw([2, 9, 3, 1, 5,   4, 8, 2, 6], {
				xs: [0, .1, .2, .3, .4,   1, 1.1, 1.2, 1.3], x: { range: [0, 2] }, ori, dir,
			});
			assert.deepEqual(paths.stroke.log, [['lineTo', ...expected]]);
		});
	}

	it('keeps interior Y extrema and exact X boundaries in wide buckets', async () => {
		const ys = new Array(65).fill(5);
		ys[16] = 9; ys[17] = null; ys[18] = 1;
		ys[32] = 8; ys[47] = 2; ys[48] = 9; ys[63] = 4; ys[64] = 3;
		const paths = await draw(ys, { x: { range: [0, 64] } });
		assert.deepEqual(paths.stroke.log, [
			['lineTo', [0, 5], [0, 1]], ['moveTo', [1, 9]], ['lineTo', [1, 1], [1, 6], [2, 7]],
		]);
		assert.ok(paths.gaps.length > 0);
	});

	it('closes each filled run to the same baseline without stroking a connector', async () => {
		const paths = await draw([2, 9, null, 7, null, null, 1, 3], { pixels: 16, series: { fill: 'red', fillTo: () => 5 } });
		assert.equal(paths.clip, null);
		assert.deepEqual(paths.gaps, [[1, 3], [3, 6]]);
		assert.deepEqual(paths.stroke.log, [
			['lineTo', [0, 8], [1, 1]], ['moveTo', [3, 3], [6, 9]], ['lineTo', [7, 7]],
		]);
		assert.deepEqual(paths.fill.log, [
			...paths.stroke.log.slice(0, -1), ['lineTo', [7, 7], [7, 5], [6, 5]],
			['moveTo', [0, 8]], ['lineTo', [1, 1], [1, 5], [0, 5]],
		]);
	});

	it('uses the emitted column, not the rounded sample X, to close a decimated run', async () => {
		const paths = await draw([0, 9, 8, 7, 6, 5, 4, null, 2, 8], { series: { fill: 'red' } });
		assert.equal(paths.clip, null);
		assert.deepEqual(paths.fill.log.slice(-2), [['moveTo', [0, 10]], ['lineTo', [0, 6], [0, 10], [0, 10]]]);
	});

	it('does not connect runs separated by a gap narrower than a pixel, in reverse and vertical plots', async () => {
		for (const [ori, dir] of [[0, -1], [1, 1]]) {
			const paths = await draw([2, 3, 4, null, 8, 9, 7, 6, 5], {
				ori, dir, xs: [0, .1, .2, .3, .4, .5, .6, .7, .8],
				series: { fill: 'red' },
			});
			assert.equal(paths.clip, null);
			assert.equal(paths.gaps[0][0], paths.gaps[0][1]);
			const restart = paths.stroke.log.find(command => command[0] == 'moveTo');
			assert.equal(restart[1][1 - ori], ori == 0 ? 6 : 4, 'restart at y=4 in reverse traversal');
		}
	});

	it('preserves interpolation next to undefined, even after an otherwise splittable gap', async () => {
		const paths = await draw([2, null, 3, undefined, null, undefined, 9], { pixels: 16 });
		assert.deepEqual(paths.gaps, [[0, 2], [3, 5]]);
		assert.ok(paths.clip);
		assert.deepEqual(paths.stroke.log, [['lineTo', [0, 8], [2, 7], [6, 1]]]);
	});

	it('splits the same runs for pass-through and copied gaps', async () => {
		const ys = [2, 3, null, 9];
		const original = await draw(ys, { pixels: 16 });
		for (const copy of [false, true]) {
			let calls = 0;
			const paths = await draw(ys, { pixels: 16, series: {
				gaps(u, si, lo, hi, gaps) {
					calls++;
					return copy ? structuredClone(gaps) : gaps;
				},
			} });
			assert.equal(calls, 1);
			assert.equal(paths.clip, null);
			assert.deepEqual(paths.stroke.log, original.stroke.log);
		}
	});

	it('detects a replacement of the last endpoint and preserves fractional coordinates', async () => {
		const ys = [2, 3, null, 9, 5, null, 7, 1];
		for (const edit of [false, true]) {
			const paths = await draw(ys, { pixels: 8, dir: -1, series: {
				pxAlign: 0,
				gaps(u, si, lo, hi, gaps) {
					assert.deepEqual([lo, hi], [0, 7]);
					assert.deepEqual(gaps, [[5, 6], [6.5, 7.5]]);
					return edit ? [gaps[0], [gaps[1][0], gaps[1][1] - .25]] : gaps;
				},
			} });
			assert.equal(!!paths.clip, edit);
			assert.equal(paths.stroke.log.some(([op]) => op == 'moveTo'), !edit);
			assert.equal(paths.gaps[1][1], edit ? 7.25 : 7.5);
		}
	});

	it('treats fixed gap lists like callbacks, including equal, empty and additional intervals', async () => {
		for (const [ys, gaps, split, clip] of [
			[[2, 3, null, 9], [[1, 3]], true, false],
			[[2, 3, null, 9], [[1, 2]], false, true],
			[[2, 3, null, 9], [], false, false],
			[[2, 3, 4, 9], [[1, 3]], false, true],
		]) {
			const fixed = Object.freeze(gaps.map(Object.freeze));
			for (const option of [fixed, () => fixed]) {
				const paths = await draw(ys, { pixels: 16, series: { gaps: option } });
				assert.deepEqual(paths.gaps, fixed);
				assert.equal(paths.stroke.log.some(([op]) => op == 'moveTo'), split);
				assert.equal(!!paths.clip, clip);
			}
		}
	});

	it('applies a custom clip exactly once even when the stroke cannot split', async () => {
		for (const alignGaps of [-1, 1]) {
			let calls = 0;
			const paths = await draw([2, 3, null, 9], { pixels: 16, series: {
				alignGaps,
				gaps(u, si, lo, hi, gaps) {
					calls++;
					return [[gaps[0][0], gaps[0][1] + .5]];
				},
			} });
			assert.equal(calls, 1);
			assert.deepEqual(paths.gaps, alignGaps == 1 ? [[2, 3.5]] : [[1, 2.5]]);
			assert.ok(paths.clip);
		}
	});

	it('retains clips for edited gaps, aligned gaps, bands and facets', async () => {
		for (const options of [
			{ series: { gaps: (_u, _s, _lo, _hi, gaps) => [[gaps[0][0] + 1, gaps[0][1]]] } },
			{ series: { alignGaps: 1 } }, { bands: [{ series: [1, null], dir: -1 }] }, { mode: 2 },
		]) {
			const paths = await draw([2, 3, null, 9], { pixels: 16, ...options });
			assert.ok(paths.clip);
			assert.deepEqual(paths.stroke.log, [['lineTo', [0, 8], [1, 7], [3, 1]]]);
		}
		const spanned = await draw([2, 3, null, 9], { pixels: 16, series: { spanGaps: true } });
		assert.equal(spanned.gaps, null);
		assert.deepEqual(spanned.stroke.log, [['lineTo', [0, 8], [1, 7], [3, 1]]]);
	});

	it('visits an out-of-order X inside a dense facet', async () => {
		const xs = new Array(65).fill(0);
		xs[3] = 32; xs[64] = 64;
		const paths = await draw(new Array(xs.length).fill(5), { xs, x: { range: [0, 64] }, mode: 2 });
		assert.deepEqual(paths.stroke.log, [['lineTo', [0, 5], [1, 5], [2, 5]]]);
	});

	it('uses projected bucket boundaries on uneven X data and skips unoccupied pixels', async () => {
		// sqrt(x) spans three pixels: .81 still belongs to column 0, and 1 starts column 1.
		const paths = await draw([5, 5, 9,   7, 4, 5, 3, 4, 5, 4, 5, 2,   6], {
			xs: [0, .04, .81,   1, 1.2, 1.5, 1.7, 2, 2.2, 2.5, 3, 3.6,   9],
			pixels: 3, x: { range: [0, 9], distr: 100, fwd: Math.sqrt, bwd: v => v * v },
		});
		assert.deepEqual(paths.stroke.log, [['lineTo', [0, 5], [0, 1], [1, 3], [1, 8], [3, 4]]]);
	});
});
