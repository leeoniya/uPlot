import { it } from 'node:test';
import assert from 'node:assert/strict';
import '../../scripts/instrument.mjs';
import uPlot from '../../src/uPlot.js';
import zoomPlugin from '../../demos/schottky-spectrum/zoom-plugin.js';
import touchZoomPlugin from '../../demos/schottky-spectrum/touch-zoom-plugin.js';
import '../../demos/schottky-spectrum/schottky-waterfall.js';
import { installRasterCanvas } from '../helpers/heatmap-raster-canvas.mjs';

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

async function chart(t, ...plugins) {
	const u = new uPlot({
		width: 200, height: 200,
		axes: [{show: false}, {show: false}], padding: [0, 0, 0, 0],
		scales: {
			x: {time: false, range: () => [0, 100]},
			y: {distr: 3, log: 2, range: u => [1, u.data[1].at(-1)]},
			extra: {from: 'y', range: (u, min, max) => [min * 2, max * 2]},
		},
		series: [{}, {}, {scale: 'extra'}], plugins,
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

function gestures(u) {
	const {left, top} = u.over.getBoundingClientRect();
	const mouse = (type, x, y, button = 0) => (type === 'mouseup' ? document : u.over).dispatchEvent(new MouseEvent(type, {
		bubbles: true, cancelable: true, button, clientX: x + left, clientY: y + top,
	}));
	const touch = (type, ...points) => {
		const event = new Event('touch' + type, {cancelable: true});
		event.touches = points.map(([x, y]) => ({clientX: x + left, clientY: y + top}));
		u.over.dispatchEvent(event);
		return event.defaultPrevented;
	};
	return {mouse, touch};
}

it('scrolls the waterfall under a fixed zoom and refits the next spectrum after undo', async t => {
	installRasterCanvas(t);
	const host = document.createElement('schottky-waterfall');
	host.maxHistory = 4;
	host.render();
	host.createWaterfallChart();
	const u = host.waterfallChart;
	t.after(() => u.destroy());
	await Promise.resolve();
	host.addSpectra(Array.from({length: host.maxHistory}, (_, i) => Array(16).fill(-20 - i)));
	await Promise.resolve();
	const width = u.bbox.width / u.pxRatio, height = u.bbox.height / u.pxRatio;
	t.mock.method(u.over, 'getBoundingClientRect', () => new DOMRect(0, 0, width, height));
	const {mouse} = gestures(u);
	const view = () => [u.scales.x.min, u.scales.x.max, u.scales.y.min, u.scales.y.max];
	mouse('mousedown', width / 4, height / 4);
	mouse('mouseup', 3 * width / 4, 3 * height / 4);
	await Promise.resolve();
	assert.deepEqual(view(), [1, 3, 4, 12]);
	host.addSpectra([Array(16).fill(-24)]);
	await Promise.resolve();
	assert.equal(host.firstColumn, 1);
	assert.deepEqual(view(), [1, 3, 4, 12]);
	mouse('contextmenu', 0, 0, 2);
	await Promise.resolve();
	assert.deepEqual(view(), [0, 4, 0, 16]);
	host.addSpectra([Array(32).fill(-20)]);
	await Promise.resolve();
	assert.deepEqual(view(), [0, 4, 0, 32]);
});

for (const withTouch of [false, true]) {
	it(`keeps zoom on a visibility change with one draw (${withTouch ? 'mouse and touch' : 'mouse'})`, async t => {
		const plugins = [zoomPlugin()];
		if (withTouch) plugins.push(touchZoomPlugin());
		const u = await chart(t, ...plugins);
		const {x, y, setRange} = u.cursor.drag;
		assert.deepEqual([x, y, setRange], [false, false, false]);
		const {mouse} = gestures(u);
		let draws = 0;
		(u.hooks.draw ??= []).push(() => draws++);
		mouse('mousedown', 100, 50);
		mouse('mouseup', 198, 150);
		assert.equal(draws, 0, 'the gesture does not force a synchronous draw');
		await Promise.resolve();
		expectRanges(u, 50, 99, 4, 64);
		assert.equal(draws, 1, 'both axes share one commit');
		u.setSeries(1, {show: false});
		await Promise.resolve();
		expectRanges(u, 50, 99, 4, 64);
		assert.equal(draws, 2);
	});
}

it('restores manual X and recalculates automatic Y on undo', async t => {
	const u = await chart(t, zoomPlugin());
	const {mouse} = gestures(u);
	u.setRange('x', 10, 90);
	await Promise.resolve();
	mouse('mousedown', 50, 50);
	mouse('mouseup', 150, 150);
	u.setData([[0, 50, 100], [1, 16, 512], [2, 32, 1024]]);
	await Promise.resolve();
	expectRanges(u, 30, 70, 4, 64);
	mouse('contextmenu', 0, 0, 2);
	await Promise.resolve();
	expectRanges(u, 10, 90, 1, 512);
});

it('undoes a mouse drag back to a touch zoom and releases it on pinch-out', async t => {
	const u = await chart(t, zoomPlugin(), touchZoomPlugin());
	const {mouse, touch} = gestures(u);
	touch('start', [30, 130], [70, 170]);
	touch('move', [10, 110], [90, 190]);
	await Promise.resolve();
	touch('end');
	mouse('mousedown', 50, 50);
	mouse('mouseup', 150, 150);
	await Promise.resolve();
	expectRanges(u, 25, 50, 4, 16);
	mouse('contextmenu', 0, 0, 2);
	await Promise.resolve();
	expectRanges(u, 12.5, 62.5, 2, 32);
	u.setData(u.data);
	await Promise.resolve();
	expectRanges(u, 12.5, 62.5, 2, 32);
	touch('start', [10, 110], [90, 190]);
	touch('move', [30, 130], [70, 170]);
	await Promise.resolve();
	touch('end');
	await Promise.resolve();
	expectRanges(u, 0, 100, 1, 256);
	u.setData([[0, 50, 100], [1, 16, 512], [2, 32, 1024]]);
	await Promise.resolve();
	expectRanges(u, 0, 100, 1, 512);
	assert.equal(touch('start', [50, 50]), false, 'page scrolling resumes at full extent');
});

it('pinches around an offset center, pans to the limits, and resets on double tap at a custom pixel ratio', async t => {
	const u = await chart(t, touchZoomPlugin());
	u.setPxRatio(2);
	await Promise.resolve();
	const {range, auto} = u.scales.y;
	const {touch} = gestures(u);
	assert.equal(touch('start', [50, 50]), false, 'allow page scrolling at full extent');
	assert.equal(touch('move', [60, 50]), false);
	touch('end');
	assert.equal(touch('start', [30, 130], [70, 170]), true);
	touch('move', [10, 110], [90, 190]);
	await Promise.resolve();
	touch('end');
	expectRanges(u, 12.5, 62.5, 2, 32);
	u.setData(u.data);
	await Promise.resolve();
	expectRanges(u, 12.5, 62.5, 2, 32);

	t.mock.method(Date, 'now', () => 1000);
	touch('start', [150, 50]);
	touch('move', [100, 100]);
	await Promise.resolve();
	expectRanges(u, 25, 75, 4, 64);
	touch('move', [-50, 250]);
	await Promise.resolve();
	touch('end');
	expectRanges(u, 50, 100, 16, 256);
	touch('start', [150, 50]);
	await Promise.resolve();
	touch('end');
	expectRanges(u, 0, 100, 1, 256);
	assert.equal(u.scales.y.range, range);
	assert.equal(u.scales.y.auto, auto);
});

it('keeps nested mouse zooms across data updates and resets on middle click', async t => {
	const u = await chart(t, zoomPlugin({editAxis: false}));
	const {range, auto} = u.scales.x;
	const {mouse} = gestures(u);
	mouse('mousedown', 100, 50);
	mouse('mouseup', 198, 150);
	await Promise.resolve();
	expectRanges(u, 50, 99, 4, 64);
	mouse('mousedown', 0, 0);
	mouse('mouseup', 100, 200);
	u.setData([[0, 50, 110], [1, 16, 256], [2, 32, 512]]);
	await Promise.resolve();
	expectRanges(u, 50, 74.5, 4, 64);
	mouse('contextmenu', 50, 50, 2);
	await Promise.resolve();
	expectRanges(u, 50, 99, 4, 64);
	u.setData([[0, 50, 120], [1, 16, 256], [2, 32, 512]]);
	await Promise.resolve();
	expectRanges(u, 50, 99, 4, 64);
	mouse('auxclick', 50, 50, 1);
	await Promise.resolve();
	expectRanges(u, 0, 100, 1, 256);
	assert.equal(u.scales.x.range, range);
	assert.equal(u.scales.x.auto, auto);
});

it('opens the next axis editor with the bounds from the previous edit', async t => {
	const u = new uPlot({
		width: 300, height: 200, scales: {x: {time: false, range: () => [0, 100]}},
		series: [{}, {}], plugins: [zoomPlugin()],
	}, [[0, 50, 100], [0, 50, 100]], document.body);
	t.after(() => u.destroy());
	await Promise.resolve();
	t.mock.method(u.over, 'getBoundingClientRect', () => new DOMRect(0, 0, 200, 100));
	const axis = u.root.querySelector('.u-wrap > .u-axis');
	const editMin = () => axis.dispatchEvent(new MouseEvent('dblclick', {clientX: 4, clientY: 100}));
	editMin();
	u.root.querySelector('input').value = '10';
	editMin();
	await Promise.resolve();
	assert.equal(u.scales.x.min, 10);
	assert.equal(u.root.querySelector('input').value, '10');
});
