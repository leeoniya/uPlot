import { after, it } from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import '../../scripts/instrument.mjs';
import uPlot from '../../src/uPlot.js';
import { panZoomPlugin } from '../../demos/lib/panZoomPlugin.js';

// Keep the mount window distinct from the global scheduler. Each test owns its RAF queue.
let win;
after(() => win?.happyDOM.close());

async function mount(t, rules = {}, xScale = {}, axes = [{scale: 'time', size: 20}, {scale: 'y', size: 40}]) {
	win ??= new Window({settings: {errorCapture: 'disabled'}});
	const frames = new Map();
	let id = 0;
	t.mock.method(win, 'requestAnimationFrame', fn => { frames.set(++id, fn); return id; });
	t.mock.method(win, 'cancelAnimationFrame', id => frames.delete(id));
	const changes = [], gestures = [];
	const u = new uPlot({
		width: 240, height: 220, pxRatio: 2, padding: [0, 0, 0, 0], legend: {show: false},
		series: [{scale: 'time'}, {scale: 'y'}],
		scales: {
			time: {time: false, min: 0, max: 100, ...xScale},
			y: {auto: false, min: 0, max: 100},
			derived: {from: 'y', range: (u, min, max) => [min, max]},
		},
		axes,
		plugins: [panZoomPlugin({...rules, onChange: (source, ranges, gesture) => {
			assert.equal(source, u);
			gestures.push(gesture);
			changes.push(structuredClone(ranges));
		}})],
	}, [[xScale.min ?? 0, xScale.max ?? 100], [0, 100]], win.document.body);
	t.after(() => {
		u.destroy();
		assert.equal(win.document.body.childNodes.length, 0, 'remove the chart before reusing the window');
	});
	await Promise.resolve();
	const {over} = u;
	const rect = new DOMRect(53, 71, u.bbox.width / u.pxRatio, u.bbox.height / u.pxRatio);
	over.getBoundingClientRect = () => rect;
	u.syncRect();
	const scales = () => Object.fromEntries(['time', 'y'].map(key => [key, [u.scales[key].min, u.scales[key].max]]));
	const initial = scales(), draws = [];
	(u.hooks.draw ??= []).push(() => draws.push(scales()));
	const xy = (x, y) => ({clientX: rect.left + x * rect.width, clientY: rect.top + y * rect.height});
	function fire(el, event) { el.dispatchEvent(event); return event.defaultPrevented; }
	function pointer(type, x, y, props = {}, el = over) {
		return fire(el, new win.PointerEvent(type, {
			bubbles: true, cancelable: true, pointerType: 'mouse', pointerId: 7, isPrimary: true,
			button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1,
			...xy(x, y), ...props,
		}));
	}
	function wheel(deltaY, x = .5, y = .5, {deltaX = 0, deltaMode = 0, ...mods} = {}, el = over) {
		const e = new win.WheelEvent('wheel', {bubbles: true, cancelable: true, deltaY, deltaX, deltaMode});
		// Happy DOM's WheelEvent does not inherit mouse coordinates or modifiers.
		Object.assign(e, xy(x, y), {ctrlKey: false, shiftKey: false, metaKey: false, altKey: false}, mods);
		return fire(el, e);
	}
	function dblclick(el, props = {}) {
		return fire(el, new win.MouseEvent('dblclick', {bubbles: true, cancelable: true, button: 0, ...props}));
	}
	function key(key, props = {}) {
		return fire(over, new win.KeyboardEvent('keydown', {bubbles: true, cancelable: true, key, ...props}));
	}
	function frame() {
		assert.equal(frames.size, 1, 'one pending animation frame');
		const [id, fn] = frames.entries().next().value;
		frames.delete(id);
		fn(performance.now());
	}
	async function drawCount(expected) {
		await Promise.resolve(); // Let ordinary setRange writes reach uPlot's commit.
		assert.equal(draws.length, expected, 'draws since chart setup');
	}
	async function drawn(...expected) {
		await drawCount(expected.length);
		let bounds = initial;
		assert.deepEqual(draws, expected.map(update => bounds = {...bounds, ...update}), 'scale ranges at each draw');
		assert.deepEqual(scales(), bounds, 'final scale ranges');
	}
	async function committed(...expected) {
		await drawn(...expected);
		assert.deepEqual(changes, expected, 'one range map per gesture update');
	}
	return {u, pointer, wheel, dblclick, key, frame, frames, changes, gestures, drawCount, drawn, committed, rect, get requests() { return id; }};
}

