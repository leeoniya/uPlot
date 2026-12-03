// Make a viewer copy of a single-page heatmap tick trace. Never change the raw recording.
import {readFileSync, statSync, writeFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';

const suffix = '.trace.json.gz';
function convert(path) {
	if (!path.endsWith(suffix)) throw Error('Expected a *.trace.json.gz recording, not a sample or summary JSON. Use --trace when running the benchmark.');
	const base = path.slice(0, -suffix.length);
	const bytes = statSync(path).size;
	if (bytes > 16 * 2**20) throw Error('File exceeds the heatmap tick trace limit');
	// Trace arguments can contain 64-bit IDs. Round-tripping them through a JS Number can break flow links.
		const doc = JSON.parse(gunzipSync(readFileSync(path), {maxOutputLength: 32 * 2**20}), (_, v, ctx) =>
			typeof v === 'number' && Math.abs(v) > Number.MAX_SAFE_INTEGER ? JSON.rawJSON(ctx.source) : v);
	const events = doc.traceEvents;
	if (!Array.isArray(events)) throw Error('Missing traceEvents array');
	const starts = events.filter(e => e.name === 'TracingStartedInBrowser');
	if (starts.length !== 1) throw Error('Expected one browser trace start event');
	const start = starts[0];
	if (!start.args?.data?.frames?.length) {
		// Browser-target CDP can emit TracingStartedInBrowser without WebContents frame data.
		// Use only evidence from this tick; never assume the first Renderer PID is the plot.
		const report = JSON.parse(readFileSync(base + '.json', 'utf8'));
		const {window, compressedBytes} = report.trace ?? {};
		if (!window || bytes !== compressedBytes || !report.url || !['slider', 'setData'].includes(report.kind))
			throw Error('Expected the matching traced sample JSON beside this recording');
		for (const [mark, ts] of [['heatmap:tick:input', window.startUs], ['heatmap:tick:end', window.endUs]]) {
			const matches = events.filter(e => e.name === mark && e.cat?.split(',').includes('blink.user_timing'));
			if (matches.length !== 1 || matches[0].ts !== ts || matches[0].pid !== window.pid || matches[0].tid !== window.tid)
				throw Error(`Sample JSON does not match the recording at ${mark}`);
		}
		const frames = new Set();
		for (const e of events) {
			if (e.pid !== window.pid || e.tid !== window.tid || e.ts < window.startUs || e.ts >= window.endUs ||
				(e.name !== 'PrePaint' && e.name !== 'Layerize')) continue;
			const data = e.args?.data;
			if (data?.isMainFrame === true && data.isOutermostMainFrame === true && typeof data.frame === 'string' && data.frame)
				frames.add(data.frame);
		}
		if (frames.size !== 1) throw Error(`Found ${frames.size} outermost frame IDs during the tick; cannot identify the page unambiguously`);
		start.args ??= {};
		start.args.data ??= {};
		start.args.data.frames = [{frame: [...frames][0], processId: window.pid, url: report.url, name: '', isOutermostMainFrame: true, isInPrimaryMainFrame: true}];
	}
	const out = base + '.devtools.json';
	writeFileSync(out, JSON.stringify(doc), {flag: 'wx', mode: 0o600});
	return out;
}

const paths = process.argv.slice(2);
if (!paths.length) {
	console.error('Usage: node scripts/heatmap-trace-for-devtools.mjs <sample.trace.json.gz> [...]');
	process.exitCode = 1;
}
for (const path of paths) {
	try { console.log(convert(path)); }
	catch (error) { console.error(`${path}: ${error.message}`); process.exitCode = 1; }
}
