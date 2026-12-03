import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {it} from 'node:test';
import {Window} from 'happy-dom';

// Drain the task's microtasks (including async rAF continuations) before advancing page time.
const drain = () => new Promise(resolve => setImmediate(resolve));
function fakeClock() {
	let now = 0, id = 0;
	const timers = new Map(), marks = [];
	return {
		performance: {now: () => now, mark(name) { const mark = {name, startTime: now}; marks.push(mark); return mark; },
			getEntriesByName: name => marks.filter(m => m.name === name)},
		setTimeout(fn, delay) { timers.set(++id, {fn, at: now + delay}); return id; },
		clearTimeout: id => timers.delete(id),
		spend(ms) { now += ms; },
		async advance(ms) {
			const until = now + ms;
			await drain();
			while (timers.size) {
				const [id, {fn, at}] = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
				if (at > until) break;
				timers.delete(id);
				now = Math.max(at, now);
				fn();
				await drain();
			}
			now = Math.max(now, until);
		},
	};
}

// Driver protocol only: model a second backing store updated AFTER two rAF callbacks.
// The browser smoke is responsible for real CDP trust, observer scheduling and rendering.
async function fixture(t, arm, kind = 'slider', {PerformanceObserver, rounds} = {}) {
	const swift = arm === 'swiftplot', win = new Window(), {document} = win;
	t.after(() => win.happyDOM.close());
	const html = readFileSync(new URL(`../../demos/heatmap-cells${swift ? '-swiftplot' : ''}.html`, import.meta.url), 'utf8');
	document.body.innerHTML = html.match(/<main\b[^]*?<\/main>/)[0];
	document.fonts = {ready: Promise.resolve()};
	const $ = id => document.getElementById(id), host = $('plot'), slider = $('height'), button = $('set-data');
	const setData = kind === 'setData', control = setData ? button : slider;
	const clock = rounds === 5 ? fakeClock() : null;
	if (clock && !('isTrusted' in new win.Event('input'))) {
		win.Event.prototype.isTrusted = false;
		t.after(() => delete win.Event.prototype.isTrusted);
	}
	const launcher = clock && $(control.id + '-5');
	if (clock) assert.ok(launcher, `missing #${control.id}-5 in the fixture`);
	const target = launcher || control;
	target.disabled = slider.disabled = button.disabled = false;
	$('status').textContent = (246053).toLocaleString() + ' cells · 2569 ' + (swift ? '× 169 grid · UTC time / logarithmic latency' : '20-minute intervals · log₂ Y');
	const chart = host.appendChild(document.createElement('div'));
	chart.className = swift ? '' : 'uplot';
	const canvases = [0, 1].map(() => chart.appendChild(document.createElement('canvas')));
	for (const el of [host, ...canvases]) el.getBoundingClientRect = () => {
		clock?.spend(1);
		return {width: parseFloat(host.style.width), height: slider.valueAsNumber};
	};
	class Path { rect() {} }
	class Dom { constructor(canvas) { this.canvas = canvas; } drawImage() {} putImageData() {} fill() {} }
	class Off { putImageData() {} }
	const plot = new Dom(canvases[0]), layer = new Dom(canvases[1]);
	canvases[0].getContext = () => plot;
	for (const c of canvases) { c.width = swift ? 1920 : 2304; c.height = 1120; }
	const src = {width: 1700, height: 169}, staging = new Dom(src), bridge = new Dom({...src});
	const state = {heights: [], clicks: [], resizes: 0, colors: 0, sticky: false, upload: true, blit: true, rects: true, dataDraw: true};
	let countdown = 0, resizing;
	const schedule = resize => queueMicrotask(() => {
		clock?.spend(1 + state.clicks.length + state.heights.length);
		state.commitAt = performance.now();
		resizing = resize;
		if (resize) {
			plot.canvas.width = parseFloat(host.style.width) * 2;
			plot.canvas.height = slider.valueAsNumber * 2;
		}
		countdown = 2;
	});
	win.addEventListener('resize', () => { state.resizes++; schedule(true); });
	$('color-scale').addEventListener('change', () => { state.colors++; schedule(false); });
	slider.addEventListener('input', () => {
		state.heights.push(slider.valueAsNumber);
		$('height-value').textContent = `${slider.value}px`;
		schedule(true);
	});
	button.addEventListener('click', e => {
		state.clicks.push({trusted: !!e.isTrusted, focused: document.activeElement === button, size: [canvases[0].width, canvases[0].height]});
		state.handlerAt = performance.now();
		if (state.dataDraw) schedule(false);
	});
	if (launcher) launcher.addEventListener('click', () => {
		launcher.blur();
		launcher.disabled = true;
		if (!setData) slider.disabled = true;
		state.delays ??= [1000, 2010, 3050, 4090, 5150];
		for (const [i, delay] of state.delays.entries()) clock.setTimeout(() => {
			if (setData) button.click();
			else {
				slider.valueAsNumber += 10;
				slider.dispatchEvent(new win.Event('input', {bubbles: true}));
			}
			if (i + 1 === state.delays.length) slider.disabled = launcher.disabled = false;
		}, delay);
	});
	const onFrame = clock ? cb => clock.setTimeout(cb, 16) : setImmediate;
	const animationFrame = cb => onFrame(() => {
		cb(performance.now());
		queueMicrotask(() => {
			if (--countdown !== 0 || state.sticky) return;
			if (resizing) { layer.canvas.width = plot.canvas.width; layer.canvas.height = plot.canvas.height; }
			if (swift) {
				if (state.upload) Off.prototype.putImageData.call({canvas: src}, src, 0, 0);
				if (state.blit) layer.drawImage(src, 170, 80, 1700, 920);
			}
			else if (arm === 'raster') {
				if (state.upload) staging.putImageData(src, 0, 0, 0, 0, 1676, 169);
				bridge.drawImage(src, 0, 0);
				if (state.blit) plot.drawImage(bridge.canvas, 0, 0);
			}
			else {
				const path = new Path();
				if (state.rects) for (let i = 0; i < 2048; i++) path.rect(i % 128, i >> 7, 1, 1);
				plot.fill(path);
			}
		});
	});
	for (const [k, value] of Object.entries({document, window: win, Path2D: Path, PerformanceObserver, devicePixelRatio: 2, innerWidth: 1200, innerHeight: 1200,
		requestAnimationFrame: animationFrame, Event: win.Event, AbortController: win.AbortController,
		CanvasRenderingContext2D: Dom, OffscreenCanvasRenderingContext2D: Off,
		...(clock && {performance: clock.performance, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout})})) {
		const original = Object.getOwnPropertyDescriptor(globalThis, k);
		Object.defineProperty(globalThis, k, {configurable: true, value});
		t.after(() => original ? Object.defineProperty(globalThis, k, original) : delete globalThis[k]);
	}
	const driver = await import(`../../scripts/bench-heatmap-raster-page.mjs?${encodeURIComponent(t.name)}`);
	const preparation = driver.prepareTick(arm, kind, rounds);
	if (clock) await clock.advance(500);
	const info = await preparation;
	assert.deepEqual(state.heights, setData ? [] : [560, 570, 560]);
	assert.deepEqual(state.clicks, setData ? [{trusted: false, focused: true, size: [1920, 1120]}] : []);
	assert.equal(document.activeElement, target);
	assert.equal(driver.armTick(), undefined, 'arming must not await the host');
	const emit = (type, props, el = target) => el.dispatchEvent(Object.assign(new win.Event(type, {bubbles: true}), {isTrusted: true, ...props}));
	const key = setData || launcher ? 'Enter' : 'ArrowRight';
	const keydown = (props, el) => emit('keydown', {key, code: key, keyCode: key === 'Enter' ? 13 : 39, repeat: false, ...props}, el);
	const press = (trusted = true) => {
		keydown({isTrusted: trusted});
		if (key === 'Enter') emit('click', {detail: 0, isTrusted: trusted});
		else {
			slider.valueAsNumber = 570;
			emit('input', {isTrusted: trusted}); emit('change', {isTrusted: trusted});
		}
		emit('keyup', {key, code: key, isTrusted: trusted}, document.activeElement);
	};
	return {driver, info, state, press, keydown, emit, canvases, clock, launcher, control};
}

