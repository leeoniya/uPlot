// Node: node scripts/bench-heatmap-grid.mjs; Firefox: node scripts/bench-heatmap-grid-browser.mjs
import { generatedBounds, sparseFrame } from './bench-heatmap-frames.mjs';
import { heatmapPlugin } from '../demos/lib/heatmapPlugin.js';

const assert = (ok, message) => { if (!ok) throw new Error(message); };
const median = a => [...a].sort((a, b) => a - b)[a.length >> 1];
const xStep = 60000;
const colors = (() => {
	const rgb = ['5e4fa2', '3288bd', '66c2a5', 'abdda4', 'e6f598', 'ffffbf', 'fee08b', 'fdae61', 'f46d43', 'd53e4f', '9e0142'].map(h => [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)));
	return Array.from({ length: 32 }, (_, i) => {
		const t = i / 31 * (rgb.length - 1), lo = Math.min(Math.floor(t), rgb.length - 2);
		return `rgb(${rgb[lo].map((v, c) => Math.round(v + (rgb[lo + 1][c] - v) * (t - lo))).join(',')})`;
	});
})();
const lut = new Array(3845);
for (let i = 0; i < 32; i++) lut.fill(i, i == 0 ? 0 : (2 * i - 1) ** 2, (2 * i + 1) ** 2);

function fixtures(frames, quick) {
	const f = frames.find(f => f.schema.meta?.type == 'heatmap-cells');
	const {bounds: generated, step} = generatedBounds(f);
	assert(generated[0].length > 0 && step == xStep, 'Expected nonempty generated cells with a one-minute interval');
	let seed = 0x51f15e;
	const size = quick ? 128 : 1000;
	const synthetic = [[], [], [], []], edges = Array.from({ length: size + 1 }, (_, i) => 2 ** (i / 32));
	for (let col = 0; col < size; col++) for (let j = 0; j < size / 4; j++) {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		const row = j * 4 + Math.floor(seed / 2 ** 32 * 4);
		synthetic[0].push((col + 1) * xStep); synthetic[1].push(edges[row]); synthetic[2].push(edges[row + 1]); synthetic[3].push(1 + seed % 1000);
	}
	return [['generated-160-columns', generated], [`synthetic-${size}x${size}`, synthetic]].map(([name, cells]) => {
		const [xs, lo, hi, counts] = cells;
		let minY = Infinity, maxY = -Infinity, minCount = Infinity, maxCount = -Infinity;
		for (let i = 0; i < xs.length; i++) {
			minY = Math.min(minY, lo[i]); maxY = Math.max(maxY, hi[i]);
			minCount = Math.min(minCount, counts[i]); maxCount = Math.max(maxCount, counts[i]);
		}
		const step = Math.log(hi[0]) - Math.log(lo[0]), origin = Math.log(minY);
		for (let i = 0; i < xs.length; i++) {
			const row = (Math.log(lo[i]) - origin) / step;
			assert(Math.abs(row - Math.round(row)) < 1e-6 && Math.abs((Math.log(hi[i]) - Math.log(lo[i])) / step - 1) < 1e-6, `${name}: unaligned Y ${i}`);
			assert((xs[i] - xs[0]) % xStep == 0 && (i == 0 || xs[i] > xs[i - 1] || xs[i] == xs[i - 1] && lo[i] > lo[i - 1]), `${name}: unsorted/unaligned X/Y ${i}`);
			assert(Number.isFinite(counts[i]) && counts[i] > 0, `${name}: invalid count ${i}`);
		}
		const scale = 3844 / (maxCount - minCount || 1);
		return { name, frame: sparseFrame(cells, xStep), data: [null, cells], minY, maxY, step, colorDomain: [minCount, maxCount], baselineColorIdx: count => lut[Math.floor((count - minCount) * scale)] };
	});
}

