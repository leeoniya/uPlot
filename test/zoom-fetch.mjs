import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../scripts/instrument.mjs';
import uPlot from '../src/uPlot.js';

const html = readFileSync(new URL('../demos/zoom-fetch.html', import.meta.url), 'utf8');
const script = html.match(/<script>([^]*?)<\/script>/)[1];
const mount = new Function('uPlot', 'request', script + '\nfetchData = request; return u;');

it('waits for fetch zoom, draws the exact selection once, and ignores superseded responses', async t => {
	const requests = [];
	const u = mount(uPlot, (min, max) => {
		const {promise, resolve} = Promise.withResolvers();
		requests.push({min, max, resolve});
		return promise;
	});
	t.after(() => u.destroy());
	await Promise.resolve();
	u.over.getBoundingClientRect = () => new DOMRect(0, 0, parseFloat(u.over.style.width), parseFloat(u.over.style.height));
	u.syncRect();
	const initial = u.data;
	const bounds = () => [u.scales.x.min, u.scales.x.max];
	const full = bounds();
	let draws = 0;
	(u.hooks.draw ??= []).push(() => draws++);

	function drag(from, to) {
		for (const type of ['mousedown', 'mousemove', 'mouseup']) {
			const e = new MouseEvent(type, {bubbles: true, button: 0, buttons: type == 'mouseup' ? 0 : 1,
				clientX: type == 'mousedown' ? from : to, clientY: 50});
			Object.defineProperty(e, 'movementX', {value: type == 'mousemove' ? to - from : 0});
			u.over.dispatchEvent(e);
		}
	}

	const tick = () => new Promise(resolve => setImmediate(resolve));
	const selected = [u.posToVal(160, 'x'), u.posToVal(400, 'x')];
	drag(50, 200);
	drag(400, 160);
	await tick();
	assert.deepEqual(bounds(), full);
	assert.equal(u.data, initial);
	assert.equal(u.select.width, 240);
	assert.equal(draws, 0);
	assert.deepEqual([requests[1].min, requests[1].max], selected);

	const zoomed = [[3, 4, 5, 6], [30, 23, 35, 27]];
	requests[1].resolve(zoomed);
	await tick();
	requests[0].resolve(initial);
	await tick();
	assert.equal(u.data, zoomed);
	assert.deepEqual(bounds(), selected);
	assert.equal(u.select.width, 0);
	assert.equal(draws, 1);

	drag(120, 320);
	u.over.dispatchEvent(new MouseEvent('dblclick', {button: 0}));
	await tick();
	assert.deepEqual([requests[3].min, requests[3].max], [null, null]);
	assert.deepEqual(bounds(), selected);
	assert.equal(draws, 1);
	requests[3].resolve(initial);
	await tick();
	requests[2].resolve(zoomed);
	await tick();
	assert.equal(u.data, initial);
	assert.deepEqual(bounds(), full);
	assert.equal(u.select.width, 0);
	assert.equal(draws, 2);
});
