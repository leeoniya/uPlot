// Run baseline first, then working, with matching flags. --quick measures fewer redraws of the same dense grid.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { cpus, release } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cachedChromeBinary } from './chrome-headless-shell.mjs';
import { killBenchmarkBrowser } from './bench-browser-process.mjs';

const variant = process.argv[2];
assert.ok(['baseline', 'working'].includes(variant), 'Specify baseline or working');
const root = fileURLToPath(new URL('../', import.meta.url));
const area = join(root, 'node_modules/.cache/uplot-bench/device-snap');
const commit = '0cc44654f229b0e4f36079646402fbd0aa59fdc7';
const plugin = 'demos/lib/heatmapPlugin.js';
const quick = process.argv.includes('--quick');
const gitShow = path => execFileSync('git', ['--no-pager', 'show', `${commit}:${path}`], { cwd: root });
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
mkdirSync(area, { recursive: true });
const baseline = gitShow(plugin);
const source = variant === 'baseline' ? baseline : readFileSync(join(root, plugin));
const binary = await cachedChromeBinary();
assert.ok(binary, 'Cache Chrome Headless Shell first, or set CHROME_BIN');
const suffix = quick ? '-quick' : '';
const baselineReport = variant === 'working' && JSON.parse(readFileSync(join(area, `baseline${suffix}.json`), 'utf8'));
if (baselineReport) {
	assert.equal(baselineReport.pluginSha256, hash(baseline));
	assert.notEqual(hash(source), hash(baseline), 'Working plugin is still the baseline');
}
const runs = quick ? 1 : 3, warmups = quick ? 1 : 5, repeats = quick ? 1 : 15;
const flags = ['--headless', '--disable-background-networking', '--no-first-run', '--disable-accelerated-2d-canvas',
	'--window-size=1280,960', '--force-device-scale-factor=1', '--hide-scrollbars'];
const settings = { comparison: 'Whole positional path snapshot vs working raster renderer: redraw + pixel readback, not an isolated snapping change.',
	binary, chrome: execFileSync(binary, ['--version'], { encoding: 'utf8' }).trim(), flags,
	cpu: cpus()[0].model, os: release(), runs, warmups, repeats, commit, harnessSha256: hash(readFileSync(new URL(import.meta.url))) };
if (baselineReport) assert.deepEqual(settings, baselineReport.settings);
const rendererPath = '/' + (variant === 'baseline' ? 'pinned/' : '') + plugin;
const assets = new Map([[rendererPath, source]]);
const painterPath = '/demos/lib/heatmapPaint.js';
if (variant === 'working') assets.set(painterPath, readFileSync(join(root, painterPath)));
// Hold core, data, canvas dimensions, scales and palette fixed. Only the renderer
// and its private dependencies use the snapshot namespace in the baseline arm.
const page = `<!doctype html><link rel="stylesheet" href="/src/uPlot.css"><body><script type="module">
import uPlot from '/src/uPlot.js';
import { generatedFixture } from '/scripts/bench-heatmap-frames.mjs';
import { heatmapPlugin } from '${rendererPath}';
try {
	const {bounds, frame} = generatedFixture(2569);
	const {x, y} = frame.grid;
	const colors = Array.from({length: 24}, (_, i) => 'hsl(' + (240 - i * 10) + ' 90% 50%)');
	const plugin = heatmapPlugin({colors, ${variant === 'baseline' ? 'xSize: x.step' : ''}});
	${variant === 'working' ? 'plugin.config({grid: frame.grid});' : ''}
	const u = new uPlot({width: 1232, height: 560, pxRatio: 1, mode: 2, axes: [], padding: [0,0,0,0],
		legend: {show: false}, scales: {x: {time: false, range: () => [x.start - x.step, bounds[0].at(-1)]},
		y: {distr: 3, log: 2, range: () => [y.start, y.start * y.factor ** y.bins]}}, series: [{}, {}], plugins: [plugin]},
		${variant === 'baseline' ? '[null, bounds]' : 'frame.data'}, document.body);
	const result = await (${measure})(u, REVERSE, ${warmups}, ${repeats});
	await fetch('/report', {method: 'POST', body: JSON.stringify(result)});
} catch (error) { await fetch('/report', {method: 'POST', body: JSON.stringify({error: error.stack})}); }
</script>`;

