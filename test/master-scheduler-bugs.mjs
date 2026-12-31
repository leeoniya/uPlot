import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import '../scripts/instrument.mjs';
import uPlot from '../src/uPlot.js';

const initial = [[0, 1, 2], [10, 20, 30], [30, 20, 10]];


async function plot() {
	const u = new uPlot({
		width: 200, height: 200, pxRatio: 1,
		padding: [0, 0, 0, 0],
		axes: [{ show: false }, { show: false }],
		legend: { show: false },
		cursor: { focus: { prox: -1 } },
		scales: { x: { time: false, range: [0, 2] }, y: { range: [0, 100] } },
		series: [{}, ...['red', 'blue'].map(stroke => ({
			stroke, value: (u, value) => value, points: { show: false },
		}))],
	}, initial, document.body);
	await Promise.resolve();
	return u;
}

function clearCount(u) {
	return u.ctx.log.filter(entry => entry[0] == 'clearRect').reduce((count, entry) => count + entry.length - 1, 0);
}


// Reproduced on master 4aa4c1d801fe6f61c07881f037411807bdd3a26b and current source.
// Skipped until separate scheduler fixes land. Assertions describe the intended
// behavior; no runtime fix is part of the legend migration.
describe('known master scheduler bugs', () => {
	// batch() leaves queuedCommit occupied when its callback throws.
	it.skip('schedules later canvas work after a batch callback throws', async () => {
		const u = await plot();
		try {
			const before = clearCount(u);
			assert.throws(() => u.batch(() => { throw new Error('expected batch failure'); }), /expected batch failure/);
			u.setSize({ width: 240, height: 200 });
			await Promise.resolve();
			assert.equal(clearCount(u) - before, 1, 'a thrown batch must not leave commit ownership occupied');
			assert.equal(u.root.querySelector('canvas').width, 240);
		}
		finally { u.destroy(); }
	});
});
