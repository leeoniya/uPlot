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

function boxDrawing(u) {
	return u.ctx.log.slice(u.ctx.log.findLastIndex(([op]) => op === 'save'));
}

function assertCategories(u, min, max, indices) {
	assert.equal(u.scales.x.distr, 2);
	assert.deepEqual([u.scales.x.min, u.scales.x.max], [min, max]);
	assert.deepEqual(u.axes[0]._splits, indices);
	assert.deepEqual(u.axes[0]._values, u.axes[0].values(u, indices));

	const bodies = boxDrawing(u).filter(([op]) => op === 'rect').map(([, body]) => body);
	assert.equal(bodies.length, indices.length);
	const ori = u.scales.x.ori;
	bodies.forEach((body, i) => {
		const size = body[ori + 2];
		assert.ok(size > 0 && Math.abs(body[ori] + size / 2 - u.valToPos(indices[i], 'x', true)) <= 1);
	});
}

function cursorAt(u, idx) {
	const pos = u.valToPos(idx, 'x');
	return u.scales.x.ori == 0 ? {left: pos, top: 40} : {left: 40, top: pos};
}

function assertHighlight(u, idx) {
	assert.equal(u.cursor.idx, idx);
	const horizontal = u.scales.x.ori == 1;
	const start = u.valToPos(idx - 0.5, 'x');
	const end = u.valToPos(idx + 0.5, 'x');
	const {style} = u.under.firstElementChild;
	assert.notEqual(style.display, 'none');
	assert.equal(style.transform, `translate${horizontal ? 'Y' : 'X'}(${Math.round(start)}px)`);
	assert.equal(horizontal ? style.height : style.width, `${Math.round(end - start)}px`);
	assert.equal(horizontal ? style.width : style.height, '100%');
}

it('shows the same benchmark as vertical and horizontal boxes', async t => {
	assert.equal(groups[0].steps.length, 2);
	const [vertical, horizontal] = await renderCharts(t, 0, 1);
	assert.deepEqual(horizontal.data, vertical.data);
	assert.deepEqual(horizontal.axes[0]._values, vertical.axes[0]._values);
	assert.deepEqual([vertical.scales.x.ori, vertical.scales.y.ori], [0, 1]);
	assert.deepEqual([horizontal.scales.x.ori, horizontal.scales.y.ori], [1, 0]);
	assert.ok(horizontal.valToPos(0, 'x') < horizontal.valToPos(1, 'x'));
	assert.ok(horizontal.valToPos(120, 'y') < horizontal.valToPos(130, 'y'));
});

it('strokes boxes and whiskers together with solid, centered half-width caps', async t => {
	for (const u of await renderCharts(t, 0, 1)) {
		const frame = boxDrawing(u);
		assert.deepEqual(frame.filter(([op]) => op === 'setLineDash'), [['setLineDash', [[]]]]);
		assert.equal(frame.filter(([op]) => op === 'stroke').length, 1);

		const x = u.scales.x.ori;
		const y = u.scales.y.ori;
		const [, box] = frame.find(([op]) => op === 'rect');
		const width = box[x + 2];
		for (const limit of [u.data[4][0], u.data[5][0]]) {
			const pos = u.valToPos(limit, 'y', true);
			const i = frame.findIndex(([op, point]) => op === 'moveTo' &&
				point[x] === box[x] + width / 4 && Math.abs(point[y] - pos) <= 0.5);
			assert.ok(i >= 0, 'cap starts a quarter of the way across the box at the whisker limit');
			const [op, end] = frame[i + 1];
			assert.equal(op, 'lineTo');
			assert.equal(end[x], box[x] + 3 * width / 4);
			assert.equal(end[y], frame[i][1][y]);
		}
	}
});

async function checkTooltip(t, step) {
	const [u] = await renderCharts(t, step);
	const table = u.over.querySelector('.u-tooltip');
	assert.ok(table);
	assert.equal(u.root.querySelector('.u-legend'), null);
	assert.equal(table.querySelector('.u-marker'), null);
	assert.deepEqual([...table.querySelectorAll('tbody .u-label')].map(el => el.textContent), ['Lib', 'Median', 'q1', 'q3', 'min', 'max']);

	const painted = structuredClone(u.ctx.log);
	for (const idx of [0, 1, u.data[0].length - 1]) {
		u.setCursor(cursorAt(u, idx));
		assertHighlight(u, idx);
		assert.deepEqual([...table.querySelectorAll('tbody .u-value')].map(el => el.textContent), [
			u.axes[0].values(u, [idx])[0],
			...u.data.slice(1, 6).map(column => column[idx] == null ? '' : uPlot.fmtNum(column[idx])),
		]);
	}
	u.setCursor({left: -10, top: -10});
	assert.equal(u.under.firstElementChild.style.display, 'none');
	await Promise.resolve();
	assert.deepEqual(u.ctx.log, painted);
}

it('centers a single category and snaps outward without clamping to that category', async t => {
	const [u] = await renderCharts(t, 0);
	u.setData(u.data.map(column => column.slice(0, 1)));
	await Promise.resolve();
	assertCategories(u, -0.5, 0.5, [0]);

	for (const [min, max, expected] of [
		[0, 0, [-0.5, 0.5]], [-1.6, 0.6, [-2.5, 1.5]], [-2.5, 1.5, [-2.5, 1.5]],
	]) {
		assert.deepEqual(u.scales.x.range(u, min, max), expected);
		assert.deepEqual(u.cursor.drag.setRange(u, 'x', min, max), expected);
	}
	assert.deepEqual(u.cursor.drag.setRange(u, 'y', 0.1, 0.9), [0.1, 0.9]);

	u.setRange('x', -2.5, 1.5);
	await Promise.resolve();
	assertCategories(u, -2.5, 1.5, [0]);
});

async function checkZoom(t, step) {
	const [u, peer] = await renderCharts(t, step, 1 - step);
	const indices = u.data[0];
	const idx = Math.floor(indices.length / 2);
	assertCategories(u, -0.5, indices.length - 0.5, indices);

	const mouse = (type, x, target = u.over) => {
		const {left, top} = cursorAt(u, x);
		target.dispatchEvent(new MouseEvent(type, {
			bubbles: true, button: 0,
			movementX: type === 'mousemove' && step === 0 ? 1 : 0,
			movementY: type === 'mousemove' && step === 1 ? 1 : 0,
			clientX: u.rect.left + left, clientY: u.rect.top + top,
		}));
	};
	mouse('mousedown', idx - 0.2);
	mouse('mousemove', idx + 0.2);
	assertHighlight(u, idx);
	mouse('mouseup', idx + 0.2, document);
	await Promise.resolve();
	assertCategories(u, idx - 0.5, idx + 0.5, [idx]);
	assertHighlight(u, idx);
	assertCategories(peer, -0.5, peer.data[0].length - 0.5, peer.data[0]);

	mouse('dblclick', idx);
	await Promise.resolve();
	assertCategories(u, -0.5, indices.length - 0.5, indices);
	assertHighlight(u, idx);
}

for (const [step, {id}] of groups[0].steps.entries()) {
	it(`${id} boxes show formatted values and move the highlight without repainting`, t => checkTooltip(t, step));
	it(`${id} boxes zoom to one whole category and reset without losing the highlight`, t => checkZoom(t, step));
}