it('times input through the queued commit and waits for all backing stores', async t => {
	const {driver, info, state, press} = await fixture(t, 'swiftplot');
	await assert.rejects(driver.waitForTickRound(1), /No armed batch/);
	assert.equal(info.identity.yScale, 'log');
	assert.equal(info.controls['y-scale'], undefined, 'SwiftPlot has no Y menu');
	const result = driver.finishTick();
	press();
	const tick = await result;
	assert.deepEqual(Object.keys(tick), ['kind', 'keydown', 'input', 'output', 'counts', 'inputAt', 'commitAt', 'submitMs', 'raf', 'inputToFirstRafMs', 'inputToLastRafMs', 'rafIntervalsMs']);
	assert.equal(tick.inputAt, performance.getEntriesByName('heatmap:tick:input').at(-1).startTime);
	assert.ok(tick.inputAt <= state.commitAt && state.commitAt <= tick.commitAt);
	assert.deepEqual(tick.counts, {keydown: 1, input: 1, change: 1});
	assert.deepEqual(tick.raf.map(r => r.backings[1][1]), [1120, 1120, 1140]);
	assert.equal(tick.rafIntervalsMs.length, 2);
	assert.equal(tick.input.height, 570);
	assert.equal(tick.output.label, '570px');
	assert.equal(driver.readTickEventTiming(), null, 'unsupported Event Timing is not a zero duration');
	const {blits} = await driver.verifyTick('swiftplot');
	assert.equal(blits[0].layer, 1);
	assert.deepEqual(blits[0].upload, [1700, 169]);
});

