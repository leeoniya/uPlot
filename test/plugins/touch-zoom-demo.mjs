import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('touch zoom keeps its scale when an outside finger joins or leaves', () => {
	const html = readFileSync(new URL('../../demos/zoom-touch.html', import.meta.url), 'utf8');
	const code = html.slice(html.indexOf('function touchZoomPlugin'), html.indexOf('\n\t\t\tfunction makeChart'));
	const listeners = new Map(), frames = new Map();
	let frame = 0;
	const over = {
		addEventListener: (type, fn) => listeners.set(`over:${type}`, fn),
		getBoundingClientRect: () => ({left: 0, top: 0, width: 200, height: 200}),
	};
	const document = {
		addEventListener: (type, fn) => listeners.set(`document:${type}`, fn),
		removeEventListener: type => listeners.delete(`document:${type}`),
	};
	const u = {
		over, scales: {x: {min: 0, max: 100}, y: {min: 0, max: 100}},
		posToVal: pos => pos / 2,
		batch: fn => fn(),
		setScale(key, scale) { this.scales[key] = scale; },
	};
	const context = {
		document,
		requestAnimationFrame: fn => { frames.set(++frame, fn); return frame; },
		cancelAnimationFrame: id => frames.delete(id),
	};
	runInNewContext(`${code}\nthis.plugin = touchZoomPlugin();`, context);
	context.plugin.hooks.init(u);
	const finger = (identifier, clientX) => ({identifier, clientX, clientY: 50});
	const move = touches => listeners.get('document:touchmove')({touches});
	const flush = () => { for (const [id, fn] of frames) { frames.delete(id); fn(); } };
	const range = () => u.scales.x.max - u.scales.x.min;

	listeners.get('over:touchstart')({touches: [finger(1, 50)]});
	move([finger(1, 50), finger(2, 150)]);
	flush();
	assert.equal(range(), 100);
	move([finger(1, 40), finger(2, 160)]);
	flush();
	assert.ok(Math.abs(range() - 100 * 100 / 120) < 1e-8);
	const zoomed = range();
	move([finger(1, 40)]);
	flush();
	assert.equal(range(), zoomed);
});
