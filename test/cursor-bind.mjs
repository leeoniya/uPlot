import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../scripts/instrument.mjs';
import uPlot from '../src/uPlot.js';

const html = readFileSync(new URL('../demos/cursor-bind.html', import.meta.url), 'utf8');
const script = html.match(/<script>([^]*?)<\/script>/)[1];
const mount = new Function('uPlot', 'prompt', script + '\nreturn sync.plots;');
const xRange = u => [u.scales.x.min, u.scales.x.max];

async function gesture(u, from, to = from, ctrlKey = false) {
	const {left, top, width, height} = u.rect;
	function mouse(type, x, buttons) {
		const e = new MouseEvent(type, {
			bubbles: true, cancelable: true, button: 0, buttons,
			clientX: left + x * width, clientY: top + height / 2,
			ctrlKey: ctrlKey && type === 'mousedown', // Release Ctrl before mouseup.
		});
		Object.defineProperty(e, 'movementX', {value: type === 'mousemove' ? (to - from) * width : 0});
		u.over.dispatchEvent(e);
	}
	mouse('mousedown', from, 1);
	if (to !== from) mouse('mousemove', to, 1);
	mouse('mouseup', to, 0);
	mouse('click', to, 0);
	await Promise.resolve();
}

for (const source of [0, 1]) {
	it(`#1055 clears the annotation from plot ${source + 1} on a peer click without resetting zoom`, async t => {
		const prompt = t.mock.fn();
		const plots = mount(uPlot, prompt);
		t.after(() => plots.forEach(u => u.destroy()));
		await Promise.resolve();
		assert.equal(plots.length, 2);
		for (const u of plots) {
			u.over.getBoundingClientRect = () => new DOMRect(50, 30, parseFloat(u.over.style.width), parseFloat(u.over.style.height));
			u.syncRect();
		}
		const origin = plots[source], peer = plots[1 - source];
		const full = xRange(origin);
		await gesture(origin, .25, .75);
		const zoom = xRange(origin);
		assert.ok(zoom[0] > full[0] && zoom[1] < full[1]);
		assert.deepEqual(xRange(peer), zoom);
		assert.equal(prompt.mock.callCount(), 0);

		await gesture(origin, .25, .75, true);
		assert.equal(prompt.mock.callCount(), 1);
		for (const u of plots) {
			assert.deepEqual(xRange(u), zoom);
			assert.ok(u.root.classList.contains('u-annotate'));
			assert.ok(Math.abs(u.select.width - u.rect.width / 2) < 1e-6);
		}

		const onSelect = t.mock.fn();
		for (const u of plots) u.hooks.setSelect.push(onSelect);
		await gesture(peer, .5);
		assert.equal(onSelect.mock.callCount(), 0, 'clear does not publish a new selection');
		for (const u of plots) {
			assert.deepEqual(xRange(u), zoom);
			assert.ok(!u.root.classList.contains('u-annotate'));
			assert.equal(u.select.width, 0);
			assert.equal(u.select.height, 0);
		}
		assert.equal(prompt.mock.callCount(), 1);

		await gesture(peer, .25, .75);
		const next = xRange(peer);
		assert.ok(next[0] > zoom[0] && next[1] < zoom[1]);
		assert.deepEqual(xRange(origin), next);
		assert.equal(prompt.mock.callCount(), 1);

		// A normal drag can zoom the same rectangle without an intervening click.
		await gesture(origin, .25, .75, true);
		await gesture(origin, .25, .75);
		assert.equal(prompt.mock.callCount(), 2);
		assert.ok(origin.scales.x.min > next[0] && origin.scales.x.max < next[1]);
		assert.deepEqual(xRange(peer), xRange(origin));
	});
}
