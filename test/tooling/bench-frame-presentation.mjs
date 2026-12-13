import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {analyzeBenchmarkTrace} from '../../scripts/analyze-benchmarks-trace.mjs';
import {createFramePresentationTracker, FRAME_PRESENTATION_CATEGORIES, FRAME_PRESENTATION_PROTOCOL} from '../../scripts/bench-frame-presentation.mjs';
import {GC_CATEGORIES, TRACE_ACCOUNTING} from '../../scripts/bench-trace-policy.mjs';
import {benchmarkTraceMetadata} from '../../scripts/benchmarks-trace.mjs';

// Reduced CDP ReturnAsStream JSON from a Linux HeadlessChrome 159.0.8154.59 uPlot setData update.
// Subtract 3118458555 us (the start mark) from all timestamps. Omit unused fields, not join keys.
const pid = 9488, tid = 9488, impl = 9507;
const window = {pid, tid, start: 0, jsEnd: 3215, end: 157625};
const cc = 'cc,benchmark', timeline = 'disabled-by-default-devtools.timeline';
const pipeline = cc + ',disabled-by-default-devtools.timeline.frame';
const submission = 'SubmitCompositorFrameToPresentationCompositorFrame';
const reporter = {state: 'STATE_PRESENTED_ALL', layer_tree_host_id: 2, frame_sequence: 29, frame_source: 4294967296,
	has_missing_content: false, checkerboarded_needs_raster: false, checkerboarded_needs_record: false};
const meta = (name, tid, value) => ({pid, tid, ph: 'M', cat: '__metadata', ts: 0, name, args: {name: value}});
const stage = (name, ph, ts, args = {}) => ({pid, tid: impl, cat: pipeline, id2: {local: '0x1'}, name, ph, ts, args});
const rows = {
	process: meta('process_name', 0, 'Renderer'), mainThread: meta('thread_name', tid, 'CrRendererMain'),
	implThread: meta('thread_name', impl, 'Compositor'),
	open: stage('PipelineReporter', 'b', 35, {frame_reporter: reporter}),
	send: {pid, tid: impl, name: 'SendBeginMainFrame', cat: cc, ph: 'I', ts: 1494,
		args: {main_frame_pipeline: {begin_frame_id: {sequence_number: 29, source_id: 4294967296}, step: 'SEND_BEGIN_MAIN_FRAME'}}},
	main: {pid, tid, name: 'ProxyMain::BeginMainFrame', cat: cc, ph: 'X', ts: 4044, dur: 1938,
		args: {begin_frame_id: 29, main_frame_pipeline: {step: 'BEGIN_MAIN_FRAME'}}},
	commit: {pid, tid, name: 'Commit', ph: 'X', cat: timeline, ts: 4206, dur: 1774, args: {frameSeqId: 29, layerTreeId: 2}},
	implCommit: stage('Commit', 'b', 5939), committed: stage('Commit', 'e', 5981), submit: stage(submission, 'b', 6257),
	present: stage(submission, 'e', 7657), close: stage('PipelineReporter', 'e', 7657),
};
const events = Object.values(rows);
function measure(input, phase = window) {
	const tracker = createFramePresentationTracker();
	input.forEach(tracker.push);
	return tracker.latencyMs(phase);
}
function changed(key, changes) {
	return Object.values({...rows, [key]: {...rows[key], ...changes}});
}

