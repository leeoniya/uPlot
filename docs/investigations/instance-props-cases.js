// Served by instance-props-draw.mjs. Validation and timing run in separate documents.
const cases = [
	// fixture, update, draw order, updates/block, changes (base and byte-identical aa are implicit)
	['fixed', 'draw',   'axes',  96, 'lines axes'],
	['fixed', 'layout', 'none', 512, 'log hint axes'],
	['fixed', 'resize', 'axes',  32, 'log hint lines axes'],
	['font',  'draw',   'axes',  64, 'lines axes'],
	['log',   'layout', 'none', 192, 'log axes'],
	['log',   'resize', 'axes',  24, 'log axes'],
	['mixed', 'draw',   'axes',  12, 'lines axes'],
	['mixed', 'layout', 'none',  32, 'log mark values hint axes'],
	['mixed', 'resize', 'axes',  10, 'log mark values hint lines axes'],
	['time',  'draw',   'full',  12, 'lines axes span'],
	['time',  'layout', 'none', 128, 'mark values hint axes'],
	['time',  'layout', 'full',  12, 'axes'],
	['time',  'resize', 'full',   8, 'axes span'],
	['time',  'paced',  'full',   6, 'axes'],
	['mixed', 'paced',  'axes',   6, 'axes'],
	['multi', 'data',   'none', 128, 'policy result'],
	['time',  'data',   'full',   8, 'policy result'],
	['asinh', 'range',  'none', 192, 'cutoff'],
	['cheap', 'draw', 'series', 512, 'span'],
	['many',  'draw',   'full',  10, 'span'],
];
const sizes = [{ width: 800, height: 400 }, { width: 864, height: 456 }];
const frame = () => new Promise(requestAnimationFrame);
const list = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
const check = (ok, message) => { if (!ok) throw Error(message); };
const blank = () => ({ layouts: 0, scales: 0, implicit: 0, logs: 0, marks: 0, labels: 0, styles: 0, passes: 0, points: 0 });
const font = { show: true, font: 'bold 12px sans-serif' };
const line = { show: true, stroke: '#c33', width: 2 };
const custom = { ...line, show: (u, v, i) => i % 4 === 0 };
function filter(u, ticks) {
	for (let i = 1; i < ticks.length; i += 3) ticks[i] = null;
	return ticks;
}

async function mount(key, fixture, operation, paint) {
	const Plot = plots[key];
	const axisSize = key === 'current' ? Plot.axisSize : Plot.autoAxisSize;
	const time = ['time', 'font', 'mixed'].includes(fixture);
	const n = fixture === 'time' ? 2048 : 256;
	const count = ({ time: 3, multi: 5, asinh: 2, many: 24, cheap: 64 })[fixture] || 1;
	const x = list(n, i => time ? 1735689600 + i * (n === 256 ? 600 : 60) : i);
	const data = list(2, step => [x, ...list(count, j => list(n, i => Math.sin(i * .019 + j) * (100 + 15 * step) + j))]);
	const scales = { x: { time }, y: {} };
	const series = [{}, ...list(count, i => ({ stroke: ['#468', '#682', '#a42'][i % 3] }))];
	let axes = [{ size: 40 }, { size: 50 }];
	let padding;
	if (fixture === 'font')
		axes = [{ emph: font }, { emph: font }];
	if (fixture === 'time') {
		scales.y.axis = 1;
		axes = [{ size: axisSize, emph: { ...font, ...line } }, { emph: line }];
		padding = [8, [8, 64], 8, [8, 64]];
	}
	if (fixture === 'log') {
		scales.x = { time: false, distr: 3, log: 2, range: [1, 65536] };
		scales.y = { distr: 3, log: 10, range: [1e-5, 1e5] };
		axes = [{ logExp: true }, { logExp: true }];
	}
	if (fixture === 'mixed') {
		scales.y = { range: [-100, 100] };
		scales.bin = { distr: 3, log: 2, range: [1, 2 ** 32] };
		scales.dec = { distr: 3, log: 10, range: [1e-4, 1e4] };
		padding = [6, [6, 60], 6, [6, 60]];
		axes = [
			{ size: axisSize, space: 10, rotate: 30, emph: { ...font, ...line }, filter },
			{ space: 8, emph: line, border: { show: true } },
			{ scale: 'x', side: 0, size: axisSize, space: 10, emph: custom, filter,
				values: (u, ticks) => ticks.map(t => t == null ? null : String(t % 86400)) },
			{ scale: 'bin', side: 1, space: 8, logExp: true, emph: custom },
			{ scale: 'dec', side: 3, space: 8, logExp: true, emph: { ...font, ...custom }, filter },
			{ scale: 'y', side: 1, space: 8, emph: font },
		];
	}
	if (fixture === 'multi' || fixture === 'asinh') {
		axes.length = 1;
		for (let i = 1; i <= count; i++) {
			const scale = series[i].scale = i === 1 ? 'y' : 'y' + i;
			scales[scale] = fixture === 'multi' ? { axis: i } : { distr: 4, scan: i === 1 ? { minAbs: .1 } : false };
			axes.push({ scale });
		}
	}
	if (fixture === 'cheap') {
		for (let i = 1; i <= count; i++) series[i].paths = () => null;
	}
	let draws = 0;
	window.counts = blank();
	const u = new Plot({
		...sizes[0], pxRatio: 1, scales, axes, series, padding,
		cursor: { show: false }, legend: { show: false },
		drawOrder: paint === 'full' ? undefined : paint === 'none' ? [] : [paint],
		hooks: validate ? { draw: [() => draws++] } : undefined,
	}, data[0], document.body);
	await 0;
	check(u.status === 1 && (!validate || draws === 1), `init: ${fixture}/${key}`);
	const update = ({
		draw: () => u.redraw(false, false),
		layout: () => u.redraw(false, true),
		resize: i => u.setSize(sizes[i & 1]),
		paced: i => u.setSize(sizes[i & 1]),
		data: i => u.setData(data[i & 1]),
		range: i => {
			const bound = i & 1 ? 150 : 130;
			u.setRange('y', -bound, bound);
			u.setRange('y2', -bound, bound);
		},
	})[operation];
	return { u, update, draws: () => draws };
}