it('rejects a resized host and first layer with a stale secondary backing', async t => {
	const {driver, state, press} = await fixture(t, 'swiftplot');
	state.sticky = true;
	press();
	await assert.rejects(driver.finishTick(), /host and plot layers/);
});

it('does not mark or accept synthetic measured input even if the output matches', async t => {
	const {driver, info, press} = await fixture(t, 'path');
	const marks = () => performance.getEntriesByName('heatmap:tick:input').length;
	const before = marks();
	assert.equal(info.controls['y-scale'], 'log');
	press(false);
	await assert.rejects(driver.finishTick(), /trusted ArrowRight/);
	assert.equal(marks(), before);
});

it('does not accept an uploaded grid without a blit to the plot', async t => {
	const {driver, state, press} = await fixture(t, 'swiftplot');
	press();
	await driver.finishTick();
	state.blit = false;
	await assert.rejects(driver.verifyTick('swiftplot'), /visible blit/);
});

for (const arm of ['path', 'raster', 'swiftplot']) it(`setData: verifies a fresh ${arm} draw from the same button at 960x560`, async t => {
	const {driver, info, state, press} = await fixture(t, arm, 'setData', {rounds: 1});
	const resizes = state.resizes;
	press();
	const tick = await driver.finishTick();
	assert.equal(tick.inputAt, performance.getEntriesByName('heatmap:tick:input').at(-1).startTime);
	assert.ok(tick.inputAt <= state.handlerAt && state.handlerAt <= state.commitAt && state.commitAt <= tick.commitAt);
	assert.deepEqual(tick.counts, {keydown: 1, click: 1, input: 0, change: 0});
	assert.equal(tick.keydown.key, 'Enter');
	assert.equal(tick.keydown.code, 'Enter');
	assert.equal(tick.keydown.keyCode, 13);
	assert.equal(tick.keydown.target, '#set-data');
	assert.equal(tick.input.type, 'click');
	assert.equal(tick.input.trusted, true);
	assert.equal(tick.input.target, '#set-data');
	assert.deepEqual(tick.output, info.initial);
	assert.ok(tick.raf.every(r => r.backings.every(([w, h]) => w === 1920 && h === 1120)));
	const evidence = await driver.verifyTick(arm);
	if (arm === 'path') assert.equal(evidence.filledRects, 2048);
	if (arm === 'raster') {
		assert.deepEqual(evidence.upload, [1676, 169]);
		assert.equal(evidence.intermediateBlits, 1);
		assert.equal(evidence.freshBlits, 1);
	}
	if (arm === 'swiftplot') assert.deepEqual(evidence.blits[0].upload, [1700, 169]);
	assert.deepEqual(state.clicks.map(c => c.trusted), [false, true, false], 'warm, measured, verify');
	assert.ok(state.clicks.every(c => c.focused && c.size[0] === 1920 && c.size[1] === 1120));
	assert.deepEqual(state.heights, []);
	assert.equal(state.resizes, resizes);
	assert.equal(state.colors, 0);
});

