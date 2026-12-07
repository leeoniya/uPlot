import { it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { CDP } from '../../scripts/profile-manual.mjs';
import { cancelTickTrace, startTickTrace, stopTickTrace } from '../../scripts/bench-heatmap-tick-trace.mjs';

const mark = (phase, ts) => ({ph: 'I', cat: 'blink.user_timing', name: 'heatmap:tick:' + phase, ts, pid: 1, tid: 1});
const marks = [mark('input', 1000), mark('end', 11000)];
const roundMarks = Array.from({length: 5}, (_, i) => [mark(`round:${i+1}:input`, 1000 + i * 2000), mark(`round:${i+1}:end`, 2000 + i * 2000)]).flat();
const x = (name, ts, dur, pid = 1, tid = 1) => ({ph: 'X', name, ts, dur, pid, tid});
const m = (pid, name, tid) => ({pid, tid, ph: 'M', name: tid ? 'thread_name' : 'process_name', args: {name}});
const gzip = events => gzipSync(JSON.stringify({traceEvents: events}));

// Exercise the actual method-keyed CDP waiter. In particular, deliver the
// completion notification synchronously, before the Tracing.end response.
function chrome(t, bytes, {completion = {stream: 's'}, read, endError, timeout = 1000, chunkSize = 97} = {}) {
	const socket = new EventTarget(), calls = [];
	const client = new CDP(socket, timeout);
	const reply = msg => socket.dispatchEvent(new MessageEvent('message', {data: JSON.stringify(msg)}));
	let offset = 0;
	socket.send = text => {
		const {id, method, params} = JSON.parse(text);
		calls.push(method);
		let result = {};
		if (method === 'Tracing.start') {
			offset = 0;
			assert.equal(params.transferMode, 'ReturnAsStream');
			assert.equal(params.streamFormat, 'json');
			assert.equal(params.streamCompression, 'gzip');
			assert.ok(params.traceConfig.includedCategories.includes('blink.user_timing'));
		}
		else if (method === 'Tracing.end') {
			if (completion) reply({method: 'Tracing.tracingComplete', params: completion});
			if (endError) return reply({id, error: {message: endError}});
		}
		else if (method === 'IO.read') {
			assert.equal(params.handle, 's');
			assert.ok(params.size > 0 && params.size <= 1024 * 1024);
			if (read) return read({id, reply, offset: offset++});
			const part = bytes.subarray(offset, offset + chunkSize);
			offset += part.length;
			result = {base64Encoded: true, data: part.toString('base64'), eof: offset === bytes.length};
		}
		else {
			assert.equal(method, 'IO.close');
			assert.equal(params.handle, 's');
		}
		reply({id, result});
	};
	t.after(() => assert.equal(client.pending.size, 0));
	return {client, calls};
}

async function directory(t) {
	// Keep real transfer/analysis deadlines without Happy DOM's referenced timeout timers.
	const NativeSignal = t.signal.constructor;
	if (AbortSignal !== NativeSignal) t.mock.method(AbortSignal, 'timeout', NativeSignal.timeout.bind(NativeSignal));
	const dir = await mkdtemp(join(tmpdir(), 'heatmap-tick-'));
	t.after(() => rm(dir, {recursive: true, force: true}));
	return dir;
}

it('saves gzip chunks unchanged and attributes only clipped per-thread unions within one tick', async t => {
	const bytes = gzip([
		x('RunTask', -1000, 14000), x('RunTask', 8800, 9000), x('ThreadControllerImpl::RunTask', -1000, 15000),
		x('EventDispatch', 1000, 6000), x('FunctionCall', 2000, 1000), x('MinorGC', 3000, 1000), x('Layout', 5000, 2000),
		x('UpdateLayoutTree', 4000, 2000), x('Paint', 1000, 40, 9), x('Paint', 12000, 1000),
		x('ThreadControllerImpl::RunTask', 0, 3000, 1, 2), x('RasterTask', 8000, 7000, 1, 3),
		x('V8.GC_MC_BACKGROUND_MARKING', 7000, 3000, 1, 3), x('GPUTask', 5000, 4000, 2, 1), x('RunTask', 7000, 2000, 2, 1),
		x('GPUTask', 0, 9000, 8), x('RunTask', 1000, 5000, 2, 2), x('RunTask', 0, 3000, 3, 1),
		// Ignore a fallback wrapper even where it extends past a preferred task.
		x('ThreadControllerImpl::RunTask', 1000, 10000, 3, 1),
		...[[2, 2, 1000, 'X', 'FramePresented'], [1, 1, 0, 'I', 'DroppedFrame'], [1, 2, 11000, 'I', 'DroppedFrame'],
			[9, 1, 3000, 'I', 'DroppedFrame'], [2, 2, 9000, 'b', 'DrawFrame'], [2, 2, 9100, 'e', 'DrawFrame']]
			.map(([pid, tid, ts, ph, name]) => ({pid, tid, ts, ph, name})),
		...marks.toReversed(), m(1, 'Renderer'), m(2, 'GPU Process'), m(3, 'Browser'), m(9, 'Renderer'),
		m(1, 'CrRendererMain', 1), m(1, 'Compositor', 2), m(1, 'ThreadPoolForegroundWorker', 3),
		m(2, 'CrGpuMain', 1), m(2, 'VizCompositorThread', 2), m(3, 'CrBrowserMain', 1),
	]);
	const {client, calls} = chrome(t, bytes), path = join(await directory(t), 'raw.json.gz');
	await startTickTrace(client);
	await assert.rejects(startTickTrace(client), /already active/);
	const s = await stopTickTrace(client, path);
	assert.equal(calls.at(-1), 'IO.close');
	assert.ok(calls.filter(m => m === 'IO.read').length > 1);
	assert.deepEqual(await readFile(path), bytes);
	assert.equal(s.compressedBytes, bytes.length);
		assert.ok(!('rounds' in s) && !('gc' in s));
	assert.deepEqual(s.window, {input: marks[0].name, end: marks[1].name, startUs: 1000, endUs: 11000, elapsedMs: 10, pid: 1, tid: 1});
	assert.deepEqual(s.workMs, {rendererMainTask: 10, scripting: 6, gc: 1, layout: 3, paint: 0,
		rendererCompositorTask: 2, rasterWorker: 3, backgroundGc: 3, gpuMainTask: 2, vizTask: 5, gpuTask: 4, browserTask: 2});
	assert.equal(s.trackedThreadMs, 10 + 2 + 4 + 4 + 5 + 2);
	assert.equal(s.hardwareGpuMs, null);
	assert.equal(s.indicatorCounts.DrawFrame, 1);
	assert.equal(s.indicatorCounts.FramePresented, 1);
	assert.equal(s.indicatorCounts.DroppedFrame, 0);
	assert.equal(s.indicatorCounts.BeginFrame, null);
	assert.equal(s.threads.find(t => t.threadName === 'Compositor').taskName, 'ThreadControllerImpl::RunTask');
	assert.equal(s.threads.find(t => t.threadName === 'VizCompositorThread').indicatorCounts.FramePresented, 1);
	assert.equal(s.threads.length, 6);
	await startTickTrace(client);
	await cancelTickTrace(client);
	await cancelTickTrace(client);
	assert.deepEqual(calls.slice(-3), ['Tracing.start', 'Tracing.end', 'IO.close']);
});

for (const [kind, protocol, trigger] of [
	['slider', 'heatmap-slider-tick-v1', /trusted input\b.*#height\b.*ArrowRight/],
	['setData', 'heatmap-setData-tick-v1', /trusted click\b.*#set-data\b.*Enter/],
]) it(`reports the ${kind} trigger within the shared trace window`, async t => {
	const {client} = chrome(t, gzip(marks));
	await startTickTrace(client);
	const summary = await stopTickTrace(client, join(await directory(t), 'raw.gz'), kind, 1);
	assert.equal(summary.protocol, protocol);
	assert.equal(summary.window.input, marks[0].name);
	assert.equal(summary.window.end, marks[1].name);
	assert.match(summary.limitations[0], trigger);
	assert.ok(summary.limitations[0].includes(`[${marks[0].name}, ${marks[1].name})`));
});

for (const [kind, selector] of [['slider', '#height-5'], ['setData', '#set-data-5']])
	it(`reports the ${kind} burst trigger and five windows inside the converter's outer window`, async t => {
		const bytes = gzip([...marks, ...roundMarks].toReversed()), {client} = chrome(t, bytes);
		const path = join(await directory(t), 'raw.gz');
		await startTickTrace(client);
		const s = await stopTickTrace(client, path, kind, 5);
		assert.equal(s.protocol, `heatmap-${kind}-burst5-v1`);
		assert.deepEqual(await readFile(path), bytes);
		assert.equal(s.compressedBytes, bytes.length);
		assert.deepEqual(s.window, {input: marks[0].name, end: marks[1].name, startUs: 1000, endUs: 11000, elapsedMs: 10, pid: 1, tid: 1});
		assert.match(s.limitations[0], new RegExp(`trusted click.*${selector}.*Enter.*third rAF.*250 ms`));
		assert.deepEqual(s.rounds.map(r => r.round), [1, 2, 3, 4, 5]);
		for (const [i, r] of s.rounds.entries()) {
			const [a, b] = roundMarks.slice(i * 2, i * 2 + 2);
			assert.deepEqual(r.window, {input: a.name, end: b.name, startUs: a.ts, endUs: b.ts, elapsedMs: 1, pid: 1, tid: 1});
			assert.equal(r.hardwareGpuMs, null);
			assert.deepEqual(r.gc, {minorCount: 0, majorCount: 0, durationMs: null, heapBeforeBytes: null, heapAfterBytes: null,
				heapPairCount: 0, estimatedFreedBytes: null});
		}
	});

it('attributes work, frame outcomes and GC across rounds, gaps and the final drain', async t => {
	const instant = (name, ts) => ({ph: 'I', name, ts, pid: 1, tid: 2});
	const bytes = gzip([
		...marks, ...roundMarks, x('RunTask', 0, 12000), x('FunctionCall', 1000, 4000), x('Layout', 3500, 1500),
		x('RasterTask', 1500, 2500, 1, 2), instant('FramePresented', 1000), instant('DroppedFrame', 2000),
		instant('FramePresented', 3000), instant('DroppedFrame', 10500), instant('FramePresented', 11000),
		// Work overlaps round 1, but the collection start is outside the outer window.
		x('MajorGC', 500, 750),
		{...x('MinorGC', 1500, 750), args: {usedHeapSizeBefore: 1200, usedHeapSizeAfter: 800}},
		x('V8.GCScavenger', 1600, 400),
		// Begin in the gap, end in round 2. Only the outer window owns the heap pair.
		{ph: 'E', pid: 1, tid: 1, ts: 3250, args: {usedHeapSizeAfter: 0}},
		{ph: 'B', pid: 1, tid: 1, ts: 2500, name: 'MajorGC', args: {usedHeapSizeBefore: 500}},
		x('V8.GCCompactor', 2550, 100), x('MinorGC', 3000, 500, 1, 2), x('MajorGC', 3000, 500, 2, 1),
		// No complete pair in round 3; do not coerce strings or pair adjacent collections.
		{...x('MinorGC', 5000, 125), args: {usedHeapSizeAfter: 60, usedHeapSizeBefore: '80'}},
		{...x('MinorGC', 5500, 125), args: {usedHeapSizeBefore: 50}},
		x('V8.GCFinalizeMC', 7000, 125), // phase only in round 4
		{...x('MinorGC', 10000, 250), args: {usedHeapSizeBefore: 50, usedHeapSizeAfter: 75}}, // drain
		x('MajorGC', 11000, 500), m(1, 'Renderer'), m(2, 'Renderer'),
	]);
	const {client} = chrome(t, bytes);
	await startTickTrace(client);
	const s = await stopTickTrace(client, join(await directory(t), 'raw.gz'), 'setData', 5);
	assert.equal(s.parsing.unmatchedEnds, 0);
	assert.equal(s.trackedThreadMs, 12.5);
	assert.deepEqual(s.rounds.map(r => r.trackedThreadMs), [1.5, 2, 1, 1, 1]);
	assert.deepEqual(s.rounds.map(r => r.workMs.scripting), [1, 1, 0, 0, 0]);
	assert.deepEqual(s.rounds.map(r => r.workMs.layout), [0, 0.5, 0, 0, 0]);
	assert.deepEqual(s.rounds.map(r => r.workMs.rasterWorker), [0.5, 1, 0, 0, 0]);
	assert.equal(s.rounds[0].threads.find(t => t.tid === 2).trackedThreadMs, 0.5);
	assert.equal(s.indicatorCounts.FramePresented, 2);
	assert.equal(s.indicatorCounts.DroppedFrame, 2);
	assert.deepEqual(s.rounds.map(r => r.indicatorCounts.FramePresented), [1, 1, 0, 0, 0]);
	assert.deepEqual(s.rounds.map(r => r.indicatorCounts.DroppedFrame), [0, 0, 0, 0, 0]);
	assert.deepEqual(s.gc, {minorCount: 4, majorCount: 1, durationMs: 2.25, heapBeforeBytes: 1200, heapAfterBytes: 75,
		heapPairCount: 3, estimatedFreedBytes: 900});
	assert.deepEqual(s.rounds[0].gc, {minorCount: 1, majorCount: 0, durationMs: 0.75, heapBeforeBytes: 1200, heapAfterBytes: 800,
		heapPairCount: 1, estimatedFreedBytes: 400});
	assert.deepEqual(s.rounds.map(r => r.gc.durationMs), [0.75, 0.25, 0.25, 0, 0]);
	assert.deepEqual(s.rounds.map(r => r.gc.minorCount), [1, 0, 2, 0, 0]);
	assert.deepEqual(s.rounds.map(r => r.gc.majorCount), [0, 0, 0, 0, 0]);
	assert.deepEqual(s.rounds[2].gc, {minorCount: 2, majorCount: 0, durationMs: 0.25, heapBeforeBytes: null, heapAfterBytes: null,
		heapPairCount: 0, estimatedFreedBytes: null});
	assert.equal(s.workMs.gc, s.gc.durationMs + 0.125);
});

it('rejects malformed round windows and keeps the original gzip', async t => {
	const dir = await directory(t);
	const change = (i, fields) => roundMarks.map((m, j) => i === j ? {...m, ...fields} : m);
	for (const [i, [events, pattern]] of [
		[roundMarks.slice(1), /Missing marker: heatmap:tick:round:1:input/],
		[roundMarks.slice(0, -1), /Missing marker: heatmap:tick:round:5:end/],
		[[...roundMarks, roundMarks[6]], /Duplicate marker: heatmap:tick:round:4:input/],
		[[...roundMarks, roundMarks[3]], /Duplicate marker: heatmap:tick:round:2:end/],
		[[...roundMarks, mark('round:6:input', 10000)], /Unexpected round marker/],
		[change(4, {cat: 'cc'}), /Invalid marker/], [change(5, {ph: 'B'}), /Invalid marker/],
		[change(8, {pid: 2}), /renderer main thread/], [change(1, {tid: 2}), /renderer main thread/],
		[change(0, {ts: 999}), /outer window/], [change(9, {ts: 11001}), /outer window/],
		[change(1, {ts: 1000}), /ordered/], [change(2, {ts: 1999}), /nonoverlapping/], [change(2, {ts: 2000}), /ordered/],
		[roundMarks.map((m, i) => ({...m, ts: i < 2 ? m.ts + 2000 : i < 4 ? m.ts - 2000 : m.ts})), /ordered/],
	].entries()) {
		const bytes = gzip([...marks, ...events]), {client} = chrome(t, bytes), path = join(dir, `${i}.gz`);
		await startTickTrace(client);
		await assert.rejects(stopTickTrace(client, path, 'slider', 5), pattern);
		assert.deepEqual(await readFile(path), bytes);
	}
});

it('pairs unordered synchronous records including unknown nested scopes, but not async durations', async t => {
	const events = [[4000, 'E'], [500, 'B', 'Paint'], [2000, 'B', 'ignored'], [3000, 'E'], [6000, 'B', 'Layout'],
		[5000, 'E'], [7000, 'E', 'mismatch'], [8000, 'B', 'never closed'], [0, 'b', 'MajorGC'], [4000, 'e', 'MajorGC']];
	const {client} = chrome(t, gzip([...marks, ...events.map(([ts, ph, name]) => ({ts, ph, name, pid: 1, tid: 1}))]));
	await startTickTrace(client);
	const s = await stopTickTrace(client, join(await directory(t), 'raw'));
	assert.equal(s.workMs.paint, 3);
	assert.equal(s.trackedThreadMs, 3);
	assert.equal(s.workMs.gc, null);
	assert.equal(s.workMs.layout, null);
	assert.equal(s.threads[0].processName, null);
	assert.deepEqual(s.parsing, {events: events.length + 2, invalidIntervals: 0, unmatchedEnds: 1, unmatchedBegins: 1, mismatchedEnds: 1});
});

it('rejects absent, duplicate, invalid, reversed and cross-thread markers, keeping the raw capture', async t => {
	const dir = await directory(t);
	for (const [events, pattern] of [[[], /Missing marker/], [[...marks, marks[0]], /Duplicate marker/],
		[[{...marks[0], cat: 'cc'}, marks[1]], /Invalid marker/], [[{...marks[0], ts: marks[1].ts}, marks[1]], /ordered/],
		[[marks[0], {...marks[1], tid: 3}], /same thread/], [[...marks, m(1, 'Browser')], /renderer main/]]) {
		const {client} = chrome(t, gzip(events)), path = join(dir, pattern.source.replaceAll(' ', '-'));
		await startTickTrace(client);
		await assert.rejects(stopTickTrace(client, path), pattern);
		assert.deepEqual(await readFile(path), gzip(events));
	}
});

it('closes the trace without saving a mislabeled workload', async t => {
	const dir = await directory(t), {client, calls} = chrome(t);
	await startTickTrace(client);
	await assert.rejects(stopTickTrace(client, join(dir, 'raw.gz'), 'setdata'), /Unknown tick trace workload/);
	assert.deepEqual(calls, ['Tracing.start', 'Tracing.end', 'IO.close']);
	for (const rounds of [0, 2, 4, '5', null]) {
		await startTickTrace(client);
		await assert.rejects(stopTickTrace(client, join(dir, 'raw.gz'), 'slider', rounds), /rounds must be 1 or 5/);
		assert.deepEqual(calls.slice(-3), ['Tracing.start', 'Tracing.end', 'IO.close']);
	}
	assert.deepEqual(await readdir(dir), []);
});

it('ends the trace even for invalid/existing paths; partial IO is removed', async t => {
	const dir = await directory(t), path = join(dir, 'existing');
	await writeFile(path, 'original');
	const {client, calls} = chrome(t, null, {read: ({id, reply, offset}) => reply(offset === 0
		? {id, result: {data: 'partial', eof: false}} : {id, error: {message: 'read failed'}})});
	for (const [dest, pattern] of [['relative', /absolute/], [path, /EEXIST/], [join(dir, 'new'), /read failed/]]) {
		await startTickTrace(client);
		await assert.rejects(stopTickTrace(client, dest), pattern);
		assert.equal(calls.at(-1), 'IO.close');
	}
	assert.deepEqual(await readdir(dir), ['existing']);
	assert.equal(await readFile(path, 'utf8'), 'original');
});

it('rejects loss, invalid gzip/JSON, missing stream and a timed-out completion', async t => {
	const dir = await directory(t);
	for (const [i, [bytes, options, pattern, closed]] of [
		[gzip(marks), {completion: {stream: 's', dataLossOccurred: true}}, /lost tick trace data/, true],
		[gzipSync(JSON.stringify({traceEvents: marks, metadata: {dataLoss: true}})), {}, /metadata reports data loss/, true],
		[Buffer.from('bad'), {}, /header/, true], [gzipSync('{'), {}, /truncated document/, true],
		[null, {completion: {}}, /did not return/, false], [null, {completion: null, timeout: 20}, /timed out/, false],
		[null, {endError: 'end failed'}, /end failed/, true],
	].entries()) {
		const {client, calls} = chrome(t, bytes, options);
		await startTickTrace(client);
		await assert.rejects(stopTickTrace(client, join(dir, String(i))), pattern);
		assert.equal(calls.includes('IO.close'), closed);
	}
});

it('bounds compressed data and projected thread state', async t => {
	const dir = await directory(t);
	const data = Buffer.alloc(256 * 1024).toString('base64');
	const {client} = chrome(t, null, {read: ({reply, id}) => reply({id, result: {data, base64Encoded: true, eof: false}})});
	await startTickTrace(client);
	await assert.rejects(stopTickTrace(client, join(dir, 'too-big')), /compressed byte limit/);
	assert.deepEqual(await readdir(dir), []);
	const {client: many} = chrome(t, gzip(Array.from({length: 1025}, (_, i) => m(1, 't', i + 1))));
	await startTickTrace(many);
	await assert.rejects(stopTickTrace(many, join(dir, 'many')), /thread limit/);
});

it('stops inflation at the raw-byte limit, before accepting any markers', async t => {
	const whitespace = gzipSync(Buffer.alloc(2**20, 32));
	const {client} = chrome(t, Buffer.concat([...Array(33).fill(whitespace), gzip(marks)]), {chunkSize: 64 * 1024});
	await startTickTrace(client);
	await assert.rejects(stopTickTrace(client, join(await directory(t), 'large.gz')), /inflated byte limit/);
});

it('expires and closes an abandoned recording without reading it', async t => {
	t.mock.timers.enable({apis: ['setTimeout']});
	const {client, calls} = chrome(t);
	await startTickTrace(client);
	t.mock.timers.tick(15000);
	await assert.rejects(stopTickTrace(client, '/unused'), /discarded/);
	assert.deepEqual(calls, ['Tracing.start', 'Tracing.end', 'IO.close']);
});
