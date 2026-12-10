import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventTarget as DOMEventTarget } from 'happy-dom';
import '../scripts/instrument.mjs';
import uPlot from '../src/uPlot.js';

const canvas = u => u.root instanceof HTMLCanvasElement ? u.root : u.root.querySelector('canvas');
const attrs = el => Object.fromEntries(Array.from(el.attributes, a => [a.name, a.value]));
const has = (log, op) => log.some(([name]) => name === op);
const events = ['contextlost', 'contextrestored'];

function plot(t, opts, mount = document.body) {
	const u = new uPlot({
		width: 240, height: 120, pxRatio: 2,
		axes: [{ show: false }, { show: false }],
		series: [{}, { stroke: 'red', points: { show: false } }],
		scales: { x: { time: false } },
		legend: { show: false }, cursor: { show: false },
		...opts,
	}, [[0, 1, 2], [1, 3, 2]], mount);
	t.after(() => u.destroy());
	return u;
}

function assertRedStroke(log) {
	let style = '#000000'; // Default on a new or natively restored 2D context.
	const painted = new Set();
	for (const [op, ...args] of log) {
		if (op === 'strokeStyle') style = args.at(-1);
		if (op === 'stroke') painted.add(style);
	}
	assert.deepEqual([...painted], ['red'], 'the frame strokes the series in red');
}

describe('canvas context recovery', () => {
	it('waits for deferred init before recovering a lost context', async t => {
		let start, readyCalls = 0;
		const u = plot(t, { hooks: { ready: [() => readyCalls++] } }, (self, init) => {
			document.body.appendChild(self.root);
			start = init;
		});
		const old = canvas(u), ctx = u.ctx;
		ctx.isContextLost = () => true;
		old.dispatchEvent(new Event('contextlost', { cancelable: true }));
		await Promise.resolve();
		assert.deepEqual({ status: u.status, readyCalls }, { status: 0, readyCalls: 0 }, 'not ready before init');

		start();
		await Promise.resolve();
		assert.deepEqual({ status: u.status, readyCalls }, { status: 1, readyCalls: 1 });
		assert.ok(!old.isConnected && canvas(u).isConnected && u.ctx !== ctx);
		assertRedStroke(u.ctx.log);
	});

	it('repaints the same canvas with its series style on native restoration', async t => {
		const u = plot(t);
		await Promise.resolve();
		const old = canvas(u), ctx = u.ctx;
		assertRedStroke(ctx.log);

		const start = ctx.log.length;
		old.dispatchEvent(new Event('contextrestored'));
		await Promise.resolve();
		assert.ok(canvas(u) === old && u.ctx === ctx && old.isConnected);
		assertRedStroke(ctx.log.slice(start));
	});

	for (const [name, wrapped] of [['wrapped canvas during redraw', true], ['canvas root on idle loss', false]]) {
		it(`replaces a lost ${name}`, async t => {
			const get = t.mock.method(HTMLCanvasElement.prototype, 'getContext');
			const add = t.mock.method(DOMEventTarget.prototype, 'addEventListener');
			const ctxAttrs = { alpha: false, colorSpace: 'display-p3' };
			const u = plot(t, { dom: { uplot: wrapped }, title: 'Plot', ctxAttrs });
			await Promise.resolve();
			const root = u.root, old = canvas(u), ctx = u.ctx;
			const parent = old.parentNode, next = old.nextSibling;
			old.id = 'plot-canvas';
			old.classList.add('custom');
			old.style.opacity = '0.8';
			old.setAttribute('aria-label', 'Series');
			const expected = attrs(old);
			ctx.isContextLost = () => true;
			if (wrapped)
				u.redraw();
			else
				old.dispatchEvent(new Event('contextlost'));
			await Promise.resolve();

			const fresh = canvas(u);
			assert.ok(!old.isConnected && fresh.isConnected && fresh.parentNode === parent && fresh.nextSibling === next);
			assert.ok(u.root === (wrapped ? root : fresh));
			assert.deepEqual(attrs(fresh), expected);
			assert.deepEqual([fresh.width, fresh.height], [480, 240]);
			const call = get.mock.calls.find(c => c.this === fresh);
			assert.deepEqual(call?.arguments, ['2d', ctxAttrs]);
			assert.ok(u.ctx !== ctx && u.ctx === call.result);
			assertRedStroke(u.ctx.log);

			const start = u.ctx.log.length;
			for (const type of events)
				old.dispatchEvent(new Event(type));
			await Promise.resolve();
			assert.equal(u.ctx.log.length, start, 'detached canvas events do not redraw');
			fresh.dispatchEvent(new Event('contextrestored'));
			await Promise.resolve();
			assertRedStroke(u.ctx.log.slice(start));

			u.setSize({ width: 260, height: 140 });
			u.setPxRatio(1.5);
			await Promise.resolve();
			assert.deepEqual([fresh.width, fresh.height], [390, 210]);
			assert.equal((wrapped ? parent : fresh).style.width, '260px');

			const remove = t.mock.method(DOMEventTarget.prototype, 'removeEventListener');
			u.destroy();
			assert.ok(!fresh.isConnected);
			for (const type of events) {
				const on = add.mock.calls.find(c => c.this === fresh && c.arguments[0] === type);
				assert.ok(on && remove.mock.calls.some(c => c.this === fresh && c.arguments[0] === type && c.arguments[1] === on.arguments[1]),
					`destroy removes the replacement's ${type} listener`);
			}
		});
	}

	for (const failure of ['null', 'already lost']) {
		it(`retains pending data when the replacement context is ${failure}`, async t => {
			const u = plot(t, { cache: { data: false } });
			await Promise.resolve();
			assert.deepEqual(u.data, [[], []]);
			const old = canvas(u), ctx = u.ctx, start = ctx.log.length;
			ctx.isContextLost = () => true;
			const get = HTMLCanvasElement.prototype.getContext;
			const stub = t.mock.method(HTMLCanvasElement.prototype, 'getContext', function(...args) {
				if (this === old) return ctx;
				if (failure === 'null') return null;
				const candidate = get.apply(this, args);
				candidate.isContextLost = () => true;
				return candidate;
			});
			const hooks = [];
			for (const key of ['drawClear', 'drawAxes', 'drawSeries', 'draw'])
				u.hooks[key] = [() => hooks.push(key)];
			let drawn;
			u.hooks.draw.push(self => { drawn = structuredClone(self.data); });
			const pending = [[10, 20, 30], [4, 2, 5]];
			u.setData(pending);
			await Promise.resolve();
			assert.ok(stub.mock.calls.some(c => c.this !== old), 'attempted a fresh context');
			assert.ok(old.isConnected && canvas(u) === old && u.ctx === ctx, 'keep the old canvas and context');
			assert.deepEqual({ hooks, cleared: has(ctx.log.slice(start), 'clearRect'), data: u.data },
				{ hooks: [], cleared: false, data: pending }, 'a failed replacement is not a draw');

			stub.mock.restore();
			u.redraw();
			await Promise.resolve();
			assert.ok(!old.isConnected && u.ctx !== ctx);
			assert.deepEqual(drawn, pending, 'redraw consumes the retained setData input');
			assertRedStroke(u.ctx.log);
			assert.deepEqual(u.data, [[], []], 'dispose only after the successful draw');
		});
	}
});
