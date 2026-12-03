// Start on the browser CDP endpoint before the driver sends input. Stop after
// the host's end mark. Call cancelTickTrace in finally to discard an unfinished capture.
// Use one owner per browser, no DevTools/other tracer, and finite CDP request
// timeouts (default 30s). Budget separately for start, end/completion and close:
// each can take one CDP timeout in addition to recording, transfer and analysis.
// The host owns socket/process teardown on disconnect, timeout or ambiguous
// protocol failure; never retry such a session in place.
import { createReadStream } from 'node:fs';
import { open, unlink } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import { abortable } from './bench-sample-timeout.mjs';
import { benchmarkTraceConfig } from './benchmarks-trace.mjs';
import { BACKGROUND_GC_EVENTS } from './bench-trace-policy.mjs';
import { readTraceStream } from './bench-trace-stream.mjs';

const INPUT = 'heatmap:tick:input', END = 'heatmap:tick:end';
const roundMarkers = Array.from({length: 5}, (_, i) => [`heatmap:tick:round:${i+1}:input`, `heatmap:tick:round:${i+1}:end`]);
const burstMarkers = new Set(roundMarkers.flat());
const triggers = {
	slider: 'the trusted input event on the focused #height slider from CDP ArrowRight',
	setData: 'the trusted click on the focused #set-data button from CDP Enter',
};
const limits = Object.freeze({
	recordingMs: 15000, transferMs: 30000, analysisMs: 30000,
	compressedBytes: 16 * 2**20, inflatedBytes: 32 * 2**20,
	events: 250000, threads: 1024, processes: 256,
});
const sessions = new WeakMap();

function traceConfig() {
	const base = benchmarkTraceConfig();
	return {...base, traceBufferSizeInKb: 16 * 1024, includedCategories: [...base.includedCategories,
		'devtools.timeline', 'disabled-by-default-devtools.timeline.frame', 'v8', 'v8.execute', 'cc', 'gpu', 'viz', 'benchmark']};
}

// Wait before sending end: Chrome can deliver the event before the response.
// On an end failure, also settle the (CDP-timeout-bounded) waiter: a stale
// method-keyed waiter could otherwise consume the next capture's completion.
async function endTrace(browser, consume) {
	const [complete, end] = await Promise.allSettled([browser.wait('Tracing.tracingComplete'), browser.send('Tracing.end')]);
	if (complete.status === 'rejected') throw end.reason ?? complete.reason;
	const {stream, dataLossOccurred} = complete.value;
	if (!stream) throw end.reason ?? Error('Chrome did not return a tick trace stream');
	try {
		if (end.status === 'rejected') throw end.reason;
		return await consume?.(stream, dataLossOccurred);
	}
	finally { await browser.send('IO.close', {handle: stream}); }
}

export async function startTickTrace(browser) {
	if (sessions.has(browser)) throw Error('A tick trace is already active');
	const state = {phase: 'starting'};
	sessions.set(browser, state);
	try {
		await browser.send('Tracing.start', {transferMode: 'ReturnAsStream', streamFormat: 'json', streamCompression: 'gzip', traceConfig: traceConfig()});
		state.phase = 'recording';
		state.timer = setTimeout(() => {
			state.phase = 'expired';
			// Discard without reading. Retain the result until the owner calls stop/cancel.
			state.discard = endTrace(browser).then(() => null, error => error);
		}, limits.recordingMs);
		state.timer.unref();
	}
	catch (error) { sessions.delete(browser); throw error; }
}

async function finishCapture(browser, consume) {
	const state = sessions.get(browser);
	if (!state && !consume) return;
	if (!state || !['recording', 'expired'].includes(state.phase)) throw Error('No stoppable tick trace');
	clearTimeout(state.timer);
	state.phase = 'stopping';
	try {
		if (state.discard) {
			const error = await state.discard;
			if (error) throw error;
			if (consume) throw Error('Tick trace exceeded the recording time limit and was discarded');
			return;
		}
		return await endTrace(browser, consume);
	}
	finally { sessions.delete(browser); }
}

/** Release an abandoned capture. No-op after stop; does not close the borrowed CDP client. */
export function cancelTickTrace(browser) { return finishCapture(browser); }