for (const [arm, missing, error] of [
	['path', 'dataDraw', /Expected path/], ['path', 'rects', /filledRects":0/],
	['raster', 'upload', /freshBlits":0/], ['raster', 'blit', /freshBlits":0/], ['swiftplot', 'upload', /grid upload and visible blit/],
]) it(`setData: rejects ${arm} button without ${missing}, despite matching dimensions`, async t => {
	const {driver, state, press} = await fixture(t, arm, 'setData');
	state[missing] = false;
	press();
	await driver.finishTick();
	await assert.rejects(driver.verifyTick(arm), error);
	assert.equal(state.clicks.length, 3, 'verification must use the data button, even on failure');
	assert.deepEqual(state.heights, []);
	assert.equal(state.colors, 0);
});

for (const [name, send] of [
	['untrusted keydown', ({keydown, emit}) => { keydown({isTrusted: false}); emit('click', {detail: 0}); }],
	['untrusted click', ({keydown}) => { keydown(); document.activeElement.click(); }],
	['unfocused button', ({keydown, emit}) => { keydown(); document.querySelector('#height').focus(); emit('click', {detail: 0}); }],
	['wrong key target', ({keydown, emit}) => { keydown({}, document.body); emit('click', {detail: 0}); }],
	['wrong click target', ({keydown, emit}) => { keydown(); emit('click', {detail: 0}, document.activeElement.appendChild(document.createElement('span'))); }],
	['wrong key', ({keydown, emit}) => { keydown({key: ' '}); emit('click', {detail: 0}); }],
	['pointer click', ({keydown, emit}) => { keydown(); emit('click', {detail: 1}); }],
	['duplicate keydown', ({keydown, press}) => { keydown(); press(); }],
	['duplicate click', ({emit, press}) => { press(); emit('click', {detail: 0}); }],
	['slider input', ({emit, press}) => { press(); emit('input', {}, document.querySelector('#height')); }],
]) it(`setData: rejects ${name}`, async t => {
	const f = await fixture(t, 'path', 'setData');
	const marks = () => performance.getEntriesByName('heatmap:tick:input').length, before = marks();
	send(f);
	await assert.rejects(f.driver.finishTick(), /trusted Enter and click/);
	if (name === 'untrusted click') assert.equal(marks(), before);
});

it('setData: requires unchanged backing dimensions on all measured frames', async t => {
	const {driver, press, canvases} = await fixture(t, 'path', 'setData');
	press();
	canvases[1].width++;
	setImmediate(() => setImmediate(() => canvases[1].width--)); // A final-size check alone would miss this.
	await assert.rejects(driver.finishTick(), /unchanged plot backings/);
});

for (const [delivery, kind, rounds] of [['callback', 'slider'], ['queued', 'slider'], ['unmatched', 'slider'], ['queued', 'setData'], ['queued', 'slider', 5]]) it(`reads only this ${kind} tick's keydown Event Timing (${delivery}, rounds=${rounds ?? 1})`, async t => {
	let deliver, disconnected = false, queued = [];
	class Observer {
		static supportedEntryTypes = ['event'];
		constructor(callback) { deliver = entries => callback({getEntries: () => entries}); }
		observe(options) { assert.deepEqual(options, {type: 'event', durationThreshold: 16}); }
		takeRecords() { return queued.splice(0); }
		disconnect() { disconnected = true; }
	}
	const {driver, press, clock, launcher, control} = await fixture(t, 'path', kind, {PerformanceObserver: Observer, rounds});
	press();
	if (clock) await clock.advance(6000);
	const {keydown: {timeStamp: startTime}} = await driver.finishTick();
	assert.equal(disconnected, false, 'delivery can follow finishTick');
	const key = {entryType: 'event', name: 'keydown', target: launcher || control, startTime, duration: 24,
		processingStart: startTime + 2, processingEnd: startTime + 7, interactionId: 31};
	deliver([{...key, name: 'keyup'}, {...key, name: 'click'}, {...key, target: document.body}, {...key, startTime: startTime - 1}]);
	if (launcher) deliver([{...key, target: control, duration: 88}]);
	if (delivery === 'callback') deliver([key]);
	if (delivery === 'queued') queued.push(key);
	assert.deepEqual(driver.readTickEventTiming(), delivery === 'unmatched' ? null : {name: 'keydown', target: '#' + (launcher || control).id,
		startTime, duration: 24, processingStart: key.processingStart, processingEnd: key.processingEnd, interactionId: 31});
	assert.equal(disconnected, true);
});

it('rejects unsupported tick counts before warm-up', async t => {
	await assert.rejects(fixture(t, 'path', 'slider', {rounds: 2}), /rounds must be 1 or 5/);
});

const markTimes = name => performance.getEntriesByName('heatmap:tick:' + name).map(m => m.startTime);
for (const [arm, kind] of [['swiftplot', 'slider'], ['raster', 'setData']]) it(`five ${kind} updates: time real events and expose each settled page timestamp`, async t => {
	const {driver, clock, state, press, launcher, control, info} = await fixture(t, arm, kind, {rounds: 5});
	const slider = kind === 'slider';
	assert.deepEqual(markTimes('input'), []);
	assert.equal(state.delays, undefined, 'warm the control, not the launcher');
	await assert.rejects(driver.waitForTickRound(6), /No armed batch round/);
	const launchAt = performance.now();
	press();
	assert.deepEqual(markTimes('input'), [launchAt]);
	assert.notEqual(document.activeElement.id, launcher.id);
	assert.ok(launcher.disabled);
	await assert.rejects(driver.verifyTick(arm), /Finish the tick/);

	const ends = [];
	for (let n = 1; n <= 5; n++) {
		const at = launchAt + state.delays[n - 1];
		await clock.advance(at + 32 - performance.now()); // The delayed layer has not yet been validated.
		assert.deepEqual(markTimes(`round:${n}:input`), [at]);
		assert.deepEqual(markTimes(`round:${n}:end`), []);
		let resolved = false;
		const pending = driver.waitForTickRound(n).then(endAt => { resolved = true; return endAt; });
		await drain();
		assert.equal(resolved, false);
		await clock.advance(100);
		ends.push(await pending);
		assert.deepEqual(markTimes(`round:${n}:end`), [ends.at(-1)]);
		assert.equal(await driver.waitForTickRound(n), ends.at(-1), 'a late host gets the same page timestamp');
	}
	const batch = await driver.finishTick();
	assert.equal(batch.kind, kind);
	assert.equal(batch.rounds, 5);
	assert.equal(batch.updates.length, 5);
	assert.equal(batch.inputAt, launchAt);
	assert.deepEqual(batch.counts, {keydown: 1, click: slider ? 1 : 6, input: slider ? 5 : 0, change: 0});
	assert.deepEqual([batch.keydown.key, batch.keydown.target, batch.input.type, batch.input.target, batch.input.trusted],
		['Enter', '#' + launcher.id, 'click', '#' + launcher.id, true]);
	assert.deepEqual(batch.intervalsMs, [1010, 1040, 1040, 1060]);
	for (const [i, u] of batch.updates.entries()) {
		const height = 560 + (slider ? 10 * (i + 1) : 0);
		assert.equal(u.round, i + 1);
		assert.deepEqual([u.input.type, u.input.target, u.input.trusted, u.input.height], [slider ? 'input' : 'click', '#' + control.id, false, height]);
		assert.equal(u.inputAt, launchAt + state.delays[i]);
		assert.equal(u.endAt, ends[i]);
		assert.equal(u.submitMs, (slider ? 5 : 3) + i, 'includes the commit queued by the control');
		assert.equal(u.commitAt, u.inputAt + u.submitMs);
		assert.equal(u.inputToFirstRafMs, u.submitMs + 16);
		assert.equal(u.inputToLastRafMs, u.submitMs + 48);
		assert.deepEqual(u.rafIntervalsMs, [16, 16]);
		assert.equal(u.endAt, u.raf[2].now + 3, 'end includes the host and both canvas layout reads');
		assert.deepEqual(u.output.canvases.map(c => c.backing), [[1920, 2 * height], [1920, 2 * height]]);
		assert.equal(u.output.label, `${height}px`);
	}
	assert.deepEqual(batch.output, batch.updates[4].output);
	if (!slider) assert.deepEqual(batch.output, info.initial);
	await assert.rejects(driver.waitForTickRound(5), /No armed batch/);
	assert.equal(state.clicks.length, slider ? 0 : 6, 'no verification draw during measurement');
	const verification = driver.verifyTick(arm);
	await clock.advance(100);
	await verification;
	assert.deepEqual(state.heights, slider ? [560, 570, 560, 570, 580, 590, 600, 610, 560] : []);
	assert.equal(state.clicks.length, slider ? 0 : 7);
});

for (const [name, send, error, launched = false] of [
	['wrong key target', f => f.keydown({}, f.control), /trusted Enter/],
	['untrusted keydown', f => f.keydown({isTrusted: false}), /trusted Enter/],
	['wrong key', f => f.keydown({key: 'ArrowRight'}), /trusted Enter/],
	['repeated keydown', f => f.keydown({repeat: true}), /trusted Enter/],
	['unfocused launcher', f => { f.control.focus(); f.keydown(); }, /trusted Enter/],
	['no keydown', f => f.emit('click', {detail: 0}), /trusted Enter/],
	['untrusted launcher', f => { f.keydown(); f.launcher.click(); }, /trusted Enter/],
	['pointer launcher', f => { f.keydown(); f.emit('click', {detail: 1}); }, /trusted Enter/],
	['pre-launch control click', f => { f.keydown(); f.control.click(); }, /Unexpected click/],
	['synchronous launcher update', f => { f.launcher.addEventListener('click', () => f.control.click()); f.press(); }, /Unexpected click/, true],
	['second activation', f => { f.press(); f.emit('click', {detail: 0}); }, /trusted Enter/, true],
	['second keydown', f => { f.press(); f.keydown(); }, /trusted Enter/, true],
	['trusted update', f => { f.press(); f.emit('click', {detail: 0}, f.control); }, /Unexpected click/, true],
	['unrelated click', f => { f.press(); f.emit('click', {isTrusted: false}, document.body); }, /Unexpected click/, true],
	['unrelated input', f => { f.press(); f.emit('input', {}, document.querySelector('#height')); }, /Unexpected input/, true],
	['unrelated change', f => { f.press(); f.emit('change', {}, document.querySelector('#color-scale')); }, /Unexpected change/, true],
]) it(`five updates: reject ${name} and release waiters`, async t => {
	const f = await fixture(t, 'path', 'setData', {rounds: 5});
	const waiting = assert.rejects(f.driver.waitForTickRound(1), error);
	send(f);
	await waiting;
	await assert.rejects(f.driver.waitForTickRound(5), error);
	await assert.rejects(f.driver.finishTick(), error);
	assert.deepEqual(markTimes('round:1:input'), []);
	assert.equal(markTimes('input').length, Number(launched));
});

for (const kind of ['slider', 'setData']) it(`five ${kind} updates: reject overlap even when the final size would match`, async t => {
	const {driver, clock, state, press} = await fixture(t, 'path', kind, {rounds: 5});
	state.delays = [1000, 1035, 3000, 4000, 5000];
	press();
	const wait = assert.rejects(driver.waitForTickRound(1), /Overlapping/);
	await clock.advance(6000);
	await wait;
	await assert.rejects(driver.finishTick(), /Overlapping/);
	assert.deepEqual(markTimes('round:1:end'), []);
	assert.deepEqual(markTimes('round:2:input'), []);
});

it('five updates: a lost final timer times out even when the host is still waiting for a round', async t => {
	const {driver, clock, state, press, control} = await fixture(t, 'path', 'setData', {rounds: 5});
	state.delays = [500, 1000, 1500, 2000];
	press();
	await clock.advance(3000);
	assert.deepEqual(markTimes('round:4:end'), [await driver.waitForTickRound(4)]);
	const waiting = assert.rejects(driver.waitForTickRound(5), /Timed out.*round 5/);
	await clock.advance(60000);
	await waiting;
	control.click(); // Failure already removed the listeners.
	assert.deepEqual(markTimes('round:5:input'), []);
	await assert.rejects(driver.finishTick(), /Timed out.*round 5/);
	await assert.rejects(driver.verifyTick('path'), /Finish the tick/);
});

it('five updates: reject a sixth click before finish, even after all five waiters settled', async t => {
	const {driver, clock, press, control} = await fixture(t, 'path', 'setData', {rounds: 5});
	press();
	await clock.advance(6000);
	await driver.waitForTickRound(5);
	control.click();
	await assert.rejects(driver.waitForTickRound(5), /Unexpected click/);
	await assert.rejects(driver.finishTick(), /Unexpected click/);
	assert.deepEqual(markTimes('round:6:input'), []);
});

for (const [name, kind, corrupt, error] of [
	['wrong slider step', 'slider', () => { document.querySelector('#height').valueAsNumber += 10; }, /height 580 at round 2/],
	['setData resized', 'setData', () => { document.querySelector('#height').valueAsNumber += 10; }, /height 560 at round 2/],
	['missing layer', 'slider', f => f.canvases[1].remove(), /Expected 2 plot layers/],
	['stale layer', 'slider', f => { f.state.sticky = true; }, /host and plot layers/],
	['transient backing change', 'setData', f => { f.canvases[1].width++; f.clock.setTimeout(() => f.canvases[1].width--, 940); }, /unchanged plot backings/],
]) it(`five updates: reject ${name} during round two`, async t => {
	const f = await fixture(t, 'raster', kind, {rounds: 5});
	f.press();
	await f.clock.advance(1100);
	await f.driver.waitForTickRound(1);
	corrupt(f);
	const finish = assert.rejects(f.driver.finishTick(), error);
	await f.clock.advance(1500);
	await finish;
	assert.deepEqual(markTimes('round:2:end'), []);
});
