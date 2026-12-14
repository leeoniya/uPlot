import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../scripts/instrument.mjs';
import uPlot from '../src/uPlot.js';
import { panZoomPlugin } from '../demos/lib/panZoomPlugin.js';

const html = readFileSync(new URL('../demos/y-scale-drag.html', import.meta.url), 'utf8');
const source = html.match(/<script type="module">([^]*?)<\/script>/)[1]
	.replace("import uPlot from '../src/uPlot.js';", '')
	.replace("import { panZoomPlugin } from './lib/panZoomPlugin.js';", '');
const mount = new Function('uPlot', 'panZoomPlugin', source + '\nreturn u;');
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} != ${expected}`);

function pointer(el, type, clientX, clientY, shiftKey, button = 0) {
	const event = new window.PointerEvent(type, {
		bubbles: true, cancelable: true, pointerId: 7, pointerType: 'mouse', isPrimary: true,
		button: type === 'pointermove' ? -1 : button, buttons: type === 'pointerup' ? 0 : button === 1 ? 4 : 1,
		clientX, clientY, shiftKey,
	});
	el.dispatchEvent(event);
	return event;
}

async function chart(t, pxRatio) {
	const frames = new Map();
	let id = 0;
	t.mock.method(document.defaultView, 'requestAnimationFrame', fn => { frames.set(++id, fn); return id; });
	t.mock.method(document.defaultView, 'cancelAnimationFrame', id => frames.delete(id));
	const u = mount(uPlot, panZoomPlugin);
	t.after(() => u.destroy());
	u.setPxRatio(pxRatio);
	await Promise.resolve();
	// Happy DOM has no layout. Offset the plot so cursor anchoring must use local CSS coordinates.
	u.over.getBoundingClientRect = () => new DOMRect(120, 75, u.bbox.width / u.pxRatio, u.bbox.height / u.pxRatio);
	u.syncRect();
	let draws = 0;
	(u.hooks.draw ??= []).push(() => draws++);
	async function drawn(count) {
		await Promise.resolve();
		assert.equal(draws, count, 'draws since chart setup');
	}
	function frame() {
		assert.equal(frames.size, 1, 'moves should share one animation frame');
		const [id, fn] = frames.entries().next().value;
		frames.delete(id);
		fn(0);
	}
	return {u, frame, frames, drawn};
}

function drag(u, key, fraction, shiftKey) {
	const {left, top, right, bottom, width, height} = u.over.getBoundingClientRect();
	const axis = u.axes.find(a => a.scale === key), el = axis._el;
	const horizontal = key === 'x';
	el.getBoundingClientRect = () => horizontal ? new DOMRect(left, bottom, width, axis._size) :
		new DOMRect(axis.side === 3 ? left - axis._size : right, top, axis._size, height);
	const x = horizontal ? left + fraction * width : axis.side === 3 ? left - 1 : right + 1;
	const y = horizontal ? bottom + 1 : top + fraction * height;
	const scale = u.scales[key], {min, max} = scale;
	const down = pointer(el, 'pointerdown', x, y, shiftKey);
	assert.ok(el.hasPointerCapture(down.pointerId), `${key} axis should capture the pointer`);
	// Flip Shift after pointerdown to verify that a drag keeps its initial action.
	function send(type, delta) {
		pointer(el, type, x - (horizontal ? delta : 0), y + (horizontal ? 0 : delta), !shiftKey);
	}
	return {
		scale, min, max, span: max - min, pixels: horizontal ? width : height,
		move: delta => send('pointermove', delta),
		end(delta) {
			send('pointerup', delta);
			assert.equal(el.hasPointerCapture(down.pointerId), false);
		},
	};
}

describe('Axis drag demo', () => {
	for (const pxRatio of [1, 2]) {
		for (const key of ['meter', 'km/h', 'x']) {
			for (const fraction of key === 'x' ? [.25] : [0, .25, .5, .75, 1]) {
				it(`anchors ${key} zoom from ${fraction} at DPR ${pxRatio}`, async t => {
					const {u, frame, frames, drawn} = await chart(t, pxRatio);
					const {scale, min, span, pixels, move, end} = drag(u, key, fraction, true);
					const anchorPct = key === 'x' ? .5 : 1 - fraction;
					const anchor = min + anchorPct * span;
					function check(offset) {
						const range = scale.max - scale.min;
						near(range, span * (1 + 2 * offset / pixels));
						near(scale.min + anchorPct * range, anchor);
					}
					// A reversal must use the range and anchor from pointerdown, not the last frame.
					let count = 0;
					for (const offset of [-40, 40]) {
						move(offset);
						frame();
						await drawn(++count);
						check(offset);
					}
					end(40);
					assert.equal(frames.size, 0);
					await drawn(2);
					check(40);
				});
			}

			it(`pans ${key} through pointerup at DPR ${pxRatio}`, async t => {
				const {u, frame, frames, drawn} = await chart(t, pxRatio);
				const {scale, min, max, span, pixels, move, end} = drag(u, key, .25, false);
				function check(offset) {
					near(scale.min, min + offset * span / pixels);
					near(scale.max, max + offset * span / pixels);
				}
				move(10);
				move(20);
				await drawn(0);
				check(0);
				frame();
				await drawn(1);
				check(20);
				move(40);
				end(40); // Flush the pending move without waiting for another frame.
				assert.equal(frames.size, 0);
				await drawn(2);
				check(40);
				move(80);
				assert.equal(frames.size, 0);
				await drawn(2);
				check(40);
			});
		}
	}

	it('leaves plot drags and middle-button axis drags alone', async t => {
		const {u, frames, drawn} = await chart(t, 1);
		for (const [el, button] of [[u.over, 0], [u.over, 1], [u.axes[1]._el, 1]]) {
			const down = pointer(el, 'pointerdown', 120, 75, false, button);
			assert.equal(el.hasPointerCapture(down.pointerId), false);
			assert.equal(down.defaultPrevented, false);
		}
		assert.equal(frames.size, 0);
		await drawn(0);
	});
});
