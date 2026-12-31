import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import uPlot from './helpers/with-path-cache.mjs';
import { rangeY } from '../src/rangeY.js';
import { isFn } from '../src/utils.js';

const data = [[0, 50, 100], [0, 50, 100]];

function axis(events, side, size, extra = {}) {
	return {
		scale: side % 2 ? 'y' : 'x',
		side,
		font: '16px layout-padding-test',
		size: isFn(size) ? (self, values, i) => {
			events.push({ type: 'measure', i, values, bbox: cssBox(self) });
			return size(self, values);
		} : size,
		space(self, i, min, max, dim) {
			events.push({ type: 'space', i, dim, bbox: cssBox(self) });
			return 50;
		},
		incrs: [1, 2, 5, 10, 20, 50, 100],
		splits(self, i, min, max, incr) {
			const splits = [];
			if (incr > 0) {
				for (let value = Math.ceil(min / incr) * incr; value <= max; value += incr)
					splits.push(value);
			}
			events.push({ type: 'splits', i, splits: splits.slice(), bbox: cssBox(self) });
			return splits;
		},
		values(self, splits, i) {
			const values = splits.map(value => value == null ? null : `a${i}:${value}`);
			events.push({ type: 'values', i, values, bbox: cssBox(self) });
			return values;
		},
		...extra,
	};
}

// The shared mock has non-configurable methods/properties. Interpret its per-instance
// log instead of replacing them; consecutive operations are appended to the same entry.
function statefulCanvas(ctx) {
	const defaults = () => ({
		font: '10px sans-serif', fillStyle: '#000000', strokeStyle: '#000000',
		lineWidth: 1, lineCap: 'butt', lineJoin: 'miter',
		textAlign: 'start', textBaseline: 'alphabetic', globalAlpha: 1,
		globalCompositeOperation: 'source-over',
		dash: [], transform: [1, 0, 0, 1, 0, 0], clips: 0,
	});
	let state = defaults();
	const stack = [];
	const draws = [];
	const resets = [];
	const counts = {};
	const snapshot = () => structuredClone(state);

	function operation(name, value) {
		counts[name] = (counts[name] ?? 0) + 1;
		if (name in state)
			state[name] = value;
		else if (name == 'save')
			stack.push(snapshot());
		else if (name == 'restore') {
			if (stack.length)
				state = stack.pop();
		}
		else if (name == 'setLineDash')
			state.dash = value[0].slice();
		else if (name == 'translate') {
			const [a, b, c, d, e, f] = state.transform;
			const [x, y] = value;
			state.transform = [a, b, c, d, e + a * x + c * y, f + b * x + d * y];
		}
		else if (name == 'rotate') {
			const [a, b, c, d, e, f] = state.transform;
			const cos = Math.cos(value[0]), sin = Math.sin(value[0]);
			state.transform = [a * cos + c * sin, b * cos + d * sin, c * cos - a * sin, d * cos - b * sin, e, f];
		}
		else if (name == 'clip')
			state.clips++;
		else if (['clearRect', 'fillText', 'stroke', 'fill'].includes(name))
			draws.push({ name, args: value, state: snapshot() });
	}

	ctx.log.push = function(entry) {
		operation(entry[0], entry[1]);
		Object.defineProperty(entry, 'push', { value(...values) {
			values.forEach(value => operation(entry[0], value));
			return Array.prototype.push.apply(this, values);
		} });
		return Array.prototype.push.call(this, entry);
	};

	// These properties are not instrumented by the shared mock.
	for (const key of ['globalAlpha', 'globalCompositeOperation']) {
		Object.defineProperty(ctx, key, {
			get: () => state[key],
			set: value => { state[key] = value; },
		});
	}
	ctx.measureText = text => ({ width: String(text).length * parseFloat(state.font.match(/[\d.]+px/)[0]) / 2 });

	return {
		draws, resets, counts, snapshot,
		get depth() { return stack.length; },
		reset(key, value) {
			state = defaults();
			stack.length = 0;
			resets.push({ key, value, state: snapshot() });
		},
	};
}

function plot(options = {}, values = data, trackCanvasState = false) {
	const bitmap = { width: [], height: [] };
	const sizes = [];
	let canvasState;
	const u = new uPlot({
		width: 600,
		height: 400,
		pxRatio: 1,
		padding: [0, 0, 0, 0],
		cursor: { show: false },
		legend: { show: false },
		series: [{}, { stroke: 'blue', points: { show: false } }],
		scales: { x: { time: false, range: (self, min, max) => [min, max] }, y: { range: () => [0, 100] } },
		...options,
		hooks: {
			...options.hooks,
			setSize: [...(options.hooks?.setSize ?? []), self => sizes.push({ ...self.bbox })],
		},
	}, values, (self, init) => {
		if (trackCanvasState)
			canvasState = statefulCanvas(self.ctx);
		else
			self.ctx.measureText = text => ({ width: String(text).length * 8 * self.pxRatio });
		// instrument.mjs forwards every canvas dimension assignment to these mock properties.
		// Its canvas accessors are non-configurable; observing the mock avoids global patches.
		for (const key of ['width', 'height']) {
			let value = self.ctx[key];
			Object.defineProperty(self.ctx, key, {
				get: () => value,
				set(next) {
					bitmap[key].push(next);
					value = next;
					canvasState?.reset(key, next);
				},
			});
		}
		document.body.appendChild(self.root);
		init();
	});
	return { u, bitmap, sizes, canvasState };
}

function layoutCheck(u, events, reusedValues = [], reusedSplits = []) {
	const active = u.axes.flatMap((axis, i) => axis._show ? [i] : []);
	const vertical = active.filter(i => u.axes[i].side % 2 == 1);
	const horizontal = active.filter(i => u.axes[i].side % 2 == 0);
	const ticks = i => [
		['space', i],
		...reusedSplits.includes(i) ? [] : [['splits', i]],
		...reusedValues.includes(i) ? [] : [['values', i]],
	];
	assert.deepEqual(events.filter(e => e.i != null).map(e => [e.type, e.i]), [
		...vertical.flatMap(ticks),
		...vertical.map(i => ['measure', i]),
		...horizontal.flatMap(ticks),
	], 'fixed heights allow all vertical measurements before horizontal ticks');
	for (const i of vertical) {
		const values = events.find(e => e.i == i && e.type == 'measure').values;
		assert.ok(Array.isArray(values));
		if (!reusedValues.includes(i))
			assert.equal(values, events.find(e => e.i == i && e.type == 'values').values);
		assert.equal(values, u.axes[i]._values);
	}
}

function cssBox(u) {
	return Object.fromEntries(Object.entries(u.bbox).map(([key, value]) => [key, value / u.pxRatio]));
}

function geometry(u) {
	return {
		bbox: { ...u.bbox },
		padding: u._padding.slice(),
		axes: u.axes.map(axis => ({ size: axis._size, pos: axis._pos, splits: axis._splits?.slice(), values: axis._values?.slice() })),
	};
}

function committedState(u) {
	const canvas = u.root.querySelector('canvas');
	return {
		geometry: geometry(u),
		dom: u.root.outerHTML,
		canvas: [canvas.width, canvas.height],
		transforms: ['x', 'y'].map(scale => [false, true].map(canvasPixels =>
			[0, 50, 100].map(value => u.valToPos(value, scale, canvasPixels)))),
		inverse: ['x', 'y'].map(scale => [false, true].map(canvasPixels =>
			[0, 50, 100].map(pos => u.posToVal(pos, scale, canvasPixels)))),
	};
}

function assertBitmap(bitmap, width, height) {
	assert.deepEqual(bitmap.width, width, 'canvas width assignments');
	assert.deepEqual(bitmap.height, height, 'canvas height assignments');
}