// Runs in Chrome after the first frame is installed; setup is outside timing.
async function measure(u, reverse, warmups, repeats) {
	const tick = () => new Promise(requestAnimationFrame);
	await tick();
	const { ctx } = u, { canvas } = ctx;
	const full = ['x', 'y'].map(k => [u.scales[k].min, u.scales[k].max]);
	const [[x0, x1], [y0, y1]] = full, dx = (x1 - x0) / 16, dy = (y1 / y0) ** .25;
	const zoom = [[x0 + 7 * dx, x1 - 7 * dx], [y0 * dy, y1 / dy]];
	const fixture = { cells: u.data[1][0].length, occupiedColumns: new Set(u.data[1][0]).size,
		seed: 1, xGapProbability: .02, gap: 0, palette: 24, y: 'log2', color: 'linear',
		viewport: [innerWidth, innerHeight], canvas: [canvas.width, canvas.height], dpr: u.pxRatio,
		bbox: { ...u.bbox }, full, zoom };
	if (fixture.cells < 240000 || fixture.cells > 260000 || !(y0 > 0)) throw Error(JSON.stringify(fixture));
	const samples = {};
	let draws = 0;
	u.hooks.draw.push(() => draws++);
	for (const view of reverse ? ['zoom', 'full'] : ['full', 'zoom']) {
		const bounds = view === 'full' ? full : zoom;
		u.batch(() => ['x', 'y'].forEach((k, i) => u.setRange(k, ...bounds[i])));
		if (!['x', 'y'].every((k, i) => u.scales[k].min === bounds[i][0] && u.scales[k].max === bounds[i][1])) throw Error('Wrong scale bounds');
		const times = samples[view] = [];
		const redraw = () => u.redraw(false, false);
		for (let i = -warmups; i < repeats; i++) {
			await tick(); // Frame pacing is outside the timer.
			const before = draws;
			const start = performance.now();
			u.batch(redraw); // Commit the redraw synchronously before readback.
			const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height);
			const end = performance.now();
			if (draws !== before + 1 || rgba.data.length !== canvas.width * canvas.height * 4) throw Error('Incomplete draw/readback');
			if (i === -1) {
				// Sample the plot interior, not the axes, so a blank heatmap cannot yield a fast result.
				let colored = 0;
				const {left, top, width, height} = u.bbox;
				for (let y = Math.ceil(top); y < top + height; y += 7) for (let x = Math.ceil(left); x < left + width; x += 7) {
					const p = 4 * (y * canvas.width + x);
					if (rgba.data[p + 3] && Math.abs(rgba.data[p] - rgba.data[p + 2]) > 24) colored++;
				}
				if (colored < 100) throw Error(`No heatmap visible (${colored})`);
			}
			if (i >= 0) times.push(end - start);
		}
	}
	return { fixture, samples };
}

async function run(index) {
	const { promise, resolve, reject } = Promise.withResolvers();
	const html = page.replace('REVERSE', String(index % 2 !== 0));
	const server = createServer(async (req, res) => {
		try {
			if (req.method === 'POST' && req.url === '/report') {
				let body = '';
				for await (const chunk of req) body += chunk;
				const result = JSON.parse(body);
				res.end('ok');
				if (result.error) reject(new Error(result.error)); else resolve(result);
			}
			else if (req.url === '/') res.setHeader('Content-Type', 'text/html').end(html);
			else if (req.url === '/scripts/bench-heatmap-frames.mjs' || /^\/(?:src|(?:pinned\/)?demos\/lib)\/(?:[\w-]+\/)*[\w-]+\.(?:js|css)$/.test(req.url)) {
				if (!assets.has(req.url)) assets.set(req.url, req.url.startsWith('/pinned/') ? gitShow(req.url.slice(8)) : readFileSync(join(root, req.url)));
				res.setHeader('Content-Type', req.url.endsWith('.css') ? 'text/css' : 'text/javascript').end(assets.get(req.url));
			}
			else res.writeHead(404).end();
		} catch (e) { res.writeHead(500).end(); reject(e); }
	});
	const profile = mkdtempSync(join(area, 'profile-'));
	const timer = setTimeout(() => reject(Error('Chrome benchmark exceeded 120s')), 120000);
	let browser, closed;
	try {
		server.listen(0, '127.0.0.1');
		await once(server, 'listening');
		browser = spawn(binary, [...flags, `--user-data-dir=${profile}`, `http://127.0.0.1:${server.address().port}/`], { stdio: ['ignore', 'ignore', 'inherit'] });
		closed = new Promise(r => browser.once('close', r));
		browser.once('error', reject);
		browser.once('exit', (code, signal) => reject(Error(`Chrome exited: ${code ?? signal}`)));
		return await promise;
	} finally {
		clearTimeout(timer);
		if (browser?.pid) killBenchmarkBrowser(browser);
		await closed;
		server.closeAllConnections();
		server.close();
		rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
	}
}

const q = (sorted, p) => sorted[Math.floor((sorted.length - 1) * p)];
const rounds = [];
for (let i = 0; i < runs; i++) {
	const result = await run(i);
	if (rounds.length || baselineReport) assert.deepEqual(result.fixture, (rounds[0] ?? baselineReport.rounds[0]).fixture);
	rounds.push(result);
}
const summary = {};
for (const view of ['full', 'zoom']) {
	const series = rounds.map(r => r.samples[view]);
	const sorted = series.flat().sort((a,b) => a-b);
	summary[view] = { median: q(sorted, .5), p25: q(sorted, .25), p75: q(sorted, .75),
		processMedians: series.map(s => q(s.slice().sort((a,b) => a-b), .5)) };
	if (baselineReport) summary[view].speedup = baselineReport.summary[view].median / summary[view].median;
}
const reportPath = join(area, `${variant}${suffix}.json`);

writeFileSync(reportPath, JSON.stringify({ variant, pluginSha256: hash(source),
	paintSha256: variant === 'working' ? hash(assets.get(painterPath)) : null, settings, rounds, summary }, null, 2) + '\n');
console.log(settings.comparison, rounds[0].fixture, summary, reportPath);
