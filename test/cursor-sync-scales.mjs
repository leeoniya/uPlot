import { it } from 'node:test';
import assert from 'node:assert/strict';
import '../scripts/instrument.mjs';
import uPlot from '../src/uPlot.js';

function plot(t, factor, { mode = 2, x = 'x', y = 'y', sync, lock = false } = {}) {
	const series = mode == 1 ? [{ scale: x }, { scale: y }] :
		x == 'x' && y == 'y' ? [{}, {}] : [{}, { facets: [{ scale: x }, { scale: y }] }];
	const data = mode == 1 ? [[0, 10], [0, 100]] : [null, [[0, 10], [0, 100]]];
	const u = new uPlot({
		mode, width: 200, height: 200, axes: [{ show: false }, { show: false }], padding: [0, 0, 0, 0],
		legend: { show: false },
		cursor: { lock, sync: { key: t.name, ...sync } },
		scales: { [x]: { time: false, min: 0, max: 10 * factor }, [y]: { min: 0, max: 100 * factor } },
		series,
	}, data, document.body);
	t.after(u.destroy);
	return u;
}

function mouse(u, type, left, top, movementY = 0) {
	const rect = u.over.getBoundingClientRect();
	const event = new MouseEvent(type, { bubbles: true, clientX: rect.left + left, clientY: rect.top + top });
	// uPlot ignores zero-movement events during a drag.
	Object.defineProperty(event, 'movementY', { value: movementY });
	u.over.dispatchEvent(event);
}

for (const { name, mode, x, y, relativeY } of [
	{ name: 'mode 2 default facets', mode: 2, x: 'x', y: 'y' },
	{ name: 'mode 2 custom facets', mode: 2, x: 'distance', y: 'speed' },
	{ name: 'mode 2 explicit relative Y', mode: 2, x: 'distance', y: 'speed', relativeY: true },
	{ name: 'mode 1 custom scales', mode: 1, x: 'distance', y: 'speed' },
]) {
	it(`syncs cursor positions with ${name}`, async t => {
		const sync = relativeY ? { scales: [x, null] } : {};
		const source = plot(t, 1, { mode, x, y, sync });
		const peer = plot(t, 2, { mode, x, y });
		await Promise.resolve();
		const sourceTop = source.valToPos(30, y);
		mouse(source, 'mousemove', source.valToPos(4, x), sourceTop);
		assert.equal(peer.cursor.left, peer.valToPos(4, x));
		assert.equal(peer.cursor.top, relativeY ? sourceTop : peer.valToPos(30, y));
	});
}

for (const scales of [[null, 'y'], ['x', null]]) {
	it(`ignores a null subscriber ${scales[0] == null ? 'X' : 'Y'} key even if the matcher accepts it`, async t => {
		const source = plot(t, 1);
		const peer = plot(t, 2, { sync: { scales, match: [() => true, () => true] } });
		await Promise.resolve();
		mouse(source, 'mousemove', source.valToPos(4, 'x'), source.valToPos(30, 'y'));
		assert.equal(peer.cursor.left, scales[0] == null ? -10 : peer.valToPos(4, 'x'));
		assert.equal(peer.cursor.top, scales[1] == null ? -10 : peer.valToPos(30, 'y'));
	});
}

it('#921 preserves a near-edge X and hides unmatched Y on lock and cross-plot unlock', async t => {
	const ram = plot(t, 1, { mode: 1, lock: true });
	const tcp = plot(t, 4, { mode: 1, lock: true, y: 'mb' });
	await Promise.resolve();
	const locks = [];
	ram.hooks.setCursor = [u => locks.push(u.cursor._lock)];

	// Two pixels on RAM project to half a pixel on TCP. Only RAM can snap this click.
	mouse(ram, 'mousedown', 2, 100);
	mouse(ram, 'mouseup', 2, 100);
	assert.equal(locks.at(-1), true);
	assert.equal(tcp.cursor._lock, true);
	assert.equal(tcp.cursor.left, 0.5);
	assert.ok(tcp.root.querySelector('.u-cursor-y').classList.contains('u-off'));

	mouse(tcp, 'mousedown', 25, 100);
	mouse(tcp, 'mouseup', 25, 100);
	assert.equal(locks.at(-1), false);
	assert.equal(tcp.cursor._lock, false);
	assert.equal(ram.cursor.left, 100);
	assert.ok(ram.root.querySelector('.u-cursor-y').classList.contains('u-off'));
});

it('syncs mode 2 drag selection and zoom by Y facet value', async t => {
	const opts = { x: 'distance', y: 'speed' };
	const source = plot(t, 1, opts);
	const peer = plot(t, 2, opts);
	await Promise.resolve();
	mouse(source, 'mousedown', 50, 50);
	mouse(source, 'mousemove', 150, 150, 100);
	assert.equal(peer.select.top, peer.valToPos(75, 'speed'));
	assert.equal(peer.select.top + peer.select.height, peer.valToPos(25, 'speed'));
	mouse(source, 'mouseup', 150, 150);
	await Promise.resolve();
	for (const u of [source, peer])
		assert.deepEqual([u.scales.speed.min, u.scales.speed.max], [25, 75]);
});
