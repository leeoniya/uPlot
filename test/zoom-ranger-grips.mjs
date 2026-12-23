import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../scripts/instrument.mjs';
import uPlot from '../src/uPlot.js';

const html = readFileSync(new URL('../demos/zoom-ranger-grips.html', import.meta.url), 'utf8');
const script = html.match(/<script>([^]*?)<\/script>/)[1];
const mount = new Function('uPlot', script + '\nreturn [uRanger, uZoomed];');

function mouse(target, type, clientX) {
	const e = new MouseEvent(type, {bubbles: true, button: 0, clientX, clientY: 10});
	Object.defineProperty(e, 'movementX', {value: type == 'mousemove' ? 1 : 0});
	target.dispatchEvent(e);
}

it('syncs ranger grips and ordinary drags, then resets both charts from either plot or the selection', async t => {
	const [ranger, detail] = mount(uPlot);
	t.after(() => { ranger.destroy(); detail.destroy(); });
	await Promise.resolve();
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
