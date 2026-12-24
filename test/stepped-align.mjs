import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import '../scripts/instrument.mjs';
import uPlot from '../src/uPlot.js';

const xs = [0, 1, 2, 3];

async function build(t, ys, { ori, dir, ...opts }) {
	const u = new uPlot({
		width: 400, height: 240, pxRatio: 1, padding: [0, 0, 0, 0],
		axes: [{ show: false }, { show: false }], cursor: { show: false }, legend: { show: false },
		scales: { x: { time: false, ori, dir, range: [-1, 4] }, y: { ori: 1 - ori, range: [0, 10] } },
		series: [{}, { paths: uPlot.paths.stepped(opts), width: 2, stroke: 'blue', points: { show: false } }],
	}, [xs, ys], document.body);
	t.after(() => u.destroy());
	await Promise.resolve();

	const { stroke, gaps } = u.series[1]._paths;
	const px = x => Math.round(u.valToPos(x, 'x', true));
	const py = y => Math.round(u.valToPos(y, 'y', true));
	const vertices = stroke.log.flatMap(([name, ...args]) => name == 'lineTo' ? args : [])
		.map(([x, y]) => ori == 0 ? [x, y] : [y, x]);
	// Compare in data order, whichever way the path was drawn.
	const forward = px(1) > px(0);
	return { px, py, gaps, forward, vertices: forward ? vertices : vertices.reverse() };
}

// Each corner repeats the previous or next vertex on flat ends, so drop consecutive duplicates.
const distinct = points => points.filter((p, i) => i == 0 || p[0] != points[i - 1][0] || p[1] != points[i - 1][1]);

describe('stepped() alignment follows the data, not the screen', () => {
	for (const ori of [0, 1]) {
		for (const dir of [1, -1]) {
			for (const align of [1, -1]) {
				const name = `ori=${ori}, dir=${dir}, align=${align}`;

				for (const extend of [false, true]) {
					it(`holds each value up to the ${align == 1 ? 'next' : 'previous'} sample, ${name}, extend=${extend}`, async t => {
						const { px, py, vertices } = await build(t, [2, 8, 4, 6], { ori, dir, align, extend });
						const expected = align == 1
							? [[0, 2], [1, 2], [1, 8], [2, 8], [2, 4], [3, 4], [3, 6]]
							: [[0, 2], [0, 8], [1, 8], [1, 4], [2, 4], [2, 6], [3, 6]];
						if (extend)
							align == 1 ? expected.push([4, 6]) : expected.unshift([-1, 2]);
						assert.deepEqual(distinct(vertices), expected.map(([x, y]) => [px(x), py(y)]));
					});
				}

				it(`shifts gap edges by half the stroke width, ${name}`, async t => {
					const { px, gaps, forward } = await build(t, [2, null, 4, 6], { ori, dir, align });
					const shift = forward ? align : -align;
					assert.deepEqual(gaps, [[px(0) + shift, px(2) + shift].sort((a, b) => a - b)]);
				});
			}
		}
	}
});
