import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import '../scripts/instrument.mjs';
import uPlot from '../src/uPlot.js';

async function draw(ys, { xs = ys.map((_, i) => i), pixels = 2, x = {}, ori = 0, dir = 1, mode = 1 } = {}) {
	const u = new uPlot({
		mode,
		width: ori == 0 ? pixels : 10, height: ori == 0 ? 10 : pixels,
		pxRatio: 1, padding: [0, 0, 0, 0], axes: [{ show: false }, { show: false }],
		cursor: { show: false }, legend: { show: false },
		scales: {
			x: { time: false, range: [0, 16], ori, dir, ...x },
			y: { range: [0, 10], ori: 1 - ori },
		},
		series: [{}, { paths: uPlot.paths.linear(), pxAlign: 1, stroke: 'black', points: { show: false },
			...(mode == 2 ? { facets: [{ scale: 'x' }, { scale: 'y' }] } : {}),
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

	it('flushes a lone occupied column and records a null gap inside it', async () => {
		const paths = await draw([null, 8, undefined, 3, 6, 9, 5, null, 4, 2, 7, undefined], {
			x: { range: [0, 32] },
		});
		assert.deepEqual(paths.stroke.log, [['lineTo', [0, 2], [0, 8], [0, 1], [0, 3]]]);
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
			assert.deepEqual(paths.stroke.log, [['lineTo',
				[0, 6], [0, 2], [0, 5], [2, 7], [2, 1], [2, 4], [3, 3],
			]]);
			assert.deepEqual(paths.gaps, missing === null ? [[1, 2]] : []);
			assert.equal(paths.clip !== null, missing === null);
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
		assert.deepEqual(paths.stroke.log, [['lineTo',
			[0, 5], [0, 9], [0, 1], [0, 5], [1, 2], [1, 8], [1, 1], [1, 6], [2, 7],
		]]);
		assert.ok(paths.gaps.length > 0);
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
