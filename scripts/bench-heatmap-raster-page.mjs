// Imported into the unmodified heatmap-cells demo after navigation.
const $ = id => document.getElementById(id);
const host = $('plot'), slider = $('height'), color = $('color-scale'), dataButton = $('set-data');
const frame = () => new Promise(requestAnimationFrame);
const base = [960, 560];
// Out on odd steps, back on even steps: 24 distinct sizes, including at the turn.
const steps = Array.from({length: 24}, (_, i) => i < 12 ? 2 * i + 1 : 48 - 2 * i);
const size = (kind, step) => [
	base[0] + (kind === 'width' || kind === 'both' ? 8 * step : 0),
	base[1] + (kind === 'height' || kind === 'both' ? 10 * step : 0),
];
let canvas;
const actual = () => [canvas.width, canvas.height]; // Attribute reads, not pixel readback or layout.

function resize([width, height]) {
	host.style.width = width + 'px';
	slider.valueAsNumber = height;
	slider.dispatchEvent(new Event('input', {bubbles: true}));
}

function update(kind, pair) {
	if (kind === 'redraw') color.dispatchEvent(new Event('change', {bubbles: true})); // Same value: plot.redraw(false, false).
	else resize(pair);
}

function checkSize(pair, observed) {
	if (pair.some((v, i) => v * devicePixelRatio !== observed[i]))
		throw Error(`Requested ${pair} CSS px at DPR ${devicePixelRatio}, got canvas ${observed}`);
}

export async function prepare(kind, view) {
	for (let i = 0; slider.disabled; i++) {
		if (i >= 300 || $('status').textContent.includes('Cannot load')) throw Error($('status').textContent);
		await new Promise(resolve => setTimeout(resolve, 50));
	}
	canvas = host.querySelector('canvas');
	resize(base);
	await frame();
	if (view !== 'full') {
		const over = host.querySelector('.u-over'), rect = over.getBoundingClientRect();
		// Same native two-axis drag in each arm. Keep the fixture but expose large cells.
		const x = Math.round(rect.left + .43 * rect.width), y = Math.round(rect.top + .3 * rect.height);
		const [w, h] = view === 'mid-gap' ? [48, 140] : [14, 60];
		for (const [type, dx, dy] of [['mousedown', 0, 0], ['mousemove', w, h], ['mouseup', w, h]]) {
			(type === 'mousedown' ? over : document).dispatchEvent(new MouseEvent(type, {bubbles: true,
				clientX: x + dx, clientY: y + dy, movementX: dx, movementY: dy, button: 0}));
		}
		over.dispatchEvent(new MouseEvent('mouseleave'));
		const gap = $('cell-gap');
		gap.value = view === 'mid-gap' ? '0.25' : view === 'zoom-gap' ? '0.5' : '0';
		gap.dispatchEvent(new Event('input', {bubbles: true}));
		await frame();
	}
	for (const step of [3, 8, 4, 0]) {
		update(kind, size(kind, step));
		await frame();
	}
	checkSize(base, actual());
	const controls = Object.fromEntries(['dataset', 'y-scale', 'color-scale', 'color-count', 'cell-gap'].map(id => [id, $(id).value]));
	const status = $('status').textContent;
	const cellsAndColumns = `${(246053).toLocaleString()} cells · 2569`;
	if (controls.dataset !== 'synthetic' || !status.startsWith(cellsAndColumns + ' ')) throw Error(`Unexpected dataset: ${status}`);
	return {controls, status, cellsAndColumns, base, viewport: [innerWidth, innerHeight], dpr: devicePixelRatio};
}

export async function sweep(kind) {
	const expected = steps.map(step => size(kind, step));
	const observed = [], timestamps = [], submitMs = [];
	await frame();
	timestamps.push(performance.now());
	for (const pair of expected) {
		const start = performance.now();
		update(kind, pair);
		await Promise.resolve(); // uPlot queues its commit in a microtask; not a GPU fence.
		submitMs.push(performance.now() - start);
		await frame();
		timestamps.push(performance.now());
		observed.push(actual());
	}
	return {expected, observed, timestamps, submitMs};
}

// One extra draw, AFTER CPU and memory collection. Don't infer the renderer from the URL or module requests.
export async function verify(arm, kind, view) {
	if (arm === 'raster' && typeof (await import('/demos/lib/heatmapRasterPlugin.js')).heatmapRasterPlugin !== 'function')
		throw Error('Missing heatmapRasterPlugin export');
	return verifyUplot(arm, view, async () => { update(kind, base); await frame(); });
}