async function verify(name, args, keys) {
	const states = [], pixels = [], calls = [];
	for (const key of [...keys, 'probe', 'current']) {
		const { u, update, draws } = await mount(key, ...args);
		for (let i = 1; i <= 2; i++) {
			window.counts = blank();
			update(i);
			await 0;
			const note = `${name}/${key}/${i}`;
			check(draws() === i + 1, `draw count: ${note}`);
			const { width, height } = u.ctx.canvas;
			check(width === u.width && height === u.height && u.bbox.width > 0 && u.bbox.height > 0, `geometry: ${note}`);
			const state = JSON.stringify([width, height, u.bbox, u._padding,
				Object.values(u.scales).map(s => [s.min, s.max, s._asinh, s._raw ?? s._rawY, s._grid ?? s._rangeY]),
				u.axes.map(a => [a._show, a._size, a._pos, a._rotate, a._found, a._splits, a._values, a._emphs ?? a._marks ?? a._emph, a._valueWidths ?? a._labelWidths]),
			]);
			states[i] ??= state;
			check(states[i] === state, `state: ${note}`);
			if (args[2] !== 'none') {
				const image = new Uint32Array(u.ctx.getImageData(0, 0, width, height).data.buffer);
				pixels[i] ??= image;
				for (let j = 0; j < image.length; j++)
					if (image[j] !== pixels[i][j]) throw Error(`pixel ${j}: ${note}`);
			}
			if (key === 'probe') {
				check(counts.layouts === +(args[1] !== 'draw'), `layout count: ${note}`);
				calls.push({ ...counts, ticks: u.axes.reduce((n, a) => n + (a._splits?.length || 0), 0) });
			}
		}
		u.destroy();
	}
	return { name, calls };
}

function median(arr) {
	const sorted = arr.slice().sort((a, b) => a - b);
	const i = arr.length >> 1;
	return arr.length % 2 ? sorted[i] : (sorted[i - 1] + sorted[i]) / 2;
}
const round = x => +x.toFixed(3);
async function measure(name, args, keys, updates) {
	const charts = {}, samples = {}, intervals = {};
	const paced = args[1] === 'paced';
	const rounds = quick ? 2 : focus ? 48 : 24;
	if (quick) updates = 2;
	else if (batch) updates = batch;
	else if (args[2] === 'axes' && !paced && navigator.userAgent.includes('Firefox')) updates = Math.min(updates, 16);
	for (const k of reverse ? keys.slice().reverse() : keys) {
		charts[k] = await mount(k, ...args);
		samples[k] = [];
		intervals[k] = [];
	}
	// Each block starts at size/data 0. Await every queued commit, not a single coalesced draw.
	for (let r = -(quick ? 1 : focus ? 8 : 4); r < rounds; r++) {
		await frame();
		const order = keys.slice();
		const shift = Math.abs(r) % keys.length;
		order.push(...order.splice(0, shift));
		if (Boolean(Math.floor(r / keys.length) & 1) !== reverse) order.reverse();
		for (const k of order) {
			const { u, update } = charts[k];
			let elapsed = 0;
			if (paced) {
				let prev = await frame();
				for (let i = 1; i <= updates; i++) {
					const t = performance.now();
					update(i);
					await 0;
					u.over.getBoundingClientRect();
					elapsed += performance.now() - t;
					const next = await frame();
					if (r >= 0) intervals[k].push(round(next - prev));
					prev = next;
				}
			}
			else {
				const t = performance.now();
				for (let i = 1; i <= updates; i++) {
					update(i);
					await 0;
				}
				elapsed = performance.now() - t;
			}
			if (r >= 0) samples[k].push(1000 * elapsed / updates);
		}
	}
	const stats = {};
	for (const k of keys) {
		charts[k].u.destroy();
		const us = samples[k];
		const diff = us.map((v, i) => v - samples.base[i]);
		const pct = diff.map((v, i) => 100 * v / samples.base[i]);
		stats[k] = { us: round(median(us)), diff: round(median(diff)), pct: round(median(pct)), absPct: round(median(pct.map(Math.abs))) };
	}
	for (const k of keys) samples[k] = samples[k].map(round);
	return { name, updates, stats, samples, ...(paced && { intervals }) };
}

async function run() {
	const rows = [];
	if (reverse) cases.reverse();
	for (const [fixture, operation, paint, updates, changes] of cases) {
		const args = [fixture, operation, paint];
		const keys = ['base', 'aa', ...changes.split(' ')];
		const name = args.join('/');
		if (focus && name !== focus) continue;
		rows.push(validate ? await verify(name, args, keys) : await measure(name, args, keys, updates));
	}
	check(rows.length, `Unknown case: ${focus}`);
	await post(validate ? { checks: rows } : { ua: navigator.userAgent, rows });
	if (validate) location.replace('/time');
}
const post = data => fetch('/report', { method: 'POST', body: JSON.stringify(data) });
const fail = e => post({ error: String(e) + '\n' + e?.stack });
window.onerror = (msg, url, line, col, err) => fail(err || msg);
run().catch(fail);
