// Imported into the unmodified heatmap-cells demo after navigation.
const $ = id => document.getElementById(id);
const host = $('plot'), slider = $('height'), color = $('color-scale');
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
	const ctx = canvas.getContext('2d');
	const counts = {fill: 0, drawImage: 0, putImageData: 0};
	let image, upload, partial = false, rects = 0, fractionalRects = 0, intermediateBlits = 0, uploads = 0;
	const proto = CanvasRenderingContext2D.prototype, {putImageData, drawImage} = proto;
	const rect = Path2D.prototype.rect;
	try {
		proto.putImageData = function(data, ...args) {
			uploads++;
			upload = args.length === 6 ? args.slice(-2) : [data.width, data.height];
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
			return drawImage.apply(this, args);
		};
		Path2D.prototype.rect = function(x, y, w, h) {
			rects++;
			if (!Number.isInteger(x) || !Number.isInteger(y)) fractionalRects++;
			return rect.call(this, x, y, w, h);
		};
		for (const key of Object.keys(counts)) {
			const original = ctx[key];
			ctx[key] = function (...args) {
				if (key !== 'fill' || args[0] instanceof Path2D) counts[key]++;
				if (key === 'drawImage') image = args[0];
				return Reflect.apply(original, this, args);
			};
		}
		update(kind, base);
		await frame();
	}
	finally {
		proto.putImageData = putImageData;
		proto.drawImage = drawImage;
		Path2D.prototype.rect = rect;
		for (const key of Object.keys(counts)) delete ctx[key];
	}
	const blits = counts.drawImage + counts.putImageData;
	if (!(arm === 'raster' ? blits > 0 && uploads === 1 : blits === 0 && counts.fill > 0))
		throw Error(`Expected ${arm} on the visible canvas; observed ${JSON.stringify(counts)}`);
	// The demo palette is opaque. Fractional alpha in the staging image proves the gap was active.
	if (view.endsWith('-gap')) {
		if (arm === 'path' && !(fractionalRects > 0 && rects < (view === 'zoom-gap' ? 2000 : 10000))) throw Error('Expected a zoomed, gapped path draw');
		if (arm === 'raster' && !partial) throw Error('Expected partial gap coverage in the uploaded region');
	}
	return {...counts, rects, fractionalRects, image: image ? [image.width, image.height] : null, upload, intermediateBlits};
}