function watchVisibleHover(t, u) {
	u.setCursor({left: 20, top: 20});
	return t.mock.method(u, 'setCursor').mock;
}

function assertClearedOnce(cursor) {
	assert.deepEqual(cursor.calls.map(c => c.arguments), [[{left: -10, top: -10}, true, true]]);
}

it('defaults to middle-button plot pan on the primary X scale, coalesces moves and flushes release', async t => {
	const f = await mount(t);
	const {u, pointer, wheel, key, frame, committed} = f;
	const middle = {button: 1, buttons: 4};
	const cursor = watchVisibleHover(t, u);
	assert.equal(wheel(-1), false);
	assert.equal(key('+'), false);
	assert.equal(f.dblclick(u.axes[1]._el), false);
	assert.equal(pointer('pointerdown', .5, .5), false);
	assert.equal(pointer('pointerdown', -.1, .5, {}, u.axes[1]._el), false);
	assert.equal(pointer('pointerdown', .5, .5, {...middle, shiftKey: true}), false);
	assert.equal(pointer('pointerdown', .5, .5, {...middle, pointerType: 'touch'}), false);
	assert.equal(cursor.callCount(), 0, 'rejected inputs leave hover alone');
	assert.equal(pointer('pointerdown', .5, .5, middle), true);
	assertClearedOnce(cursor);
	for (const x of [.625, .875, .75]) pointer('pointermove', x, .75, {buttons: 4});
	assert.equal(f.requests, 1);
	await committed();
	frame();
	const first = {time: [-25, 75]};
	await committed(first);
	pointer('pointermove', .875, .5, {buttons: 4});
	pointer('pointerup', .625, .5, {button: 1});
	await committed(first, {time: [-12.5, 87.5]});
	assert.equal(cursor.callCount(), 1, 'neither the drag frame nor release republishes hover');
	assert.deepEqual([u.scales.y.min, u.scales.y.max], [0, 100]);
	pointer('pointermove', 1, 1);
	assert.equal(f.frames.size, 0, 'no stale move after release');
});

it('filters drag targets once at pointerdown and tries the next rule when none qualify', async t => {
	let eligible = 'y';
	const calls = [];
	const pan = {button: 0, scales: ['time', 'y'], action: 'pan'};
	const filtered = {...pan, when(u, key) { assert.equal(u, f.u); calls.push(key); return key === eligible; }};
	const f = await mount(t, {plotDrag: [filtered, {...pan, scales: ['time'], factor: 2}], axisDrag: [filtered]});
	assert.equal(f.pointer('pointerdown', .5, .5), true);
	eligible = null;
	f.pointer('pointermove', .75, .75);
	f.frame();
	const first = {y: [25, 125]};
	await f.committed(first);
	f.pointer('pointerup', .75, .75);
	await f.committed(first);
	assert.deepEqual(calls, ['time', 'y']);

	assert.equal(f.pointer('pointerdown', .5, .5), true);
	f.pointer('pointerup', .75, .75);
	await f.committed(first, {time: [-50, 50]});
	const axis = f.u.axes[1]._el;
	assert.equal(f.pointer('pointerdown', -.1, .5, {}, axis), false);
	assert.equal(axis.hasPointerCapture(7), false);
	assert.deepEqual(calls, ['time', 'y', 'time', 'y', 'y']);
});

