// See bench-heatmap-raster.md for the before/after procedure and optional frozen raster baseline.
import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {extname, join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {killBenchmarkBrowser} from './bench-browser-process.mjs';
import {cachedChromeBinary} from './chrome-headless-shell.mjs';
import {CDP} from './profile-manual.mjs';

const {values} = parseArgs({options: {dpr: {type: 'string', default: '1,2'}, samples: {type: 'string'}, quick: {type: 'boolean'},
	workload: {type: 'string'}, view: {type: 'string', default: 'full'}, baseline: {type: 'string'}}});
const dprs = values.dpr.split(',').map(Number), samples = Number(values.samples ?? (values.quick ? 1 : 5));
assert(dprs.every(n => n === 1 || n === 2) && new Set(dprs).size === dprs.length, 'Use --dpr 1, 2 or 1,2');
assert(Number.isSafeInteger(samples) && samples > 0, '--samples must be a positive integer');
const allKinds = ['width', 'height', 'both', 'redraw'];
const kinds = values.workload == null ? allKinds : [values.workload], view = values.view;
assert(kinds.every(k => allKinds.includes(k)) && ['full', 'zoom', 'zoom-gap', 'mid-gap'].includes(view), 'Invalid workload or view');
const root = fileURLToPath(new URL('../', import.meta.url));
const rasterPath = '/demos/lib/heatmapRasterPlugin.js';
const hasRaster = existsSync(join(root, rasterPath));
assert(!values.baseline || hasRaster, '--baseline requires the raster renderer');
const arms = values.baseline ? ['path', 'baseline', 'raster'] : hasRaster ? ['path', 'raster'] : ['path'];
const head = spawnSync('git', ['rev-parse', '--verify', 'HEAD'], {cwd: root, encoding: 'utf8'}).stdout?.trim() || null;
const binary = await cachedChromeBinary(); // Includes CHROME_BIN; never install/update as a side effect.
assert(binary, 'No cached Chrome. Set CHROME_BIN to a local Chrome or chrome-headless-shell executable.');
const cache = join(root, '.cache/heatmap-raster');
mkdirSync(cache, {recursive: true});
const dir = mkdtempSync(join(cache, new Date().toISOString().replaceAll(':', '-') + '-'));
const save = (name, data) => writeFileSync(join(dir, name + '.json'), JSON.stringify(data, null, 2) + '\n');
const driver = '/scripts/bench-heatmap-raster-page.mjs', assets = new Map();
if (values.baseline) assets.set('baseline', readFileSync(values.baseline));
let servingBaseline = false; // Each fresh browser completes before the next arm starts.
const mime = {'.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.html': 'text/html'};
const server = createServer((req, res) => {
	const path = new URL(req.url, 'http://localhost').pathname;
	if (req.method !== 'GET' || !(path === driver || /^\/(?:src|demos)\/(?:[\w-]+\/)*[\w.-]+\.(?:html|css|js|json)$/.test(path)))
		return res.writeHead(404).end();
	try {
		// Freeze served bytes across all arms, including the seeded dataset generator.
		const key = servingBaseline && path === rasterPath ? 'baseline' : path;
		if (!assets.has(key)) assets.set(key, readFileSync(join(root, path)));
		res.writeHead(200, {'Content-Type': mime[extname(path)]}).end(assets.get(key));
	}
	catch { res.writeHead(404).end(); }
});
const stop = new AbortController(), interrupt = () => stop.abort(Error('Benchmark interrupted'));

function cpuMs(type, before, after) {
	const group = rows => rows.filter(p => p.type.toLowerCase() === type).sort((a, b) => a.id - b.id);
	const a = group(before), b = group(after);
	assert(a.length > 0, `Missing ${type} CPU counters`);
	assert.deepEqual(a.map(p => p.id), b.map(p => p.id), `${type} process churn during sweep`);
	return b.reduce((sum, p, i) => {
		assert(Number.isFinite(p.cpuTime - a[i].cpuTime) && p.cpuTime >= a[i].cpuTime, `Invalid ${type} CPU counter`);
		return sum + 1000 * (p.cpuTime - a[i].cpuTime);
	}, 0);
}

// Linux proportional resident memory includes native paint allocations, unlike V8 heap size.
function rendererPssMiB(processes) {
	if (process.platform !== 'linux') return null;
	try {
		let kib = 0;
		for (const {id, type} of processes) if (type.toLowerCase() === 'renderer') {
			const stat = readFileSync(`/proc/${id}/smaps_rollup`, 'utf8');
			kib += Number(stat.match(/^Pss:\s+(\d+)/m)[1]);
		}
		return kib / 1024;
	}
	catch { return null; } // Restricted or unavailable /proc.
}

const median = arr => {
	const s = [...arr].sort((a, b) => a - b), mid = Math.floor(s.length / 2);
	return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

async function sample(url, arm, kind, dpr) {
	const profile = mkdtempSync(join(tmpdir(), 'uplot-heatmap-raster-'));
	const flags = ['--headless', '--enable-gpu', '--disable-background-networking', '--disable-component-update', '--no-first-run',
		'--no-default-browser-check', '--window-size=1200,1200', `--force-device-scale-factor=${dpr}`,
		'--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0'];
	const child = spawn(binary, [...flags, `--user-data-dir=${profile}`, 'about:blank'], {stdio: ['ignore', 'ignore', 'pipe']});
	const closed = new Promise(resolve => child.once('close', resolve)), dead = new AbortController();
	let log = '';
	child.stderr.on('data', chunk => { log = (log + chunk).slice(-3000); });
	child.once('error', e => dead.abort(e));
	child.once('exit', (code, sig) => dead.abort(Error(`Chrome exited (${code ?? sig})`)));
	const signal = AbortSignal.any([stop.signal, dead.signal, AbortSignal.timeout(90000)]), clients = [];
	const disconnect = () => clients.forEach(c => c.fail(signal.reason));
	signal.addEventListener('abort', disconnect);
	async function connect(endpoint) {
		const socket = new WebSocket(endpoint), client = new CDP(socket, 30000);
		clients.push(client);
		await once(socket, 'open', {signal: AbortSignal.any([signal, AbortSignal.timeout(5000)])});
		return client;
	}
	try {
		const portFile = join(profile, 'DevToolsActivePort');
		let port;
		for (let i = 0; i < 300 && !port; i++) {
			await delay(50, undefined, {signal});
			if (existsSync(portFile)) port = readFileSync(portFile, 'utf8').split('\n')[0];
		}
		assert(port, 'Chrome did not expose a debugging port within 15s');
		const json = async path => (await fetch(`http://127.0.0.1:${port}/json/${path}`, {signal})).json();
		const browser = await connect((await json('version')).webSocketDebuggerUrl);
		const page = await connect((await json('list')).find(t => t.type === 'page').webSocketDebuggerUrl);
		const errors = [];
		page.socket.addEventListener('message', e => {
			const {method, params} = JSON.parse(e.data);
			if (method === 'Runtime.exceptionThrown') errors.push(params.exceptionDetails);
		});
		const ev = async expression => {
			const {result, exceptionDetails} = await page.send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
			if (exceptionDetails) throw Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
			return result.value;
		};
		await page.send('Runtime.enable');
		await page.send('Page.enable');
		await page.send('Emulation.setDeviceMetricsOverride', {width: 1200, height: 1200, deviceScaleFactor: dpr, mobile: false});
		await Promise.all([page.wait('Page.loadEventFired'), page.send('Page.navigate', {url})]);
		const fixture = await ev(`import('${driver}').then(b => (window.bench = b).prepare('${kind}', '${view}'))`);
		assert.equal(fixture.dpr, dpr, 'Unexpected page DPR');
		assert.deepEqual(fixture.viewport, [1200, 1200]);
		const version = await browser.send('Browser.getVersion');
		const {gpu: {auxAttributes, devices, featureStatus}} = await browser.send('SystemInfo.getInfo');
		const gl = auxAttributes?.glRenderer;
		assert(gl && !/swiftshader|llvmpipe|softpipe|lavapipe|software|basic render/i.test(gl), `No hardware GL renderer: ${gl}`);
		for (const feature of ['2d_canvas', 'gpu_compositing'])
			assert.match(featureStatus[feature] ?? '', /^enabled/, `${feature}: ${featureStatus[feature]} (${gl})`);
		const processInfo = async () => (await browser.send('SystemInfo.getProcessInfo')).processInfo;
		const liveHeap = async () => {
			await page.send('HeapProfiler.collectGarbage');
			await delay(200, undefined, {signal});
			return page.send('Runtime.getHeapUsage');
		};
		const preLiveHeap = await liveHeap(), beforeCPU = await processInfo();
		const startPssMiB = rendererPssMiB(beforeCPU);
		const frames = await ev(`bench.sweep('${kind}')`);
		await delay(250, undefined, {signal}); // CPU window includes a fixed drain for asynchronous work, not a GPU fence.
		const afterCPU = await processInfo(), endPssMiB = rendererPssMiB(afterCPU);
		const postLiveHeap = await liveHeap(), idlePssMiB = rendererPssMiB(afterCPU);
		assert.equal(frames.observed.length, 24);
		assert.deepEqual(frames.observed, frames.expected.map(pair => pair.map(v => v * dpr)), 'Canvas did not follow requested CSS sizes');
		for (const [axis, name] of ['width', 'height'].entries()) {
			const distinct = new Set(frames.observed.map(pair => pair[axis])).size;
			assert.equal(distinct, kind === 'both' || kind === name ? 24 : 1, `Unexpected number of distinct ${name}s`);
		}
		const evidence = await ev(`bench.verify('${arm}', '${kind}', '${view}')`);
		assert.deepEqual(errors, [], 'Uncaught page exception(s)');
		const {timestamps: ts, submitMs} = frames, intervals = ts.slice(1).map((t, i) => t - ts[i]);
		const metrics = {sweepMs: ts.at(-1) - ts[0], p95FrameMs: intervals.sort((a, b) => a - b)[Math.ceil(intervals.length * .95) - 1],
			medianSubmitMs: median(submitMs), rendererCpuMs: cpuMs('renderer', beforeCPU, afterCPU), gpuCpuMs: cpuMs('gpu', beforeCPU, afterCPU),
			startPssMiB, endPssMiB, idlePssMiB, heapMiB: postLiveHeap.usedSize / 2**20, backingMiB: postLiveHeap.backingStorageSize == null ? null : postLiveHeap.backingStorageSize / 2**20};
		return {url, flags, version, gpu: {gl, devices, featureStatus}, fixture, evidence, frames, beforeCPU, afterCPU, preLiveHeap, postLiveHeap, metrics};
	}
	catch (e) { throw Error(`${arm}/${kind}/DPR ${dpr}: ${(signal.reason ?? e).message}\n${log}`, {cause: e}); }
	finally {
		signal.removeEventListener('abort', disconnect);
		try {
			for (const client of clients) client.close();
			if (child.pid) killBenchmarkBrowser(child);
			await closed;
		}
		finally { rmSync(profile, {recursive: true, force: true, maxRetries: 3}); }
	}
}

const rows = [], report = [];
let reference;
try {
	process.once('SIGINT', interrupt);
	process.once('SIGTERM', interrupt);
	server.listen(0, '127.0.0.1');
	await once(server, 'listening', {signal: stop.signal});
	const url = `http://127.0.0.1:${server.address().port}/demos/heatmap-cells.html`;
	console.log('HEAD:', head, 'Renderers:', arms.join(', '));
	console.log('Raw samples:', dir);
	for (let i = 0; i < samples; i++) for (const dpr of dprs) for (const [k, kind] of kinds.entries()) {
		const first = (i + k) % arms.length;
		for (const arm of [...arms.slice(first), ...arms.slice(0, first)]) {
			stop.signal.throwIfAborted();
			const id = `${i + 1}-dpr${dpr}-${kind}-${arm}`;
			servingBaseline = arm === 'baseline';
			const result = await sample(url + (arm === 'path' ? '' : '?renderer=raster'), arm === 'path' ? arm : 'raster', kind, dpr);
			save(id, {sample: i + 1, dpr, kind, arm, ...result});
			const {fixture, gpu, version, metrics} = result;
			const identity = {controls: fixture.controls, cellsAndColumns: fixture.cellsAndColumns, gl: gpu.gl, chrome: version.product};
			if (!reference) { reference = identity; console.log(identity); }
			assert.deepEqual(identity, reference, `Fixture or browser mismatch in ${id}`);
			rows.push({id, dpr, kind, arm, metrics});
			console.log(`${id}: ${metrics.sweepMs.toFixed(1)} ms`);
		}
	}
	for (const dpr of dprs) for (const kind of kinds) for (const arm of arms) {
		const group = rows.filter(r => r.dpr === dpr && r.kind === kind && r.arm === arm);
		const row = {dpr, kind, arm, samples: group.length};
		for (const key of Object.keys(group[0].metrics)) {
			const values = group.map(r => r.metrics[key]);
			row[key] = values.includes(null) ? null : +median(values).toFixed(2);
		}
		report.push(row);
	}
	const sha256 = Object.fromEntries([...assets].map(([name, bytes]) => [name, createHash('sha256').update(bytes).digest('hex')]));
	save('summary', {binary, head, arms, view, reference, sha256, order: rows.map(r => r.id), medians: report,
		units: 'Per fresh sample: 24 updates, sweep to next rAF (not presentation); submit through uPlot commit microtask. Process CPU ms include 250ms drain; GPU CPU is host time, not device time. Live post-GC V8 heap and backing storage in MiB, not total canvas/VRAM.'});
	console.table(report);
}
finally {
	server.close();
	server.closeAllConnections();
	process.removeListener('SIGINT', interrupt);
	process.removeListener('SIGTERM', interrupt);
}
