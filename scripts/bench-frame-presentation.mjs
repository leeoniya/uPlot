// Add these to the trace configuration. Collect the phase marks separately (blink.user_timing).
export const FRAME_PRESENTATION_PROTOCOL = 'renderer-commit-presentation-v1';
export const FRAME_PRESENTATION_CATEGORIES = Object.freeze(['benchmark', 'disabled-by-default-devtools.timeline']);

const timeline = 'disabled-by-default-devtools.timeline';
const pipeline = 'cc,benchmark,disabled-by-default-devtools.timeline.frame';
const positiveId = n => Number.isSafeInteger(n) && n > 0;
const time = n => Number.isSafeInteger(n) && n >= 0;

function append(map, key, value) {
	if (!map.has(key)) map.set(key, []);
	map.get(key).push(value);
}

// A renderer Commit has no frame source. Never resolve a repeated key by time proximity.
function unique(map, key, value) {
	map.set(key, map.has(key) ? null : value);
}

function label(map, key, value) {
	map.set(key, !map.has(key) || map.get(key) === value ? value : null);
}

// Chrome reuses process-local async IDs. Events from different threads need not arrive in time order.
// Partition each track at reporter boundaries before interpreting its nested stages.
const OPEN = 0, COMMIT = 1, COMMITTED = 2, SUBMIT = 3, PRESENT = 4, CLOSE = 5;
function lifetime({track, open}) {
	if (!track.indexed) {
		track.rows.sort((a, b) => a.ts - b.ts || a.kind - b.kind);
		let previous, depth = 0;
		for (const [i, row] of track.rows.entries()) {
			if (row.kind === OPEN) {
				if (previous) previous.limit = i;
				row.index = i;
				row.isolated = depth === 0;
				depth++;
				previous = row;
			}
			else if (row.kind === CLOSE && depth > 0) depth--;
		}
		if (previous) previous.limit = track.rows.length;
		track.indexed = true;
	}
	return open.isolated ? track.rows.slice(open.index + 1, open.limit) : [];
}

function droppedForkOf(fork, r, commit) {
	if (!fork.droppedFork || fork.track === r.track || fork.tid !== r.tid || fork.source !== r.source || fork.open.ts !== r.open.ts)
		return false;
	const stages = lifetime(fork);
	return stages.length === 1 && stages[0].kind === CLOSE && stages[0].ts <= commit.ts;
}

function endpoint(r, mainCommit, end, displayed, threads) {
	const stages = lifetime(r);
	const [commit, committed, submit, present, close] = stages;
	if (stages.length !== 5 || commit.kind !== COMMIT || committed.kind !== COMMITTED || submit.kind !== SUBMIT ||
		present.kind !== PRESENT || close.kind !== CLOSE || close.ts > end ||
		commit.ts < mainCommit.ts || submit.ts < mainCommit.end || present.ts <= submit.ts)
		return null;
	// In Chrome 159's no-Vulkan export the outer slice can outlast feedback. Display::DidReceivePresentationFeedback
	// traces Display::FrameDisplayed at copy_feedback.timestamp. It corroborates the keyed stage; it does not select a frame.
	if (present.ts !== close.ts && threads.get(displayed.get(present.ts)) !== 'VizCompositorThread') return null;
	return present.ts;
}

/**
 * Feed one complete, loss-free Chrome JSON trace to push, then query its phase marks (trace microseconds).
 * The result is (presentation timestamp - start) / 1000, or null. No browser calls or waits are necessary.
 *
 * The target is the FIRST Commit on the marked renderer main thread in the phase, not the next frame on the display.
 * The reporter can open and send the frame request before start. The renderer must begin the matching BeginMainFrame at or after jsEnd.
 * A unique send supplies the begin-frame source and sequence. The renderer commit identifies the layer tree.
 * The same reporter must record a commit, submission and full presentation without missing or checkerboarded content.
 * The submission-to-presentation stage supplies the timestamp. If the reporter closes later, Viz must record feedback at exactly the stage end.
 * Both must finish by end. There is no fallback to a later commit.
 *
 * This measures Chrome's presentation feedback for that frame. Headless feedback does not measure monitor scanout.
 * The marks identify a thread, not changed pixels. Use an isolated, quiet page with one updating layer tree.
 * A later animation, worker or GPU update can change the chart again. This is not time to final chart completion.
 * A second layer tree or a competing content commit before feedback gives null. A nested NO_UPDATE abort is not a content commit.
 * Repeated reporter keys give null except for explicitly dropped forks that closed without a commit or submission before the main commit.
 * A null result means the measurement is unavailable, not zero latency.
 *
 * Verified with Linux HeadlessChrome 159.0.8154.59. Unknown event shapes are not alternate timing sources.
 * In particular, the 64-bit main_frame_id and display/surface trace IDs can lose precision in JSON.parse. Never join on them.
 */
