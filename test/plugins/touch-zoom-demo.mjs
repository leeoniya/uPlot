import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import '../../scripts/instrument.mjs';
import uPlot from '../../src/uPlot.js';

const html = await readFile(new URL('../../demos/zoom-touch.html', import.meta.url), 'utf8');
const source = html.slice(html.indexOf('function touchZoomPlugin'), html.indexOf('function makeChart'));
const touchZoomPlugin = new Function(source + '\nreturn touchZoomPlugin;')();

async function mount(t) {
	const u = new uPlot({
		width: 200, height: 200, padding: [0, 0, 0, 0], legend: {show: false},
		axes: [{show: false}, {show: false}], series: [{}, {}],
		scales: {x: {time: false, min: 0, max: 100}, y: {auto: false, min: 0, max: 100}},
		plugins: [touchZoomPlugin()],
	}, [[0, 100], [0, 100]], document.body);
	t.after(() => u.destroy());
	await Promise.resolve();

	const over = u.over;
	over.getBoundingClientRect = () => new DOMRect(10, 20, 200, 200);
	const point = (identifier, x, y = 100, target = over) => ({identifier, target, clientX: x + 10, clientY: y + 20});
	function touch(target, type, ...touches) {
		const e = new Event('touch' + type, {bubbles: true});
		e.touches = touches;
		e.targetTouches = touches.filter(t => t.target == target);
		target.dispatchEvent(e);
	}
	const ranges = () => [u.scales.x.min, u.scales.x.max, u.scales.y.min, u.scales.y.max];
	return {u, over, point, touch, ranges};
}

it('commits both pinch ranges in one draw after the handler returns', async t => {
	const {u, over, point, touch, ranges} = await mount(t);
	const draws = [];
	(u.hooks.draw ??= []).push(() => draws.push(ranges()));
	touch(over, 'start', point(0, 50), point(1, 150));
	touch(over, 'move', point(0, 0), point(1, 200));
	assert.deepEqual(draws, []);
	await Promise.resolve();
	assert.deepEqual(draws, [[25, 75, 25, 75]]);
	touch(over, 'end');
});

it('ignores touches that started outside but keeps tracking a finger that moves outside', async t => {
	const {over, point, touch, ranges} = await mount(t);
	const outside = point(1, 250, 100, document.body);
	touch(over, 'start', point(0, 100));
	touch(document.body, 'start', point(0, 100), outside);
	touch(over, 'move', outside, point(0, 125));
	await Promise.resolve();
	assert.deepEqual(ranges(), [-12.5, 87.5, 0, 100]);
	touch(document.body, 'end', point(0, 125));
	touch(over, 'move', point(0, 225));
	await Promise.resolve();
	assert.deepEqual(ranges(), [-62.5, 37.5, 0, 100]);
	touch(over, 'end');
});

for (const type of ['end', 'cancel']) {
	it(`switches from pan to pinch and back on touch${type} without a jump`, async t => {
		const {over, point, touch, ranges} = await mount(t);
		touch(over, 'start', point(0, 25));
		touch(over, 'move', point(0, 50));
		await Promise.resolve();
		assert.deepEqual(ranges(), [-12.5, 87.5, 0, 100]);
		touch(over, 'start', point(0, 50), point(1, 150));
		touch(over, 'move', point(1, 200), point(0, 0));
		await Promise.resolve();
		assert.deepEqual(ranges(), [12.5, 62.5, 25, 75]);
		touch(over, type, point(0, 0));
		touch(over, 'move', point(0, 50, 150));
		await Promise.resolve();
		assert.deepEqual(ranges(), [0, 50, 37.5, 87.5]);
		touch(over, 'end');
	});
}

it('uses the first nonzero pinch distance and ignores overlapping moves', async t => {
	const {over, point, touch, ranges} = await mount(t);
	touch(over, 'start', point(0, 100), point(1, 100));
	touch(over, 'move', point(0, 60), point(1, 140));
	await Promise.resolve();
	assert.deepEqual(ranges(), [0, 100, 0, 100]);
	touch(over, 'move', point(0, 20), point(1, 180));
	touch(over, 'move', point(0, 100), point(1, 100));
	await Promise.resolve();
	assert.deepEqual(ranges(), [25, 75, 25, 75]);
	touch(over, 'end');
});