// Timed Node paths retain only scalar checksums, never per-cell records.
class ChecksumPath {
	constructor() { this.count = this.sum = 0; }
	rect(x, y, w, h) { this.count++; this.sum += x + y * 3 + w * 5 + h * 7; }
}
class RawPath {
	constructor() { this.raw = []; }
	rect(...rect) { this.raw.push(...rect); }
}
function stubContext(raw = null) {
	return { checksum: 0, save() {}, restore() {}, fill(path) {
		if (raw) raw[colors.indexOf(this.fillStyle)] = path.raw;
		else this.checksum += path.sum * (colors.indexOf(this.fillStyle) + 1) + path.count;
	} };
}
function setup(factory, fixture, display, dpr, ctx, clipped = false) {
	const xs = fixture.data[1][0], fullX = [xs[0] - xStep, xs.at(-1)];
	const fullY = display == 'log' ? [2 ** Math.floor(Math.log2(fixture.minY)), 2 ** Math.ceil(Math.log2(fixture.maxY))] : [0, fixture.maxY];
	const fwd = display == 'log' ? Math.log : display == 'asinh' ? v => Math.asinh(v / fixture.minY) : v => v;
	const bwd = display == 'log' ? Math.exp : display == 'asinh' ? v => Math.sinh(v) * fixture.minY : v => v;
	const crop = ([a, b]) => clipped ? [a + (b - a) * .173, a + (b - a) * .827] : [a, b];
	const ranges = { x: crop(fullX), y: crop(fullY.map(fwd)) };
	const listeners = {}, opts = { series: [{}, { show: true }], cursor: {} };
	let hover = null;
	// The Flatbush snapshot predates built-in color scales; its original lookup also drives the oracle.
	const working = factory === heatmapPlugin;
	const options = working ? {colorScale: 'sqrt', colorDomain: fixture.colorDomain} : {xSize: xStep, colorIdx: fixture.baselineColorIdx};
	const plugin = factory({ colors, ...options, onHover: (u, id) => { hover = id; } });
	const u = { data: working ? null : fixture.data, setData(data) { this.data = data; },
		axes: [], scales: { y: { distr: display === 'log' ? 3 : display === 'asinh' ? 4 : 1, log: 2 } },
		width: 1100, height: 800, series: opts.series, ctx, pxRatio: dpr, cursor: { left: -10, top: -10, idxs: [] },
		over: { style: {}, addEventListener: (n, fn) => { listeners[n] = fn; }, removeEventListener: n => { delete listeners[n]; } },
		valToPos(value, key, canvas = false) {
			const [a, b] = ranges[key], t = ((key == 'y' ? fwd(value) : value) - a) / (b - a);
			const size = key == 'x' ? u.bbox.width : u.bbox.height, offset = key == 'x' ? u.bbox.left : u.bbox.top;
			const pos = (key == 'x' ? t : 1 - t) * size;
			return canvas ? offset + pos : pos / dpr;
		},
		posToVal(pos, key, canvas = false) {
			const [a, b] = ranges[key], size = key == 'x' ? u.bbox.width : u.bbox.height, offset = key == 'x' ? u.bbox.left : u.bbox.top;
			const t = (canvas ? pos - offset : pos * dpr) / size, value = a + (key == 'x' ? t : 1 - t) * (b - a);
			return key == 'y' ? bwd(value) : value;
		},
		setCursor(cursor) { Object.assign(u.cursor, cursor); u.cursor.idxs[1] = opts.cursor.dataIdx(u); plugin.hooks.setCursor(u); },
	};
	const resize = height => {
		const half = v => Math.round(v * dpr * 2) / 2;
		u.bbox = { left: half(53.25), top: half(17.25), width: half(959.25), height: half(height) };
		u.over.style.left = `${u.bbox.left / dpr}px`; u.over.style.top = `${u.bbox.top / dpr}px`;
	};
	resize(479.25); plugin.opts(u, opts); plugin.hooks.init(u, opts);
	const prepare = working ? () => plugin.setFrame(fixture.frame) : () => plugin.hooks.setData(u);
	return { u, opts, resize, prepare, draw: () => plugin.hooks.draw(u),
		enter: () => listeners.mouseenter?.({ target: u.over }), leave: () => listeners.mouseleave?.(),
		hover: (x, y) => { u.setCursor({ left: (x - u.bbox.left) / dpr, top: (y - u.bbox.top) / dpr }); return { id: hover, box: { ...opts.cursor.points.bbox() } }; },
		destroy: () => plugin.hooks.destroy(u) };
}