describe('single-pass layout', () => {
	it('runs the autosize demo through nine growth intervals and a deterministic shrink reset', async () => {
		const html = readFileSync(new URL('../demos/axis-autosize.html', import.meta.url), 'utf8');
		const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)?.[1];
		assert.ok(script, 'demo has an inline module script');
		const importLine = "import uPlot from '../src/uPlot.js';";
		assert.ok(script.includes(importLine), 'demo imports the source implementation');
		// Inject the instrumented constructor in place of the module import.
		const body = script.replace(importLine, '');
		for (const pxRatio of [1, 2]) {
			let tick;
			const plots = [];
			const cleared = [];

			try {
				const demo = runInNewContext(body + '\n({ get mult() { return mult; }, reset() { mult = 1; const data = getData(points, mult); u.setData(data); uRanged.setData(data); } });', {
					document,
					Math: Object.assign(Object.create(Math), { random: () => 0.5 }),
					setInterval(callback, delay) { assert.equal(delay, 500); assert.equal(tick, undefined); tick = callback; return 42; },
					clearInterval(id) { cleared.push(id); },
					uPlot: function(opts, values, target) {
						opts.axes = opts.axes.map(axis => ({ ...axis, font: '12px layout-autosize-test' }));
						const u = new uPlot({ ...opts, pxRatio }, values, target);
						const canvasState = statefulCanvas(u.ctx);
						plots.push({ u, canvasState });
						for (const key of ['width', 'height']) {
							let value = u.ctx[key];
							Object.defineProperty(u.ctx, key, {
								get: () => value,
								set(next) { value = next; canvasState.reset(key, next); },
							});
						}
						return u;
					},
				}, { filename: 'axis-autosize.html', timeout: 1000 });
				await Promise.resolve();
				assert.equal(plots.length, 2, 'demo creates both charts');
				assert.equal(plots[0].u.scales.y._raw, undefined, 'first chart uses ordinary ranging');
				assert.equal(plots[1].u.scales.y.axis, 1, 'second chart opts into tick-aware ranging');
				for (const plot of plots) {
					plot.initial = geometry(plot.u);
					plot.height = plot.u.axes[0]._size;
				}
				function checkLayout({ u, canvasState, initial, height }) {
					const [hz, vt] = u.axes;
					const labelWidth = (axis, value) => String(value).length * axis.font[1] / pxRatio / 2;
					const maxWidth = axis => Math.max(0, ...axis._values.filter(value => value != null).map(value => labelWidth(axis, value)));
					assert.equal(vt._size, Math.ceil(vt.ticks.size + vt.gap + maxWidth(vt)), 'vertical width measures current labels');
					assert.ok(u._padding[1] >= 8, 'right padding preserves the outer margin');
					assert.equal(hz._size, height, 'horizontal reservation stays fixed');
					assert.equal(u.bbox.height, initial.bbox.height);
					assert.ok(Object.values(u.bbox).every(Number.isFinite));
					const text = canvasState.draws.filter(draw => draw.name == 'fillText');
					assert.ok(text.length > 0);
					for (const draw of text) {
						assert.ok(draw.args.slice(1, 3).every(Number.isFinite), 'label coordinates are finite');
						assert.ok(draw.state.transform.every(Number.isFinite));
					}
					for (let i = 0; i < hz._values.length; i++) {
						const value = hz._values[i];
						assert.equal(value, uPlot.fmtNum(hz._splits[i]), 'X labels use the default numeric format');
						const draw = text.find(draw => draw.args[0] == String(value) && draw.state.textAlign == 'center' && draw.state.textBaseline == 'top');
						assert.ok(draw, `horizontal label ${value} is drawn`);
						assert.equal(draw.args[1], Math.round(u.valToPos(hz._splits[i], hz.scale, true)), 'drawing uses final geometry');
						assert.ok(draw.args[1] / pxRatio + labelWidth(hz, value) / 2 <= u.width - 8 + .5 / pxRatio, 'horizontal label preserves the right margin');
					}
					assert.equal(canvasState.depth, 0, 'demo measurement restores canvas state');
				}
				function checkLayouts() {
					assert.equal(plots[0].u.data, plots[1].u.data, 'both charts use the same data');
					const x = plots[0].u.data[0];
					assert.equal(x.at(-1), (x.length - 1) * demo.mult, 'the multiplier scales the X data');
					plots.forEach(checkLayout);
					const ranged = plots[1].u;
					const ticks = ranged.axes[1]._splits;
					const expected = rangeY(ranged.series[1].min, ranged.series[1].max, ranged.bbox.height / pxRatio);
					assert.equal(ranged.axes[1].exact, false);
					assert.deepEqual([ranged.scales.y.min, ranged.scales.y.max], [expected.min, expected.max]);
					assert.equal(ticks.length, expected.count + 1);
					assert.deepEqual([ticks[0], ticks.at(-1)], [ranged.scales.y.min, ranged.scales.y.max], 'tick-aware endpoints remain ticks');
				}
				const clearDraws = () => plots.forEach(({ canvasState }) => { canvasState.draws.length = 0; });
				checkLayouts();
				assert.equal(demo.mult, 1);
				for (let i = 1; i <= 9; i++) {
					clearDraws();
					tick();
					await Promise.resolve();
					assert.equal(demo.mult, 10 ** i);
					assert.deepEqual(cleared, i == 9 ? [42] : []);
					checkLayouts();
				}
				clearDraws();
				demo.reset();
				await Promise.resolve();
				assert.equal(demo.mult, 1);
				checkLayouts();
				for (const { u, initial } of plots)
					assert.deepEqual(geometry(u), initial, 'shrinking restores the original deterministic layout');
			}
			finally { plots.forEach(({ u }) => u.destroy()); }
		}
	});

	for (const live of [false, true]) {
		it(`mounts a ${live ? 'live' : 'stats'} legend but waits for both dimensions before layout`, async () => {
			const events = [];
			const lifecycle = [];
			const { u, bitmap, sizes } = plot({
				width: 0, height: 0,
				cache: { data: false },
				axes: [axis(events, 2, 30), axis(events, 3, () => 60)],
				series: [{}, { label: 'Sample', stroke: 'blue', value(self, value, si) {
					lifecycle.push('format');
					return live ? value ?? 'pending' : self.data[si].at(-1);
				} }],
				legend: {
					live, asTable: true, useValues: false,
					mount(self, el) {
						lifecycle.push(`mount:${self.status}`);
						assert.equal(el.parentNode, self.root);
						assert.deepEqual(self.series[1].idxs, [0, 2]);
						assert.equal(el.querySelector('tbody tr:last-child td').textContent, live ? 'pending' : '100');
					},
				},
				hooks: {
					draw: [self => lifecycle.push(`draw:${self.status}:${self.data[1].length}`)],
					ready: [self => lifecycle.push(`ready:${self.status}`)],
				},
			});
			try {
				assert.ok(u.root.querySelector('canvas'), 'the canvas exists synchronously');
				await Promise.resolve();
				assert.deepEqual(lifecycle, ['format', 'mount:0']);
				u.setSize({ width: 600, height: 0 });
				await Promise.resolve();
				await Promise.resolve();
				assert.equal(u.status, 0);
				assert.deepEqual(u.bbox, { left: 0, top: 0, width: 0, height: 0 });
				assert.deepEqual(events, []);
				assert.deepEqual(sizes, []);
				assertBitmap(bitmap, [], []);
				assert.deepEqual(lifecycle, ['format', 'mount:0']);
				u.setSize({ width: 600, height: 400 });
				await Promise.resolve();
				await Promise.resolve();
				layoutCheck(u, events);
				assertBitmap(bitmap, [600], [400]);
				assert.deepEqual(sizes, [u.bbox]);
				assert.deepEqual(lifecycle, ['format', 'mount:0', 'draw:0:3', 'ready:1']);
				assert.equal(u.data[1].length, 0, 'cache cleanup waits for the first draw');
			}
			finally { u.destroy(); }
		});
	}

	it('orders initial hooks around layout and initializes even a default-size bitmap once', async () => {
		const events = [];
		const hook = name => self => events.push({ type: 'hook', name, status: self.status, bbox: { ...self.bbox } });
		const suppliedSizeHooks = [hook('setSize:first'), hook('setSize:second')];
		const { u, bitmap, sizes, canvasState } = plot({
			width: 300, height: 150,
			axes: [axis(events, 2, 30), axis(events, 3, () => 60)],
			padding: [5, 7, 11, 13],
			hooks: {
				init: [self => {
					hook('init')(self);
					const can = self.root.querySelector('canvas');
					assert.equal(can.width, 300);
					assert.equal(can.height, 150);
					// Bitmap initialization must clear pre-init state and the save stack.
					self.ctx.save();
					self.ctx.font = '42px serif';
					self.ctx.globalAlpha = 0.25;
				}],
				setData: [hook('setData')],
				setScale: [(self, key) => hook(`setScale:${key}`)(self)],
				setSize: suppliedSizeHooks,
				drawClear: [hook('drawClear')],
				drawAxes: [hook('drawAxes')],
				drawSeries: [hook('drawSeries')],
				draw: [hook('draw')],
				ready: [hook('ready')],
			},
		}, data, true);
		try {
			assert.deepEqual(events.map(event => event.name), ['init', 'setData'], 'layout waits for the initial commit');
			assertBitmap(bitmap, [], []);
			assert.deepEqual(u.bbox, { left: 0, top: 0, width: 0, height: 0 }, 'bbox starts at zero until the first commit');
			assert.deepEqual([u.width, u.height], [300, 150], 'outer dimensions are available immediately');
			for (const event of events)
				assert.deepEqual(event.bbox, u.bbox, `${event.name} sees the initial zero bbox`);
			await Promise.resolve();
			layoutCheck(u, events);
			const hooks = events.filter(event => event.type == 'hook');
			assert.deepEqual(hooks.map(event => event.name), [
				'init', 'setData', 'setScale:x', 'setScale:y', 'setSize:first', 'setSize:second',
				'drawClear', 'drawAxes', 'drawSeries', 'draw', 'ready',
			]);
			const firstTick = events.findIndex(event => event.type == 'space');
			assert.ok(events.findIndex(event => event.name == 'setScale:y') < firstTick);
			const lastValues = events.findLastIndex(event => event.type == 'values');
			assert.ok(lastValues < events.findIndex(event => event.name == 'setSize:first'));
			assert.ok(hooks.slice(0, -1).every(event => event.status == 0));
			assert.equal(hooks.at(-1).status, 1);
			for (const event of hooks.slice(4))
				assert.deepEqual(event.bbox, u.bbox, `${event.name} observes final geometry`);
			assert.deepEqual(sizes, [u.bbox], 'helper recorder coexists with supplied hooks');
			assert.equal(suppliedSizeHooks.length, 2, 'helper does not mutate the supplied hook array');
			assertBitmap(bitmap, [300], [150]);
			assert.equal(canvasState.resets.length, 2);
			assert.equal(canvasState.depth, 0);
			const cleared = canvasState.draws.find(draw => draw.name == 'clearRect').state;
			assert.equal(cleared.font, '10px sans-serif');
			assert.equal(cleared.globalAlpha, 1);
			events.length = bitmap.width.length = bitmap.height.length = 0;
			u.setSize({ width: 300, height: 150 });
			await Promise.resolve();
			assertBitmap(bitmap, [], []);
			assert.equal(canvasState.resets.length, 2, 'same-size setSize does not reset initialized context');
			assert.equal(sizes.length, 1);
			assert.deepEqual(events, [], 'identical setSize has no hooks, draw, or layout callbacks');
		}
		finally { u.destroy(); }
	});

	it('preserves measured canvas state and reapplies drawing styles after actual bitmap resets', async () => {
		const events = [];
		let extraWidth = 0;
		let tracker;
		const measured = [];
		function measure(self, axisIdx, values) {
			const ctx = self.ctx;
			const before = tracker.snapshot();
			ctx.save();
			try {
				ctx.font = self.axes[axisIdx].font[0];
				ctx.fillStyle = 'orange';
				ctx.globalAlpha = 0.25;
				ctx.globalCompositeOperation = 'xor';
				ctx.translate(7, 9);
				ctx.setLineDash([9, 3]);
				const widths = values.map(value => ctx.measureText(value).width);
				measured.push({ axisIdx, values: values.slice(), widths });
				return Math.max(0, ...widths) / self.pxRatio;
			}
			finally {
				ctx.restore();
				assert.deepEqual(tracker.snapshot(), before, 'measurement restores font, paint, dash, and transform');
			}
		}
		const { u, bitmap, sizes, canvasState } = plot({
			// The first and last drawn axes share a font. Automatic overflow measures
			// on a separate canvas and must not disturb the drawing font cache.
			axes: [
				axis(events, 3, (self, values) => 10 + extraWidth + measure(self, 0, values), { font: '20px serif' }),
				axis(events, 2, 30, { font: '12px sans-serif' }),
				axis(events, 0, 30, { font: '20px serif' }),
			],
			padding: [0, [5, Infinity], 0, [5, Infinity]],
			series: [{}, { stroke: 'blue', width: 2, dash: [4, 2], cap: 'round', alpha: 0.6, points: { show: false } }],
		}, data, true);
		tracker = canvasState;
		function checkFrame() {
			for (const [i, axis] of u.axes.entries()) {
				const labels = tracker.draws.filter(draw => draw.name == 'fillText' && String(draw.args[0]).startsWith(`a${i}:`));
				assert.equal(labels.length, axis._values.length);
				for (const draw of labels) {
					assert.equal(draw.state.font, axis.font[0], 'draw uses the axis font, not the last measured font');
					assert.equal(draw.state.globalAlpha, 1);
					assert.equal(draw.state.fillStyle, axis.stroke(u, i));
					assert.deepEqual(draw.state.transform, [1, 0, 0, 1, 0, 0]);
					assert.equal(draw.state.clips, 0);
				}
			}
			const strokes = tracker.draws.filter(draw => draw.name == 'stroke' && draw.state.strokeStyle == 'blue');
			assert.ok(strokes.length > 0);
			for (const draw of strokes) {
				assert.equal(draw.state.lineWidth, 2);
				assert.equal(draw.state.lineCap, 'round');
				assert.equal(draw.state.globalAlpha, 0.6);
				assert.deepEqual(draw.state.dash, [4, 2]);
			}
			for (const { axisIdx, values, widths } of measured)
				assert.deepEqual(widths, values.map(value => String(value).length * u.axes[axisIdx].font[1] / 2), 'measureText uses the selected font');
			assert.equal(tracker.depth, 0);
			assert.equal(tracker.snapshot().globalAlpha, 1);
			assert.equal(tracker.snapshot().clips, 0);
			assert.deepEqual(tracker.snapshot().transform, [1, 0, 0, 1, 0, 0]);
		}
		try {
			await Promise.resolve();
			assertBitmap(bitmap, [600], [400]);
			checkFrame();
			for (const step of ['unchanged layout', 'internal resize', 'same-size setSize', 'fractional resize', 'width resize', 'height resize']) {
				u.ctx.globalCompositeOperation = 'multiply';
				const before = tracker.snapshot();
				const box = { ...u.bbox };
				const resets = tracker.resets.length;
				const hookCount = sizes.length;
				const fonts = tracker.counts.font;
				events.length = 0;
				bitmap.width.length = bitmap.height.length = tracker.draws.length = measured.length = 0;
				if (step == 'internal resize')
					extraWidth = 20;
				if (step == 'unchanged layout' || step == 'internal resize')
					u.redraw(false, true);
				else
					u.setSize({ width: step == 'width resize' ? 640 : step == 'fractional resize' ? u.width + 0.1 : u.width, height: step == 'height resize' ? 420 : u.height });
				await Promise.resolve();
				const resized = step == 'width resize' || step == 'height resize';
				assertBitmap(bitmap, step == 'width resize' ? [640] : [], step == 'height resize' ? [420] : []);
				assert.equal(tracker.resets.length, resets + Number(resized), step);
				assert.equal(sizes.length, hookCount + Number(step != 'unchanged layout' && step != 'same-size setSize'), step);
				if (step == 'same-size setSize') {
					assert.deepEqual(events, []);
					assert.deepEqual(tracker.draws, []);
					assert.deepEqual(measured, []);
					assert.equal(tracker.counts.font, fonts);
					assert.deepEqual(tracker.snapshot(), before);
					continue;
				}
				if (step == 'unchanged layout' || step == 'internal resize')
					layoutCheck(u, events);
				else
					layoutCheck(u, events, [0, 1, 2], step == 'height resize' ? [1, 2] : [0]);
				assert.equal(measured.length, 1, 'only custom vertical measurement uses the drawing canvas');
				assert.deepEqual(u._padding, [0, 35, 0, 5], 'automatic overflow includes both horizontal fonts and the final vertical width');
				assert.equal(tracker.counts.font - fonts, resized ? 4 : 3,
					'one measurement assignment plus two drawing changes; only a bitmap reset requires the first axis font again');
				if (step == 'internal resize')
					assert.notDeepEqual(u.bbox, box, 'internal geometry really changed');
				const clear = tracker.draws.find(draw => draw.name == 'clearRect');
				if (resized)
					assert.deepEqual(clear.state, tracker.resets.at(-1).state, 'resize clears real state before drawing');
				else
					assert.deepEqual(clear.state, before, 'relayout and same-size setSize retain context state');
				assert.deepEqual(clear.args, [0, 0, Math.round(u.width * u.pxRatio), Math.round(u.height * u.pxRatio)]);
				checkFrame();
				assert.equal(tracker.snapshot().globalCompositeOperation, resized ? 'source-over' : 'multiply');
			}
		}
		finally { u.destroy(); }
	});

	it('reserves top and bottom, measures all vertical axes, then selects horizontal ticks once', async () => {
		const events = [];
		const { u, canvasState } = plot({
			pxRatio: 1.5,
			axes: [
				axis(events, 2, 30, { label: 'bottom', labelSize: 12 }),
				axis(events, 3, () => 60, { label: 'left', labelSize: 8 }),
				axis(events, 1, () => 40, { label: 'right', labelSize: 6 }),
				axis(events, 0, 20, { label: 'top', labelSize: 10 }),
				axis(events, 3, () => 25, { label: 'outer left', labelSize: 4 }),
				axis(events, 1, () => 500, { show: false }),
			],
			padding: [5, 7, 11, 13],
		}, data, true);
		try {
			await Promise.resolve();
			for (let pass = 0; pass < 2; pass++) {
				layoutCheck(u, events);
				assert.deepEqual(cssBox(u), { left: 110, top: 35, width: 437, height: 312 });
				for (const event of events.filter(event => event.type == 'space'))
					assert.equal(event.dim, u.axes[event.i].side % 2 ? 312 : 437, `axis ${event.i} tick-selection dimension`);
				assert.deepEqual(u.axes.slice(0, 5).map(axis => axis._pos), [347, 110, 547, 35, 42]);
				for (const [i, pos] of [377, 42, 595, 15, 9].entries()) {
					const { side, label } = u.axes[i];
					const title = canvasState.draws.find(d => d.name == 'fillText' && d.args[0] == label);
					assert.equal(side % 2 ? title.state.transform[4] : title.args[2], Math.round(pos * u.pxRatio), label);
				}
				canvasState.draws.length = 0;
				assert.ok(!events.some(event => event.i == 5), 'hidden axis has no callbacks');
				events.length = 0;
				if (pass == 0) {
					u.redraw(false, true);
					await Promise.resolve();
				}
			}
		}
		finally { u.destroy(); }
	});

	it('keeps callback axes participating and plot height fixed regardless of measured width', async () => {
		const pad = 17;
		for (const measured of [70, 0]) {
			const events = [];
			const { u } = plot({
				axes: [axis(events, 2, 0), axis(events, 3, () => measured)],
				padding: [null, null, null, null],
			});
			try {
				await Promise.resolve();
				assert.deepEqual(u._padding, [pad, 0, pad, 12], 'axis size callbacks participate even when their measured width is zero');
				assert.equal(u.axes[0]._size, 0, 'numeric size: 0 reserves no height');
				assert.ok(u.axes[0]._splits.length > 0, 'numeric size: 0 still selects ticks');
				assert.equal(u.axes[1]._size, measured);
				assert.deepEqual(cssBox(u), { left: 12 + measured, top: pad, width: 600 - 12 - measured, height: 400 - 2 * pad });
				const vertical = events.filter(event => event.i == 1 && ['space', 'splits', 'values', 'measure'].includes(event.type));
				assert.deepEqual(vertical.map(event => event.type), ['space', 'splits', 'values', 'measure']);
				assert.ok(vertical.every(event => event.bbox.height == 400 - 2 * pad),
					'height is published before vertical callbacks and cannot change after measurement');
				assert.ok(vertical.every(event => event.bbox.width == 0), 'vertical callbacks see the initial completed width, not a reservation guess');
				assert.equal(vertical[0].dim, 400 - 2 * pad);
			}
			finally { u.destroy(); }
		}
	});

	it('derives side participation from configured size and labels, not callback results', async () => {
		const cases = [
			{ name: 'numeric zero', extra: { size: 0 }, participates: false },
			{ name: 'positive numeric', extra: { size: 12 }, participates: true },
			{ name: 'callback returning zero', extra: {}, participates: true },
			{ name: 'label with numeric zero', extra: { size: 0, label: 'axis', labelSize: 12 }, participates: true },
			{ name: 'zero-size label', extra: { size: 0, label: 'axis', labelSize: 0 }, participates: false },
			{ name: 'labelSize without label', extra: { size: 0, labelSize: 12 }, participates: false },
			{ name: 'hidden positive numeric with label', extra: { size: 12, show: false, label: 'axis', labelSize: 12 }, participates: false },
			{ name: 'hidden callback with label', extra: { show: false, label: 'axis', labelSize: 12 }, participates: false },
			{ name: 'inactive callback with label', extra: { scale: 'inactive', label: 'axis', labelSize: 12 }, participates: false },
		];
		const occupiedPadding = [[0, 25, 0, 25], [17, 12, 17, 0], [0, 25, 0, 25], [17, 0, 17, 12]];
		for (const [side, padding] of occupiedPadding.entries()) {
			for (const { name, extra, participates } of cases) {
				const events = [];
				const { u } = plot({
					scales: { x: { time: false, range: () => [0, 100] }, y: { range: () => [0, 100] }, inactive: {} },
					axes: [axis(events, side, () => 0, extra), { show: false }],
					padding: [null, null, null, null],
				});
				try {
					await Promise.resolve();
					for (let pass = 0; pass < 2; pass++) {
						const expected = participates ? padding : [0, 0, 0, 0];
						assert.deepEqual(u._padding, expected, `${name}, side ${side}, pass ${pass}`);
						if (extra.show === false || extra.scale == 'inactive')
							assert.deepEqual(events, [], 'hidden/inactive axes have no callbacks');
						else if (extra.size == null) {
							assert.equal(u.axes[0]._size, 0);
							assert.equal(events.filter(event => event.type == 'measure').length, 1);
						}
						if (pass == 0) {
							events.length = 0;
							u.redraw(false, true);
							await Promise.resolve();
						}
					}
				}
				finally { u.destroy(); }
			}
		}
	});

	it('reuses static tick selection across fixed bounds and pans, but not zoom, resize or forced layout', async t => {
		const { u } = plot({ axes: [{ space: 50, incrs: [10, 20] }, { size: 100 }] });
		t.after(() => u.destroy());
		await Promise.resolve();
		const [x, y] = u.axes;
		const initialX = x._found, initialY = y._found;
		assert.deepEqual(initialX, [10, 50]);
		u.batch(() => u.setData([[15, 65, 115], data[1]]));
		assert.equal(x._found, initialX);
		assert.equal(y._found, initialY);
		assert.deepEqual(x._splits, [20, 30, 40, 50, 60, 70, 80, 90, 100, 110]);
		u.batch(() => u.setRange('x', 0, 50));
		assert.deepEqual(x._found, [10, 100]);
		u.batch(() => u.setSize({ width: 300, height: 400 }));
		assert.deepEqual(x._found, [20, 80]);
		u.batch(() => u.setSize({ width: 200, height: 400 }));
		assert.deepEqual(x._found, [0, 0]);
		u.batch(() => u.setSize({ width: 300, height: 400 }));
		assert.deepEqual(x._found, [20, 80]);
		assert.equal(y._found, initialY);
		u.batch(() => u.redraw(false, true));
		assert.notEqual(y._found, initialY);
	});

	it('reuses numeric splits until either edge crosses a tick, the increment changes or layout is forced', async t => {
		const { u } = plot({ axes: [{ space: 50, incrs: [10, 20] }, { show: false }] });
		t.after(() => u.destroy());
		await Promise.resolve();
		const x = u.axes[0];
		const pan = lo => {
			u.batch(() => u.setRange('x', lo, lo + 50));
			return x._splits;
		};
		const ticks = pan(1);
		assert.deepEqual(ticks, [10, 20, 30, 40, 50]);
		assert.equal(pan(9), ticks);
		assert.equal(pan(2), ticks);
		assert.deepEqual(pan(10), [...ticks, 60]);
		assert.deepEqual(pan(11), [20, 30, 40, 50, 60]);
		const current = pan(12);
		u.batch(() => u.redraw(false, true));
		assert.notEqual(x._splits, current);
		assert.deepEqual(x._splits, current);
		u.batch(() => u.setSize({ width: 150, height: 400 }));
		assert.deepEqual(x._splits, [20, 40, 60], 'same endpoints, new increment');
	});

	it('uses the rounded numeric grid at both pan boundaries without sharing public split results', async t => {
		const { u } = plot({ axes: [{ incrs: [.1] }, { show: false }] });
		t.after(() => u.destroy());
		await Promise.resolve();
		const pan = (lo, hi) => {
			u.batch(() => u.setRange('x', lo, hi));
			const ticks = u.axes[0]._splits;
			const fresh = uPlot.numSplits(u, 0, lo, hi, ...u.axes[0]._found, false);
			assert.notEqual(ticks, fresh);
			assert.deepEqual(ticks, fresh);
			return ticks;
		};
		const ticks = pan(.01, .29);
		assert.deepEqual(ticks, [.1, .2]);
		assert.equal(pan(.015, .295), ticks);
		assert.deepEqual(pan(.02, .3), [.1, .2, .3]);
		assert.deepEqual(pan(.1, .29999999999999993), ticks);
		assert.deepEqual(pan(.10000000000000002, .29), [.2]);
		assert.deepEqual(pan(0, .28), [0, .1, .2]);
		const negative = pan(-.19, .09);
		assert.deepEqual(negative, [-.1, 0]);
		assert.equal(pan(-.18, .08), negative);
		const empty = pan(.01, .08);
		assert.deepEqual(empty, []);
		assert.equal(pan(.02, .09), empty);
		assert.deepEqual(pan(.03, .1), [.1]);
	});

	it('reevaluates dynamic space and incrs independently at unchanged bounds and dimensions', async t => {
		let space = 50, incr = 10;
		const { u } = plot({ axes: [
			{ space: () => space, incrs: [10, 20] },
			{ size: 100, incrs: () => [incr] },
		] });
		t.after(() => u.destroy());
		await Promise.resolve();
		assert.deepEqual(u.axes.map(a => a._found[0]), [10, 10]);
		space = 60;
		incr = 25;
		u.batch(() => u.setPxRatio(2));
		assert.deepEqual(u.axes.map(a => a._found[0]), [20, 25]);
	});

	it('reuses custom splits until spacing, data or the scale changes', async t => {
		let minSpace = 40, calls = 0, formats = 0;
		const { u } = plot({
			axes: [{
				incrs: [50], space: () => minSpace,
				splits(self) { calls++; return self.data[0].slice(); },
				values(self, splits) { formats++; return splits.map(String); },
			}, { size: 50 }],
		});
		t.after(() => u.destroy());
		await Promise.resolve();
		assert.deepEqual([calls, formats], [1, 1]);
		u.batch(() => u.setRange('y', 1, 101));
		u.batch(() => u.setPxRatio(2));
		assert.deepEqual([calls, formats], [1, 1]);
		minSpace = 45;
		u.batch(() => u.setRange('y', 2, 102));
		assert.deepEqual([calls, formats], [2, 1]);
		u.batch(() => u.setSize({ width: 610, height: 400 }));
		assert.deepEqual([calls, formats], [3, 1]);
		u.batch(() => {
			u.setData([[0, 25, 100], data[1]], false);
			u.setRange('y', 3, 103);
		});
		assert.deepEqual([calls, formats], [4, 2]);
		assert.deepEqual(u.axes[0]._values, ['0', '25', '100']);
		u.batch(() => u.setRange('x', -1, 99));
		assert.deepEqual([calls, formats], [5, 2]);
		u.batch(() => u.redraw(false, true));
		assert.deepEqual([calls, formats], [6, 3]);
	});

	it('resolves tuple padding from current horizontal labels, freezes ticks, and draws at final positions', async () => {
		const events = [];
		const { u } = plot({
			axes: [axis(events, 2, 30), axis(events, 3, () => 60), axis(events, 0, 20)],
			padding: [5, [10, Infinity], 5, [10, Infinity]],
		});
		try {
			await Promise.resolve();
			for (const max of [100, 50]) {
				if (max != 100) {
					events.length = 0;
					u.ctx.log.length = 0;
					u.setScale('x', { min: 0, max });
					await Promise.resolve();
				}
				const reused = max == 100 ? [] : [1];
				layoutCheck(u, events, reused, reused);
				for (const event of events.filter(event => event.type == 'space' && u.axes[event.i].side % 2 == 0))
					assert.equal(event.dim, 520, 'horizontal selection uses baseline padding');
				for (const event of events.filter(event => event.type == 'values' && u.axes[event.i].side % 2 == 0)) {
					assert.deepEqual(event.bbox, { left: 70, top: 25, width: 520, height: 340 }, 'formatting uses reserved tuple minima');
					assert.deepEqual(event.values, u.axes[event.i]._values, 'overflow retains the selected labels');
				}
				const labelWidth = Math.max(...u.axes[0]._values.map(label => label.length * 8));
				assert.deepEqual(u._padding, [5, 10 + labelWidth / 2, 5, 10], 'final vertical width absorbs left label overflow');
				assert.deepEqual(cssBox(u), { left: 70, top: 25, width: 520 - labelWidth / 2, height: 340 });
				assert.equal(u.axes[0]._found[0], max == 100 ? 10 : 5, 'baseline-width increment stays frozen');
				const drawn = u.ctx.log.filter(entry => entry[0] == 'fillText').flatMap(entry => entry.slice(1));
				for (const i of [0, 2]) {
					const axis = u.axes[i];
					for (let j = 0; j < axis._splits.length; j++) {
						const text = drawn.find(args => args[0] == axis._values[j]);
						assert.ok(text, `drawn label ${axis._values[j]}`);
						const expected = Math.round(u.bbox.left + axis._splits[j] / max * u.bbox.width);
						assert.equal(text[1], expected, 'tick position uses final bbox, not selection width');
						assert.equal(u.valToPos(axis._splits[j], 'x', true), u.bbox.left + axis._splits[j] / max * u.bbox.width);
					}
				}
			}
		}
		finally { u.destroy(); }
	});

	it('publishes height before vertical callbacks, baseline width before horizontal callbacks, and final width after overflow', async () => {
		for (const pxRatio of [1, 2]) {
			const events = [];
			let measured = 60;
			const { u } = plot({
				pxRatio,
				axes: [axis(events, 2, 30), axis(events, 3, () => measured), axis(events, 1, () => 20)],
				padding: [5, [7, Infinity], 11, [13, Infinity]],
			});
			try {
				let lastWidth = 0;
				for (const [width, height, nextMeasured] of [[600, 400, 60], [700, 450, 90], [620, 410, 0]]) {
					if (u.status == 1) {
						events.length = 0;
						measured = nextMeasured;
						u.setSize({ width, height });
						assert.equal(cssBox(u).width, lastWidth, 'setSize leaves completed geometry visible');
					}
					await Promise.resolve();
					layoutCheck(u, events, lastWidth ? [0, 1, 2] : []);
					const plotHeight = height - 30 - 5 - 11;
					const baselineWidth = width - measured - 20 - 7 - 13;
					for (const event of events.filter(event => ['space', 'splits', 'values', 'measure'].includes(event.type))) {
						assert.equal(event.bbox.height, plotHeight, 'published height is final throughout tick selection');
						assert.equal(event.bbox.width, event.i == 0 ? baselineWidth : lastWidth,
							`axis ${event.i} ${event.type} observes its directional stage, not a provisional vertical width`);
					}
					const leftOverflow = Math.max(0, 'a0:0'.length * 4 - measured);
					const rightOverflow = Math.max(0, 'a0:100'.length * 4 - 20);
					assert.deepEqual(u._padding, [5, 7 + rightOverflow, 11, 13 + leftOverflow]);
					assert.equal(cssBox(u).width, baselineWidth - leftOverflow - rightOverflow, 'overflow publishes final width without selecting ticks again');
					assert.equal(cssBox(u).height, plotHeight);
					lastWidth = cssBox(u).width;
				}
			}
			finally { u.destroy(); }
		}
	});

	it('measures formatted vertical labels including null entries, and measures [] when no ticks are selected', async () => {
		const events = [];
		let noTicks = false;
		const vertical = axis(events, 3, () => 40, {
			filter: (self, splits) => splits.map((value, i) => i % 2 ? null : value),
		});
		const select = vertical.splits;
		vertical.splits = function(...args) {
			if (!noTicks)
				return select(...args);
			events.push({ type: 'splits', i: args[1], splits: [], bbox: cssBox(args[0]) });
			return [];
		};
		const { u } = plot({ axes: [axis(events, 2, 30), vertical], padding: [0, 0, 0, 0] });
		try {
			await Promise.resolve();
			for (const empty of [false, true, false]) {
				if (empty || noTicks) {
					events.length = 0;
					noTicks = empty;
					u.redraw(false, true);
					await Promise.resolve();
				}
				layoutCheck(u, events);
				const measurement = events.find(event => event.type == 'measure');
				if (empty)
					assert.deepEqual(measurement.values, []);
				else {
					assert.ok(measurement.values.includes(null));
					assert.ok(measurement.values.some(value => typeof value == 'string' && value.startsWith('a1:')));
				}
			}
		}
		finally { u.destroy(); }
	});

	it('defers geometry, transforms, DOM, canvas, and paths until a single final resize commit, including synchronous batch', async () => {
		for (const mode of ['queued', 'batch']) {
			for (const pxRatio of [1, 1.25, 2]) {
				for (const [width, height] of [[640, 420], [600, 400], [600.1, 400.1]]) {
					const events = [];
					const { u, bitmap, sizes, canvasState } = plot({
						pxRatio,
						axes: [axis(events, 2, 30), axis(events, 3, () => 40)],
						padding: [0, 0, 0, 0],
						hooks: { draw: [() => events.push({ type: 'draw' })] },
					}, data, true);
					try {
						await Promise.resolve();
						const before = committedState(u);
						const paths = u.series[1]._paths;
						assert.ok(paths);
						const counts = { ...canvasState.counts };
						events.length = sizes.length = bitmap.width.length = bitmap.height.length = 0;
						const resize = () => {
							for (const [nextWidth, nextHeight] of [[620, 410], [680, 460], [width, height], [width, height]]) {
								u.setSize({ width: nextWidth, height: nextHeight });
								assert.deepEqual([u.width, u.height], [nextWidth, nextHeight], 'outer CSS dimensions update immediately');
								assert.deepEqual(committedState(u), before, `${mode}: no intermediate layout or DOM publication`);
								assert.equal(u.series[1]._paths, paths, 'pending resize retains completed paths');
								assert.deepEqual(canvasState.counts, counts, 'pending resize performs no canvas operations');
								assert.deepEqual(events, []);
								assert.deepEqual(sizes, []);
								assertBitmap(bitmap, [], []);
							}
						};
						if (mode == 'batch')
							u.batch(resize);
						else {
							resize();
							await Promise.resolve();
						}
						// In batch mode every assertion here runs before yielding to a microtask.
						layoutCheck(u, events.filter(event => event.type != 'draw'), [0, 1], width == 600 ? [0, 1] : []);
						assert.equal(events.filter(event => event.type == 'draw').length, 1, 'only the final requested geometry is drawn');
						assert.deepEqual(sizes, [u.bbox], 'outer dirty state fires one hook even when resizing back to the completed size');
						const roundHalf = value => Math.round(value * pxRatio * 2) / 2;
						assert.deepEqual(u.bbox, { left: roundHalf(40), top: 0, width: roundHalf(width - 40), height: roundHalf(height - 30) });
						assert.equal(u.valToPos(100, 'x'), width - 40, 'CSS transform uses the final unrounded width');
						assert.equal(u.valToPos(0, 'y'), height - 30, 'CSS transform uses the final unrounded height');
						assert.equal(u.posToVal(width - 40, 'x'), 100);
						assert.equal(u.posToVal(height - 30, 'y'), 0);
						assert.equal(parseFloat(u.over.style.width), width - 40, 'DOM retains fractional CSS width');
						assert.equal(parseFloat(u.over.style.height), height - 30, 'DOM retains fractional CSS height');
						assert.equal(parseFloat(u.over.parentElement.style.width), width);
						assert.equal(parseFloat(u.over.parentElement.style.height), height);
						assertBitmap(bitmap,
							Math.round(width * pxRatio) == 600 * pxRatio ? [] : [Math.round(width * pxRatio)],
							Math.round(height * pxRatio) == 400 * pxRatio ? [] : [Math.round(height * pxRatio)]);
						assert.equal(canvasState.counts.font - counts.font, Number(bitmap.width.length + bitmap.height.length > 0),
							'the shared axis font stays cached unless the final backing dimensions actually reset');
						if (width == 600 && height == 400) {
							assert.deepEqual(committedState(u), before, 'resize-back preserves final geometry, DOM, and transforms');
							assert.equal(u.series[1]._paths, paths, 'resize-back never invalidates paths for intermediate geometry');
						}
						else
							assert.notEqual(u.series[1]._paths, paths, 'changed CSS geometry invalidates paths even when rounded bbox/backing dimensions are unchanged');
						const completed = committedState(u);
						const completedCounts = { ...canvasState.counts };
						const completedEvents = events.slice();
						await Promise.resolve();
						assert.deepEqual(committedState(u), completed);
						assert.deepEqual(canvasState.counts, completedCounts, 'batch leaves no second draw queued');
						assert.deepEqual(events, completedEvents, 'no second layout after commit');
					}
					finally { u.destroy(); }
				}
			}
		}
	});

	it('coalesces fractional CSS resizes and pixel-ratio changes into one final backing resize', async () => {
		for (const mode of ['queued', 'batch']) {
			const events = [];
			const { u, bitmap, sizes, canvasState } = plot({
				width: 600.1, height: 400.1, pxRatio: 1.25,
				axes: [axis(events, 2, 30), axis(events, 3, () => 40)],
				padding: [0, 0, 0, 0],
				hooks: { draw: [() => events.push({ type: 'draw' })] },
			}, data, true);
			try {
				await Promise.resolve();
				const bbox = { ...u.bbox };
				const dom = u.root.outerHTML;
				const paths = u.series[1]._paths;
				const counts = { ...canvasState.counts };
				events.length = sizes.length = bitmap.width.length = bitmap.height.length = 0;
				const resize = () => {
					for (const [width, height, ratio] of [[680.1, 440.1, 3], [620.1, 410.1, 1.25], [640.1, 420.1, 2]]) {
						u.setSize({ width, height });
						u.setPxRatio(ratio);
						assert.deepEqual([u.width, u.height, u.pxRatio], [width, height, ratio]);
						assert.deepEqual(u.bbox, bbox, 'pending DPR changes do not publish intermediate geometry');
						assert.equal(u.root.outerHTML, dom);
						assert.deepEqual(events, []);
						assert.deepEqual(sizes, []);
						assert.deepEqual(canvasState.counts, counts);
						assertBitmap(bitmap, [], []);
					}
				};
				if (mode == 'batch')
					u.batch(resize);
				else {
					resize();
					await Promise.resolve();
				}
				layoutCheck(u, events.filter(event => event.type != 'draw'), [0, 1]);
				assert.deepEqual(u.bbox, { left: 80, top: 0, width: 1200, height: 780 });
				assertBitmap(bitmap, [1280], [840]);
				assert.equal(u.axes[0].font[1], 32, 'font uses only the final DPR');
				assert.equal(parseFloat(u.over.parentElement.style.width), 640.1);
				assert.equal(parseFloat(u.over.parentElement.style.height), 420.1);
				assert.notEqual(u.series[1]._paths, paths);
				assert.deepEqual(sizes, [u.bbox]);
				assert.equal(events.filter(event => event.type == 'draw').length, 1);
				const completedCounts = { ...canvasState.counts };
				await Promise.resolve();
				assert.deepEqual(canvasState.counts, completedCounts, 'synchronous batch does not leave a second frame queued');
			}
			finally { u.destroy(); }
		}
	});

	it('runs setData inside the batch and draws with the new layout before data disposal', async () => {
		const { u } = plot({ axes: [{ show: false }, { show: false }], cache: { data: false } });
		try {
			await Promise.resolve();
			const events = [];
			u.hooks.setData = [() => events.push('data')];
			u.hooks.draw = [self => events.push(['draw', self.bbox.width, self.scales.x.max, self.data[1].length])];
			u.batch(self => {
				assert.equal(self, u);
				self.setSize({ width: 640, height: 420 });
				self.setData([[0, 200], [10, 20]]);
				assert.deepEqual(events, ['data']);
			});
			assert.deepEqual(events, ['data', ['draw', 640, 200, 2]]);
			assert.equal(u.data[1].length, 0);
		}
		finally { u.destroy(); }
	});

	it('flushes a queued resize and a batched resize-back once, with synchronous hooks', async () => {
		const hooks = [];
		const { u, sizes, bitmap, canvasState } = plot({
			hooks: { setSize: [() => hooks.push('size')], draw: [() => hooks.push('draw')] },
		}, data, true);
		try {
			await Promise.resolve();
			const bbox = { ...u.bbox };
			const clears = canvasState.counts.clearRect;
			hooks.length = sizes.length = bitmap.width.length = bitmap.height.length = 0;
			u.setSize({ width: 640, height: 420 });
			u.batch(() => u.setSize({ width: 600, height: 400 }));
			assert.deepEqual(u.bbox, bbox);
			assert.equal(canvasState.counts.clearRect, clears + 1, 'batch draws synchronously');
			assert.deepEqual(hooks, ['size', 'draw']);
			await Promise.resolve();
			assert.equal(canvasState.counts.clearRect, clears + 1, 'the obsolete callback must not draw again');
			assert.deepEqual(hooks, ['size', 'draw']);
			assert.deepEqual(sizes, [bbox], 'coalesced resize-back emits one size notification');
			assertBitmap(bitmap, [], []);
			u.redraw(false);
			await Promise.resolve();
			assert.equal(canvasState.counts.clearRect, clears + 2, 'subsequent queued work still runs');
			assert.deepEqual(hooks, ['size', 'draw', 'draw']);
		}
		finally { u.destroy(); }
	});

	it('grows and shrinks deterministically, invalidates paths only when needed, and never resizes the bitmap internally', async () => {
		const events = [];
		let width = 40;
		const { u, bitmap, sizes } = plot({ axes: [axis(events, 2, 30), axis(events, 3, () => width)] });
		try {
			await Promise.resolve();
			assertBitmap(bitmap, [600], [400]);
			bitmap.width.length = bitmap.height.length = sizes.length = 0;
			const states = new Map();
			let previous = width;
			let hookCount = 0;
			for (const next of [40, 90, 90, 20, 90, 40, 20, 20]) {
				const paths = u.series[1]._paths;
				assert.ok(paths, 'a drawable series has cached paths');
				width = next;
				u.redraw(false, true);
				await Promise.resolve();
				assert.deepEqual(cssBox(u), { left: width, top: 0, width: 600 - width, height: 370 });
				if (next == previous)
					assert.equal(u.series[1]._paths, paths, 'unchanged geometry retains paths');
				else {
					assert.notEqual(u.series[1]._paths, paths, 'changed geometry rebuilds paths even with redraw(false)');
					hookCount++;
				}
				assert.equal(sizes.length, hookCount, 'setSize hook fires only on geometry changes');
				assertBitmap(bitmap, [], []);
				if (states.has(next))
					assert.deepEqual(geometry(u), states.get(next), 'layout does not depend on previous widths');
				else
					states.set(next, geometry(u));
				previous = next;
			}
			const paths = u.series[1]._paths;
			const caches = u.axes.map(axis => [axis._splits, axis._values, axis._found]);
			events.length = 0;
			u.redraw(false, false);
			await Promise.resolve();
			assert.deepEqual(events, [], 'paint-only redraw keeps axis caches');
			u.axes.forEach((axis, i) => {
				assert.equal(axis._splits, caches[i][0]);
				assert.equal(axis._values, caches[i][1]);
				assert.equal(axis._found, caches[i][2]);
			});
			assert.equal(u.series[1]._paths, paths);
			assert.equal(sizes.length, hookCount);
			assertBitmap(bitmap, [], []);
		}
		finally { u.destroy(); }
	});

	it('updates only changed plot or axis DOM geometry', async () => {
		const events = [];
		let inner = 30;
		const { u, sizes } = plot({
			axes: [axis(events, 2, 30), axis(events, 3, () => inner), axis(events, 3, () => 50 - inner)],
		});
		const writes = [];
		try {
			await Promise.resolve();
			for (const [group, elements] of [['plot', [u.over, u.under]], ['axis', u.axes.map(axis => axis._el)]]) {
				for (const el of elements) {
					Object.defineProperty(el, 'style', { value: new Proxy(el.style, {
						set(target, key, value) {
							writes.push(group);
							return Reflect.set(target, key, value);
						},
					}) });
				}
			}
			sizes.length = 0;
			inner = 40;
			u.redraw(false, true);
			await Promise.resolve();
			assert.ok(writes.includes('axis'));
			assert.ok(!writes.includes('plot'), 'axis redistribution does not rewrite the unchanged plot rectangle');
			assert.equal(sizes.length, 1);
			writes.length = 0;
			u.setSize({ width: 640, height: 420 });
			u.setSize({ width: 600, height: 400 });
			await Promise.resolve();
			assert.deepEqual(writes, [], 'resize-back does not rewrite unchanged plot or axis geometry');
			assert.equal(sizes.length, 2, 'resize-back still notifies once');
			u.setPxRatio(2);
			await Promise.resolve();
			assert.deepEqual(writes, [], 'a pixel-ratio change alone does not rewrite CSS geometry');
			assert.equal(sizes.length, 3);
			u.setSize({ width: 640, height: 420 });
			await Promise.resolve();
			assert.ok(writes.includes('plot') && writes.includes('axis'), 'a changed plot rectangle updates both');
			assert.equal(u.over.style.width, '590px');
			assert.equal(sizes.length, 4);
		}
		finally { u.destroy(); }
	});

	it('retains the setSize hook for axis changes even when plot geometry is unchanged', async () => {
		const events = [];
		let inner = 30;
		const { u, sizes, bitmap } = plot({
			axes: [axis(events, 2, 30), axis(events, 3, () => inner), axis(events, 3, () => 50 - inner)],
			padding: [0, 0, 0, 0],
		});
		try {
			await Promise.resolve();
			const bbox = { ...u.bbox };
			for (const width of [40, 10, 30]) {
				const paths = u.series[1]._paths;
				events.length = sizes.length = bitmap.width.length = bitmap.height.length = 0;
				inner = width;
				u.redraw(false, true);
				await Promise.resolve();
				layoutCheck(u, events);
				assert.deepEqual(u.bbox, bbox);
				assert.deepEqual(u.axes.map(axis => axis._size), [30, width, 50 - width]);
				assert.deepEqual(u.axes.map(axis => axis._pos), [370, 50, 50 - width]);
				assert.deepEqual(sizes, [bbox], 'axis size changes retain the existing hook even with identical bbox');
				assert.equal(u.series[1]._paths, paths, 'axis-only changes preserve series paths');
				assertBitmap(bitmap, [], []);
			}
		}
		finally { u.destroy(); }
	});

	it('rebuilds invalidated paths with unchanged geometry without inventing a resize or bitmap reset', async () => {
		const events = [];
		const { u, sizes, bitmap } = plot({
			axes: [axis(events, 2, 30), axis(events, 3, () => 40)],
			padding: [0, 0, 0, 0],
		});
		try {
			await Promise.resolve();
			const initial = geometry(u);
			for (const change of ['data', 'explicit rebuild', 'clearCache']) {
				const paths = u.series[1]._paths;
				assert.ok(paths);
				events.length = sizes.length = bitmap.width.length = bitmap.height.length = 0;
				if (change == 'data') {
					u.setData([[0, 50, 100], [100, 0, 50]], false);
					u.redraw();
				}
				else if (change == 'explicit rebuild')
					u.redraw(true, true);
				else {
					u.clearCache({ paths: true });
					assert.equal(u.series[1]._paths, null);
					u.redraw(false, true);
				}
				await Promise.resolve();
				assert.deepEqual(geometry(u), initial, `${change}: layout is unchanged`);
				assert.ok(u.series[1]._paths);
				assert.notEqual(u.series[1]._paths, paths, `${change}: rebuild does not depend on geometry changing`);
				assert.deepEqual(sizes, []);
				assertBitmap(bitmap, [], []);
			}
		}
		finally { u.destroy(); }
	});

	it('assigns only changed bitmap dimensions and fires setSize only for changed outer dimensions', async () => {
		const { u, bitmap, sizes } = plot();
		try {
			await Promise.resolve();
			bitmap.width.length = bitmap.height.length = sizes.length = 0;
			for (const [width, height] of [[600, 400], [640, 400], [640, 420], [640, 420], [640.1, 420.1]]) {
				u.setSize({ width, height });
				await Promise.resolve();
			}
			assertBitmap(bitmap, [640], [420]);
			assert.equal(sizes.length, 3, 'changed fractional CSS dimensions still fire setSize, but identical requests do not');
			assert.equal(u.root.querySelector('canvas').width, 640);
			assert.equal(u.root.querySelector('canvas').height, 420);
		}
		finally { u.destroy(); }
	});

	it('passes original ordinal values and spacing to line filters even when labels are hidden', async () => {
		const calls = [];
		function lineFilter(u, splits, i, space, incr) {
			calls.push([splits.slice(), incr]);
			return splits;
		}
		const { u } = plot({
			scales: { x: { time: false, distr: 2 } },
			axes: [axis([], 2, 30, {
				filter: (u, splits) => splits.map(() => null),
				ticks: { filter: lineFilter }, grid: { filter: lineFilter },
			})],
		}, [[10, 30, 40], [1, 2, 3]]);
		try {
			await Promise.resolve();
			assert.deepEqual(calls, [[[10, 30, 40], 20], [[10, 30, 40], 20]]);
		}
		finally { u.destroy(); }
	});

	it('refreshes ordinal labels and overflow when equal-length data leaves index bounds unchanged', async () => {
		const events = [];
		const { u, bitmap } = plot({
			scales: { x: { time: false, distr: 2 }, y: { range: () => [0, 100] } },
			axes: [axis(events, 2, 30), axis(events, 3, () => 40)],
			padding: [0, [0, Infinity], 0, [0, Infinity]],
		}, [[10, 20, 30], [0, 50, 100]]);
		try {
			await Promise.resolve();
			const initial = geometry(u);
			for (const resetScales of [true, false]) {
				for (const x of [[1000, 2000, 3000], [10, 20, 30]]) {
					const paths = u.series[1]._paths;
					events.length = 0;
					bitmap.width.length = bitmap.height.length = 0;
					u.setData([x, [0, 50, 100]], resetScales);
					if (!resetScales)
						u.redraw();
					await Promise.resolve();
					layoutCheck(u, events);
					assert.deepEqual([u.scales.x.min, u.scales.x.max], [0, 2]);
					assert.deepEqual(u.axes[0]._splits, [0, 1, 2]);
					assert.deepEqual(u.axes[0]._values, x.map(value => `a0:${value}`));
					const pad = `a0:${x[0]}`.length * 4;
					assert.deepEqual(u._padding, [0, pad, 0, 0], 'tuple padding measures the replacement ordinal labels');
					assert.deepEqual(cssBox(u), { left: 40, top: 0, width: 560 - pad, height: 370 });
					assert.notEqual(u.series[1]._paths, paths);
					assertBitmap(bitmap, [], []);
					if (x[0] == 10)
						assert.deepEqual(geometry(u), initial);
				}
			}
		}
		finally { u.destroy(); }
	});

	for (const fixedRange of [false, true]) {
		it(`${fixedRange ? 'retains fixed-range axes' : 'collapses auto-ranged axes'} when all series on their scale are toggled off`, async () => {
			const events = [];
			const { u, sizes, bitmap } = plot({
				padding: [null, null, null, null],
				scales: { x: { time: false }, y: fixedRange ? { range: [0, 100] } : {}, other: { range: [0, 100] } },
				series: [{}, { scale: 'y', stroke: 'red' }, { scale: 'y', stroke: 'blue' }, { scale: 'other', stroke: 'green' }],
				axes: [
					axis(events, 2, 30),
					axis(events, 3, () => 60, { label: 'left y', labelSize: 10 }),
					axis(events, 1, () => 40, { label: 'right y', labelSize: 8 }),
					axis(events, 1, () => 25, { scale: 'other', label: 'other', labelSize: 6 }),
				],
			}, [[0, 50, 100], [10, 30, 20], [10, 30, 20], [60, 80, 70]]);
			try {
				await Promise.resolve();
				const initial = geometry(u);
				assert.deepEqual(cssBox(u), { left: 82, top: 17, width: 427, height: 353 });
				assert.deepEqual(u._padding, [17, 12, 0, 12], 'the two right axes share one 12px allowance');
				assert.equal(events.find(event => event.i == 0 && event.type == 'space').dim, 427);
				const otherAxis = { size: u.axes[3]._size, pos: u.axes[3]._pos };
				const otherRange = [u.scales.other.min, u.scales.other.max];
				for (const firstRestored of [1, 2]) {
					for (const [index, show] of [[1, false], [2, false], [firstRestored, true], [3 - firstRestored, true]]) {
						const previousBox = { ...u.bbox };
						const otherPaths = u.series[3]._paths;
						events.length = sizes.length = bitmap.width.length = bitmap.height.length = u.ctx.log.length = 0;
						u.setSeries(index, { show });
						await Promise.resolve();
						const active = fixedRange || u.series[1].show || u.series[2].show;
						assert.equal(u.scales.y.min == null, !active, 'null range, not series visibility alone, disables axes');
						assert.equal(u.scales.y.max == null, !active);
						const drawn = u.ctx.log.filter(entry => entry[0] == 'fillText').flatMap(entry => entry.slice(1)).map(args => args[0]);
						for (const i of [1, 2]) {
							const axis = u.axes[i];
							assert.equal(axis.show, true, 'configured visibility stays enabled');
							assert.equal(axis._show, active);
							assert.equal(axis._el.classList.contains('u-off'), !active);
							assert.equal(drawn.includes(axis.label), active, 'disabled axis titles are not drawn');
							assert.equal(drawn.some(text => String(text).startsWith(`a${i}:`)), active, 'disabled tick labels are not drawn');
							if (!active)
								assert.ok(!events.some(event => event.i == i), 'disabled axes have no sizing or tick callbacks');
						}
						assert.deepEqual(u.bbox, active ? initial.bbox : { left: 25, top: 17, width: 532, height: 353 }, 'layout removes both axis widths and titles');
						assert.deepEqual(u._padding, active ? initial.padding : [17, 12, 0, 25], 'default padding reflects remaining active sides');
						assert.equal(u.axes[0]._show, true);
						assert.equal(u.axes[3]._show, true);
						assert.equal(u.axes[3]._el.classList.contains('u-off'), false);
						assert.deepEqual({ size: u.axes[3]._size, pos: u.axes[3]._pos }, otherAxis);
						assert.deepEqual([u.scales.other.min, u.scales.other.max], otherRange);
						assert.ok(drawn.includes('other'));
						const geometryChanged = previousBox.width != u.bbox.width;
						assert.equal(sizes.length, Number(geometryChanged));
						if (geometryChanged)
							assert.notEqual(u.series[3]._paths, otherPaths, 'plot resizing rebuilds paths on unaffected scales too');
						else
							assert.equal(u.series[3]._paths, otherPaths);
						assertBitmap(bitmap, [], []);
					}
					assert.deepEqual(geometry(u), initial, 'either series restores the original axes and geometry');
				}
			}
			finally { u.destroy(); }
		});
	}

	it('removes inactive reservations on empty data and restores the same layout on recovery', async () => {
		const events = [];
		const { u, bitmap } = plot({
			scales: { x: { time: false }, y: {} },
			axes: [axis(events, 2, 30), axis(events, 3, () => 60)],
			padding: [3, 5, 7, 11],
		});
		try {
			await Promise.resolve();
			const initial = geometry(u);
			bitmap.width.length = bitmap.height.length = 0;
			for (let pass = 0; pass < 2; pass++) {
				events.length = 0;
				u.setData([]);
				await Promise.resolve();
				// Empty aligned data deactivates both auto axes after range(null, null).
				assert.equal(u.axes[0]._show, false);
				assert.equal(u.axes[1]._show, false);
				assert.deepEqual(cssBox(u), { left: 11, top: 3, width: 584, height: 390 });
				assert.deepEqual(events, [], 'inactive axes have no callbacks');
				assert.equal(u.series[1]._paths, null);
				events.length = 0;
				u.setData(data);
				await Promise.resolve();
				layoutCheck(u, events);
				assert.deepEqual(geometry(u), initial);
				assert.ok(u.series[1]._paths);
				assertBitmap(bitmap, [], []);
			}
		}
		finally { u.destroy(); }
	});

	it('orders rotated scales by physical orientation rather than the x/y key or axis index', async () => {
		const events = [];
		const { u } = plot({
			scales: { x: { time: false, ori: 1, dir: -1, range: () => [0, 100] }, y: { ori: 0, range: () => [0, 100] } },
			axes: [axis(events, 2, 30, { scale: 'y' }), axis(events, 3, () => 80, { scale: 'x' })],
			padding: [5, 7, 11, 13],
		});
		try {
			await Promise.resolve();
			layoutCheck(u, events);
			assert.deepEqual(events.filter(event => event.type == 'space').map(({ i, dim }) => [i, dim]), [[1, 354], [0, 500]]);
			assert.deepEqual(cssBox(u), { left: 93, top: 5, width: 500, height: 354 });
			assert.equal(u.valToPos(0, 'x', true), 5);
			assert.equal(u.valToPos(100, 'x', true), 359);
			assert.equal(u.valToPos(0, 'y', true), 93);
			assert.equal(u.valToPos(100, 'y', true), 593);
		}
		finally { u.destroy(); }
	});


	it('preserves active cursor and selection positions across valid external and internal resizes', async () => {
		const events = [];
		let axisWidth = 40;
		const { u } = plot({ cursor: { show: true }, axes: [axis(events, 2, 30), axis(events, 3, () => axisWidth)] });
		try {
			await Promise.resolve();
			for (const [width, height, measured] of [[600, 300, 40], [500, 400, 40], [500, 300, 40], [600, 400, 80]]) {
				u.setCursor({ left: 100, top: 100 });
				u.setSelect({ left: 100, top: 100, width: 100, height: 100 });
				axisWidth = measured;
				if (width == u.width && height == u.height)
					u.redraw(false, true);
				else
					u.setSize({ width, height });
				await Promise.resolve();
				const x = 100 * (width - measured) / 560;
				const y = 100 * (height - 30) / 370;
				for (const [actual, expected] of [
					[u.cursor.left, x], [u.cursor.top, y], [u.select.left, x],
					[u.select.top, y], [u.select.width, x], [u.select.height, y],
				])
					assert.ok(Math.abs(actual - expected) < 1e-9, 'overlays retain their proportional positions');
				for (const el of u.over.querySelectorAll('div'))
					assert.doesNotMatch(el.style.cssText, /NaN|Infinity/);
				axisWidth = 40;
				if (width == 600 && height == 400)
					u.redraw(false, true);
				else
					u.setSize({ width: 600, height: 400 });
				await Promise.resolve();
				for (const value of [u.cursor.left, u.cursor.top, u.select.left, u.select.top, u.select.width, u.select.height])
					assert.ok(Math.abs(value - 100) < 1e-9, 'overlays recover their original positions');
			}
		}
		finally { u.destroy(); }
	});

	it('keeps pixel conversions inverse across pending pixel-ratio updates and rounded geometry', async () => {
		for (const ori of [0, 1]) {
			for (const dir of [-1, 1]) {
				const { u } = plot({
					width: 600.3, height: 400.7, pxRatio: 1.25,
					padding: [0.1, 0.2, 0.3, 0.4],
					scales: {
						x: { time: false, ori, dir, distr: 3, range: [1, 100] },
						y: { ori: 1 - ori, dir: -dir, range: [1, 100] },
					},
					axes: [{ scale: 'x', side: ori == 0 ? 2 : 3 }, { scale: 'y', side: ori == 0 ? 3 : 2 }],
				}, [[1, 10, 100], [1, 10, 100]]);
				function checkConversions() {
					for (const key of ['x', 'y']) {
						for (const can of [false, true]) {
							for (const value of [1, 10, 50, 100]) {
								const position = u.valToPos(value, key, can);
								assert.ok(Math.abs(u.posToVal(position, key, can) - value) < 1e-10,
									`round trip on ${key}, orientation ${ori}, direction ${dir}, canvas ${can}`);
							}
						}
					}
					assert.equal(u.posToIdx(u.valToPos(10, 'x', true), true), 1);
				}
				try {
					await Promise.resolve();
					checkConversions();
					for (const ratio of [2, 1.1]) {
						const bbox = { ...u.bbox };
						const position = u.valToPos(10, 'x', true);
						u.setPxRatio(ratio);
						u.setSize({ width: u.width + 0.2, height: u.height + 0.4 });
						assert.deepEqual(u.bbox, bbox, 'pending updates retain the completed pixel rectangle');
						assert.equal(u.valToPos(10, 'x', true), position);
						checkConversions();
						await Promise.resolve();
						checkConversions();
					}
				}
				finally { u.destroy(); }
			}
		}
	});

	it('applies only the final requested pixel ratio and preserves paths when requests cancel', async () => {
		for (const finalRatio of [1, 2]) {
			const { u, bitmap, sizes } = plot();
			try {
				await Promise.resolve();
				const paths = u.series[1]._paths;
				const fonts = u.axes.flatMap(axis => [axis.font, axis.labelFont]);
				const original = fonts.map(font => font.slice());
				let fontWrites = 0;
				for (const font of fonts) {
					let text = font[0];
					Object.defineProperty(font, 0, {
						get: () => text,
						set(value) { fontWrites++; text = value; },
					});
				}
				bitmap.width.length = bitmap.height.length = sizes.length = 0;
				for (const ratio of [2, 3, finalRatio]) {
					u.setPxRatio(ratio);
					assert.equal(u.pxRatio, ratio, 'requested ratio is public immediately');
					assert.equal(u.series[1]._paths, paths, 'pending requests do not invalidate paths');
					assert.equal(fontWrites, 0, 'pending requests do not rescale fonts');
					assert.deepEqual(fonts.map(font => font.slice()), original);
				}
				await Promise.resolve();
				assert.equal(fontWrites, finalRatio == 1 ? 0 : fonts.length, 'fonts rescale at most once');
				assertBitmap(bitmap, finalRatio == 1 ? [] : [1200], finalRatio == 1 ? [] : [800]);
				if (finalRatio == 1)
					assert.equal(u.series[1]._paths, paths, 'cancelled ratio changes retain paths');
				else
					assert.notEqual(u.series[1]._paths, paths, 'an applied ratio change rebuilds paths');
				assert.equal(sizes.length, 1, 'coalesced requests still notify once');
			}
			finally { u.destroy(); }
		}
	});

	it('keeps CSS layout and ticks stable across pixel-ratio changes and avoids redundant bitmap writes', async () => {
		const events = [];
		const { u, bitmap, sizes, canvasState } = plot({ axes: [axis(events, 2, 30), axis(events, 3, () => 40)] }, data, true);
		try {
			await Promise.resolve();
			const initial = cssBox(u);
			const splits = u.axes.map(axis => axis._splits.slice());
			const fontSize = u.axes[0].font[1];
			for (const ratio of [2, 2, 1]) {
				const oldRatio = u.pxRatio;
				const paths = u.series[1]._paths;
				const counts = { ...canvasState.counts };
				events.length = sizes.length = 0;
				bitmap.width.length = bitmap.height.length = 0;
				u.setPxRatio(ratio);
				await Promise.resolve();
				assert.equal(u.pxRatio, ratio);
				assert.deepEqual(cssBox(u), initial);
				assert.deepEqual(u.axes.map(axis => axis._splits), splits);
				assert.equal(u.axes[0].font[1], fontSize * ratio);
				assertBitmap(bitmap, ratio == oldRatio ? [] : [600 * ratio], ratio == oldRatio ? [] : [400 * ratio]);
				if (ratio != oldRatio)
					assert.notEqual(u.series[1]._paths, paths, 'pixel-ratio changes rebuild paths');
				else {
					assert.deepEqual(events, [], 'identical pixel ratio does not refresh layout callbacks');
					assert.deepEqual(sizes, [], 'identical pixel ratio does not fire setSize');
					assert.deepEqual(canvasState.counts, counts, 'identical pixel ratio performs no canvas operations');
					assert.equal(u.series[1]._paths, paths, 'identical pixel ratio retains paths');
				}
				assert.equal(u.valToPos(100, 'x', true), (initial.left + initial.width) * ratio);
			}
		}
		finally { u.destroy(); }
	});
});