async function verifyUplot(arm, view, redraw) {
	const ctx = canvas.getContext('2d');
	const counts = {fill: 0, drawImage: 0, putImageData: 0};
	let image, upload, partial = false, rects = 0, fractionalRects = 0, intermediateBlits = 0, uploads = 0;
	const proto = CanvasRenderingContext2D.prototype, {putImageData, drawImage} = proto;
	const rect = Path2D.prototype.rect;
	const pathRects = new WeakMap(), freshPixels = new WeakSet();
	let filledRects = 0, freshBlits = 0;
	try {
		proto.putImageData = function(data, ...args) {
			uploads++;
			upload = args.length === 6 ? args.slice(-2) : [data.width, data.height];
			if (upload.every(v => v > 0)) freshPixels.add(this.canvas);
			if (view.endsWith('-gap')) {
				const [w, h] = upload;
				for (let y = 0; y < h && !partial; y++) for (let x = 0; x < w; x++) {
					const a = data.data[4 * (y * data.width + x) + 3];
					if (a > 0 && a < 255) { partial = true; break; }
				}
			}
			return putImageData.call(this, data, ...args);
		};
		proto.drawImage = function(...args) {
			if (this !== ctx) intermediateBlits++;
			if (freshPixels.has(args[0])) {
				if (this === ctx) freshBlits++;
				else freshPixels.add(this.canvas); // A staging upload can reach the plot via a strip-blit canvas.
			}
			return drawImage.apply(this, args);
		};
		Path2D.prototype.rect = function(x, y, w, h) {
			rects++;
			pathRects.set(this, (pathRects.get(this) ?? 0) + 1);
			if (!Number.isInteger(x) || !Number.isInteger(y)) fractionalRects++;
			return rect.call(this, x, y, w, h);
		};
		for (const key of Object.keys(counts)) {
			const original = ctx[key];
			ctx[key] = function (...args) {
				if (key !== 'fill' || args[0] instanceof Path2D) counts[key]++;
				if (key === 'fill') filledRects += pathRects.get(args[0]) ?? 0;
				if (key === 'drawImage') image = args[0];
				return Reflect.apply(original, this, args);
			};
		}
		await redraw();
	}
	finally {
		proto.putImageData = putImageData;
		proto.drawImage = drawImage;
		Path2D.prototype.rect = rect;
		for (const key of Object.keys(counts)) delete ctx[key];
	}
	const blits = counts.drawImage + counts.putImageData;
	if (!(arm === 'raster' ? blits > 0 && uploads === 1 : blits === 0 && counts.fill > 0))
		throw Error(`Expected ${arm} on the visible canvas; observed ${JSON.stringify({...counts, uploads, freshBlits, filledRects})}`);
	// The demo palette is opaque. Fractional alpha in the staging image proves the gap was active.
	if (view.endsWith('-gap')) {
		if (arm === 'path' && !(fractionalRects > 0 && rects < (view === 'zoom-gap' ? 2000 : 10000))) throw Error('Expected a zoomed, gapped path draw');
		if (arm === 'raster' && !partial) throw Error('Expected partial gap coverage in the uploaded region');
	}
	return {...counts, rects, filledRects, fractionalRects, image: image ? [image.width, image.height] : null, upload, uploads, intermediateBlits, freshBlits};
}

// One isolated keyboard activation per fresh page. Never set plot height here: uPlot sizes its
// chart in the input handler; SwiftPlot sets host height there, then observes its child.
const nextHeight = base[1] + 10;
const layers = () => Array.from(host.querySelectorAll('canvas'));
const backing = c => [c.width, c.height];
const cssSize = el => {
	const {width, height} = el.getBoundingClientRect();
	return [width, height];
};

function tickOutput(height) {
	const output = {height: slider.valueAsNumber, label: $('height-value').textContent, host: cssSize(host),
		canvases: layers().map(c => ({role: c.getAttribute('role'), css: cssSize(c), backing: backing(c)}))};
	const cssMatches = ([w, h]) => w === base[0] && h === height;
	if (output.height !== height || output.label !== height + 'px' || !cssMatches(output.host) || !output.canvases.length ||
		output.canvases.some(c => !cssMatches(c.css) || c.backing.some((v, i) => v !== c.css[i] * devicePixelRatio)))
		throw Error(`Expected ${base[0]}x${height} on the host and plot layers at DPR ${devicePixelRatio}: ${JSON.stringify(output)}`);
	return output;
}

