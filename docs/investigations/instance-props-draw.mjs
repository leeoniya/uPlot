// From the project root: node docs/investigations/instance-props-draw.mjs [--quick] [--reverse] [--case=time/layout/full --updates=256]
// Defaults to Firefox. Set CHROME_BIN to run Chrome Headless Shell instead.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { cpus, tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { rolldown, VERSION } from 'rolldown';

const read = path => readFileSync(path, 'utf8');
// Keep the measured variants reproducible after the production cleanup.
const ref = 'f7f3d9f4c19350bd5a209d1a6b27639ab3dca682';
const original = new Map();
function snapshot(path) {
	if (!original.has(path))
		original.set(path, execFileSync('git', ['--no-pager', 'show', `${ref}:${path}`], { encoding: 'utf8' }));
	return original.get(path);
}
const shipped = snapshot('dist/uPlot.iife.min.js');
const quick = process.argv.includes('--quick');
const chrome = process.env.CHROME_BIN;
const binary = chrome || process.env.FIREFOX_BIN || 'firefox';
const browser = chrome ? 'chrome' : 'firefox';
const version = execFileSync(binary, ['--version'], { encoding: 'utf8', timeout: 10000 }).trim();
const edits = ['log', 'lines', 'mark', 'values', 'hint'];

// Fail on stale anchors. These edits apply only to the in-memory input of the first pass.
function sources(changes) {
	const files = Object.fromEntries(['uPlot', 'helpers', 'opts', 'axis'].map(f => [f, snapshot(`src/${f}.js`)]));
	function edit(file, before, after, count = 1) {
		assert.equal(files[file].split(before).length - 1, count, `${file}: ${before}`);
		files[file] = files[file].replaceAll(before, after);
	}
	const u = (...a) => edit('uPlot', ...a);
	const h = (...a) => edit('helpers', ...a);
	const o = (...a) => edit('opts', ...a);
	const a = (...args) => edit('axis', ...args);
	for (const change of changes) {
		switch (change) {
			case 'log':
				u('logAxisSplits,', 'logAxisSplits, expLog,');
				u('axis._log = distr == 3 && axis.logExp && (log == 2 ? log2 : log10)', 'expLog(axis, sc)');
				h('import { ptDia }', 'import { ptDia, expLog }');
				h('minSpace, axis._log)', 'minSpace, expLog(axis, scale))');
				o('export function logAxisSplits(', `export function expLog(axis, scale) {
					return scale.distr == 3 && axis.logExp && (scale.log == 2 ? log2 : log10);
				}
				export function logAxisSplits(`);
				o('const logBase = self.scales[axis.scale].log;\n\n\tif (axis._log)', `const scale = self.scales[axis.scale];
					const logBase = scale.log;
					const log = expLog(axis, scale);
					if (log)`);
				o('axis._log(', 'log(', 2);
				break;
			case 'lines':
				u('if (emph.stroke || emph.width != null || emph.dash)\n\t\t\t\t\taxis.ticks._emph = axis.grid._emph = emph;', '');
				u('filts, ori, pos0, len)', 'filts, ori, pos0, len, flags)');
				u('let emph = lines._emph;\n\t\tlet flags = emph && axes[axisIdx]._emph;', '');
				u('let style = pass ? emph : lines;', 'let style = pass ? axes[axisIdx].emph : lines;');
				u('if (ticks.show)\n\t\t\t\tdrawOrthoLines', `let e = axis.emph;
					let flags = axis._emph && (e.stroke || e.width != null || e.dash) && axis._emph;
					if (ticks.show) drawOrthoLines`);
				u('basePos, tickSize * shiftDir);', 'basePos, tickSize * shiftDir, flags);');
				u('ori == 0 ? plotHgt : plotWid);', 'ori == 0 ? plotHgt : plotWid, flags);');
				break;
			case 'mark':
				u('axis._timed = timed;\n\t\t\t\taxis._mark =', 'let mark =');
				u('axis._emphFont = emph.font;', 'if (timed) axis._roll = mark; else axis._mark = mark; axis._emphFont = emph.font;');
				h('let timed = axis._timed;', 'let timed = axis._roll;');
				h('if (mark && !timed)', 'if (mark)');
				h('mark ? splits.slice()', 'mark || timed ? splits.slice()');
				h('_incr, filtered, mark)', '_incr, filtered, timed)');
				break;
			case 'values':
				a('let { _labelValues,', 'let { _values,', 2);
				a('_labelValues[i]', '_values[i]', 2);
				break;
			case 'hint':
				u('axis._early = !isVt && dynamic;', '');
				u('axis._sizeHint = dynamic ? axisSizeHint : size;', 'axis._sizeHint = dynamic ? null : size;');
				u('show && axis._early', 'show && axis.side % 2 == 0 && axis._sizeHint == null');
				u('size = axis._sizeHint;', 'size = axis._sizeHint ?? axisSizeHint;');
				u('axis._sizeHint > 0', '(axis._sizeHint ?? axisSizeHint) > 0', 2);
				break;
			case 'span':
				u('self._pointsSpan = null;', '');
				o('self._pointsSpan ??= abs(', 'abs(');
				break;
			case 'result':
				u('if (sc._axisY && isFullyImplicit(request.min, request.max))', 'if (result == null)');
				u('let result = results[k] = {};', 'let result = results[k] = sc._axisY && isFullyImplicit(request.min, request.max) ? null : {};');
				break;
			case 'policy':
				u('function initScale(scaleKey)', 'let policies = Object.create(null); function initScale(scaleKey)');
				u('parent._policyY = null;', 'policies[scaleOpts.from] = null;');
				u('sc._policyY = rangeYPolicy;', 'policies[scaleKey] = rangeYPolicy;');
				u('sc._axisY = (mode', 'sc._policyY = (mode');
				u('!sc.time && sc._policyY != null &&', '!sc.time &&');
				u('opts.axes?.[i]?.space == null);', 'opts.axes?.[i]?.space == null) ? policies[axis.scale] : null;');
				u('axes.forEach(initAxis);', 'axes.forEach(initAxis); policies = null;');
				u('if (sc._axisY &&', 'if (sc._policyY &&');
				break;
			case 'cutoff':
				u('sc._minAbs = isObj(scan)', 'sc._minAbs = scan === false ? undefined : isObj(scan)');
				u('sc._scanOff = scan === false;', '');
				u('!sc._scanOff', 'sc._minAbs !== undefined');
				break;
			case 'probe': // Only the validation page loads this instrumented copy of the five axis edits.
				u('function updateLayout() {', 'function updateLayout() { counts.layouts++;');
				u('function setScales() {', 'function setScales() { counts.scales++;');
				u('sc._rawY = [minMax[0]', 'counts.implicit++; sc._rawY = [minMax[0]');
				u('let e = axis.emph;', 'counts.styles++; let e = axis.emph;');
				u('let style = pass ?', 'counts.passes++; let style = pass ?');
				u('flags[i] = emph.show', 'counts.marks++; flags[i] = emph.show');
				o('function expLog(axis, scale) {', 'function expLog(axis, scale) { counts.logs++;');
				o('function seriesPointsShow(self, si) {', 'function seriesPointsShow(self, si) { counts.points++;');
				a('i < _labelWidths.length; i++) {', 'i < _labelWidths.length; i++) { counts.labels++;', 2);
				break;
			default: throw Error(change);
		}
	}
	return files;
}