async function saveGzip(browser, handle, path) {
	if (typeof path !== 'string' || !isAbsolute(path)) throw Error('Tick trace requires an absolute output path');
	const file = await open(path, 'wx', 0o600);
	const signal = AbortSignal.timeout(limits.transferMs);
	const size = 256 * 1024;
	let bytes = 0;
	try {
		try {
			for (;;) {
				const {data, base64Encoded, eof} = await abortable(() => browser.send('IO.read', {handle, size}), signal);
				if (typeof data !== 'string' || data.length > 4 * Math.ceil(size / 3)) throw Error('Invalid tick trace chunk');
				const chunk = Buffer.from(data, base64Encoded ? 'base64' : 'utf8');
				bytes += chunk.length;
				if (bytes > limits.compressedBytes) throw Error('Tick trace exceeded compressed byte limit');
				if (!chunk.length && !eof) throw Error('Empty non-final tick trace chunk');
				await file.writeFile(chunk, {signal});
				if (eof) return bytes;
			}
		}
		finally { await file.close(); }
	}
	catch (error) { await unlink(path); throw error; }
}

const task = 'RunTask', fallback = 'ThreadControllerImpl::RunTask';
const mainEvents = new Map(Object.entries({
	scripting: ['EventDispatch', 'FunctionCall', 'EvaluateScript', 'RunMicrotasks', 'FireAnimationFrame', 'TimerFire', 'V8.Execute'],
	gc: ['MinorGC', 'MajorGC', 'V8.GCScavenger', 'V8.GCCompactor', 'V8.GCFinalizeMC', 'BlinkGC.AtomicPhase'],
	layout: ['UpdateLayoutTree', 'Layout'], paint: ['PrePaint', 'Paint', 'Layerize'],
}).flatMap(([metric, names]) => names.map(name => [name, metric])));
const indicators = ['BeginFrame', 'BeginMainThreadFrame', 'DrawFrame', 'SubmitCompositorFrame', 'Display::DrawAndSwap',
	'SwapBuffers', 'FramePresented', 'FrameDisplayed', 'Display::FrameDisplayed', 'PresentationFeedback',
	'Display::DidReceivePresentationFeedback', 'DroppedFrame', 'FrameDropped'];
const indicatorNames = new Set(indicators);
const indicatorPhases = new Set(['I', 'i', 'R', 'X', 'B', 'b', 'n']);
const workMetrics = ['rendererMainTask', 'scripting', 'gc', 'layout', 'paint', 'rendererCompositorTask',
	'rasterWorker', 'browserTask', 'gpuMainTask', 'vizTask', 'gpuTask', 'backgroundGc'];
const tracked = new Set([task, fallback, ...mainEvents.keys(), ...BACKGROUND_GC_EVENTS, 'GPUTask', 'RasterTask']);
const nulls = keys => Object.fromEntries(keys.map(key => [key, null]));
const knownMain = new Set(['CrRendererMain', 'Compositor', 'CrGpuMain', 'VizCompositorThread', 'CrBrowserMain']);

function taskBucket(t, main, processName) {
	if (t === main) return 'rendererMainTask';
	if (t.pid === main.pid && t.name === 'Compositor') return 'rendererCompositorTask';
	if ((processName === 'GPU Process' || processName === 'Browser') && t.name === 'VizCompositorThread') return 'vizTask';
	if (processName === 'GPU Process' && t.name === 'CrGpuMain') return 'gpuMainTask';
	if (processName === 'Browser') return 'browserTask';
	return null;
}

const isCollection = name => name === 'MinorGC' || name === 'MajorGC';
const isHeapSize = n => Number.isSafeInteger(n) && n >= 0;

function windowSummary(input, end, startUs, endUs, main, burst) {
	return {window: {input, end, startUs, endUs, elapsedMs: (endUs - startUs) / 1000, pid: main.pid, tid: main.tid},
		workMs: nulls(workMetrics), trackedThreadMs: null, hardwareGpuMs: null, indicatorCounts: nulls(indicators), threads: [],
		...(burst && {gc: {minorCount: 0, majorCount: 0, durationMs: null, heapBeforeBytes: null, heapAfterBytes: null,
			heapPairCount: 0, estimatedFreedBytes: null}})};
}