it('composes wheel zooms around successive cursor positions, then clamps to the initial ranges', async t => {
	const f = await mount(t, {plotWheel: [{scales: ['time', 'missing', 'derived', 'y'], action: 'zoom', anchor: 'cursor', factor: .5, bounds: 'initial'}]});
	const {wheel, frame, committed} = f;
	assert.equal(wheel(-120, .125, .125), true);
	assert.equal(wheel(-1, .25, .25), true);
	assert.equal(f.requests, 1);
	await committed();
	frame();
	// The second X anchor is 18.75 in the pending [6.25, 56.25] range, not 25 in [0, 100].
	const zoomed = {time: [12.5, 37.5], y: [62.5, 87.5]};
	await committed(zoomed);
	wheel(120, 1, 1);
	frame();
	const atEdges = {time: [0, 50], y: [50, 100]};
	await committed(zoomed, atEdges);
	for (let i = 0; i < 2; i++) wheel(1, 1, 1);
	frame();
	await committed(zoomed, atEdges, {time: [0, 100], y: [0, 100]});
});

for (const next of ['key', 'drag']) {
	it(`composes a pending wheel with an immediate ${next} in one draw`, async t => {
		const zoom = {scales: ['time', 'y'], action: 'zoom', anchor: 'min', factor: .5};
		const f = await mount(t, {plotWheel: [zoom], keys: [{...zoom, key: 'z', scales: ['time'], factor: 2}]});
		const wheeled = {time: [0, 50], y: [0, 50]};
		assert.equal(f.wheel(-1), true);
		assert.equal(f.frames.size, 1);
		// No frame or microtask between inputs: the second gesture starts from [0, 50].
		let time;
		if (next === 'key') {
			assert.equal(f.key('z'), true);
			time = [0, 100]; // Back to the displayed X range; the queued zoom must not win.
		}
		else {
			assert.equal(f.pointer('pointerdown', .5, .5, {button: 1, buttons: 4}), true);
			f.pointer('pointerup', .75, .5, {button: 1});
			time = [-12.5, 37.5];
		}
		assert.equal(f.frames.size, 0);
		await f.drawn({time, y: [0, 50]});
		assert.deepEqual(f.changes, [wheeled, {time}], 'both gesture updates, but no intermediate draw');
	});
}

it('pans a reversed log scale by the wheel delta in CSS pixels times the first matching factor', async t => {
	const rule = {scales: ['time'], action: 'pan', mod: 'alt', factor: 2};
	const f = await mount(t, {plotWheel: [rule, {...rule, factor: 1}]}, {min: 1, max: 10000, distr: 3, dir: -1});
	assert.equal(f.wheel(5), false);
	assert.equal(f.wheel(5, .5, .5, {altKey: true, ctrlKey: true}), false);
	assert.equal(f.requests, 0);
	// Two eighth-width deltas at factor 2 pan by half the plot: two decades towards smaller values.
	for (let i = 0; i < 2; i++) assert.equal(f.wheel(f.rect.width / 8, .5, .5, {altKey: true}), true);
	f.frame();
	await Promise.resolve();
	const {min, max} = f.u.scales.time;
	await f.committed({time: [min, max]});
	assert.ok(Math.abs(Math.log10(min) + 2) < 1e-10, `expected 0.01, got ${min}`);
	assert.ok(Math.abs(Math.log10(max) - 2) < 1e-10, `expected 100, got ${max}`);
});

it('pans by 16 CSS pixels per wheel line and one target dimension per page', async t => {
	const f = await mount(t, {plotWheel: [{scales: ['time', 'y'], action: 'pan'}]}, {}, [{scale: 'time', size: 20}, {scale: 'y', size: 80}]);
	assert.equal(f.wheel(5, .5, .5, {deltaMode: 1}), true);
	f.frame();
	const line = {time: [50, 150], y: [-40, 60]}; // 80px on a 160px by 200px plot
	await f.committed(line);
	assert.equal(f.wheel(1, .5, .5, {deltaMode: 2}), true);
	f.frame();
	await f.committed(line, {time: [150, 250], y: [-140, -40]});
});