async function build(changes) {
	const files = sources(changes);
	const first = await rolldown({ input: './src/uPlot.js', plugins: [{
		name: 'property-trial',
		load: id => files[basename(id, '.js')] ?? snapshot(relative('.', id)),
	}] });
	const entry = resolve('dist/uPlot.esm.js');
	const { output: [esm] } = await first.generate({ file: entry, format: 'es', name: 'uPlot', comments: { jsdoc: false } });
	await first.close();
	const second = await rolldown({ input: entry, plugins: [{ name: 'esm', load: id => id === entry ? esm.code : null }] });
	const { output: [chunk] } = await second.generate({
		file: 'dist/uPlot.iife.min.js', format: 'iife', name: 'uPlot', esModule: false, banner: shipped.split('\n', 1)[0],
		minify: {
			compress: { target: 'es2022', treeshake: { propertyReadSideEffects: false } },
			mangle: { toplevel: false, reserved: ['uPlot'] },
			codegen: { removeWhitespace: true, legalComments: 'inline' },
		},
		comments: { legal: true, annotation: false, jsdoc: false },
	});
	await second.close();
	return chunk.code;
}

console.log(`${version}, Rolldown ${VERSION}`);
const plots = { base: await build([]), aa: shipped };
assert.ok(plots.base === shipped, 'Baseline differs from dist. Use the locked Rolldown version and matching source.');
for (const name of [...edits, 'span', 'result', 'policy', 'cutoff']) {
	plots[name] = await build([name]);
	assert.ok(plots[name] !== shipped, name);
}
plots.axes = await build(edits);
plots.probe = await build([...edits, 'probe']);
plots.current = read('dist/uPlot.iife.min.js');
const css = snapshot('dist/uPlot.min.css');
const cases = read('docs/investigations/instance-props-cases.js');
const reverse = process.argv.includes('--reverse');
const focus = process.argv.find(s => s.startsWith('--case='))?.slice(7);
if (focus != null) assert.match(focus, /^[a-z]+\/[a-z]+\/[a-z]+$/);
const batch = Number(process.argv.find(s => s.startsWith('--updates='))?.slice(10) ?? 0);
assert.ok(Number.isSafeInteger(batch) && batch >= 0 && batch % 2 === 0 && (!batch || (focus && !quick)), 'Use an even update count with --case');
const order = Object.keys(plots);
if (reverse) order.reverse();
const files = new Map(Object.entries(plots).map(([key, code]) => [`/${key}.js`, `${code}\nplots.${key} = uPlot;`]));
for (const validate of [true, false]) {
	const tags = order.filter(k => validate || (k !== 'probe' && k !== 'current')).map(k => `<script src="/${k}.js"></script>`).join('');
	files.set(validate ? '/' : '/time', `<!doctype html><meta charset="utf-8"><style>${css} .uplot {position:absolute;top:0;left:0}</style>
		<body><script>const plots = {}, validate = ${validate}, quick = ${quick}, reverse = ${reverse}, focus = ${JSON.stringify(focus ?? '')}, batch = ${batch};</script>${tags}<script>${cases}</script>`);
}