describe('Chrome compositor presentation feedback', () => {
	it('adds frame feedback categories and declares the protocol only for opt-in captures', () => {
		const defaults = benchmarkTraceMetadata();
		assert.deepEqual(benchmarkTraceMetadata(false), defaults);
		assert.throws(() => benchmarkTraceMetadata('false'), TypeError);
		assert.deepEqual(defaults.config.includedCategories, ['blink.user_timing', timeline, ...GC_CATEGORIES]);
		assert.equal(defaults.accountingProtocol, TRACE_ACCOUNTING);
		assert.ok(!Object.hasOwn(defaults, 'presentationProtocol'));

		const enabled = benchmarkTraceMetadata(true);
		assert.deepEqual(enabled, {...defaults, presentationProtocol: FRAME_PRESENTATION_PROTOCOL,
			config: {...defaults.config, includedCategories: ['blink.user_timing', 'benchmark', timeline, ...GC_CATEGORIES]}});
	});

	it('reports presentMs only for protocol-enabled data updates in a chart-population trace', () => {
		const updateStart = 200000;
		const traceEvents = events.map(e => e.ph === 'M' ? e : {...e, ts: updateStart + e.ts});
		const mark = (name, ts) => traceEvents.push({pid, tid, cat: 'blink.user_timing', ph: 'I', name, ts});
		mark('benchmark:capture:presentation-test', 0);
		const phases = [
			['small-init', 1000, 2000, 180000],
			['data-update', updateStart, updateStart + window.jsEnd, updateStart + window.end],
			['resize', 400000, 402000, 610000],
			['hover-10', 650000, 1110000, 1320000],
		].map(([operation, start, jsEnd, end], i) => {
			const id = `sample-${i}`;
			for (const [suffix, ts] of [['start', start], ['js-end', jsEnd], ['end', end]])
				mark(`benchmark:${id}:${suffix}`, ts);
			return {id, operation, variant: 'uplot', dpr: 1, round: 0, warmup: false,
				jsMs: (jsEnd - start) / 1000, windowMs: (end - start) / 1000};
		});
		const report = {
			captureId: 'presentation-test', phase: 'chart-population', initProtocol: 'settled-work-v1',
			resizeProtocol: 'retained-resize-v1', hoverProtocol: 'hover-ten-v3',
			lifecycle: {operations: phases.map(p => p.operation), resizeSize: {width: 1200, height: 400}},
			hover: {variants: ['idle', 'uplot'], count: 10, intervalMs: 50},
			samples: [{...phases[1], phases}],
			trace: {accountingProtocol: TRACE_ACCOUNTING, presentationProtocol: FRAME_PRESENTATION_PROTOCOL},
		};
		const presentSamples = analysis => analysis.samples.filter(s => Object.hasOwn(s, 'presentMs')).map(s => [s.operation, s.presentMs]);
		const result = analyzeBenchmarkTrace({traceEvents}, report);
		assert.deepEqual(presentSamples(result), [['data-update', 7.657]]);
		assert.deepEqual(result.phaseGroups.filter(g => Object.hasOwn(g.metrics, 'presentMs')).map(g => [g.operation, g.metrics.presentMs.min]),
			[['data-update', 7.657]]);

		for (const [captureLoss, metadataLoss] of [[true, false], [false, true]]) {
			const loss = analyzeBenchmarkTrace({traceEvents, metadata: {dataLoss: metadataLoss}},
				{...report, trace: {...report.trace, dataLoss: captureLoss}});
			assert.deepEqual(presentSamples(loss), [['data-update', null]]);
		}
		const legacy = analyzeBenchmarkTrace({traceEvents}, {...report, trace: {accountingProtocol: TRACE_ACCOUNTING}});
		assert.deepEqual(presentSamples(legacy), []);
		assert.ok(legacy.phaseGroups.every(g => !Object.hasOwn(g.metrics, 'presentMs')));
	});
	it('uses the full presentation timestamp, relative to start, independent of arrival order', () => {
		assert.deepEqual(FRAME_PRESENTATION_CATEGORIES, ['benchmark', timeline]);
		assert.equal(measure(events), 7.657);
		assert.equal(measure(events.toReversed(), {...window, start: 10, end: 7657}), 7.647);
	});

	it('requires every link, including both ends of the presentation stage', () => {
		for (const [key, row] of Object.entries(rows))
			assert.equal(measure(events.filter(e => e !== row)), null, key);
		for (const name of ['AnimationFrame::Presentation', 'SwapEndToPresentationCompositorFrame', 'DrawFrame', 'GPUTask'])
			assert.equal(measure(changed('present', {name})), null, name);
		assert.equal(measure(changed('present', {ts: 7656})), null);
	});

	it('allows the reporter to open and send before start, but not main work before jsEnd', () => {
		const phase = {...window, start: 2000};
		assert.equal(measure(events, phase), 5.657);
		assert.equal(measure(events, {...phase, jsEnd: rows.main.ts}), 5.657);
		assert.equal(measure(events, {...phase, jsEnd: rows.main.ts + 1}), null);
		assert.equal(measure(changed('send', {ts: rows.open.ts - 1}), phase), null);
	});

	it('rejects old or in-flight main work, late feedback, and invalid windows', () => {
		for (const changes of [{start: 4300, jsEnd: 4310}, {jsEnd: 4100}, {end: 7656},
			{jsEnd: -1}, {jsEnd: 157626}, {end: NaN}, {pid: impl}, {tid: impl}])
			assert.equal(measure(events, {...window, ...changes}), null);
		assert.equal(measure(changed('submit', {ts: 5900})), null);
		assert.equal(measure(changed('send', {ts: 4045})), null);
	});

	it('requires full content, not merely a reporter or submission end', () => {
		for (const changes of [{state: 'STATE_DROPPED'}, {state: 'STATE_PRESENTED_PARTIAL'}, {state: 'STATE_NO_UPDATE_DESIRED'},
			{checkerboarded_needs_raster: true}, {checkerboarded_needs_record: true}, {has_missing_content: true}, {has_missing_content: undefined}])
			assert.equal(measure(changed('open', {args: {frame_reporter: {...reporter, ...changes}}})), null);
	});

	it('does not cross a process, thread, layer tree, frame source, sequence, category, or async track', () => {
		for (const [key, changes] of [['commit', {pid: 99}], ['main', {tid: impl}], ['send', {tid}], ['open', {cat: cc}],
			['close', {tid}], ['present', {id2: {global: '0x1'}}], ['committed', {id2: {local: '0x2'}}],
			['commit', {args: {layerTreeId: 3, frameSeqId: 29}}], ['main', {args: {...rows.main.args, begin_frame_id: 30}}],
			['open', {args: {frame_reporter: {...reporter, frame_source: 8}}}], ['open', {args: {frame_reporter: {...reporter, frame_sequence: 2 ** 60}}}]])
			assert.equal(measure(changed(key, changes)), null, key);
		assert.equal(measure([...events, meta('thread_name', tid, 'Compositor')]), null);
	});

	it('rejects competing joins and does not skip the first commit to claim a later successful frame', () => {
		for (const row of [rows.send, {...rows.send, ts: 1}, rows.main, rows.commit, rows.open, rows.present, {...rows.open, id2: {local: '0xff'}},
			{...rows.commit, ts: 3600, args: {...rows.commit.args, frameSeqId: 28}}, {...rows.commit, ts: 7000},
			{...rows.commit, ts: 19000, args: {...rows.commit.args, layerTreeId: 3}}])
			assert.equal(measure([...events, row]), null, row.name);
	});

	it('resolves the dropped fork and NO_UPDATE pass in combined no-Vulkan sample-17', () => {
		// Actual offsets in us from the phase mark, with the renderer pid/tids aliased to this fixture.
		const start = 20000, ts = offset => start + offset;
		const phase = {pid, tid, start, jsEnd: ts(6223), end: ts(207861)};
		const onTrack = (local, name, ph, offset, args) => ({...stage(name, ph, ts(offset), args), id2: {local}});
		const r = {...reporter, frame_sequence: 785};
		const main = (seq, offset, dur) => ({...rows.main, ts: ts(offset), dur, args: {...rows.main.args, begin_frame_id: seq}});
		const commit = (seq, offset, dur) => ({...rows.commit, ts: ts(offset), dur, args: {frameSeqId: seq, layerTreeId: 2}});
		const viz = {pid: 10692, tid: 10738};
		const sample = {
			process: rows.process, mainThread: rows.mainThread, implThread: rows.implThread,
			vizThread: {...meta('thread_name', viz.tid, 'VizCompositorThread'), ...viz},
			open: onTrack('0x4b', 'PipelineReporter', 'b', -11216, {frame_reporter: r}),
			fork: onTrack('0x4f', 'PipelineReporter', 'b', -11216, {frame_reporter: {...r, frame_type: 'FORKED', state: 'STATE_DROPPED'}}),
			forkEnd: onTrack('0x4f', 'PipelineReporter', 'e', 6867),
			send: {...rows.send, ts: ts(2055), args: {main_frame_pipeline: {step: 'SEND_BEGIN_MAIN_FRAME',
				begin_frame_id: {sequence_number: 785, source_id: r.frame_source}}}},
			main: main(785, 6651, 514), commit: commit(785, 6924, 240),
			implCommit: onTrack('0x4b', 'Commit', 'b', 7237), committed: onTrack('0x4b', 'Commit', 'e', 7268),
			nextMain: main(786, 7245, 145), nextCommit: commit(786, 7355, 33),
			flow: {pid, tid, cat: cc, name: 'ProxyMain::BeginMainFrame', ph: 's', id: 3507, ts: ts(7245)},
			flowEnd: {pid, tid, cat: cc, name: 'ProxyMain::BeginMainFrame', ph: 'f', bp: 'e', id: 3507, ts: ts(7382)},
			abort: {pid, tid, cat: cc, name: 'MainFrameAborted', ph: 'X', ts: ts(7382), dur: 5,
				args: {main_frame_pipeline: {step: 'ABORTED_ON_MAIN', aborted_on_main_reason: 'NO_UPDATE'}}},
			submit: onTrack('0x4b', submission, 'b', 7873), present: onTrack('0x4b', submission, 'e', 8902),
			displayed: {...viz, name: 'Display::FrameDisplayed', cat: 'benchmark,viz,disabled-by-default-display.framedisplayed', ph: 'I', ts: ts(8902)},
			close: onTrack('0x4b', 'PipelineReporter', 'e', 8905),
		};
		const replay = changes => measure(Object.values({...sample, ...changes}).filter(Boolean).toReversed(), phase);
		assert.equal(replay({}), 8.902);
		for (const changes of [
			{displayed: null}, {displayed: {...sample.displayed, ts: ts(8903)}}, {vizThread: null},
			{forkEnd: null}, {fork: {...sample.fork, args: {frame_reporter: {...r, state: 'STATE_DROPPED'}}}},
			{extra: onTrack('0x4f', 'Commit', 'b', 6800)}, {nextMain: null}, {abort: null},
			{abort: {...sample.abort, tid: impl}}, {abort: {...sample.abort, dur: 7}},
			{flowEnd: {...sample.flowEnd, id: 3508}}, {abort: {...sample.abort, args: {main_frame_pipeline: {step: 'ABORTED_ON_MAIN'}}}},
		]) assert.equal(replay(changes), null, Object.keys(changes).join());
	});

	it('separates successive lifetimes of the same local ID, including incomplete and out-of-order input', () => {
		const next = structuredClone(rows);
		next.open.args.frame_reporter.frame_sequence = 30;
		next.send.args.main_frame_pipeline.begin_frame_id.sequence_number = 30;
		next.main.args.begin_frame_id = next.commit.args.frameSeqId = 30;
		const later = Object.values(next).filter(e => e.ph !== 'M').map(e => ({...e, ts: e.ts + 16000}));
		const tracker = createFramePresentationTracker();
		[...later, ...events.filter(e => e !== rows.present)].forEach(tracker.push);
		assert.equal(tracker.latencyMs(window), null);
		tracker.push(rows.present);
		assert.equal(tracker.latencyMs(window), 7.657);
		assert.equal(tracker.latencyMs({...window, start: 16000, jsEnd: 19215}), 7.657);
		assert.equal(measure([...events.filter(e => e !== rows.close), ...later]), null);
		// The combined trace also has lifetimes that close before their own commit and submission stages.
		const broken = later.map(e => e.name === 'PipelineReporter' && e.ph === 'e' ? {...e, ts: next.implCommit.ts + 16000} : e);
		assert.equal(measure([...broken, ...events]), 7.657);
		assert.equal(measure([...broken, ...events], {...window, start: 16000, jsEnd: 19215}), null);
	});
});