it('uses the first wheel rule for the exact modifier and dominant direction, with ties going to Y', async t => {
	const pan = {delta: 'x', scales: ['time'], action: 'pan'};
	const zoom = {scales: ['y'], action: 'zoom', factor: .5, anchor: 'min'};
	const f = await mount(t, {plotWheel: [pan, zoom, {...pan, delta: 'y'}, {...zoom, delta: 'y', mod: 'alt'}]});
	const cursor = watchVisibleHover(t, f.u);
	assert.equal(f.wheel(-1, .5, .5, {deltaX: 2, altKey: true}), false);
	assert.equal(f.wheel(0), false);
	assert.equal(f.requests, 0);
	assert.equal(cursor.callCount(), 0, 'unhandled wheel leaves hover alone');
	assert.equal(f.wheel(-1, .5, .5, {deltaX: f.rect.width / 4}), true);
	assertClearedOnce(cursor);
	assert.equal(f.wheel(-8, .5, .5, {deltaX: 8}), true);
	f.frame();
	const mixed = {time: [25, 125], y: [0, 50]};
	await f.committed(mixed);
	assert.equal(f.wheel(3, .5, .5, {deltaX: -1, altKey: true}), true);
	f.frame();
	await f.committed(mixed, {y: [0, 100]});
	assert.equal(cursor.callCount(), 1, 'subsequent wheels leave hidden hover alone');
});

it('axisWheel zooms only the visible axis under the pointer using the plot coordinates', async t => {
	const zoom = {scales: ['time', 'y'], action: 'zoom', factor: .5, delta: 'y'};
	const f = await mount(t, {axisWheel: [zoom]}, {}, [{scale: 'time', dom: false}, {scale: 'y', size: 40}, {scale: 'time', size: 20}]);
	const [, y, x] = f.u.axes;
	const cursor = watchVisibleHover(t, f.u);
	assert.equal(f.wheel(-1), false);
	assert.equal(f.wheel(-1, .25, 1.1, {deltaX: 2}, x._el), false);
	assert.equal(f.wheel(-1, .25, 1.1, {shiftKey: true}, x._el), false);
	assert.equal(f.wheel(-1, .25, 1.1, {}, x._el.appendChild(x._el.ownerDocument.createElement('span'))), false);
	x._show = false;
	assert.equal(f.wheel(-1, .25, 1.1, {}, x._el), false);
	x._show = true;
	assert.equal(f.requests, 0);
	assert.equal(f.wheel(-1, .25, 1.1, {}, x._el), true);
	assertClearedOnce(cursor);
	f.frame();
	const first = {time: [12.5, 62.5]};
	await f.committed(first);
	assert.equal(f.wheel(-1, -.1, .25, {}, y._el), true);
	f.frame();
	await f.committed(first, {y: [37.5, 87.5]});
	assert.deepEqual(f.gestures, ['axisWheel', 'axisWheel']);
});

it('keeps pending plot and axis wheel gestures distinct and composes their ranges', async t => {
	const zoom = {scales: ['time', 'y'], action: 'zoom', factor: .5, anchor: 'min'};
	const f = await mount(t, {plotWheel: [zoom], axisWheel: [{scales: ['y'], action: 'zoom', anchor: 'min'}]});
	const [x, y] = f.u.axes;
	assert.equal(f.wheel(-1), true);
	assert.equal(f.wheel(-1, .5, 1.1, {}, x._el), false);
	assert.equal(f.wheel(-1, -.1, .5, {}, y._el), true);
	f.frame();
	await f.drawn({time: [0, 50], y: [0, 40]});
	assert.deepEqual(f.changes, [{time: [0, 50], y: [0, 50]}, {y: [0, 40]}]);
	assert.deepEqual(f.gestures, ['plotWheel', 'axisWheel']);
});

for (const [anchor, pct] of [['min', 0], ['max', 1], ['center', .5], ['cursor', .75]]) {
	it(`zooms only the dragged axis from its start range, anchored at ${anchor}`, async t => {
		const f = await mount(t, {plotDrag: [], axisDrag: [{scales: ['time', 'y'], mod: 'shift', action: 'zoom', anchor, factor: 2}]});
		const el = f.u.axes[1]._el;
		const drag = (type, y) => f.pointer(type, -.1, y, {shiftKey: true}, el);
		assert.equal(f.pointer('pointerdown', .5, .5, {button: 1, buttons: 4}), false, 'empty plotDrag disables its default');
		assert.equal(drag('pointerdown', .25), true);
		drag('pointermove', .5);
		f.frame();
		const bounds = growth => ({y: [0 - pct * growth, 100 + (1 - pct) * growth]});
		await f.committed(bounds(50));
		drag('pointermove', .375);
		drag('pointerup', .375);
		await f.committed(bounds(50), bounds(25));
		assert.deepEqual([f.u.scales.time.min, f.u.scales.time.max], [0, 100]);
	});
}