function oracle(fixture, u, working) {
	const raw = Array.from({ length: 32 }, () => []), ids = Array.from({ length: 32 }, () => []), bounds = [];
	const [xs, lo, hi, counts] = fixture.data[1], b = u.bbox;
	// The snapshot rounds every edge. The sparse renderer keeps subpixel bins and
	// clips at the fractional plot boundary. Compute expected edges outside timing.
	function projectAxis(key, offset, size) {
		const clip = p => Math.max(offset, Math.min(offset + size, p));
		if (!working) return v => clip(Math.round(u.valToPos(v, key, true)));
		const {start, bins, step, factor, align} = fixture.frame.grid[key];
		const first = align === -1 ? start - step : start;
		const pixels = Array.from({length: bins + 1}, (_, i) => u.valToPos(step ? first + i * step : first * factor ** i, key, true));
		const snap = pixels.every((p, i) => i === 0 || clip(p) === clip(pixels[i - 1]) || Math.abs(p - pixels[i - 1]) >= 1);
		return v => {
			const p = pixels[Math.round(step ? (v - first) / step : Math.log(v / first) / Math.log(factor))];
			return clip(snap && p > offset && p < offset + size ? Math.round(p) : p);
		};
	}
	const px = projectAxis('x', b.left, b.width), py = projectAxis('y', b.top, b.height);
	for (let id = 0; id < xs.length; id++) {
		const x0 = px(xs[id] - xStep), x1 = px(xs[id]);
		const y0 = py(hi[id]), y1 = py(lo[id]);
		if (x1 > x0 && y1 > y0) {
			const color = fixture.baselineColorIdx(counts[id]);
			const rects = raw[color], last = rects.length - 4, prev = ids[color].at(-1);
			// Paint can merge adjacent rows; hover must still return the individual source cell.
			if (working && last >= 0 && xs[prev] === xs[id] && hi[prev] === lo[id]) {
				rects[last + 3] += rects[last + 1] - y0;
				rects[last + 1] = y0;
				ids[color][ids[color].length - 1] = id;
			}
			else { rects.push(x0, y0, x1 - x0, y1 - y0); ids[color].push(id); }
			bounds.push([id, x0, y0, x1, y1]);
		}
	}
	return { raw, ids, bounds };
}
function fingerprint(raw) {
	let hash = 2166136261;
	return raw.map((values, color) => {
		for (const v of [color, values.length]) hash = Math.imul(hash ^ v, 16777619) >>> 0;
		for (const v of values) hash = Math.imul(hash ^ (v * 2), 16777619) >>> 0;
		return { count: values.length / 4, checksum: hash.toString(16) };
	});
}
function validate(factories, fixture, display, dpr, clipped) {
	const saved = globalThis.Path2D, failures = [], raw = factories.map(() => []);
	const fail = details => { if (failures.length < 8) failures.push(details); };
	globalThis.Path2D = RawPath;
	const states = factories.map((factory, i) => setup(factory, fixture, display, dpr, stubContext(raw[i]), clipped));
	let geometryMismatches = 0, hoverMismatches = 0, probes = [];
	try {
		for (const s of states) { s.prepare(); s.draw(); s.enter(); }
		const b = states[0].u.bbox, visible = [];
		for (let impl = 0; impl < states.length; impl++) {
			const expected = oracle(fixture, states[impl].u, impl === 1);
			assert(expected.bounds.length > 0, `${fixture.name}: no visible cells in ${display} validation`);
			visible.push(expected.bounds.length);
			for (let c = 0; c < 32; c++) {
				const actual = raw[impl][c], wanted = expected.raw[c];
				for (let p = 0; p < Math.max(actual.length, wanted.length); p += 4) {
					if ([0, 1, 2, 3].some(k => !(Math.abs(actual[p + k] - wanted[p + k]) < 1e-8))) {
						geometryMismatches++; fail({ kind: 'rect', impl, color: c, sourceID: expected.ids[c][p / 4], actual: actual.slice(p, p + 4), expected: wanted.slice(p, p + 4) });
					}
				}
			}
			probes = [];
			for (let i = 0; i < 8; i++) {
				const [, x0, y0, x1, y1] = expected.bounds[Math.floor(i * (expected.bounds.length - 1) / 7)];
				const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
				probes.push([cx, cy], [x0, cy], [x1, cy], [cx, y0], [cx, y1], [x0, y0], [x1, y1], [x0 - 1e-6, cy], [cx, y1 + 1e-6]);
			}
			probes.push([b.left - 1, b.top], [b.left, b.top], [b.left + b.width, b.top + b.height]);
			for (let i = 0; i < 16; i++) probes.push([b.left + b.width * (i + .37) / 16, b.top + b.height * ((i * 7) % 16 + .61) / 16]);
			for (const [x, y] of probes) {
				let winner = null;
				for (const cell of expected.bounds) if (x >= cell[1] && y >= cell[2] && x <= cell[3] && y <= cell[4]) winner = cell;
				const id = winner?.[0] ?? null;
				const box = winner ? { left: (winner[1] - b.left) / dpr, top: (winner[2] - b.top) / dpr, width: (winner[3] - winner[1]) / dpr, height: (winner[4] - winner[2]) / dpr } : { left: -10, top: -10, width: 0, height: 0 };
				const actual = states[impl].hover(x, y);
				if (actual.id !== id || Object.keys(box).some(k => !(Math.abs(actual.box[k] - box[k]) < 1e-8))) {
					hoverMismatches++; fail({ kind: 'hover', impl, x, y, actual, expected: { id, box }, source: id == null ? null : fixture.data[1].map(a => a[id]) });
				}
			}
		}
		return { dpr, clipped, bbox: b, probesPerRenderer: probes.length, visible, geometryMismatches, hoverMismatches, failures,
			passed: geometryMismatches + hoverMismatches == 0, colors: raw.map(fingerprint) };
	}
	finally { states.forEach(s => s.destroy()); globalThis.Path2D = saved; }
}

