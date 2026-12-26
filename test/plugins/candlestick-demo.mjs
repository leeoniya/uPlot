import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import '../../scripts/instrument.mjs';
import uPlot from '../../src/uPlot.js';
import * as demo from '../../demos/candlestick.js';

const {createCharts, createDemo, createDemoSwitcher, dataUrl, initialRange, parseCsv} = demo;
const tradingModes = ['TradingView', 'MetaTrader'];

const start = Date.parse('2021-07-14T01:08:00Z') / 1e3;
const fields = {time: 0, open: 1, high: 2, low: 3, close: 4, volume: 5, sma: 6, bolup: 7, boldn: 8};
function fixture(factor = 1) {
	const data = [
		Array.from({length: 6}, (_, i) => start + i * 30),
		[10, 11, 12, 13, 14, 15], [12, 13, 14, 15, 16, 17], [9, 10, 11, 12, 13, 14], [11, 12, 13, 14, 15, 16],
		[1000, 2000, 1500, 3000, 2000, 1000], [10.5, 11.5, 12.5, 13.5, 14.5, 15.5], [13, 14, 15, 16, 17, 18], [8, 9, 10, 11, 12, 13],
	].map((values, si) => si === 0 || si === fields.volume ? values : values.map(value => value * factor));
	return {data, fields};
}

const texts = (root, selector) => [...root.querySelectorAll(selector)].map(el => el.textContent);
const range = (u, key) => [u.scales[key].min, u.scales[key].max];
const xRange = u => range(u, 'x');
const initialBounds = [start - 15, start + 1395];
const band = u => u.under.firstElementChild;
function assertBand(u, interval = 30) {
	const time = u.data[0][u.cursor.idx];
	assert.ok(Number.isFinite(time));
	const left = u.valToPos(time - interval / 2, 'x'), right = u.valToPos(time + interval / 2, 'x');
	assert.equal(band(u).style.display, '');
	assert.equal(band(u).style.transform, `translateX(${Math.round(left)}px)`);
	assert.equal(band(u).style.width, Math.max(1, Math.round(right - left)) + 'px');
}

function pointer(target, type, clientX, clientY, options) {
	const event = new window.PointerEvent(type, {
		bubbles: true, cancelable: true, pointerType: 'mouse', pointerId: 7, isPrimary: true,
		button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1, clientX, clientY, ...options,
	});
	target.dispatchEvent(event);
	return event;
}


const nextFrame = u => new Promise(resolve => u.over.ownerDocument.defaultView.requestAnimationFrame(resolve));

function primaryDrag(u, left, right) {
	for (const [phase, clientX] of [['down', left], ['move', right], ['up', right]]) {
		const pe = pointer(u.over, 'pointer' + phase, clientX, 80);
		if (phase === 'down') {
			assert.equal(pe.defaultPrevented, false, 'plain primary drag permits the native mousedown');
			assert.equal(u.over.hasPointerCapture(pe.pointerId), false);
		}
		// Happy DOM does not synthesize compatibility mouse events or their movement.
		const mouse = new MouseEvent('mouse' + phase, {
			bubbles: true, cancelable: true, buttons: phase === 'up' ? 0 : 1, clientX, clientY: 80,
		});
		Object.defineProperty(mouse, 'movementX', {value: phase === 'move' ? right - left : 0});
		(phase === 'up' ? document : u.over).dispatchEvent(mouse);
		if (phase === 'move') {
					assert.ok(u.select.width > 0, 'even a tiny within-column drag creates a selection');
					assert.equal(u.cursor.idx, u.posToIdx(right), 'native selection keeps hover at the pointer');
				}
	}
}

function doubleClick(u, el = u.over) {
	el.dispatchEvent(new MouseEvent('dblclick', {bubbles: true, cancelable: true, detail: 2, clientX: u.bbox.width / u.pxRatio / 2, clientY: 80}));
}

function mockRect(u, left = 0, top = 0) {
	u.over.getBoundingClientRect = () => new DOMRect(left, top, u.bbox.width / u.pxRatio, u.bbox.height / u.pxRatio);
	u.syncRect();
}

// dx and dy are fractions of the plot, independent of axis sizes and pixel ratio.
function drag(u, surface, dx, dy, button = 0) {
	const {width, height} = u.over.getBoundingClientRect();
	const axis = surface === 'plot' ? null : u.axes.find(a => a.show && a.scale === surface);
	const el = surface === 'plot' ? u.over : axis._el;
	const x = axis?.side === 3 ? -2 : axis?.side === 1 ? width + 2 : width / 2;
	const y = axis?.side === 2 ? height + 2 : height / 4;
	const buttons = button === 1 ? 4 : 1;
	const down = pointer(el, 'pointerdown', x, y, {button, buttons});
	pointer(el, 'pointermove', x + dx * width, y + dy * height, {buttons});
	pointer(el, 'pointerup', x + dx * width, y + dy * height, {button});
	return down.defaultPrevented;
}

function wheel(u, deltaX, deltaY, ctrlKey = false) {
	const {left, top, width, height} = u.over.getBoundingClientRect();
	const event = new window.WheelEvent('wheel', {bubbles: true, cancelable: true, deltaX, deltaY});
	// Happy DOM does not supply mouse coordinates or modifiers on WheelEvent.
	Object.assign(event, {clientX: left + width * .75, clientY: top + height / 2, ctrlKey});
	u.over.dispatchEvent(event);
	return event.defaultPrevented;
}