it('keeps the grabbed X value under the pointer and the maximum fixed across frames', async t => {
	const rule = {scales: ['time'], action: 'zoom', zoomMode: 'grab', anchor: 'max'};
	const f = await mount(t, {axisDrag: [rule]});
	const drag = (type, x) => f.pointer(type, x, 1.1, {}, f.u.axes[0]._el);
	let count = 0;
	for (const start of [.5, .75]) {
		assert.equal(drag('pointerdown', start), true);
		for (const x of [start - .25, start + .125]) {
			drag('pointermove', x);
			f.frame();
			await f.drawCount(++count);
			const {min, max} = f.u.scales.time;
			assert.equal(max, 100);
			assert.ok(Math.abs(min + x * (max - min) - start * 100) < 1e-10);
		}
		drag('pointerup', start);
		await f.drawCount(++count);
		assert.deepEqual([f.u.scales.time.min, f.u.scales.time.max], [0, 100]);
	}
});

it('zooms a Y axis from either side of its center without crossing the anchor', async t => {
	const f = await mount(t, {axisDrag: [{scales: ['y'], action: 'zoom', zoomMode: 'grab', anchor: 'center'}]});
	const drag = (type, y) => f.pointer(type, -.1, y, {}, f.u.axes[1]._el);
	const cursor = watchVisibleHover(t, f.u);
	assert.equal(drag('pointerdown', .5), false, 'a grab at the anchor does not claim the gesture');
	assert.equal(cursor.callCount(), 0);
	let count = 0;
	for (const start of [.25, .75]) {
		assert.equal(drag('pointerdown', start), true);
		assertClearedOnce(cursor);
		drag('pointermove', 2 * start - .5);
		f.frame();
		await f.drawCount(++count);
		assert.deepEqual([f.u.scales.y.min, f.u.scales.y.max], [25, 75]);
		drag('pointermove', 1 - start);
		f.frame();
		await f.drawCount(++count);
		const span = 100 * f.rect.height / 4; // distance at pointerdown / one CSS pixel
		assert.deepEqual([f.u.scales.y.min, f.u.scales.y.max], [50 - span / 2, 50 + span / 2]);
		drag('pointerup', start);
		await f.drawCount(++count);
		assert.deepEqual([f.u.scales.y.min, f.u.scales.y.max], [0, 100]);
	}
});

it('follows the grabbed value on a reversed log scale during plot drag', async t => {
	const rule = {button: 0, scales: ['time'], action: 'zoom', zoomMode: 'grab', anchor: 'min'};
	const f = await mount(t, {plotDrag: [rule]}, {min: 1, max: 10000, distr: 3, dir: -1});
	assert.equal(f.pointer('pointerdown', .75, .5), true); // 10, one quarter-width from the minimum
	let count = 0;
	for (const x of [.5, 0]) {
		f.pointer('pointermove', x, .5);
		f.frame();
		await f.drawCount(++count);
		assert.equal(f.u.scales.time.min, 1);
		assert.ok(Math.abs(f.u.valToPos(10, 'time') - x * f.rect.width) < 1e-8);
	}
	f.pointer('pointerup', .75, .5);
	await f.drawCount(3);
	assert.deepEqual([f.u.scales.time.min, f.u.scales.time.max], [1, 10000]);
});

