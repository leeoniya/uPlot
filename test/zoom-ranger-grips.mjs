import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../scripts/instrument.mjs';
import uPlot from '../src/uPlot.js';

async function mount(t, demo, Plot = uPlot) {
	const html = readFileSync(new URL(`../demos/${demo}.html`, import.meta.url), 'utf8');
	const script = html.match(/<script>([^]*?)<\/script>/)[1];
	const [ranger, detail] = new Function('uPlot', script + '\nreturn [uRanger, uZoomed];')(Plot);
	t.after(() => { ranger.destroy(); detail.destroy(); });
	await Promise.resolve();
	return [ranger, detail];
}

class HiDpiRanger extends uPlot {
	constructor(opts, ...args) {
		if (opts.cursor.drag?.setRange === false)
			opts.pxRatio = 2;
		super(opts, ...args);
	}
}

function mouse(target, type, clientX) {
	const e = new MouseEvent(type, {bubbles: true, button: 0, clientX, clientY: 10});
	Object.defineProperty(e, 'movementX', {value: type == 'mousemove' ? 1 : 0});
	target.dispatchEvent(e);
}

for (const demo of ['zoom-ranger', 'zoom-ranger-xy', 'zoom-ranger-grips']) {
	it(`${demo} starts with a full-height selection at a custom pixel ratio`, async t => {
		const [ranger] = await mount(t, demo, HiDpiRanger);
		assert.notEqual(ranger.pxRatio, devicePixelRatio);
		assert.equal(ranger.select.height, parseFloat(ranger.over.style.height));
	});
}

for (const selector of ['.u-grip-r', '.u-select']) {
	it(`clamps ${selector} to the ranger's right edge at a custom pixel ratio`, async t => {
		const [ranger, detail] = await mount(t, 'zoom-ranger-grips', HiDpiRanger);
		const plotWidth = parseFloat(ranger.over.style.width);
		const {left, width} = ranger.select;
		const start = left + (selector === '.u-grip-r' ? width : width / 2);
		mouse(ranger.over.querySelector(selector), 'mousedown', start);
		mouse(document, 'mouseup', start + plotWidth);
		await Promise.resolve();
		assert.equal(ranger.select.left + ranger.select.width, plotWidth);
		assert.equal(detail.scales.x.max, ranger.scales.x.max);
	});
}

it('syncs ranger grips and ordinary drags, then resets both charts from either plot or the selection', async t => {
	const [ranger, detail] = await mount(t, 'zoom-ranger-grips');
	for (const u of [ranger, detail]) {
		u.over.getBoundingClientRect = () => new DOMRect(0, 0, parseFloat(u.over.style.width), parseFloat(u.over.style.height));
		u.syncRect();
	}

	const selection = ranger.over.querySelector('.u-select');
	const leftGrip = selection.querySelector('.u-grip-l');
	const rightGrip = selection.querySelector('.u-grip-r');
	const range = u => [u.scales.x.min, u.scales.x.max];
	const full = range(ranger);
	function assertAligned() {
		const {left, width, height} = ranger.select;
		assert.ok(width > 0 && height > 0);
		assert.deepEqual(range(ranger), full);
		const [min, max] = range(detail);
		assert.ok(Math.abs(ranger.valToPos(min, 'x') - left) < 1e-6);
		assert.ok(Math.abs(ranger.valToPos(max, 'x') - (left + width)) < 1e-6);
	}

	assert.deepEqual(range(detail), [1, 4.5]);
	for (const target of [selection, leftGrip, rightGrip]) {
		const {left, width} = ranger.select;
		const start = left + (target === leftGrip ? 0 : target === rightGrip ? width : width / 2);
		mouse(target, 'mousedown', start);
		mouse(document, 'mousemove', start + 10);
		mouse(document, 'mousemove', start + 30);
		mouse(document, 'mouseup', start + 40);
		await Promise.resolve();
		assert.equal(ranger.select.left, left + (target === rightGrip ? 0 : 40));
		assert.equal(ranger.select.width, width + (target === leftGrip ? -40 : target === rightGrip ? 40 : 0));
		assertAligned();
	}

	for (const [reset, drag] of [[ranger.over, detail.over], [detail.over, ranger.over], [selection, detail.over], [leftGrip, ranger.over]]) {
		mouse(reset, 'dblclick', ranger.select.left);
		await Promise.resolve();
		assert.deepEqual(range(detail), full);
		assert.equal(ranger.select.width, 0);
		assert.equal(ranger.select.height, 0);

		mouse(drag, 'mousedown', 100);
		mouse(drag, 'mousemove', 400);
		mouse(document, 'mouseup', 400);
		await Promise.resolve();
		assertAligned();
	}
});
