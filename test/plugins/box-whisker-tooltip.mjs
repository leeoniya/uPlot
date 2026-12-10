import { it } from 'node:test';
import assert from 'node:assert/strict';
import '../../scripts/instrument.mjs';
import uPlot from '../../src/uPlot.js';
import groups from '../../demos/box-whisker.js';

async function renderCharts(t, ...steps) {
	const previousUPlot = globalThis.uPlot;
	globalThis.uPlot = uPlot;
	const charts = [];
	t.after(() => {
		for (const u of charts) u.destroy();
		globalThis.uPlot = previousUPlot;
	});
	for (const step of steps)
		charts.push(...await groups[0].steps[step].render());
	return charts;
}

function assertColumns(u, min, max, indices) {
	assert.equal(u.scales.x.distr, 2);
	assert.deepEqual([u.scales.x.min, u.scales.x.max], [min, max]);
	assert.deepEqual(u.axes[0]._splits, indices);
	assert.deepEqual(u.axes[0]._values, u.axes[0].values(u, indices));

	const frame = u.ctx.log.slice(u.ctx.log.findLastIndex(([op]) => op === 'clearRect'));
	const bodies = frame.flatMap(([op, color], i) => op === 'fillStyle' && color === '#eee' ? [frame[i + 1][1]] : []);
	assert.equal(bodies.length, indices.length);
	bodies.forEach(([left, , width], i) => {
		assert.ok(width > 0 && Math.abs(left + width / 2 - u.valToPos(indices[i], 'x', true)) <= 1);
	});
}

function assertHighlight(u, idx) {
	assert.equal(u.cursor.idx, idx);
	const left = u.valToPos(idx - 0.5, 'x');
	const right = u.valToPos(idx + 0.5, 'x');
	const {style} = u.under.firstElementChild;
	assert.equal(style.transform, `translateX(${Math.round(left)}px)`);
	assert.equal(style.width, `${Math.round(right - left)}px`);
}

it('box-whisker demo shows formatted values and moves the column highlight without repainting', async t => {
	const [u] = await renderCharts(t, 0);
	const table = u.over.querySelector('.u-tooltip');
	assert.ok(table);
	assert.equal(u.root.querySelector('.u-legend'), null);
	assert.equal(table.querySelector('.u-marker'), null);
	assert.deepEqual([...table.querySelectorAll('tbody .u-label')].map(el => el.textContent), ['Lib', 'Median', 'q1', 'q3', 'min', 'max']);

	const painted = structuredClone(u.ctx.log);
	for (const idx of [0, 1, u.data[0].length - 1]) {
		u.setCursor({ left: u.valToPos(idx, 'x'), top: 40 });
		assertHighlight(u, idx);
		assert.deepEqual([...table.querySelectorAll('tbody .u-value')].map(el => el.textContent), [
			u.axes[0].values(u, [idx])[0],
			...u.data.slice(1, 6).map(column => column[idx] == null ? '' : uPlot.fmtNum(column[idx])),
		]);
	}
	await Promise.resolve();
	assert.deepEqual(u.ctx.log, painted);
});

it('centers a single category and snaps outward without clamping to that category', async t => {
	const [u] = await renderCharts(t, 0);
	u.setData(u.data.map(column => column.slice(0, 1)));
	await Promise.resolve();
	assertColumns(u, -0.5, 0.5, [0]);

	for (const [min, max, expected] of [
		[0, 0, [-0.5, 0.5]], [-1.6, 0.6, [-2.5, 1.5]], [-2.5, 1.5, [-2.5, 1.5]],
	]) {
		assert.deepEqual(u.scales.x.range(u, min, max), expected);
		assert.deepEqual(u.cursor.drag.setRange(u, 'x', min, max), expected);
	}
	assert.deepEqual(u.cursor.drag.setRange(u, 'y', 0.1, 0.9), [0.1, 0.9]);

	u.setRange('x', -2.5, 1.5);
	await Promise.resolve();
	assertColumns(u, -2.5, 1.5, [0]);
});

it('drag-zooms to one whole category and resets without moving off the highlighted index', async t => {
	const [u, peer] = await renderCharts(t, 0, 1);
	const indices = u.data[0];
	const idx = Math.floor(indices.length / 2);
	assertColumns(u, -0.5, indices.length - 0.5, indices);

	const mouse = (type, x, target = u.over) => {
		target.dispatchEvent(new MouseEvent(type, {
			bubbles: true, button: 0, movementX: type === 'mousemove' ? 1 : 0,
			clientX: u.rect.left + u.valToPos(x, 'x'), clientY: u.rect.top + 40,
		}));
	};
	mouse('mousedown', idx - 0.2);
	mouse('mousemove', idx + 0.2);
	assertHighlight(u, idx);
	mouse('mouseup', idx + 0.2, document);
	await Promise.resolve();
	assertColumns(u, idx - 0.5, idx + 0.5, [idx]);
	assertHighlight(u, idx);
	assertColumns(peer, -0.5, peer.data[0].length - 0.5, peer.data[0]);

	mouse('dblclick', idx);
	await Promise.resolve();
	assertColumns(u, -0.5, indices.length - 0.5, indices);
	assertHighlight(u, idx);
});