async function settledTick(height, raf, fixedLayers, signal) {
	// The first rAF may precede ResizeObserver, the second a paint queued by that observer.
	// Use the same three frame opportunities for every arm; don't force layout to poll for readiness.
	for (let i = 0; i < 3; i++) {
		const timestamp = await frame();
		const now = performance.now();
		signal?.throwIfAborted();
		if (raf || fixedLayers != null) {
			const backings = layers().map(backing);
			if (fixedLayers != null && (backings.length !== fixedLayers || backings.some(pair => pair.some((v, i) => v !== base[i] * devicePixelRatio))))
				throw Error(`Expected unchanged plot backings during setData: ${JSON.stringify(backings)}`);
			if (raf) raf.push({timestamp, now, backings});
		}
	}
	return tickOutput(height);
}

let action, pendingTick, finished;
export async function prepareTick(arm, kind, rounds = 1) {
	if (rounds !== 1 && rounds !== 5) throw Error('Tick rounds must be 1 or 5');
	if (pendingTick || !['slider', 'setData'].includes(kind) || !['path', 'raster', 'swiftplot'].includes(arm))
		throw Error(`Cannot prepare ${arm}/${kind} tick`);
	const setData = kind === 'setData', control = setData ? dataButton : slider;
	const target = rounds === 1 ? control : $(control.id + '-5');
	if (!target) throw Error(`Missing #${control.id}-5 launcher`);
	for (let i = 0; slider.disabled || control.disabled || target.disabled; i++) {
		if (i >= 300 || $('status').textContent.includes('Cannot load')) throw Error($('status').textContent);
		await new Promise(resolve => setTimeout(resolve, 50));
	}
	const swift = arm === 'swiftplot', status = $('status').textContent;
	const controls = Object.fromEntries(['height', 'color-scale', 'dataset', 'y-scale', 'color-count', 'cell-gap']
		.filter(id => $(id)).map(id => [id, $(id).value]));
	const cellsAndColumns = `${(246053).toLocaleString()} cells · 2569`;
	if (!status.startsWith(cellsAndColumns + ' ') || controls['color-scale'] !== 'linear' ||
		(swift ? controls.dataset != null || !status.endsWith('× 169 grid · UTC time / logarithmic latency') :
			controls.dataset !== 'synthetic' || controls['y-scale'] !== 'log' || controls['cell-gap'] !== '0' || controls['color-count'] !== '24'))
		throw Error(`Unexpected ${arm}/${kind} fixture: ${status}, ${JSON.stringify(controls)}`);
	if (slider.type !== 'range' || slider.step !== '10' || slider.valueAsNumber !== base[1]) throw Error('Expected #height at 560, step 10');
	await document.fonts.ready;
	let initial, fixedLayers;
	if (setData) {
		// Normalize width once, before warm-up. uPlot listens on window; SwiftPlot observes the host.
		host.style.width = base[0] + 'px';
		if (!swift) window.dispatchEvent(new Event('resize'));
		fixedLayers = (await settledTick(base[1])).canvases.length;
		control.focus({preventScroll: true});
		control.click();
		initial = await settledTick(base[1], null, fixedLayers);
	}
	else {
		for (const height of [base[1], nextHeight, base[1]]) {
			resize([base[0], height]);
			initial = await settledTick(height);
		}
	}
	if (!setData || target !== control) target.focus({preventScroll: true});
	if (document.activeElement !== target || target.disabled) throw Error(`Could not focus enabled #${target.id}`);
	if (!swift) {
		canvas = host.querySelector('.uplot canvas');
		if (!canvas) throw Error('Missing uPlot drawing canvas');
	}
	const height = setData ? base[1] : base[1] + rounds * 10;
	action = {arm, kind, rounds, target, control, height, fixedLayers, layerCount: initial.canvases.length,
		key: setData || rounds === 5 ? 'Enter' : 'ArrowRight', event: setData ? 'click' : 'input'};
	finished = false;
	const identity = {dataset: 'synthetic', seed: 1, xGapProbability: 0.02, cells: 246053, columns: 2569, rows: 169,
		view: 'full', yScale: 'log', colorScale: color.value, colorDomain: [$('color-min').textContent, $('color-max').textContent], base, nextHeight: height};
	return {identity, controls, status, initial, viewport: [innerWidth, innerHeight], dpr: devicePixelRatio};
}