it('stops grab zoom at the first range bound without shifting the anchor', async t => {
	const rule = {scales: ['time'], action: 'zoom', zoomMode: 'grab', anchor: 'center', bounds: 'initial'};
	const f = await mount(t, {axisDrag: [rule]});
	f.u.setRange('time', 20, 60);
	const start = {time: [20, 60]};
	await f.drawn(start);
	const drag = (type, x) => f.pointer(type, x, 1.1, {}, f.u.axes[0]._el);
	assert.equal(drag('pointerdown', .25), true);
	drag('pointerup', .5);
	const bounded = {time: [0, 80]};
	await f.drawn(start, bounded);
	assert.deepEqual(f.changes, [bounded]);
});

it('runs the axis action only on its visible rectangle and flushes pending input before the action', async t => {
	const seen = [];
	const reset = {scales: ['y'], action(u, key) {
		assert.equal(u, f.u);
		seen.push([key, u.scales[key].min, u.scales[key].max]);
		u.setRange(key, 10, 60);
	}};
	const f = await mount(t, {
		axisDblClick: [reset, {...reset, action: assert.fail}],
		axisDrag: [{scales: ['y'], action: 'pan'}],
		plotWheel: [{scales: ['y'], action: 'zoom', factor: .5, anchor: 'min'}],
	}, {}, [{scale: 'time', dom: false}, {scale: 'y', size: 40}, {scale: 'time', size: 20}]);
	const {u, dblclick} = f, axis = u.axes[1]._el;
	assert.equal(dblclick(u.over), false);
	assert.equal(f.wheel(-1), true);
	assert.equal(dblclick(u.axes[2]._el), false);
	assert.equal(dblclick(axis.appendChild(axis.ownerDocument.createElement('span'))), false);
	for (const props of [{shiftKey: true}, {ctrlKey: true}, {altKey: true}, {metaKey: true}, {button: 1}])
		assert.equal(dblclick(axis, props), false);
	u.axes[1]._show = false;
	assert.equal(dblclick(axis), false);
	u.axes[1]._show = true;
	assert.deepEqual(seen, []);
	assert.equal(f.frames.size, 1);
	assert.equal(dblclick(axis), true);
	assert.equal(f.frames.size, 0);
	// The action reads the flushed scale and may queue its reset from the next microtask.
	await Promise.resolve();
	const wheeled = {y: [0, 50]}, resetRange = {y: [10, 60]};
	await f.drawn(wheeled, resetRange);
	assert.deepEqual(seen, [['y', 0, 50]]);
	assert.deepEqual(f.changes, [wheeled]);

	assert.equal(f.pointer('pointerdown', -.1, .5, {}, axis), true);
	f.pointer('pointermove', -.1, .75, {}, axis);
	assert.equal(f.frames.size, 1);
	assert.equal(dblclick(axis), true);
	assert.equal(axis.hasPointerCapture(7), false);
	f.pointer('pointerup', -.1, 1, {}, axis);
	assert.equal(f.frames.size, 0);
	await Promise.resolve();
	const dragged = {y: [22.5, 72.5]};
	await f.drawn(wheeled, resetRange, dragged, resetRange);
	assert.deepEqual(seen, [['y', 0, 50], ['y', 22.5, 72.5]]);
	assert.deepEqual(f.changes, [wheeled, dragged]);
	u.destroy();
	assert.equal(dblclick(axis), false);
	assert.equal(seen.length, 2);
});

it('accepts shifted printable + and only the configured named-key modifiers', async t => {
	const zoom = {key: '+', scales: ['time'], action: 'zoom', anchor: 'min', factor: .5};
	const pan = {key: 'ArrowRight', mod: 'shift', scales: ['time'], action: 'pan', step: .25};
	const f = await mount(t, {keys: [zoom, pan]});
	const cursor = watchVisibleHover(t, f.u);
	f.u.over.focus();
	for (const [k, props] of [['+', {ctrlKey: true}], ['+', {metaKey: true, shiftKey: true}], ['ArrowRight', {}], ['ArrowRight', {shiftKey: true, altKey: true}], ['s', {}]])
		assert.equal(f.key(k, props), false, `leave ${k} shortcut alone`);
	await f.committed();
	assert.equal(f.key('+', {shiftKey: true}), true);
	const zoomed = {time: [0, 50]};
	await f.committed(zoomed);
	assert.equal(f.key('ArrowRight', {shiftKey: true}), true);
	await f.committed(zoomed, {time: [12.5, 62.5]});
	assert.equal(cursor.callCount(), 0, 'key navigation preserves visible hover');
});