export function runBenchmark(baselineFactory, frames, metadata = {}, quick = false) {
	const browser = typeof document != 'undefined', saved = globalThis.Path2D, start = performance.now();
	const warmup = quick ? 1 : 3, samples = quick ? 1 : 9;
	const report = { metadata, environment: { runtime: browser ? navigator.userAgent : process.version, renderer: browser ? 'real Canvas/Path2D submissions, not presentation' : 'checksum Path2D stub; no rendering' },
		protocol: { warmup, samples, alternatingOrder: true, timedDpr: 1, validationDpr: [1, 2], xStep, syntheticSeed: '0x51f15e', synthetic: `Square ${quick ? 128 : 1000}-bin grid; one row per group of four; 2**(1/32) edges`,
			notes: 'Compares whole renderers, not just their indexes. Preparation times sparse setFrame on a bound mock versus the positional Flatbush setData hook; neither paints. Redraw inside includes the old index finish; redraw outside excludes it. Resize changes the mock bbox and draws, not uPlot layout. Both use the same 32 colors and sqrt count domain; snapping and batching differ. No validation, clear or readback timed; GC included.' }, cases: [] };
	const factories = [baselineFactory, heatmapPlugin];
	try {
		for (const fixture of fixtures(frames, quick)) for (const display of ['log', 'linear', 'asinh']) {
			const validation = [1, 2].flatMap(dpr => [false, true].map(clipped => validate(factories, fixture, display, dpr, clipped)));
			globalThis.Path2D = browser ? saved : ChecksumPath;
			const states = factories.map(factory => {
				let ctx;
				if (browser) { const canvas = document.createElement('canvas'); canvas.width = 1100; canvas.height = 800; document.body.append(canvas); ctx = canvas.getContext('2d'); }
				else ctx = stubContext();
				return setup(factory, fixture, display, 1, ctx);
			});
			const measurements = {};
			for (const s of states) s.prepare();
			for (const phase of ['prepare', 'redrawOutside', 'redrawInside', 'resizeInside']) {
				for (const s of states) {
					s.resize(479.25); s.leave(); s.u.cursor.left = s.u.cursor.top = -10;
					if (phase.endsWith('Inside')) { s.u.cursor.left = 480.125; s.u.cursor.top = 200.125; s.enter(); }
				}
				const times = [[], []];
				for (let round = 0; round < warmup + samples; round++) for (const impl of round % 2 ? [1, 0] : [0, 1]) {
					assert(performance.now() - start < 230000, 'Benchmark exceeded 230s work budget');
					const s = states[impl], t = performance.now();
					if (phase == 'prepare') s.prepare();
					else { if (phase == 'resizeInside') s.resize([359.25, 479.25, 639.25][round % 3]); s.draw(); }
					const elapsed = performance.now() - t;
					if (round >= warmup) times[impl].push(elapsed);
				}
				measurements[phase] = Object.fromEntries(['baseline', 'grid'].map((name, i) => [name, { medianMs: median(times[i]), minMs: Math.min(...times[i]), maxMs: Math.max(...times[i]), samplesMs: times[i] }]));
			}
			report.cases.push({ name: fixture.name, cells: fixture.data[1][0].length, display, asinhThreshold: fixture.minY, yLogStep: fixture.step, validation, measurements,
				nodeChecksums: browser ? null : states.map(s => s.u.ctx.checksum) });
			for (const s of states) { s.destroy(); if (browser) s.u.ctx.canvas.remove(); }
		}
		report.elapsedMs = performance.now() - start;
		report.validationPassed = report.cases.every(c => c.validation.every(v => v.passed));
		return report;
	}
	finally { globalThis.Path2D = saved; }
}