// Intervals arrive in start order. Count starts once, even if the duration spans a marker.
function observeCollection(gc, e, window, a, b, right) {
	gc.durationMs ??= 0;
	if (e.ts >= window.startUs && e.ts < window.endUs) {
		if (gc.minorCount + gc.majorCount === 0) gc.heapBeforeBytes = e.before ?? null;
		gc.heapAfterBytes = e.after ?? null;
		gc[e.name === 'MinorGC' ? 'minorCount' : 'majorCount']++;
		if (e.before != null && e.after != null) {
			gc.heapPairCount++;
			gc.estimatedFreedBytes = (gc.estimatedFreedBytes ?? 0) + Math.max(0, e.before - e.after);
		}
	}
	if (a >= b) return right;
	gc.durationMs += Math.max(0, b - Math.max(a, right)) / 1000;
	return Math.max(right, b);
}

function summarizeThread(t, main, processName, summaries) {
	const renderer = t.pid === main.pid, gpu = processName === 'GPU Process';
	if (!renderer && !gpu && processName !== 'Browser') return;
	const worker = (renderer || gpu) && t !== main && !knownMain.has(t.name);
	const taskMetric = taskBucket(t, main, processName), taskName = t.hasTask ? task : fallback;
	function metricFor(name) {
		if (name === taskName) return taskMetric;
		if (t === main && mainEvents.has(name)) return mainEvents.get(name);
		if (worker && name === 'RasterTask') return 'rasterWorker';
		if (worker && BACKGROUND_GC_EVENTS.has(name)) return 'backgroundGc';
		if ((renderer || gpu) && name === 'GPUTask') return 'gpuTask';
		return null;
	}
	const states = summaries.map(summary => ({summary, ms: {}, counts: {}, right: {}, lastEnd: -Infinity, gcEnd: -Infinity, total: 0}));
	for (const e of t.intervals.sort((a, b) => a.ts - b.ts)) {
		const metric = metricFor(e.name);
		if (!metric) continue;
		const collection = t === main && isCollection(e.name);
		for (const state of states) {
			const {summary: {window, gc}, ms, right} = state;
			const a = Math.max(window.startUs, e.ts), b = Math.min(window.endUs, e.end);
			if (gc && collection) state.gcEnd = observeCollection(gc, e, window, a, b, state.gcEnd);
			ms[metric] ??= 0;
			if (a >= b) continue;
			// Only the portion beyond the union's right edge is new.
			ms[metric] += Math.max(0, b - Math.max(a, right[metric] ?? -Infinity)) / 1000;
			right[metric] = Math.max(right[metric] ?? -Infinity, b);
			state.total += Math.max(0, b - Math.max(a, state.lastEnd)) / 1000;
			state.lastEnd = Math.max(state.lastEnd, b);
		}
	}
	for (const {ts, name} of t.indicators) {
		for (const {summary: {window, indicatorCounts}, counts} of states) {
			indicatorCounts[name] ??= 0;
			if (ts >= window.startUs && ts < window.endUs) {
				indicatorCounts[name]++;
				counts[name] = (counts[name] ?? 0) + 1;
			}
		}
	}
	for (const {summary, ms, counts, total} of states) {
		for (const [key, value] of Object.entries(ms)) summary.workMs[key] = (summary.workMs[key] ?? 0) + value;
		const available = Object.keys(ms).length > 0;
		if (available) summary.trackedThreadMs = (summary.trackedThreadMs ?? 0) + total;
		if (total || Object.keys(counts).length || t === main) summary.threads.push({pid: t.pid, tid: t.tid, processName,
			threadName: t.name, taskName: Object.hasOwn(ms, taskMetric) ? taskName : null,
			workMs: ms, trackedThreadMs: available ? total : null, indicatorCounts: counts});
	}
}