let readKeyTiming;
function observeKeydown(target, keyStart) {
	if (!globalThis.PerformanceObserver?.supportedEntryTypes?.includes('event')) return;
	let observer, timing = null;
	const collect = entries => {
		// Both timestamps use the document's performance time origin. Never pick the
		// nearest event: another key, a keyup or a different target is not this tick.
		const at = keyStart();
		if (at == null || timing) return;
		const entry = entries.find(e => e.entryType === 'event' && e.name === 'keydown' && e.target === target && e.startTime === at);
		if (entry) {
			const {name, startTime, duration, processingStart, processingEnd, interactionId} = entry;
			timing = {name, target: '#' + target.id, startTime, duration, processingStart, processingEnd, interactionId: interactionId ?? null};
		}
	};
	try {
		observer = new PerformanceObserver(list => collect(list.getEntries()));
		observer.observe({type: 'event', durationThreshold: 16}); // Minimum observable threshold; no buffered history.
	}
	catch { observer?.disconnect(); return; } // Optional metric, independent of CDP tracing.
	return () => {
		if (observer) {
			collect(observer.takeRecords());
			observer.disconnect();
			observer = null;
		}
		return timing;
	};
}

// Read after finishTick AND the host drain: delivery can follow the measured rAFs.
// duration is the browser's 8-ms-rounded Event Timing duration, not handler time.
// Unsupported, below threshold or no exact match => null, not a zero-latency sample.
export function readTickEventTiming() { return readKeyTiming?.() ?? null; }

const metadata = e => ({type: e.type, trusted: e.isTrusted, target: '#' + e.target.id, timeStamp: e.timeStamp, height: slider.valueAsNumber});
const keyMetadata = e => ({...metadata(e), key: e.key, code: e.code, keyCode: e.keyCode, repeat: e.repeat});
const timings = (inputAt, commitAt, raf) => ({inputAt, commitAt, submitMs: commitAt - inputAt, raf,
	inputToFirstRafMs: raf[0].now - inputAt, inputToLastRafMs: raf.at(-1).now - inputAt,
	rafIntervalsMs: raf.slice(1).map((r, i) => r.timestamp - raf[i].timestamp)});

// Register now; the host must be free to send Input.dispatchKeyEvent before finishTick().
export function armTick() {
	if (!action || pendingTick || finished || action.target.disabled || document.activeElement !== action.target || slider.valueAsNumber !== base[1])
		throw Error('Prepare and focus the control at 960x560 before arming a single tick');
	if (action.rounds === 5) return armTickBatch();
	const {target, kind, key, event, height, fixedLayers} = action;
	const focused = e => e.target === target && document.activeElement === target && !target.disabled;
	const events = new AbortController(), {signal} = events;
	const counts = {keydown: 0, input: 0, change: 0};
	let keydown, input, inputAt, trustedKeyAt;
	readTickEventTiming(); // Release an unread observer if this page is reused.
	readKeyTiming = observeKeydown(target, () => trustedKeyAt);
	document.addEventListener('keydown', e => {
		counts.keydown++;
		keydown = keyMetadata(e);
		if (e.isTrusted && focused(e) && e.key === key && e.code === key && !e.repeat) trustedKeyAt = e.timeStamp;
	}, {capture: true, signal});
	if (event === 'click') {
		counts.click = 0;
		slider.addEventListener('input', () => counts.input++, {capture: true, signal});
	}
	document.addEventListener(event, e => {
		if (counts[event]++ === 0 && trustedKeyAt != null && e.isTrusted && focused(e) && (event !== 'click' || e.detail === 0))
			inputAt = performance.mark('heatmap:tick:input').startTime;
		input = metadata(e);
		if (event === 'click') input.detail = e.detail;
	}, {capture: true, signal});
	slider.addEventListener('change', () => counts.change++, {capture: true, signal});
	// Register AFTER the demo's target listener. A microtask queued from *capture* could
	// run before the native activation handler, let alone uPlot's queued commit.
	const commit = new Promise(resolve => target.addEventListener(event, () => queueMicrotask(() => resolve(performance.now())), {once: true, signal}));
	const done = commit.then(async commitAt => {
		const raf = [];
		const output = await settledTick(height, raf, fixedLayers);
		return {kind, keydown, input, output, counts, ...timings(inputAt, commitAt, raf)};
	});
	done.catch(() => {}); // CDP may not call finishTick until after a failed tick. Preserve the rejection for it.
	pendingTick = {events, done};
}