it('centers key zoom unless a cursor anchor is requested and the cursor is inside', async t => {
	const zoom = {scales: ['time', 'y'], action: 'zoom', factor: .5};
	const f = await mount(t, {keys: [{...zoom, key: 'z', anchor: 'cursor'}, {...zoom, key: 'c'}]});
	f.u.setCursor({left: f.rect.width / 4, top: f.rect.height / 4});
	assert.equal(f.key('z'), true);
	const inside = {time: [12.5, 62.5], y: [37.5, 87.5]};
	await f.committed(inside);
	assert.equal(f.key('c'), true);
	const centered = {time: [25, 50], y: [50, 75]};
	await f.committed(inside, centered);
	f.u.setCursor({left: f.rect.width / 4, top: -10});
	assert.equal(f.key('z'), true);
	await f.committed(inside, centered, {time: [31.25, 43.75], y: [56.25, 68.75]});
});

it('prefers an exact printable Shift binding to an earlier unmodified fallback', async t => {
	const plain = {key: '+', scales: ['time'], action: 'zoom', anchor: 'min', factor: .5};
	const f = await mount(t, {keys: [plain, {...plain, mod: 'shift', factor: .25}]});
	f.u.over.focus();
	assert.equal(f.key('+', {shiftKey: true}), true);
	const shifted = {time: [0, 25]};
	await f.committed(shifted);
	assert.equal(f.key('+'), true);
	await f.committed(shifted, {time: [0, 12.5]});
});

it('ends a claimed drag when the initiating button clears even if another button remains down', async t => {
	const f = await mount(t);
	assert.equal(f.pointer('pointerdown', .5, .5, {button: 1, buttons: 4}), true);
	f.pointer('pointermove', .75, .5, {buttons: 5}); // Middle and primary are both down.
	f.frame();
	const panned = {time: [-25, 75]};
	await f.committed(panned);
	assert.ok(f.u.over.hasPointerCapture(7));
	f.pointer('pointermove', .75, .5, {buttons: 1}); // No pointerup until the last button is released.
	assert.equal(f.u.over.hasPointerCapture(7), false);
	f.pointer('pointermove', 1, .5, {buttons: 1});
	f.pointer('pointerup', 1, .5);
	assert.equal(f.frames.size, 0);
	await f.committed(panned);
});

it('coalesces large wheel and move bursts without reading plot geometry for every event', async t => {
	const f = await mount(t, {plotWheel: [{scales: ['time'], action: 'pan'}]});
	const reads = t.mock.method(f.u.over, 'getBoundingClientRect').mock;
	f.u.syncRect(true); // Start with a cold geometry cache; do not count fixture setup.
	const n = 128;
	for (let i = 0; i < n; i++) f.wheel(f.rect.width / n);
	assert.equal(f.requests, 1);
	await f.committed();
	f.frame();
	const wheeled = {time: [100, 200]};
	await f.committed(wheeled);
	const wheelReads = reads.callCount();
	assert.ok(wheelReads <= 1, `wheel frame read the overlay rectangle ${wheelReads} times`);

	f.u.syncRect(true);
	const cursor = t.mock.method(f.u, 'setCursor').mock;
	assert.equal(f.pointer('pointerdown', .5, .5, {button: 1, buttons: 4}), true);
	const startReads = reads.callCount();
	assert.ok(startReads - wheelReads <= 1, 'at most one geometry read at drag start');
	for (let i = 1; i <= n; i++) f.pointer('pointermove', .5 + .25 * i / n, .5, {buttons: 4});
	assert.equal(f.requests, 2, 'one additional frame for the drag');
	await f.committed(wheeled);
	f.frame();
	const dragged = {time: [75, 175]};
	await f.committed(wheeled, dragged);
	f.pointer('pointerup', .75, .5, {button: 1});
	await f.committed(wheeled, dragged);
	assert.equal(reads.callCount(), startReads, 'moves and release reuse the drag geometry');
	assert.equal(cursor.callCount(), 0, 'a drag with hidden hover does not publish the pointer');
});

