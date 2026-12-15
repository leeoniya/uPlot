import { it } from 'node:test';
import assert from 'node:assert/strict';
import '../../scripts/instrument.mjs';
import uPlot from '../../src/uPlot.js';
import zoomPlugin from '../../demos/schottky-spectrum/zoom-plugin.js';
import touchZoomPlugin from '../../demos/schottky-spectrum/touch-zoom-plugin.js';

it('handles each drag move once, including outside the overlay, and cleans up on destroy', t => {
	const host = document.createElement('div');
	const over = document.createElement('div');
	host.attachShadow({mode: 'open'}).append(over);
	document.body.append(host);
	t.after(() => host.remove());
	const rect = t.mock.method(over, 'getBoundingClientRect', () => ({left: 0, top: 0, width: 100, height: 100}));
	const {hooks} = zoomPlugin({editAxis: false});
	hooks.init({over, scales: {x: {min: 0, max: 1}, y: {min: 0, max: 1}}});
	const selection = over.querySelector('.u-p-selection-rect');
	const mouse = (target, type, x) => target.dispatchEvent(new MouseEvent(type, {
		bubbles: true, composed: true, cancelable: true, button: 0, clientX: x, clientY: 10,
	}));

	mouse(over, 'mousedown', 0);
	mouse(over, 'mousemove', 40);
	assert.equal(rect.mock.callCount(), 2, 'one geometry read at start and one for the bubbled move');
	assert.equal(selection.style.width, '40px');
	mouse(document, 'mousemove', 150);
	assert.equal(selection.style.width, '100px');
	mouse(document, 'mouseup', 150);
	assert.equal(selection.style.display, 'none');
	mouse(over, 'mousedown', 0);
	hooks.destroy();
	const reads = rect.mock.callCount();
	mouse(document, 'mousemove', 60);
	assert.equal(rect.mock.callCount(), reads);
});

async function chart(t, plugin) {
	const u = new uPlot({
		width: 200, height: 200, pxRatio: window.devicePixelRatio || 1,
		axes: [{show: false}, {show: false}], padding: [0, 0, 0, 0],
		scales: {
			x: {time: false, range: () => [0, 100]},
			y: {distr: 3, log: 2, range: () => [1, 256]},
			extra: {from: 'y', auto: () => false, range: (u, min, max) => [min * 2, max * 2]},
		},
		series: [{}, {}, {scale: 'extra'}], plugins: [plugin],
	}, [[0, 50, 100], [1, 16, 256], [2, 32, 512]], document.body);
	t.after(() => u.destroy());
	await Promise.resolve();
	t.mock.method(u.over, 'getBoundingClientRect', () => ({left: 10, top: 15, width: 200, height: 200}));
	return u;
}

function expectRanges(u, x0, x1, y0, y1) {
	for (const [key, min, max] of [['x', x0, x1], ['y', y0, y1], ['extra', y0 * 2, y1 * 2]]) {
		const s = u.scales[key];
		assert.ok(Math.abs(s.min - min) < 1e-8 && Math.abs(s.max - max) < 1e-8,
			`${key}: expected [${min}, ${max}], got [${s.min}, ${s.max}]`);
	}
}

it('pinches around an offset center, pans to the limits, and resets on double tap', async t => {
	const u = await chart(t, touchZoomPlugin({scrollingFreeze: true}));
	const {range, auto} = u.scales.y;
	const touch = (type, ...points) => {
		const event = new Event('touch' + type, {cancelable: true});
		event.touches = points.map(([x, y]) => ({clientX: x + 10, clientY: y + 15}));
		u.over.dispatchEvent(event);
		return event.defaultPrevented;
	};
	assert.equal(touch('start', [50, 50]), false, 'allow page scrolling at full extent');
	assert.equal(touch('move', [60, 50]), false);
	touch('end');
	assert.equal(touch('start', [30, 130], [70, 170]), true);
	touch('move', [10, 110], [90, 190]);
	touch('end');
	expectRanges(u, 12.5, 62.5, 2, 32);
	assert.ok(u.root.classList.contains('u-p-scroll-frozen'));
	assert.equal(u.scales.y.auto(u), false);

	t.mock.method(Date, 'now', () => 1000);
	touch('start', [150, 50]);
	touch('move', [100, 100]);
	expectRanges(u, 25, 75, 4, 64);
	touch('move', [-50, 250]);
	touch('end');
	expectRanges(u, 50, 100, 16, 256);
	assert.ok(!u.root.classList.contains('u-p-scroll-frozen'));
	touch('start', [150, 50]);
	touch('end');
	expectRanges(u, 0, 100, 1, 256);
	assert.equal(u.scales.y.range, range);
	assert.equal(u.scales.y.auto, auto);
});

it('undoes a frozen drag and follows new data only at the live edge', async t => {
	const u = await chart(t, zoomPlugin({editAxis: false, scrollingFreeze: true}));
	const {range, auto} = u.scales.x;
	const mouse = (type, x, y, button = 0) => u.over.dispatchEvent(new MouseEvent(type, {
		bubbles: true, cancelable: true, button, clientX: x + 10, clientY: y + 15,
	}));
	mouse('mousedown', 100, 50);
	mouse('mouseup', 198, 150);
	expectRanges(u, 51, 100, 4, 64);
	mouse('mousedown', 0, 0);
	mouse('mouseup', 100, 200);
	assert.ok(u.root.classList.contains('u-p-scroll-frozen'));
	u.setData([[0, 50, 110], [1, 16, 256], [2, 32, 512]]);
	await Promise.resolve();
	expectRanges(u, 51, 75.5, 4, 64);
	mouse('contextmenu', 50, 50, 2);
	expectRanges(u, 61, 110, 4, 64);
	assert.ok(!u.root.classList.contains('u-p-scroll-frozen'));
	u.setData([[0, 50, 120], [1, 16, 256], [2, 32, 512]]);
	await Promise.resolve();
	expectRanges(u, 71, 120, 4, 64);
	mouse('auxclick', 50, 50, 1);
	expectRanges(u, 0, 100, 1, 256);
	assert.equal(u.scales.x.range, range);
	assert.equal(u.scales.x.auto, auto);
});