function armTickBatch() {
	const {kind, target, control, event, rounds, fixedLayers, layerCount} = action;
	const events = new AbortController(), {signal} = events;
	const updates = [], settled = Array.from({length: rounds}, () => Promise.withResolvers());
	for (const {promise} of settled) promise.catch(() => {}); // The host may arrive after a failure.
	const counts = {keydown: 0, click: 0, input: 0, change: 0};
	let keydown, launchEvent, input, inputAt, current, error;
	readTickEventTiming();
	readKeyTiming = observeKeydown(target, () => keydown?.timeStamp);

	// Bound both a missing timer event and a stalled rAF, even if finishTick is never called.
	const timeout = setTimeout(() => fail(Error(`Timed out waiting for #${target.id} round ${updates.length + 1}`)), 15000);
	function fail(reason) {
		if (error) return;
		error = reason;
		clearTimeout(timeout);
		events.abort();
		readTickEventTiming();
		readKeyTiming = null;
		for (const round of settled) round.reject(error);
	}

	function capture(e) {
		counts[e.type]++;
		if (e.type === 'keydown' || (e.type === 'click' && e.target === target)) {
			const focused = e.target === target && document.activeElement === target && !target.disabled;
			const valid = e.type === 'keydown' ? !keydown && e.key === 'Enter' && e.code === 'Enter' && e.keyCode === 13 && !e.repeat :
				keydown && !input && e.detail === 0;
			if (!valid || !focused || !e.isTrusted || slider.valueAsNumber !== base[1])
				return fail(Error(`Expected one trusted Enter and native click on focused #${target.id}`));
			if (e.type === 'keydown') keydown = keyMetadata(e);
			else {
				inputAt = performance.mark('heatmap:tick:input').startTime;
				launchEvent = e;
				input = {...metadata(e), detail: e.detail};
			}
			return;
		}

		const round = updates.length + 1;
		// A timer cannot dispatch its update inside the launcher's own click dispatch.
		if (!launchEvent || launchEvent.eventPhase !== Event.NONE || e.type !== event || e.target !== control || e.isTrusted || round > rounds)
			return fail(Error(`Unexpected ${e.type} on #${e.target.id} waiting for #${control.id} round ${round}`));
		if (current) return fail(Error(`Overlapping #${control.id} update before round ${round} settled`));
		const height = kind === 'slider' ? base[1] + round * 10 : base[1];
		if (slider.valueAsNumber !== height) return fail(Error(`Expected height ${height} at round ${round} input`));
		const mark = `heatmap:tick:round:${round}`;
		current = {round, height, mark, inputAt: performance.mark(mark + ':input').startTime, input: metadata(e)};
	}
	for (const type of Object.keys(counts)) document.addEventListener(type, capture, {capture: true, signal});

	// Listen after the real control handler, not the launcher or the document capture listener.
	control.addEventListener(event, () => queueMicrotask(async () => {
		if (error) return;
		try {
			const commitAt = performance.now(), raf = [];
			const {round, height, mark, inputAt, input} = current;
			const output = await settledTick(height, raf, fixedLayers, signal);
			if (error) return;
			if (output.canvases.length !== layerCount || raf.some(r => r.backings.length !== layerCount))
				throw Error(`Expected ${layerCount} plot layers during round ${round}`);
			const endAt = performance.mark(mark + ':end').startTime;
			updates.push({round, input, output, ...timings(inputAt, commitAt, raf), endAt});
			current = null;
			if (round === rounds) clearTimeout(timeout);
			settled[round - 1].resolve(endAt);
		}
		catch (err) { fail(err); }
	}), {signal});

	async function wait(n) {
		const endAt = await settled[n - 1].promise;
		if (error) throw error; // A later unexpected event also invalidates an already settled batch.
		return endAt;
	}
	pendingTick = {events, wait, async batch() {
		await wait(rounds);
		return {kind, rounds, keydown, input, counts, inputAt, updates, output: updates.at(-1).output,
			intervalsMs: updates.slice(1).map((u, i) => u.inputAt - updates[i].inputAt)};
	}};
}

