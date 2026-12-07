// Browser workload for bench-heatmap-chrome. Compare whole public operations, not
// extracted loops: the sparse renderer no longer has the positional preparation stages.
import uPlot from '../src/uPlot.js';
import { heatmapPlugin } from '../demos/lib/heatmapPlugin.js';
import { bindPreparation, generatedFixture } from './bench-heatmap-frames.mjs';

// Stage the grid on each update: the same facet tuple alone would reuse preparation.
function updateFrame(plugin, u, {grid, data}) {
	plugin.config({grid});
	u.setData(data);
}

export async function setup(names, baseline, quick) {
	const columns = quick ? 64 : 2569;
	const positive = generatedFixture(columns), signed = generatedFixture(columns, true);
	const {frame, bounds} = positive, {x, y} = frame.grid;
	const [xs, lo, hi, counts] = bounds, colors = Array.from({length: 24}, (_, i) => `hsl(${i * 15} 100% 50%)`);
	const ordinalRows = Uint16Array.from(lo, v => Math.round(Math.log(v / y.start) / Math.log(y.factor)));
	const ordinal = {bounds: [xs, ordinalRows, ordinalRows.map(v => v + 1), counts], frame: {
		grid: {x, y: {start: 0, step: 1, bins: y.bins, align: 1}}, data: [null, [xs, ordinalRows, counts]],
	}};
	const half = col => col.filter((_, i) => !(i & 1));
	const sparse = {bounds: bounds.map(half), frame: {grid: frame.grid, data: [null, frame.data[1].map(half)]}};
	const fixtures = {positive, ordinal, sparse, signed};
	const states = {};
	const assert = (ok, msg) => { if (!ok) throw Error(msg); };
	for (const name of names) {
		const working = name === 'working';
		const state = states[name] = {};
		for (const [kind, f] of Object.entries(fixtures)) {
			let prepared = 0, extrema;
			const options = {colors, onPrepare(u, min, max, threshold) { prepared++; extrema = [min, max, threshold]; }};
			let plugin, prepare;
			if (working) {
				plugin = heatmapPlugin(options);
				const u = bindPreparation(plugin, kind === 'signed' ? 4 : kind === 'ordinal' ? 1 : 3);
				prepare = () => updateFrame(plugin, u, f.frame);
			}
			else {
				// b708302d's positional API; the browser serves all its imports from that ref.
				const grid = kind === 'ordinal' ? {y: {distr: 1}} : kind === 'signed' ? {y: {distr: 3, factor: y.factor}} : {};
				plugin = baseline({...options, xSize: x.step, grid});
				const u = {data: [null, f.bounds]};
				prepare = () => plugin.hooks.setData(u);
			}
			assert(prepared === 0, 'Preparation before first frame');
			prepare();
			assert(prepared === 1 && extrema.every(Number.isFinite) && extrema[1] > extrema[0], `${name} ${kind}: invalid preparation`);
			state[kind] = {prepare, extrema, get prepared() { return prepared; }};
		}
		let draws = 0, prepares = 0;
		const opts = {colors, cellGap: .25, onPrepare: () => prepares++};
		const plugin = working ? heatmapPlugin(opts) : baseline({...opts, xSize: x.step});
		if (working) plugin.config({grid: frame.grid});
		const data = working ? frame.data : [null, bounds];
		const u = new uPlot({width: 1000, height: 560, pxRatio: 1, mode: 2, axes: [], padding: [0,0,0,0],
			legend: {show: false}, scales: {x: {time: false, scan: false, range: [xs[0] - x.step, xs.at(-1)]},
				y: {distr: 3, log: 2, scan: false, range: [y.start, y.start * y.factor ** y.bins]}}, series: [{}, {}], plugins: [plugin],
			hooks: {draw: [() => draws++]},
		}, data, document.body);
		const update = working ? () => updateFrame(plugin, u, frame) : () => u.setData(data);
		await Promise.resolve();
		assert(prepares === 1 && draws > 0, 'Missing initial frame');
		// A compressed pixel can belong to a different cell than the one under its center.
		let hit = false;
		for (let i = 0; i < xs.length && !hit; i += Math.max(1, Math.floor(xs.length / 64))) {
			u.setCursor({left: u.valToPos(xs[i] - x.step / 2, 'x'), top: u.valToPos(Math.sqrt(lo[i] * hi[i]), 'y')});
			const id = u.cursor.idxs[1];
			hit = working ? Number.isInteger(id) && id >= 0 && id < xs.length : id === i;
		}
		assert(hit, `${name}: no source cells hittable after initial paint`);
		const {left, top, width, height} = u.bbox;
		const rgba = u.ctx.getImageData(left, top, width, height).data;
		// The palette is saturated; neutral axis/grid pixels do not prove a heatmap was drawn.
		let colored = false;
		for (let i = 0; i < rgba.length && !colored; i += 4) {
			const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
			colored = rgba[i + 3] > 0 && Math.max(r, g, b) - Math.min(r, g, b) > 24;
		}
		assert(colored, `${name}: blank initial paint`);
		u.setCursor({left: -10, top: -10});
		Object.assign(state, {update, redraw: () => u.redraw(), drawCount: () => draws, prepareCount: () => prepares});
	}
	if (states.baseline && states.working) for (const kind of Object.keys(fixtures)) {
		const close = (a, b) => Math.abs(a - b) <= Math.max(1, Math.abs(b)) * 1e-10;
		// Sparse thresholds describe the declared grid, not the surviving occupied rows.
		const a = states.baseline[kind].extrema, b = states.working[kind].extrema;
		assert(close(a[0], b[0]) && close(a[1], b[1]), `${kind}: occupied extents disagree`);
	}
	const fixture = {seed: 1, xGapProbability: .02, columns, occupiedColumns: new Set(xs).size, distinctRows: new Set(lo).size,
		cells: xs.length, sparseCells: sparse.bounds[0].length, signedCells: signed.bounds[0].length};
	return {
		async measure() {
			const rounds = quick ? 1 : 21, warmups = quick ? 1 : 5, samples = {}, summary = [];
			for (const kind of [...Object.keys(fixtures), 'redraw', 'update + draw']) {
				const draw = !(kind in fixtures), repeats = quick ? 1 : draw ? 2 : 8;
				const stage = draw ? kind : `${kind} prepare`;
				const ms = samples[stage] = Object.fromEntries(names.map(n => [n, []]));
				for (let r = -warmups; r < rounds; r++) for (let p = 0; p < names.length; p++) {
					const name = names[(p + Math.abs(r)) % names.length], s = states[name];
					const before = draw ? s.prepareCount() : s[kind].prepared, beforeDraws = s.drawCount();
					const start = performance.now();
					if (!draw) for (let i = 0; i < repeats; i++) s[kind].prepare();
					else for (let i = 0; i < repeats; i++) {
						if (stage === 'redraw') s.redraw(); else s.update();
						await Promise.resolve();
					}
					const elapsed = performance.now() - start;
					assert((draw ? s.prepareCount() : s[kind].prepared) - before === (stage === 'redraw' ? 0 : repeats), 'Wrong preparation count');
					assert(s.drawCount() - beforeDraws === (draw ? repeats : 0), 'Wrong draw count');
					if (r >= 0) ms[name].push(elapsed / repeats);
				}
				for (const name of names) summary.push({stage, name, medianMs: [...ms[name]].sort((a,b) => a-b)[rounds >> 1]});
			}
			return {fixture, rounds, warmups, summary, samples};
		},
		profile(name) { for (let i = 0; i < 240; i++) states[name].positive.prepare(); },
	};
}