export async function loadInputs() {
	const { execFileSync } = await import('node:child_process'), { readFileSync } = await import('node:fs'), { createHash } = await import('node:crypto');
	const cwd = new URL('../', import.meta.url), git = args => execFileSync('git', ['--no-pager', ...args], { cwd, encoding: 'utf8' });
	const baselineRef = git(['rev-parse', '6c1c7e8c']).trim();
	const baselineSource = git(['show', `${baselineRef}:demos/lib/heatmapPlugin.js`]);
	assert(baselineSource.includes("import Flatbush from './flatbush.js'"), 'Baseline must contain the original Flatbush plugin');
	const currentSource = readFileSync(new URL('../demos/lib/heatmapPlugin.js', import.meta.url), 'utf8');
	const colorLutSource = readFileSync(new URL('../demos/lib/heatmapColorLut.js', import.meta.url), 'utf8');
	const frameSource = readFileSync(new URL('../demos/lib/heatmapFrame.js', import.meta.url), 'utf8');
	const gridSource = readFileSync(new URL('../demos/lib/heatmapGrid.js', import.meta.url), 'utf8');
	const flatbushSource = git(['show', `${baselineRef}:demos/lib/flatbush.js`]);
	// Generate in Node so the browser runner can keep serving the same serialized fixture.
	const { generateHeatmapCells } = await import('../demos/lib/heatmapCellsData.js');
	const generatorPath = 'demos/lib/heatmapCellsData.js';
	const generatorSource = readFileSync(new URL(generatorPath, cwd), 'utf8');
	const generatorOptions = { seed: 1, columns: 160, interval: xStep };
	const fixtureSource = JSON.stringify(generateHeatmapCells(generatorOptions));
	const sha256 = text => createHash('sha256').update(text).digest('hex');
	return { baselineSource, currentSource, colorLutSource, frameSource, gridSource, flatbushSource, fixtureSource, metadata: { head: git(['rev-parse', 'HEAD']).trim(), baselineRef, baselineSha256: sha256(baselineSource), currentSha256: sha256(currentSource), colorLutSha256: sha256(colorLutSource), frameSha256: sha256(frameSource), gridSha256: sha256(gridSource), flatbushSha256: sha256(flatbushSource),
		fixtureGenerator: { path: generatorPath, options: generatorOptions, sourceSha256: sha256(generatorSource) }, fixtureSha256: sha256(fixtureSource) } };
}
export function printReport(report) {
	console.log(report.environment, 'Validation:', report.validationPassed);
	console.table(report.cases.flatMap(c => Object.entries(c.measurements).map(([phase, m]) => ({ case: c.name, display: c.display, phase, baselineMs: +m.baseline.medianMs.toFixed(3), gridMs: +m.grid.medianMs.toFixed(3), speedup: +(m.baseline.medianMs / m.grid.medianMs).toFixed(2) }))));
	for (const c of report.cases) for (const v of c.validation) if (!v.passed) console.log(JSON.stringify({ case: c.name, display: c.display, ...v, colors: undefined }));
}
if (typeof process != 'undefined' && process.argv[1] && import.meta.url == (await import('node:url')).pathToFileURL(process.argv[1]).href) {
	const inputs = await loadInputs();
	const source = inputs.baselineSource.replace("'./flatbush.js'", JSON.stringify(`data:text/javascript;base64,${Buffer.from(inputs.flatbushSource).toString('base64')}`));
	const baseline = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
	const quick = process.argv.includes('--quick');
		const report = runBenchmark(baseline.heatmapPlugin, JSON.parse(inputs.fixtureSource), inputs.metadata, quick);
	const { mkdirSync, writeFileSync } = await import('node:fs');
	mkdirSync(new URL('../test/output/', import.meta.url), { recursive: true });
	const path = `test/output/heatmap-grid-node${quick ? '-quick' : ''}.json`;
	writeFileSync(new URL('../' + path, import.meta.url), JSON.stringify(report, null, 2) + '\n');
	printReport(report);
	console.log('Report:', path);
	if (!report.validationPassed) process.exitCode = 1;
}