export async function waitForTickRound(n) {
	if (!pendingTick?.wait || !Number.isInteger(n) || n < 1 || n > action.rounds) throw Error(`No armed batch round ${n}`);
	return pendingTick.wait(n);
}

export async function finishTick() {
	if (!pendingTick) throw Error('No tick armed');
	const {key, event, target, height} = action;
	const {events, done} = pendingTick;
	let timer;
	try {
		if (pendingTick.batch) {
			const batch = await pendingTick.batch();
			finished = true;
			return batch;
		}
		const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(Error(`Timed out waiting for #${target.id} ${event} and rAFs`)), 5000); });
		const tick = await Promise.race([done, timeout]);
		const {counts, keydown, input} = tick;
		if (counts.keydown !== 1 || keydown.height !== base[1] || counts[event] !== 1 || tick.inputAt == null || input.height !== height ||
			(event === 'click' && (counts.input !== 0 || counts.change !== 0)))
			throw Error(`Expected one trusted ${key} and ${event} on focused #${target.id}: ${JSON.stringify({keydown, input, counts})}`);
		finished = true;
		return tick;
	}
	catch (error) {
		readTickEventTiming();
		readKeyTiming = null;
		throw error;
	}
	finally {
		clearTimeout(timer);
		events.abort();
		pendingTick = null;
	}
}

// Call AFTER the host's drain/end mark and resource counters. Verify a real redraw, not a URL.
export async function verifyTick(arm) {
	if (!finished || pendingTick || arm !== action.arm) throw Error('Finish the tick before verification');
	tickOutput(action.height);
	const redraw = async () => {
		if (action.kind === 'setData') dataButton.click();
		else resize(base);
		return settledTick(base[1], null, action.fixedLayers);
	};
	if (arm === 'swiftplot') return verifySwiftplot(redraw);
	const evidence = await verifyUplot(arm, 'full', redraw);
	// The full seeded fixture paints thousands of rectangles. Axis/clip work and fills
	// of cached paths do not prove a rebuild; nor does a blit from a stale surface.
	if (arm === 'path' ? evidence.filledRects <= 1000 : evidence.freshBlits === 0)
		throw Error(`Expected fresh ${arm} heatmap draw: ${JSON.stringify(evidence)}`);
	return evidence;
}

async function verifySwiftplot(redraw) {
	// SwiftPlot 0.8.0 uploads the winner grid into an OffscreenCanvas, then stretches it
	// into the plot area of a DOM canvas. The source is NOT a chart-sized backing store.
	const off = OffscreenCanvasRenderingContext2D.prototype, dom = CanvasRenderingContext2D.prototype;
	const {putImageData} = off, {drawImage} = dom, uploads = new Map(), blits = [];
	try {
		off.putImageData = function(image, ...args) {
			uploads.set(this.canvas, args.length === 6 ? args.slice(-2) : [image.width, image.height]);
			return putImageData.call(this, image, ...args);
		};
		dom.drawImage = function(source, ...dest) {
			if (uploads.has(source) && host.contains(this.canvas)) {
				blits.push({layer: layers().indexOf(this.canvas), backing: backing(this.canvas),
					image: backing(source), upload: uploads.get(source), dest});
			}
			return drawImage.call(this, source, ...dest);
		};
		const output = await redraw();
		// SwiftPlot multiplies the CSS plot rect by DPR before heatmap.prepare(). The
		// blit's dest is already in backing pixels: dense X snaps to pixel edges,
		// while Y stretches one texel per row. Do not scale dw/dh by DPR again.
		const valid = blits.some(({layer, backing: [w, h], image, upload, dest: [x, y, dw, dh]}) =>
			layer >= 0 && w === base[0] * devicePixelRatio && h === base[1] * devicePixelRatio &&
			x >= -1 && y >= -1 && x + dw <= w + 1 && y + dh <= h + 1 && dw > 0 && dh > 0 &&
			image[0] === Math.min(2569, Math.round(dw)) && image[1] === Math.min(169, Math.round(dh)) &&
			upload.every((v, i) => v === image[i]));
		if (!valid) throw Error(`Expected a SwiftPlot grid upload and visible blit: ${JSON.stringify(blits)}`);
		return {uploads: uploads.size, blits, output};
	}
	finally {
		off.putImageData = putImageData;
		dom.drawImage = drawImage;
	}
}
