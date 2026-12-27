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

function throwFromBatch(u, deferHooks, change) {
	let message = '';
	try {
		u.batch(() => { change?.(); throw new Error('expected batch failure'); }, deferHooks);
	}
	catch (error) {
		message = error.message;
	}
	assert.equal(message, 'expected batch failure', 'the caller receives the original callback error');
}

// Reproduced on master 4aa4c1d801fe6f61c07881f037411807bdd3a26b.
describe('master scheduler bugs', () => {
	// batch() left queuedCommit occupied when its callback threw.
	for (const deferHooks of [false, true]) {
		it(`schedules later canvas work after a batch callback throws (deferHooks=${deferHooks})`, async () => {
			const u = await plot();
			try {
				const before = clearCount(u);
				throwFromBatch(u, deferHooks);
				u.setSize({ width: 240, height: 200 });
				await Promise.resolve();
				assert.equal(clearCount(u) - before, 1, 'a thrown batch must not leave commit ownership occupied');
				assert.equal(u.root.querySelector('canvas').width, 240);
			}
			finally { u.destroy(); }
		});

		it(`draws and reports changes made before a batch callback throws (deferHooks=${deferHooks})`, async () => {
			const u = await plot();
			const delivered = [];
			u.hooks.setSeries = [(u, i) => delivered.push(i)];
			try {
				const before = clearCount(u);
				throwFromBatch(u, deferHooks, () => u.setSeries(1, { show: false }));
				assert.deepEqual(delivered, deferHooks ? [] : [1]);
				await Promise.resolve();
				assert.equal(clearCount(u) - before, 1, 'the partial batch draws on the next queued commit');
				assert.equal(u.series[1].show, false);
				assert.deepEqual(delivered, [1], 'queued hooks are flushed, not abandoned');
				u.setSeries(2, { show: false });
				assert.deepEqual(delivered, [1, 2], 'later hooks fire synchronously');
			}
			finally { u.destroy(); }
		});
	}

	// The same exception path also left deferHooks enabled.
	it('restores ordinary hook delivery after a deferred batch callback throws', async () => {
		const u = await plot();
		let calls = 0;
		u.hooks.setLegend = [() => calls++];
		try {
			throwFromBatch(u, true);
			u.setLegend();
			assert.equal(calls, 1, 'later public calls must not enter an abandoned deferred queue');
		}
		finally { u.destroy(); }
	});

	it('preserves outer hook deferral across an inner nondeferred batch', async () => {
		const u = await plot();
		const delivered = [];
		u.hooks.setSeries = [(u, i) => delivered.push(i)];
		try {
			// No delivered hook starts a batch. This exposes lost nesting state
			// without entering the separate live-queue nontermination scenario.
			u.batch(() => {
				u.setSeries(1, { show: false });
				u.batch(() => u.setSeries(2, { show: false }), false);
				u.setSeries(1, { show: true });
			}, true);
			const beforeFlush = delivered.slice();
			await Promise.resolve();
			assert.deepEqual(beforeFlush, [], 'the inner batch must not cancel the outer deferral');
			assert.deepEqual(delivered, [1, 2, 1], 'notifications retain their operation order');
		}
		finally { u.destroy(); }
	});
});