// Trace order is not global time order. Keep bounded projections, not args or
// the envelope. Resolve late metadata and sort synchronous pairs per thread.
function analyzer(burst) {
	const threads = new Map(), processes = new Map(), marks = new Map();
	const parsing = {events: 0, invalidIntervals: 0, unmatchedBegins: 0, unmatchedEnds: 0, mismatchedEnds: 0};
	function thread({pid, tid}) {
		const key = `${pid}:${tid}`;
		if (!threads.has(key)) {
			if (threads.size >= limits.threads) throw Error('Tick trace exceeded thread limit');
			threads.set(key, {pid, tid, name: null, intervals: [], pairs: [], indicators: []});
		}
		return threads.get(key);
	}
	function interval(t, e, end) {
		if (!tracked.has(e.name)) return;
		if (!Number.isFinite(end) || end < e.ts) { parsing.invalidIntervals++; return; }
		e.end = end;
		t.intervals.push(e);
		if (e.name === task) t.hasTask = true;
	}
	function push({pid, tid, ph, name, cat, ts, dur, args}) {
		if (++parsing.events > limits.events) throw Error('Tick trace exceeded event limit');
		const ids = Number.isSafeInteger(pid) && Number.isSafeInteger(tid);
		if (ph === 'M') {
			const label = typeof args?.name === 'string' ? args.name.slice(0, 128) : null;
			if (name === 'process_name' && Number.isSafeInteger(pid)) {
				processes.set(pid, label);
				if (processes.size > limits.processes) throw Error('Tick trace exceeded process limit');
			}
			if (name === 'thread_name' && ids) thread({pid, tid}).name = label;
			return;
		}
		if (burst && typeof name === 'string' && name.startsWith('heatmap:tick:round:') && !burstMarkers.has(name))
			throw Error(`Unexpected round marker: ${name}`);
		if (name === INPUT || name === END || (burst && burstMarkers.has(name))) {
			if (!ids || !Number.isFinite(ts) || !['I', 'i'].includes(ph) || !cat?.split(',').includes('blink.user_timing')) throw Error(`Invalid marker: ${name}`);
			if (marks.has(name)) throw Error(`Duplicate marker: ${name}`);
			marks.set(name, {ts, thread: thread({pid, tid})});
		}
		if (!ids || !Number.isFinite(ts)) {
			if (tracked.has(name) || ph === 'B' || ph === 'E') parsing.invalidIntervals++;
			return;
		}
		if (indicatorNames.has(name) && indicatorPhases.has(ph)) thread({pid, tid}).indicators.push({ts, name});
		if ((ph === 'X' && tracked.has(name)) || ph === 'B' || ph === 'E') {
			const t = thread({pid, tid}), e = {ts, name, ph};
			// A synchronous end may be unnamed and carry the post-collection sample.
			if (burst && (isCollection(name) || (ph === 'E' && !name))) {
				if (isHeapSize(args?.usedHeapSizeBefore)) e.before = args.usedHeapSizeBefore;
				if (isHeapSize(args?.usedHeapSizeAfter)) e.after = args.usedHeapSizeAfter;
			}
			if (ph === 'X') interval(t, e, Number.isFinite(dur) ? ts + dur : NaN);
			else t.pairs.push(e);
		}
	}
	function pair(t) {
		const stack = [];
		for (const e of t.pairs.sort((a, b) => a.ts - b.ts)) {
			if (e.ph === 'B') stack.push(e);
			else {
				const begin = stack.pop();
				if (!begin) parsing.unmatchedEnds++;
				else if (e.name && e.name !== begin.name) parsing.mismatchedEnds++;
				else {
					if (burst && isCollection(begin.name)) {
						begin.before ??= e.before;
						begin.after = e.after ?? begin.after;
					}
					interval(t, begin, e.ts);
				}
			}
		}
		parsing.unmatchedBegins += stack.length;
		t.pairs.length = 0;
	}
	function finish() {
		for (const name of [INPUT, END]) if (!marks.has(name)) throw Error(`Missing marker: ${name}`);
		const {ts: startUs, thread: main} = marks.get(INPUT), {ts: endUs, thread: last} = marks.get(END);
		if (main !== last || !(endUs > startUs)) throw Error('Tick markers must be ordered on the same thread');
		const mainProcess = processes.get(main.pid);
		if ((mainProcess && mainProcess !== 'Renderer') || (main.name && main.name !== 'CrRendererMain')) throw Error('Expected markers on the renderer main thread');

		const outer = windowSummary(INPUT, END, startUs, endUs, main, burst), summaries = [outer];
		if (burst) {
			let previousEnd = -Infinity;
			for (const [i, [input, end]] of roundMarkers.entries()) {
				for (const name of [input, end]) if (!marks.has(name)) throw Error(`Missing marker: ${name}`);
				const first = marks.get(input), last = marks.get(end);
				if (first.thread !== main || last.thread !== main) throw Error(`Expected ${input} and ${end} on the outer renderer main thread`);
				if (first.ts < startUs || last.ts > endUs || first.ts <= previousEnd || last.ts <= first.ts)
					throw Error(`Expected ordered, nonoverlapping round markers inside the outer window: ${input}, ${end}`);
				summaries.push({round: i+1, ...windowSummary(input, end, first.ts, last.ts, main, burst)});
				previousEnd = last.ts;
			}
		}
		for (const t of threads.values()) {
			pair(t);
			summarizeThread(t, main, processes.get(t.pid) ?? null, summaries);
		}
		return {...outer, parsing, ...(burst && {rounds: summaries.slice(1)})};
	}
	return {push, finish};
}

