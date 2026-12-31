import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import '../scripts/instrument.mjs';
import uPlot from '../src/uPlot.js';

// Baseline: master 4aa4c1d801fe6f61c07881f037411807bdd3a26b.
// These regressions stay skipped until the lifecycle bugs are fixed.
function plot(cursor = {}, hooks = {}) {
	return new uPlot({
		width: 240,
		height: 160,
		pxRatio: 1,
		padding: [0, 0, 0, 0],
		legend: { show: false, live: false },
		axes: [{ show: false }, { show: false }],
		scales: {
			x: { time: false, range: [0, 2] },
			y: { range: [0, 3] },
		},
		series: [{}, { stroke: 'blue', points: { show: false } }],
		cursor,
		hooks,
	}, [[0, 1, 2], [1, 2, 1]], document.body);
}

function deletionError(u) {
	try {
		u.delSeries(1);
		return '';
	}
	catch (error) {
		return `${error.name}: ${error.message}`;
	}
}

async function drainCommits() {
	await Promise.resolve();
	await Promise.resolve();
	await Promise.resolve();
	// The current legend renders on a frame; master renders it synchronously.
	await new Promise(requestAnimationFrame);
}

describe('master lifecycle bugs (4aa4c1d801fe6f61c07881f037411807bdd3a26b)', () => {
	// delSeries calls remove() on the null slot reserved for a shared cursor point.
	it.skip('delSeries preserves the shared cursor point when deleting a null point slot', async () => {
		let deleted = 0;
		const u = plot({ points: { one: true }, focus: { prox: Infinity } }, {
			delSeries: [() => deleted++],
		});
		try {
			await Promise.resolve();
			const point = u.over.querySelector('.u-cursor-pt');
			assert.equal(point instanceof HTMLElement, true);
			assert.equal(deletionError(u), '', 'deleting a shared-point null slot must not throw');
			assert.equal(u.series.length, 1);
			assert.equal(deleted, 1);
			assert.equal(u.over.querySelector('.u-cursor-pt') === point, true);
		}
		finally { u.destroy(); }
	});

	// initCursorPt returns undefined when the custom callback supplies no HTMLElement.
	it.skip('delSeries accepts a custom cursor points.show returning no HTMLElement', async () => {
		let shown = 0;
		let deleted = 0;
		const u = plot({ points: { show: () => { shown++; return null; } } }, {
			delSeries: [() => deleted++],
		});
		try {
			await Promise.resolve();
			assert.equal(shown, 1);
			assert.equal(u.over.querySelector('.u-cursor-pt') === null, true);
			assert.equal(deletionError(u), '', 'deleting a series without a cursor HTMLElement must not throw');
			assert.equal(u.series.length, 1);
			assert.equal(deleted, 1);
		}
		finally { u.destroy(); }
	});

	it('delSeries clears focus and restores the opacity of remaining series and cursor markers', async () => {
		const data = [[0, 1, 2], [1, 2, 1], [2, 1, 2]];
		const u = new uPlot({
			width: 240, height: 160, pxRatio: 1,
			padding: [0, 0, 0, 0],
			axes: [{ show: false }, { show: false }],
			legend: { show: true, live: false },
			// Explicit focus must not be repaired by a new cursor hover during commit.
			cursor: { focus: { prox: -1 }, points: { one: false } },
			focus: { alpha: 0.25 },
			scales: {
				x: { time: false, range: [0, 2] },
				y: { range: [0, 3] },
			},
			series: [
				{},
				{ class: 'remaining', stroke: 'blue', points: { show: false } },
				{ stroke: 'red', points: { show: false } },
			],
		}, data, document.body);
		const focusedRow = () => u.root.querySelector('.u-legend .u-focus');
		try {
			await drainCommits();
			const remaining = u.series[1];
			const marker = u.over.querySelector('.u-cursor-pt');
			assert.equal(u.focus.idx, null);
			assert.equal(remaining.alpha, 1);
			assert.equal(focusedRow(), null);

			u.setSeries(2, { focus: true });
			await drainCommits();
			assert.equal(u.focus.idx, 2);
			assert.equal(u.series[2].alpha, 1);
			assert.equal(remaining.alpha, 0.25);
			assert.equal(marker.style.opacity, '0.25');
			assert.ok(focusedRow());

			u.delSeries(2);
			assert.equal(u.focus.idx, null);
			assert.equal(remaining.alpha, 1);
			assert.equal(marker.style.opacity, '1');
			u.setData([data[0], data[1]]);
			await drainCommits();
			assert.equal(u.series.length, 2);
			assert.equal(u.data.length, 2);
			assert.equal(u.series[1] === remaining, true);
			assert.equal(focusedRow(), null);
			assert.equal(remaining.alpha, 1);
		}
		finally { u.destroy(); }
	});

	// destroy clears listener bookkeeping without removing the document mouseup listener.
	it.skip('destroy during a drag detaches the document mouseup listener', async () => {
		let destroyed = false;
		let mouseups = 0;
		let listener;
		let targetIsDocument = false;
		const u = plot({
			drag: { x: true, y: false },
			bind: {
				mouseup: (self, target, callback) => {
					targetIsDocument = target === document;
					return listener = event => {
						mouseups++;
						// Count leaked dispatches without forwarding to a destroyed chart.
						if (!destroyed)
							callback(event);
					};
				},
			},
		}, { destroy: [() => { destroyed = true; }] });
		try {
			await Promise.resolve();
			u.over.getBoundingClientRect = () => new DOMRect(0, 0, 240, 160);
			u.syncRect();
			u.over.dispatchEvent(new MouseEvent('mousedown', {
				bubbles: true, button: 0, buttons: 1, clientX: 40, clientY: 40,
			}));
			assert.equal(typeof listener, 'function', 'mousedown must install a mouseup listener');
			assert.equal(targetIsDocument, true);
			u.destroy();
			assert.equal(destroyed, true);
			document.dispatchEvent(new MouseEvent('mouseup', { button: 0, clientX: 80, clientY: 40 }));
			assert.equal(mouseups, 0, 'document mouseup must not reach the bound callback after destroy');
		}
		finally {
			const needsDestroy = !destroyed;
			destroyed = true;
			if (listener)
				document.removeEventListener('mouseup', listener);
			if (needsDestroy)
				u.destroy();
		}
	});
});