const { promise, resolve: done, reject } = Promise.withResolvers();
let checks, log = '', child;
const server = createServer(async (req, res) => {
	try {
		if (req.method === 'GET' && files.has(req.url)) {
			res.writeHead(200, {
				'Content-Type': req.url.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8',
				'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp',
			});
			res.end(files.get(req.url));
		}
		else if (req.method === 'POST' && req.url === '/report') {
			let body = '';
			for await (const chunk of req) body += chunk;
			const report = JSON.parse(body);
			res.end('ok');
			if (report.error) reject(Error(report.error));
			else if (report.checks) {
				checks = report.checks;
				console.log(`State, pixels and draw counts matched. Cases: ${checks.length}.`);
			}
			else done(report);
		}
		else res.writeHead(404).end();
	}
	catch (error) { res.end(); reject(error); }
});
const profile = mkdtempSync(join(tmpdir(), 'props-browser-'));
const timer = setTimeout(() => reject(Error(`Benchmark exceeded 240 s. ${log}`)), 240000);
try {
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');
	const url = `http://127.0.0.1:${server.address().port}/`;
	if (!chrome)
		writeFileSync(join(profile, 'user.js'), 'user_pref("dom.max_script_run_time", 120);\nuser_pref("privacy.reduceTimerPrecision", false);\n');
	const args = chrome ? [`--user-data-dir=${profile}`, '--window-size=1280,900', '--disable-background-networking', url] :
		['--headless', '--no-remote', '--profile', profile, url];
	child = spawn(binary, args, { detached: true, env: { ...process.env, TZ: 'UTC' }, stdio: ['ignore', 'pipe', 'pipe'] });
	for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { log = (log + data).slice(-3000); });
	child.once('error', reject);
	child.once('exit', code => reject(Error(`Browser exited with ${code}. ${log}`)));
	const report = await promise;
	assert.equal(report.rows.length, checks.length);
	const suffix = focus ? '-' + focus.replaceAll('/', '-') + (batch ? '-' + batch : '') : '';
		const path = `test/output/instance-props-${browser}${suffix}${quick ? '-quick' : ''}${reverse ? '-reverse' : ''}.json`;
	mkdirSync('test/output', { recursive: true });
	writeFileSync(path, JSON.stringify({ version, cpu: cpus()[0].model, rolldown: VERSION, checks, ...report }, null, 2) + '\n');
	console.table(report.rows.map(({ name, stats }) => ({ name, 'base µs': stats.base.us,
		...Object.fromEntries(Object.entries(stats).slice(1).map(([k, v]) => [k, v.pct])),
	})));
	console.log(`Paired median changes in %. Full results: ${path}`);
}
finally {
	clearTimeout(timer);
	if (child?.pid && child.exitCode == null && child.signalCode == null) {
		const exit = once(child, 'exit');
		try { process.kill(-child.pid, 'SIGKILL'); } catch {}
		await exit;
	}
	server.close();
	server.closeAllConnections();
	rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
}