it('preserves locked hover during handled wheel and drag gestures', async t => {
	const pan = {scales: ['time'], action: 'pan'};
	const f = await mount(t, {plotDrag: [{...pan, button: 0}], axisDrag: [pan], plotWheel: [pan]});
	const cursor = watchVisibleHover(t, f.u);
	f.u.cursor._lock = true;
	assert.equal(f.wheel(1), true);
	f.frame();
	for (const [el, y] of [[f.u.over, .5], [f.u.axes[0]._el, 1.1]]) {
		assert.equal(f.pointer('pointerdown', .5, y, {}, el), true);
		f.pointer('pointerup', .75, y, {}, el);
	}
	await Promise.resolve();
	assert.equal(cursor.callCount(), 0);
});

it('leaves wheel and keys unclaimed during native primary selection until the owning document gets mouseup', async t => {
	const pan = {scales: ['time'], action: 'pan'};
	const f = await mount(t, {plotWheel: [pan], keys: [{...pan, key: 'ArrowRight', step: .25}]});
	const {over} = f.u, doc = over.ownerDocument;
	function mouse(target, type, x, buttons) {
		target.dispatchEvent(new doc.defaultView.MouseEvent(type, {
			bubbles: true, cancelable: true, button: 0, buttons,
			clientX: f.rect.left + x * f.rect.width, clientY: f.rect.top + f.rect.height / 2,
			movementX: type === 'mousemove' ? f.rect.width / 2 : 0,
		}));
	}
	over.focus();
	const cursor = watchVisibleHover(t, f.u);
	mouse(over, 'mousedown', .25, 1);
	assert.deepEqual([f.wheel(1), f.key('ArrowRight')], [false, false], 'before the selection has a width');
	mouse(doc, 'mousemove', .75, 1);
	assert.equal(f.u.select.width, f.rect.width / 2);
	assert.deepEqual([f.wheel(1), f.key('ArrowRight')], [false, false], 'during the visible selection');
	assert.equal(f.requests, 0);
	await f.committed();
	mouse(doc, 'mouseup', .75, 0);
	const selected = {time: [25, 75]};
	await f.drawn(selected);
	assert.equal(cursor.callCount(), 0, 'the plugin leaves native selection hover alone');
	assert.deepEqual(f.changes, [], 'the native selection was not a plugin gesture');
	assert.equal(f.key('ArrowRight'), true);
	const keyed = {time: [37.5, 87.5]};
	await f.drawn(selected, keyed);
	assert.deepEqual(f.changes, [keyed]);
	assert.equal(f.wheel(f.rect.width / 4), true);
	f.frame();
	const wheeled = {time: [50, 100]};
	await f.drawn(selected, keyed, wheeled);
	assert.deepEqual(f.changes, [keyed, wheeled]);
});

it('destroy discards a pending drag, releases capture and detaches input listeners', async t => {
	const pan = {scales: ['time'], action: 'pan'};
	const f = await mount(t, {plotDrag: [{...pan, button: 0}], axisDrag: [pan], plotWheel: [pan], axisWheel: [pan], keys: [{...pan, key: 'ArrowRight', step: .1}]});
	const {u, pointer, wheel, key} = f;
	const axis = u.axes[0]._el;
	assert.equal(pointer('pointerdown', .25, .5, {pointerType: 'touch'}), false);
	assert.equal(pointer('pointerdown', .25, .5), true);
	assert.ok(u.over.hasPointerCapture(7));
	pointer('pointermove', .5, .5);
	assert.equal(f.frames.size, 1);
	u.destroy();
	assert.equal(u.over.hasPointerCapture(7), false);
	assert.equal(pointer('pointerdown', .25, .5), false);
	assert.equal(pointer('pointerdown', .25, .5, {}, axis), false);
	assert.equal(wheel(1), false);
	assert.equal(wheel(1, .5, 1.1, {}, axis), false);
	assert.equal(key('ArrowRight'), false);
	assert.equal(f.frames.size, 0);
	await f.committed();
});