export function createFramePresentationTracker() {
	const processes = new Map(), threads = new Map();
	const commits = new Map(), mains = new Map(), sends = new Map(), reports = new Map(), tracks = new Map();
	const noUpdates = new Map(), flowStarts = new Map(), flowEnds = new Map(), displayed = new Map();

	function push(e) {
		if (!e || !positiveId(e.pid)) return;
		const {name, ph, cat, pid, tid, ts, dur, args} = e;
		const thread = `${pid}:${tid}`;
		if (ph === 'M' && cat === '__metadata') {
			if (name === 'thread_name') label(threads, thread, args?.name);
			if (name === 'process_name') label(processes, pid, args?.name);
			return;
		}
		if (!positiveId(tid) || !time(ts)) return;
		if (name === 'Commit' && ph === 'X' && cat === timeline) {
			append(commits, thread, {ts, end: time(dur) ? ts + dur : NaN, tree: args?.layerTreeId, seq: args?.frameSeqId});
		}
		else if (name === 'ProxyMain::BeginMainFrame' && ph === 'X' && cat === 'cc,benchmark' &&
			args?.main_frame_pipeline?.step === 'BEGIN_MAIN_FRAME' && positiveId(args.begin_frame_id) && time(dur)) {
			append(mains, `${thread}:${args.begin_frame_id}`, {ts, end: ts + dur});
		}
		else if (name === 'ProxyMain::BeginMainFrame' && cat === 'cc,benchmark' && positiveId(e.id)) {
			if (ph === 's') unique(flowStarts, `${thread}:${ts}`, e.id);
			if (ph === 'f' && e.bp === 'e') unique(flowEnds, `${thread}:${e.id}`, ts);
		}
		else if (name === 'MainFrameAborted' && ph === 'X' && cat === 'cc,benchmark' && time(dur) &&
			args?.main_frame_pipeline?.step === 'ABORTED_ON_MAIN' && args.main_frame_pipeline.aborted_on_main_reason === 'NO_UPDATE') {
			unique(noUpdates, `${thread}:${ts}`, {ts, end: ts + dur});
		}
		else if (name === 'Display::FrameDisplayed' && ph === 'I' && cat === 'benchmark,viz,disabled-by-default-display.framedisplayed') {
			unique(displayed, ts, thread);
		}
		else if (name === 'SendBeginMainFrame' && ph === 'I' && cat === 'cc,benchmark') {
			const data = args?.main_frame_pipeline;
			const id = data?.begin_frame_id;
			if (data?.step === 'SEND_BEGIN_MAIN_FRAME' && positiveId(id?.sequence_number))
				unique(sends, `${thread}:${id.sequence_number}`, {ts, source: id.source_id});
		}
		else if (cat === pipeline && (ph === 'b' || ph === 'e')) {
			const kind = name === 'PipelineReporter' ? OPEN : name === 'Commit' ? COMMIT :
				name === 'SubmitCompositorFrameToPresentationCompositorFrame' ? SUBMIT : null;
			const local = e.id2?.local;
			if (kind === null || typeof local !== 'string' || !/^0x[0-9a-f]+$/.test(local)) return;
			const key = `${thread}:${local}`;
			if (!tracks.has(key)) tracks.set(key, {rows: []});
			const track = tracks.get(key);
			track.indexed = false;
			const row = {ts, kind: ph === 'b' ? kind : kind === OPEN ? CLOSE : kind + 1};
			track.rows.push(row);
			const r = args?.frame_reporter;
			if (row.kind === OPEN && positiveId(r?.layer_tree_host_id) && positiveId(r.frame_sequence)) {
				append(reports, `${pid}:${r.layer_tree_host_id}:${r.frame_sequence}`, {track, open: row, tid, source: r.frame_source,
					original: r.frame_type === undefined, droppedFork: r.frame_type === 'FORKED' && r.state === 'STATE_DROPPED',
					full: r.state === 'STATE_PRESENTED_ALL' && r.has_missing_content === false &&
						r.checkerboarded_needs_raster === false && r.checkerboarded_needs_record === false});
			}
		}
	}

	function latencyMs({pid, tid, start, jsEnd, end} = {}) {
		const thread = `${pid}:${tid}`;
		if (!positiveId(pid) || !positiveId(tid) || ![start, jsEnd, end].every(time) || start > jsEnd || jsEnd >= end ||
			processes.get(pid) !== 'Renderer' || threads.get(thread) !== 'CrRendererMain') return null;

		const phase = (commits.get(thread) ?? []).filter(c => c.ts < end && (c.ts >= start || c.end >= start));
		if (!phase.length) return null;
		const first = phase.reduce((a, b) => a.ts < b.ts ? a : b);
		if (!(first.ts >= jsEnd && first.end <= end) || !positiveId(first.tree) || !positiveId(first.seq) ||
			phase.some(c => c.tree !== first.tree)) return null;

		const enclosingMains = c => (mains.get(`${thread}:${c.seq}`) ?? []).filter(m => m.ts <= c.ts && m.end >= c.end);
		const main = enclosingMains(first);
		if (main.length !== 1 || main[0].ts < jsEnd) return null;
		const candidates = reports.get(`${pid}:${first.tree}:${first.seq}`) ?? [];
		const r = candidates.find(r => r.full);
		if (!r || !positiveId(r.source) || candidates.some(other => other !== r && !(r.original && droppedForkOf(other, r, first)))) return null;
		const compositor = `${pid}:${r.tid}`;
		if (threads.get(compositor) !== 'Compositor') return null;
		const sent = sends.get(`${compositor}:${first.seq}`);
		if (!sent || sent.source !== r.source || sent.ts < r.open.ts || sent.ts > main[0].ts) return null;
		const presented = endpoint(r, first, end, displayed, threads);
		if (presented === null) return null;
		for (const c of phase) {
			if (c === first || c.ts > presented) continue;
			// A synchronous DevTools Commit scope also surrounds an aborted lifecycle pass. Require positive
			// evidence *inside* that exact scope on the marker thread, not a nearby abort or a missing submission.
			const later = enclosingMains(c);
			if (!positiveId(c.seq) || c.seq === first.seq || later.length !== 1 || later[0].ts < main[0].end || later[0].end > presented) return null;
			const flowId = flowStarts.get(`${thread}:${later[0].ts}`);
			const flowEnd = flowEnds.get(`${thread}:${flowId}`);
			const abort = noUpdates.get(`${thread}:${flowEnd}`);
			if (!abort || abort.ts < c.ts || abort.end > c.end) return null;
		}
		return (presented - start) / 1000;
	}

	return {push, latencyMs};
}