async function analyzeGzip(path, burst) {
	const analysis = analyzer(burst), deadline = performance.now() + limits.analysisMs;
	let inflatedBytes = 0;
	const {metadata} = await pipeline(createReadStream(path), createGunzip(), async function* (chunks) {
		for await (const chunk of chunks) {
			if (performance.now() > deadline) throw Error('Tick trace analysis timed out');
			inflatedBytes += chunk.length;
			if (inflatedBytes > limits.inflatedBytes) throw Error('Tick trace exceeded inflated byte limit');
			yield chunk;
		}
	}, chunks => readTraceStream(chunks, analysis.push), {signal: AbortSignal.timeout(limits.analysisMs)});
	if (metadata?.dataLoss) throw Error('Trace metadata reports data loss; raw gzip retained, no summary');
	const summary = analysis.finish();
	if (performance.now() > deadline) throw Error('Tick trace analysis timed out');
	return {inflatedBytes, ...summary};
}

/** End even on an invalid destination. Never overwrite. Keep complete raw captures
 * (including data loss or analysis failure); remove partial writes. No raw events in result. */
export async function stopTickTrace(browser, absoluteFilePath, kind = 'slider', rounds = 1) {
	const burst = rounds === 5;
	const compressedBytes = await finishCapture(browser, async (handle, loss) => {
		if (!Object.hasOwn(triggers, kind)) throw Error(`Unknown tick trace workload: ${kind}`);
		if (rounds !== 1 && !burst) throw Error('Tick trace rounds must be 1 or 5');
		const bytes = await saveGzip(browser, handle, absoluteFilePath);
		if (loss) throw Error('Chrome lost tick trace data; raw gzip retained, no summary');
		return bytes;
	});
	const trigger = burst ? `the trusted click on the focused ${kind === 'slider' ? '#height-5' : '#set-data-5'} button from CDP Enter` : triggers[kind];
	const drain = burst ? 'After verification of the final round at its third rAF' : 'After three rAF callbacks';
	return {protocol: `heatmap-${kind}-${burst ? 'burst5' : 'tick'}-v1`, path: absoluteFilePath, compression: 'gzip', compressedBytes, dataLoss: false,
		config: traceConfig(), limits, ...await analyzeGzip(absoluteFilePath, burst), limitations: [
			`[${INPUT}, ${END}) in trace microseconds. The capture-phase listener marks ${trigger}. ${drain}, the host waits 250 ms and issues the end mark in the page. This is not input-to-presentation latency.`,
			'workMs uses clipped synchronous X and paired B/E wall intervals. Each metric is a per-thread union. Scripting includes dispatch/callback scopes; GC, layout and paint may nest. Do not sum breakdowns. trackedThreadMs unions across metrics before adding concurrent threads; not CPU time.',
			'RunTask preferred per thread, otherwise ThreadControllerImpl::RunTask. Renderer main uses marker IDs; compositor uses its thread name. Workers use RasterTask and allowlisted background GC, not generic task wrappers.',
			'Browser tasks (except separate Viz), GPU main, Viz and GPUTask are host-side observations. Browser/GPU processes are shared; overlap does not prove chart ownership, device execution, or GPU completion.',
			'Indicator counts are exact-name instant/start/step records, not unique frames, FPS, or proof of display. Only the marker renderer and named browser/GPU processes are included.',
			'Null means no matching valid record on eligible threads in the trace; zero means observed but no contribution in the window. Unnamed processes outside the marker renderer and unknown scopes are not inferred. Tracing itself adds work.',
			...(burst ? [
				'Rounds are subwindows, not additional work. Outer totals also cover the gaps and drain. GC counts are observed renderer-main MinorGC/MajorGC starts, not nested phases. durationMs is their clipped wall-time union, including collections that started before the window.',
				'heapBeforeBytes and heapAfterBytes are the first counted collection’s before sample and the last counted collection’s after sample, or null when missing. estimatedFreedBytes sums positive before-minus-after drops over heapPairCount complete pairs (null if none). This is not total allocation or retained memory.',
			] : []),
		]};
}