const span = ([min, max]) => max - min;
const at = ([min, max], fraction) => min + (max - min) * fraction;
const vertical = u => [range(u, 'y'), range(u, 'volume')];

describe('candlestick demo behavior', () => {
	let root, plots;
	beforeEach(() => {
		root = document.body.appendChild(document.createElement('div'));
		plots = [];
	});
	function destroyPlots() {
		for (const u of plots.splice(0)) u.destroy();
	}
	function assertSharedX(expected, charts = plots) {
		for (const peer of charts) assert.deepEqual(xRange(peer), expected);
	}
	async function setSharedX(min, max, charts = plots) {
		for (const u of charts) u.setRange('x', min, max);
		await Promise.resolve();
	}
	afterEach(() => {
		try { destroyPlots(); }
		finally { root.remove(); }
	});
	function mount(parsed = fixture(), mode) {
		const created = createCharts(parsed, root, mode);
		plots.push(...created);
		for (const u of created) mockRect(u);
		return created;
	}

	async function mountHover(t, mode) {
		// Put all four mock plot rectangles inside the viewport so native tooltips can show.
		t.mock.getter(document.documentElement, 'clientWidth', () => 1920);
		t.mock.getter(document.documentElement, 'clientHeight', () => 1080);
		const [, u] = mount(fixture(), mode);
		u.setPxRatio(2);
		await setSharedX(null, null);
		mockRect(u, 40, 60);
		const {left, top, width, height} = u.rect;
		const x = width / 4, y = height / 2; // Center of fixture candle 1.
		function hover(x, y, idx) {
			u.over.dispatchEvent(new MouseEvent('mousemove', {clientX: u.rect.left + x, clientY: u.rect.top + y}));
			assertHover(u, x, y, idx);
		}
		hover(x, y, 1);

		const pub = t.mock.method(uPlot.sync(u.cursor.sync.key), 'pub').mock;
		const hooks = plots.map(() => 0);
		plots.forEach((p, i) => p.hooks.setCursor.push(() => hooks[i]++));
		function assertClearedOnce() {
			const moves = pub.calls.map(c => c.arguments).filter(([type]) => type === 'mousemove');
			assert.deepEqual(moves.map(([, src, x, y, , , idx]) => [src === u, x, y, idx]), [[true, -10, -10, null]], 'one native clear from the source');
			assert.deepEqual(hooks, [1, 1, 1, 1], 'only the clear fires setCursor');
			assertHover(u, -10, -10, null);
		}
		const send = (type, x, y, options, el = u.over) => pointer(el, type, left + x, top + y, options);
		return {u, x, y, send, hover, assertClearedOnce};
	}

	function assertHover(source, x, y, idx) {
		assert.deepEqual([source.cursor.left, source.cursor.top], [x, y], 'source cursor in plot CSS pixels');
		for (const u of plots) {
			const tip = u.over.querySelector('.u-tooltip');
			assert.equal(u.cursor.idx, idx, u.root.querySelector('.u-title').textContent);
			assert.equal(tip.style.display, idx === null ? 'none' : '');
			if (idx === null) {
				assert.deepEqual([u.cursor.left, u.cursor.top], [-10, -10]);
				assert.equal(band(u).style.display, 'none');
			}
			else {
				assert.equal(tip.querySelector('thead').textContent, u.series[0].value(u, u.data[0][idx]));
				assertBand(u);
			}
		}
	}

	async function load(target = root) {
		const created = await createDemo(target);
		plots.push(...created);
		return created;
	}

	for (const [name, newline] of [['LF', '\n'], ['CRLF', '\r\n']]) {
		it(`parses ${name} CSV by semantic column order, with seconds and null blanks`, () => {
			const parsed = parseCsv([
				'time,volume,close,low,high,open,boldn,bolup,sma',
				'2021-07-14T01:08:00Z,100,11,9,12,10,8,13,10.5',
				'2021-07-14T01:08:30Z,,12,10,13,11,,,0',
				'',
			].join(newline));
			assert.deepEqual(parsed.fields, {time: 0, volume: 1, close: 2, low: 3, high: 4, open: 5, boldn: 6, bolup: 7, sma: 8});
			assert.deepEqual(parsed.data, [[start, start + 30], [100, null], [11, 12], [9, 10], [12, 13], [10, 11], [8, null], [13, null], [10.5, 0]]);
		});
	}

	it('loads the local CSV and applies the page range controls to the selected preset', async t => {
		const page = new URL('../../demos/candlestick.html', import.meta.url);
		const template = document.createElement('template');
		template.innerHTML = (await readFile(page, 'utf8')).match(/<body>([^]*?)<\/body>/)[1];
		const script = template.content.querySelector('script[type="module"]');
		const source = script.textContent.replace(/import\s+\{[^}]+\}\s+from\s+['"]\.\/candlestick\.js['"];?/, '');
		script.remove();
		root.appendChild(template.content);
		assert.equal(dataUrl, 'data/ohlc_dogecoin.csv');
		// Execute the real page body; the shared loader reads the local CSV under Node/Bun.
		const AsyncFunction = Object.getPrototypeOf(async function() {}).constructor;
		let switcher, setMode;
		await new AsyncFunction('initialRange', 'createDemoSwitcher', 'document', source)(initialRange, async target => {
			switcher = await createDemoSwitcher(target);
			t.after(() => switcher.destroy());
			setMode = t.mock.method(switcher, 'setMode');
			return switcher;
		}, root);
		assert.ok(switcher, 'the page initialized the switcher');
		assert.equal(switcher.charts.length, 4);
		const data = switcher.charts[0].data;
		assert.deepEqual(data.map(column => column.length), Array(9).fill(2101));
		assert.deepEqual(data.map(column => column[0]), [1626195600, .19986, .20009, .19983, .20004, 286630.4, .1999668, .2002845, .1996492]);
		assert.ok(data[0].slice(1).every((time, i) => time - data[0][i] === 30));
		assert.equal(root.querySelector('#status').textContent, `${(2101).toLocaleString()} samples, 30 seconds apart.`);
		assert.deepEqual(initialRange, [start - 1.58, start + 1394.094], 'exported timestamps stay unsnapped');
		assertSharedX(initialBounds, switcher.charts);
		const radios = [...root.querySelectorAll('input[type="radio"][name="navigation"]')];
		assert.deepEqual(radios.map(el => el.value).sort(), ['uPlot', ...tradingModes].sort());
		assert.deepEqual(radios.filter(el => el.checked).map(el => el.value), ['uPlot']);
		for (const mode of [...tradingModes, 'uPlot']) {
			const previous = switcher.charts[0];
			radios.find(el => el.value === mode).click();
			await Promise.resolve();
			assert.deepEqual(setMode.mock.calls.at(-1)?.arguments, [mode]);
			assert.ok(switcher.charts[0] !== previous);
			for (const [id, bounds] of [['all', [data[0][0] - 15, data[0].at(-1) + 15]], ['reset', initialBounds]]) {
				const button = root.querySelector('#' + id);
				assert.equal(button.disabled, false);
				button.click();
				await Promise.resolve();
				assertSharedX(bounds, switcher.charts);
			}
		}
	});

	it('snaps X callbacks outward without clamping, drifting or changing explicit ranges', async () => {
		mount();
		await Promise.resolve();
		for (const u of plots) {
			assert.deepEqual(xRange(u), initialBounds, 'the short fixture retains the broad initial range');
			for (const [request, expected] of [
				[[-5, 65], [-15, 75]], [[29, 31], [15, 45]], [[15, 75], [15, 75]],
				[[-46, 196], [-75, 225]], [[210, 240], [195, 255]], [[-90, -60], [-105, -45]],
				[[30, 30], [15, 45]], [[null, 60], [null, null]], [[0, null], [null, null]], [[null, null], [null, null]],
			]) {
				const bounds = request.map(value => value == null ? null : start + value);
				const snapped = expected.map(value => value == null ? null : start + value);
				assert.deepEqual(u.scales.x.range(u, ...bounds), snapped);
				assert.deepEqual(u.cursor.drag.setRange(u, 'x', ...bounds), snapped);
				assert.deepEqual(u.scales.x.range(u, ...snapped), snapped, 'snapping is idempotent');
			}
			for (const key of ['y', 'volume'])
				assert.deepEqual(u.cursor.drag.setRange(u, key, 10.125, 14.875), [10.125, 14.875]);

			u.setScale('x', {min: start - 4.25, max: start + 136.75});
			await Promise.resolve();
			assert.deepEqual(xRange(u), [start - 4.25, start + 136.75]);
			u.setRange('x', start + 7.25, start + 122.75);
			await Promise.resolve();
			assert.deepEqual(xRange(u), [start + 7.25, start + 122.75]);
			for (let i = 0; i < 2; i++) {
				u.setRange('x', ...u.scales.x.range(u, start + 29, start + 31));
				await Promise.resolve();
				assert.deepEqual(xRange(u), [start + 15, start + 45]);
			}
		}
	});

	it('infers the full-array minimum gap and handles irregular edges, duplicates, single and empty data', async () => {
		mount();
		await Promise.resolve();
		for (const [offsets, interval, expected, all] of [
			[[0, 60, 150], 60, [-30, 90], [-30, 180]],
			[[7, 37, 67], 30, [22, 52], [-8, 82]],
			[[0, 60, 120, 180, 185], 5, [22.5, 37.5], [-2.5, 187.5]],
			[[0, 60, 67, 127], 7, [24.5, 35.5], [-3.5, 130.5]],
			[[0, 0, 60, 65], 5, [22.5, 37.5], [-2.5, 67.5]],
			[[7, 7, 7], 1, [25.5, 34.5], [6.5, 7.5]],
			[[7], 1, [25.5, 34.5], [6.5, 7.5]],
			[[], 1, [null, null], [null, null]],
		]) {
			const data = fixture().data.map((column, si) => si === 0 ? offsets.map(value => start + value) : column.slice(0, offsets.length));
			const snapped = expected.map(value => value == null ? null : start + value);
			const full = all.map(value => value == null ? null : start + value);
			for (const u of plots) {
				u.setData(data, false);
				assert.deepEqual(u.scales.x.range(u, start + 26, start + 34), snapped);
				assert.deepEqual(u.cursor.drag.setRange(u, 'x', start + 26, start + 34), snapped);
				assert.deepEqual(u.scales.x.range(u, data[0][0] ?? null, data[0].at(-1) ?? null), full);
				u.setRange('x', null, null);
			}
			await Promise.resolve();
			for (const u of plots) {
				assert.deepEqual(xRange(u), full);
				if (offsets.length > 0) {
					for (const time of data[0])
						assert.deepEqual(u.scales.x.range(u, time, time), [time - interval / 2, time + interval / 2]);
					u.setCursor({left: u.valToPos(data[0].at(-1), 'x'), top: 80});
					assertBand(u, interval);
				}
				else
					assert.equal(band(u).style.display, 'none');
				assert.doesNotMatch(band(u).style.cssText, /NaN|Infinity/);
			}
		}
	});

	for (const [interval, bounds] of [[60, [-30, 1410]], [5, [-2.5, 1397.5]]]) {
		it(`infers an initial ${interval}-unit interval for bounds and highlight without hover repaint`, async () => {
			const parsed = fixture();
			parsed.data[0] = parsed.data[0].map((_, i) => start + i * interval);
			mount(parsed);
			await Promise.resolve();
			for (const u of plots) {
				assert.deepEqual(xRange(u), bounds.map(value => start + value));
				const painted = structuredClone(u.ctx.log);
				for (const idx of [1, 3, 4]) {
					u.setCursor({left: u.valToPos(parsed.data[0][idx], 'x'), top: 80});
					assert.equal(u.cursor.idx, idx);
					assertBand(u, interval);
				}
				assert.deepEqual(u.ctx.log, painted, 'hover does not paint');
			}
		});
	}

	for (const resetScales of [false, true]) {
		it(`refreshes 30→60→5 intervals after replacement and in-place setData, resetScales=${resetScales}`, async () => {
			mount();
			await Promise.resolve();
			let data = plots[0].data;
			for (const interval of [30, 60, 5]) {
				for (const u of plots) u.setCursor({left: 0, top: 80});
				const previous = plots.map(u => ({range: xRange(u), width: band(u).style.width}));
				const full = [start - interval / 2, start + 5.5 * interval];
				if (interval !== 30) {
					if (interval === 60) data = fixture().data;
					for (let i = 0; i < data[0].length; i++) data[0][i] = start + i * interval;
					for (const u of plots) {
						assert.equal(u.data === data, interval === 5, '5-unit update reuses both data and timestamp arrays');
						u.setData(data, resetScales);
					}
					await Promise.resolve();
					for (const [i, u] of plots.entries()) {
						assert.deepEqual(xRange(u), resetScales ? full : previous[i].range);
						assert.equal(u.cursor.idx, 0, 'stationary cursor keeps the same index');
						assertBand(u, interval);
						if (!resetScales) assert.notEqual(band(u).style.width, previous[i].width);
					}
				}
				for (const u of plots) u.setRange('x', null, null);
				await Promise.resolve();
				for (const u of plots) assert.deepEqual(xRange(u), full);

				const source = plots[0];
				const left = source.valToPos(start + .9 * interval, 'x'), right = source.valToPos(start + 1.1 * interval, 'x');
				primaryDrag(source, left, right);
				await Promise.resolve();
				for (const u of plots) assert.deepEqual(xRange(u), [start + .5 * interval, start + 1.5 * interval]);
				doubleClick(source);
				await Promise.resolve();
				for (const u of plots) assert.deepEqual(xRange(u), full);
			}
		});
	}

	for (const ratio of [1, 1.5, 2, 3, 4]) {
		it(`synchronizes snapped primary drags and native double-click reset at DPR ${ratio}`, async () => {
			mount();
			for (const u of plots) u.setPxRatio(ratio);
			for (const width of [450, 900]) {
				for (const u of plots) {
					// The gesture is X-only; leave room for y=80 without rendering a full-height price axis.
					u.setSize({width, height: 160});
					u.setRange('x', null, null);
				}
				await Promise.resolve();
				for (const u of plots) u.syncRect();
				for (const [i, [from, to, expected]] of [
					[4, 94, [-15, 105]], [94, 4, [-15, 105]],
					[29, 31, [15, 45]], [31, 29, [15, 45]],
				].entries()) {
					const source = plots[i];
					const left = source.valToPos(start + from, 'x'), right = source.valToPos(start + to, 'x');
					primaryDrag(source, left, right);
					await Promise.resolve();
					for (const u of plots)
						assert.deepEqual(xRange(u), expected.map(value => start + value), `width ${width}, source ${i}`);
					for (let repeat = 0; repeat < 2; repeat++) {
						doubleClick(source);
						await Promise.resolve();
						for (const u of plots) assert.deepEqual(xRange(u), [start - 15, start + 165]);
					}
				}
			}
		});
	}

	async function assertAutoPan(u, button) {
		const to = [start - 45, start + 75];
		await setSharedX(...to);
		const fit = vertical(u);
		await setSharedX(start + 15, start + 135);
		for (const [i, bounds] of vertical(u).entries()) assert.notDeepEqual(bounds, fit[i]);
		assert.ok(drag(u, 'plot', .5, .25, button));
		await Promise.resolve();
		assertSharedX(to);
		assert.deepEqual(vertical(u), fit, 'both vertical axes fit the newly visible candles');
	}

	it('uPlot pans only X with the middle button and leaves wheel and axis gestures unclaimed', async () => {
		const [u] = mount();
		await assertAutoPan(u, 1);
		const panned = xRange(u);

		u.setRange('y', 500, 600);
		u.setRange('volume', 20, 40);
		await Promise.resolve();
		for (const [i, scale] of ['x', 'y', 'volume'].entries()) {
			assert.equal(drag(u, scale, .125, .25), false);
			doubleClick(u, u.axes[i]._el);
		}
		assert.equal(wheel(u, 0, 60), false, 'the page can scroll');
		await nextFrame(u);
		assertSharedX(panned);
		assert.deepEqual(vertical(u), [[500, 600], [20, 40]]);
	});

	for (const mode of tradingModes) {
		it(`${mode} plot drag pans manual price but never volume`, async () => {
			const [u, peer, , volumeOnly] = mount(fixture(), mode);
			await assertAutoPan(u, 0);
			// Keep all candles visible below to distinguish a manual pan from an auto-fit.
			await setSharedX(...initialBounds);
			const peerY = range(peer, 'y');
			async function pan(manualPrice) {
				await Promise.resolve();
				const x = xRange(u), [price, volume] = vertical(u);
				assert.ok(drag(u, 'plot', 1 / 32, .25));
				await Promise.resolve();
				assertSharedX(x.map(v => v - span(x) / 32));
				assert.deepEqual(range(u, 'y'), manualPrice ? price.map(v => v + span(price) / 4) : price);
				assert.deepEqual(range(u, 'volume'), volume);
				assert.deepEqual(range(peer, 'y'), peerY);
			}
			drag(u, 'y', 0, .25);
			await pan(true);
			drag(u, 'volume', 0, .25);
			await pan(true);
			doubleClick(u, u.axes[1]._el);
			await pan(false);

			drag(volumeOnly, 'volume', 0, .25);
			await Promise.resolve();
			const volume = range(volumeOnly, 'volume'), x = xRange(volumeOnly);
			assert.ok(drag(volumeOnly, 'plot', 0, .25));
			await Promise.resolve();
			assert.deepEqual(range(volumeOnly, 'volume'), volume);
			assertSharedX(x);
		});
		it(`${mode} zooms and resets individual axes without clearing other manual ranges`, async () => {
			const [u, peer] = mount(fixture(), mode);
			await setSharedX(null, null);
			const full = xRange(u), [fullY, fullVolume] = vertical(u);
			await setSharedX(start - 15, start + 45);
			const narrow = xRange(u), [visibleY, visibleVolume] = vertical(u);
			assert.notDeepEqual(visibleY, fullY, 'visible and full fits must be distinguishable');
			for (const [plot, key] of [[u, 'y'], [u, 'volume'], [peer, 'y'], [plots[3], 'volume']]) {
				const before = range(plot, key);
				const others = () => plots.flatMap(p => p.axes.filter(a => a.show && !(plot === p && a.scale === key)).map(a => range(p, a.scale)));
				const untouched = others();
				assert.ok(drag(plot, key, 0, .25));
				await Promise.resolve();
				const after = range(plot, key), anchor = mode === 'TradingView' && key === 'y' ? .5 : 0;
				assert.notEqual(span(after), span(before));
				assert.equal(at(after, anchor), at(before, anchor));
				if (key === 'volume')
					assert.equal(at(after, .5), at(before, .75), 'the grabbed volume follows the pointer to mid-axis');
				assert.deepEqual(others(), untouched);
			}
			const [manualPrice, manualVolume] = vertical(u), manualPeer = range(peer, 'y');
			doubleClick(u);
			await Promise.resolve();
			assertSharedX(narrow);
			assert.deepEqual(vertical(u), [manualPrice, manualVolume]);
			doubleClick(u, u.axes[1]._el);
			await Promise.resolve();
			assert.deepEqual(vertical(u), [visibleY, manualVolume], 'refit price to the current window only');

			assert.ok(drag(peer, 'x', -.25, 0));
			await Promise.resolve();
			const zoomed = xRange(peer);
			if (mode === 'TradingView') {
				assert.ok(span(zoomed) < span(narrow), 'dragging the time axis left zooms in');
				assert.equal(zoomed[1], narrow[1], 'the right edge stays fixed');
			}
			else {
				assert.equal(span(zoomed), span(narrow) * 1.25, 'a quarter-width drag left adds a quarter of the original span');
				assert.equal(zoomed[0], narrow[0], 'the left edge stays fixed');
			}
			assertSharedX(zoomed);
			assert.deepEqual(range(u, 'volume'), manualVolume);
			doubleClick(u, u.axes[0]._el);
			await Promise.resolve();
			assertSharedX(full);
			assert.deepEqual(vertical(u), [fullY, manualVolume], 'price stays auto and volume stays manual');
			assert.deepEqual(range(peer, 'y'), manualPeer, 'synced X reset preserves peer manual price');
			doubleClick(u, u.axes[2]._el);
			await Promise.resolve();
			assert.deepEqual(range(u, 'volume'), fullVolume);
			assert.notDeepEqual(fullVolume, visibleVolume);
		});

		it(`${mode} clears linked hover on accepted axis down without following the axis drag`, async t => {
			const {u, x, send, assertClearedOnce} = await mountHover(t, mode);
			const before = xRange(u);
			const axis = (type, left) => send(type, left, u.rect.height + 2, undefined, u.axes[0]._el);
			assert.ok(axis('pointerdown', x).defaultPrevented);
			assertClearedOnce();
			axis('pointermove', x / 2);
			await nextFrame(u);
			assert.notDeepEqual(xRange(u), before);
			assertSharedX(xRange(u));
			axis('pointerup', x / 2);
			await nextFrame(u);
			assertClearedOnce();
		});

		for (const actions of [['pan', 'zoom'], ['zoom', 'pan']]) {
			it(`${mode} clears linked hover once through stationary wheel ${actions.join(' then ')}`, async t => {
				const {u, x, y, hover, assertClearedOnce} = await mountHover(t, mode);
				const tv = mode === 'TradingView', anchor = tv ? .75 : 0;
				assert.equal(wheel(u, 0, 0), false);
				assertHover(u, x, y, 1);
				for (const action of actions) {
					const before = xRange(u), delta = u.rect.width / 16;
					// The wheel's X differs from the last hovered candle (and from center).
					const emit = action === 'pan' ? () => wheel(u, tv ? delta : 0, tv ? -1 : delta)
						: () => wheel(u, tv ? 5 : 0, -60, !tv);
					assert.ok(emit());
					assertClearedOnce();
					assert.ok(emit());
					await nextFrame(u);
					const bounds = xRange(u);
					if (action === 'pan') assert.deepEqual(bounds, before.map(v => v + span(before) / 8));
					else {
						assert.ok(Math.abs(span(bounds) - span(before) * .8 ** 2) < 1e-6);
						assert.ok(Math.abs(at(bounds, anchor) - at(before, anchor)) < 1e-6);
					}
					assertSharedX(bounds);
					assertClearedOnce();
				}
				hover(2 * x, y, u.posToIdx(2 * x));
			});
		}
	}

	for (const mode of ['uPlot', ...tradingModes]) {
		it(`${mode} clears linked hover on plot down and draws once per moved pan frame`, async t => {
			const {u, x, y, send, hover, assertClearedOnce} = await mountHover(t, mode);
			const before = xRange(u), price = range(u, 'y'), dx = u.rect.width / 4;
			const native = mode === 'uPlot', button = native ? 1 : 0, buttons = native ? 4 : 1;
			const batch = plots.map(chart => t.mock.method(chart, 'batch'));
			const draws = plots.map(() => 0);
			plots.forEach((p, i) => p.hooks.draw.push(() => draws[i]++));

			if (native) {
				assert.equal(wheel(u, 0, 60), false);
				assert.equal(drag(u, 'x', -.25, 0), false);
			}
			// In uPlot mode primary down belongs to native selection, not the pan binding.
			assert.equal(send('pointerdown', x, y, {button: 1 - button, buttons: native ? 1 : 4}).defaultPrevented, false);
			send('pointerup', x, y, {button: 1 - button});
			assertHover(u, x, y, 1);
			assert.ok(send('pointerdown', x, y, {button, buttons}).defaultPrevented);
			assertClearedOnce();
			for (const top of [y + 20, u.rect.height + 10, y - 20]) {
				send('pointermove', x, top, {buttons});
				await nextFrame(u);
				assertSharedX(before);
				assert.deepEqual(range(u, 'y'), price);
				assertClearedOnce();
			}

			function checkMove(step) {
				assertSharedX(before.map(v => v - step * span(before) / 4));
				assert.deepEqual(draws, [1, 1, 1, 1], 'one draw per chart');
				draws.fill(0);
				assertClearedOnce();
			}
			for (const step of [1, 2, 1]) {
				send('pointermove', x + (step - .25) * dx, y, {buttons});
				send('pointermove', x + step * dx, y - 20, {buttons});
				await nextFrame(u);
				checkMove(step);
			}
			const releaseCheckpoint = nextFrame(u);
			send('pointermove', x + 1.5 * dx, y, {buttons});
			send('pointerup', x + 2 * dx, y + 20, {button});
			await releaseCheckpoint;
			checkMove(2);
			assert.deepEqual(batch.map(fn => fn.mock.callCount()), [0, 0, 0, 0], 'linked plot drag must not use .batch()');
			hover(Math.round(u.valToPos(start + 60, 'x')), y, 2);
		});
	}

	for (const mode of ['uPlot', 'MetaTrader']) {
		it(`${mode} zooms with focused +/-${mode === 'uPlot' ? ' and pans with arrows or Shift+arrow' : ' anchored at the minimum'}`, async () => {
			const [, u] = mount(fixture(), mode);
			await setSharedX(null, null);
			const key = (key, mods = {}) => document.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', {bubbles: true, cancelable: true, key, ...mods}));
			root.appendChild(document.createElement('button')).focus();
			assert.ok(key('+'));
			const control = u.over.closest('[tabindex]');
			control.focus();
			assert.equal(document.activeElement, control);
			assert.ok(key('+', {ctrlKey: true}));
			await Promise.resolve();
			assertSharedX([start - 15, start + 165]);
			for (const k of ['+', '-']) {
				const before = xRange(u);
				assert.equal(key(k, {shiftKey: k === '+'}), false);
				await Promise.resolve();
				const after = xRange(u);
				assert.ok(k === '+' ? span(after) < span(before) : span(after) > span(before));
				if (mode === 'MetaTrader') assert.equal(after[0], before[0]);
				assertSharedX(after);
			}
			if (mode === 'uPlot') {
				for (const [arrow, sign] of [['ArrowLeft', -1], ['ArrowRight', 1]]) {
					for (const [shiftKey, fraction] of [[false, .1], [true, .5]]) {
						const before = xRange(u);
						assert.equal(key(arrow, {shiftKey}), false);
						await Promise.resolve();
						assertSharedX(before.map(v => v + sign * fraction * span(before)));
					}
				}
			}
		});
	}

	it('rebuilds only the charts and hosts, retaining data, shared X and overlays but not manual Y', async () => {
		const switcher = await createDemoSwitcher(root);
		const data = switcher.charts[0].data, overlays = [fields.sma, fields.bolup, fields.boldn];
		const bounds = [start + 7.25, start + 122.75]; // A switch must not snap an explicit range.
		function track(charts) {
			const hosts = charts.map(u => u.root.parentElement), destroyed = [];
			for (const u of charts) u.hooks.destroy.push(() => destroyed.push(u));
			return () => {
				assert.equal(new Set(destroyed).size, 4, 'all four charts were destroyed');
				assert.ok(hosts.every(host => !root.contains(host)), 'old wrappers were removed');
			};
		}
		let checkRemoved = track(switcher.charts);
		try {
			const combined = switcher.charts[0];
			combined.setSeries(fields.sma, {show: false});
			combined.setSeries(fields.boldn, {show: false});
			await setSharedX(...bounds, switcher.charts);
			const fit = vertical(combined);
			for (const mode of [...tradingModes, 'uPlot']) {
				await switcher.setMode(mode);
				checkRemoved();
				const charts = switcher.charts;
				assert.equal(charts.length, 4);
				for (const u of charts) {
					assert.ok(root.contains(u.root));
					assert.ok(u.data === data, 'reuse parsed data rather than reparse the CSV');
				}
				assertSharedX(bounds, charts);
				assert.deepEqual(overlays.map(si => charts[0].series[si].show), [false, true, false]);
				assert.deepEqual(vertical(charts[0]), fit, 'fit both vertical scales in the retained window');
				checkRemoved = track(charts);
				if (mode !== 'uPlot') {
					mockRect(charts[0]);
					for (const key of ['y', 'volume']) {
						assert.ok(drag(charts[0], key, 0, .25));
						await Promise.resolve(); // Each physical drag ends in a separate input task.
					}
					for (const [i, manual] of vertical(charts[0]).entries()) assert.notDeepEqual(manual, fit[i]);
				}
			}
		}
		finally { switcher.destroy(); }
		checkRemoved();
	});

	it('parses fresh chart data from cached CSV text on each render', async () => {
		const first = await load();
		const original = structuredClone(first[0].data);
		first[0].data[1][0] = -1;
		first[0].data[2].pop();
		const second = await load();
		assert.deepEqual(second[0].data, original);
		for (let i = 0; i < original.length; i++)
			assert.notEqual(second[0].data[i], first[0].data[i]);
	});

	it('creates four variants with an overlay-only static legend and native formatted tooltips', async () => {
		mount();
		await Promise.resolve();
		assert.deepEqual(plots.map(u => u.root.querySelector('.u-title').textContent), [
			'Price & Volume', 'Price Only, Hollow Candles', 'Price Only, OHLC Bars', 'Volume Only, Alt Colors, 100% Opacity',
		]);
		const labels = ['Open', 'High', 'Low', 'Close', 'Volume', 'SMA', 'Bollinger upper', 'Bollinger lower'];
		const values = ['$11.000', '$13.000', '$10.000', '$12.000', '2,000', '$11.500', '$14.000', '$9.000'];
		for (const [i, u] of plots.entries()) {
			const selected = i === 0 ? [0, 1, 2, 3, 4, 5, 6, 7] : i === 3 ? [4] : [0, 1, 2, 3];
			assert.deepEqual(u.series.slice(1).filter(s => s.show).map(s => s.label), selected.map(si => labels[si]));
			assert.deepEqual(u.bands.map(b => b.series), i === 0 ? [[fields.bolup, fields.boldn]] : []);
			for (const [si, stroke, width, dash, cap] of [
				[fields.sma, '#ff780a', 5, [0, 20], 'round'],
				[fields.bolup, '#3274d9', 1, [10, 10], 'butt'],
				[fields.boldn, '#e0b400', 1, [10, 10], 'butt'],
			]) {
				const s = u.series[si];
				assert.deepEqual([s.stroke(u, si), s.width, s.dash, s.cap ?? 'butt'], [stroke, width, dash, cap]);
			}
			if (i === 0) {
				assert.ok(u.ctx.log.some(([op, ...calls]) => op === 'setLineDash' && calls.some(args => args[0]?.join() === '10,10')));
				assert.ok(u.ctx.log.some(([op, ...values]) => op === 'fillStyle' && values.includes('rgba(50,116,217,0.08)')));
			}
			const legend = u.root.querySelector('.u-legend');
			if (i === 0) assert.deepEqual(texts(legend, '.u-label'), labels.slice(5));
			else assert.equal(legend, null);
			const legendText = legend?.textContent;
			u.setCursor({left: u.valToPos(start + 30, 'x'), top: 80});
			const tooltip = u.over.querySelector('.u-tooltip');
			assert.equal(tooltip.querySelector('thead').textContent, '2021-07-14 01:08:30 UTC');
			assert.deepEqual(texts(tooltip, 'tbody .u-label'), selected.map(si => labels[si]));
			assert.deepEqual(texts(tooltip, 'tbody .u-value'), selected.map(si => values[si]));
			assert.equal(tooltip.querySelector('.u-marker'), null);
			assert.equal(legend?.textContent, legendText);
		}
	});

	for (const ratio of [1, 2]) {
		it(`synchronizes column hover and leave without canvas repaint at DPR ${ratio}`, async () => {
			mount();
			for (const u of plots) u.setPxRatio(ratio);
			await Promise.resolve();
			const painted = plots.map(u => structuredClone(u.ctx.log));
			for (const u of plots) {
				assert.equal(band(u).style.display, 'none');
				assert.equal(band(u).style.backgroundColor, 'rgba(128, 128, 128, 0.2)');
				assert.equal(u.root.querySelector('.u-cursor-x, .u-cursor-y, .u-cursor-pt'), null);
			}
			for (const idx of [1, 3, 4]) {
				plots[0].setCursor({left: plots[0].valToPos(start + idx * 30, 'x'), top: 80}, true, true);
				await Promise.resolve();
				for (const u of plots) {
					assert.equal(u.cursor.idx, idx);
					assertBand(u);
				}
			}
			plots[0].setCursor({left: -10, top: -10}, true, true);
			await Promise.resolve();
			for (const [i, u] of plots.entries()) {
				assert.equal(band(u).style.display, 'none');
				assert.deepEqual(u.ctx.log, painted[i], 'hover and leave do not paint');
			}
		});
	}

	it('refreshes a stationary highlight on resize, zoom, replacement and empty data', async () => {
		mount();
		await Promise.resolve();
		for (const u of plots) {
			u.setCursor({left: u.valToPos(start + 90, 'x'), top: 80});
			for (const update of [() => u.setSize({width: 900, height: 420}), () => u.setScale('x', {min: start, max: start + 150})]) {
				const width = band(u).style.width;
				update();
				await Promise.resolve();
				assertBand(u);
				assert.notEqual(band(u).style.width, width);
			}
			const idx = u.cursor.idx, transform = band(u).style.transform;
			const replacement = fixture().data;
			replacement[0] = replacement[0].map(time => time + 5);
			u.setData(replacement, false);
			await Promise.resolve();
			assert.equal(u.cursor.idx, idx, 'same-index data replacement still refreshes the highlight');
			assertBand(u);
			assert.notEqual(band(u).style.transform, transform);
			u.setData(replacement.map(() => []), false);
			await Promise.resolve();
			assert.equal(band(u).style.display, 'none');
		}
	});

	it('uses tick-aware price/volume-only ranges, decimal labels and automatic axis sizing', async () => {
		mount(fixture(.01));
		await Promise.resolve();
		function check() {
			for (const u of plots.slice(0, 3)) {
				const sc = u.scales.y, axis = u.axes[1];
				assert.equal(sc.axis, 1);
				assert.equal(sc._tickFit, true);
				assert.deepEqual([axis._splits[0], axis._splits.at(-1)], [sc.min, sc.max]);
				assert.deepEqual(axis._values, axis._splits.map(v => '$' + v.toFixed(uPlot.numDec(axis._splits))));
				assert.equal(new Set(axis._values).size, axis._values.length);
			}
			for (const u of plots) for (const axis of u.axes.slice(1).filter(axis => axis._show)) {
				assert.equal(axis.size, uPlot.axisSize);
				assert.ok(Number.isFinite(axis._size));
				assert.ok(axis._size >= Math.max(...axis._labelWidths) + axis.gap + axis.ticks.size);
			}
			const combined = plots[0], volume = plots[3];
			assert.deepEqual([combined.scales.volume.min, combined.scales.volume.max], [0, combined.series[fields.volume].max * 7]);
			assert.equal(combined.scales.volume._tickFit, false);
			assert.equal(volume.scales.volume.axis, 2);
			assert.equal(volume.scales.volume._tickFit, true);
			assert.equal(volume.scales.volume.min, 0);
			assert.ok(volume.scales.volume.max >= volume.series[fields.volume].max);
			assert.equal(volume.axes[2]._splits.at(-1), volume.scales.volume.max);
		}
		check();
		const values = plots[0].axes[1].values, initialWidth = plots[0].axes[1]._size;
		assert.deepEqual(values(plots[0], [0, 1, 2, null]), ['$0', '$1', '$2', '']);
		assert.deepEqual(values(plots[0], [0, 1e-8, 2e-8, null]), ['$0.00000000', '$0.00000001', '$0.00000002', '']);
		for (const factor of [1e-8, 1e5]) {
			for (const u of plots) u.setData(fixture(factor).data);
			await Promise.resolve();
			check();
			assert.ok(plots[0].axes[1]._size > initialWidth, 'longer labels expand the axis');
		}
		for (const u of plots) {
			u.setPxRatio(2);
			u.setSize({width: 450, height: 320});
			u.setScale('x', {min: start + 30, max: start + 60});
		}
		await Promise.resolve();
		check();
	});

	it('resizes from each host observer and disconnects it on destroy', async () => {
		const original = globalThis.ResizeObserver, observers = [];
		try {
			globalThis.ResizeObserver = class {
				constructor(callback) { this.callback = callback; this.disconnects = 0; observers.push(this); }
				observe(target) { this.target = target; }
				disconnect() { this.disconnects++; }
			};
			mount();
			await Promise.resolve();
			const hosts = plots.map(u => observers.find(observer => observer.target === u.root.parentElement));
			assert.equal(new Set(hosts).size, 4);
			for (const [i, observer] of hosts.entries()) {
				observer.callback([{contentRect: {width: 731.9}}]);
				await Promise.resolve();
				assert.deepEqual([plots[i].width, plots[i].height], [731, 420]);
				observer.callback([{contentRect: {width: 0}}]);
				assert.equal(plots[i].width, 731);
			}
			destroyPlots();
			for (const observer of hosts) assert.equal(observer.disconnects, 1);
		}
		finally {
			try { destroyPlots(); }
			finally { globalThis.ResizeObserver = original; }
		}
	});
});
