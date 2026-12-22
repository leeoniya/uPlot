import uPlot from '../src/uPlot.js';
import { rangeY } from '../src/rangeY.js';
import { generateHeatmapCells } from './lib/heatmapCellsData.js';
import { adaptHeatmapFrame, inferHeatmapGrid } from './lib/heatmapFrameAdapters.js';
import { heatmapPlugin } from './lib/heatmapPlugin.js';
import { scatterPlugin } from './lib/scatterPlugin.js';
import { adaptExemplarFrame, generateClassicExemplarFrame, generateNativeExemplarFrame } from './lib/heatmapExemplarData.js';
import { bucketLabel } from './lib/heatmapBuckets.js';
import { canLog, factorInfo } from './lib/heatmapGrid.js';
import { setupRepeatControls } from './lib/heatmapRepeatControls.js';


// Spectral, cool to warm; interpolate when the palette size changes, not for each cell.
const stops = ['5e4fa2', '3288bd', '66c2a5', 'abdda4', 'e6f598', 'ffffbf', 'fee08b', 'fdae61', 'f46d43', 'd53e4f', '9e0142'];
const rgb = stops.map(hex => [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16)));

const exactRange = (u, min, max) => [min, max];
const axisLines = { stroke: '#252a30', width: 2 };
const utcDate = ms => uPlot.tzDate(ms, 'Etc/UTC');
const date = uPlot.fmtDate('{M}/{D}/{YY}');
const hm = uPlot.fmtDate('{h}:{mm}{aa}');
const hms = uPlot.fmtDate('{h}:{mm}:{ss}{aa}');
const hmsMs = uPlot.fmtDate('{h}:{mm}:{ss}.{fff}{aa}');

function formatTimeRange(x0, x1) {
	const start = utcDate(x0), end = utcDate(x1);
	const d0 = date(start), d1 = date(end);
	const clock = x0 % 1000 || x1 % 1000 ? hmsMs : x0 % 60000 || x1 % 60000 ? hms : hm;
	return `${d0} ${clock(start)}–${d0 === d1 ? '' : d1 + ' '}${clock(end)} UTC`;
}

function formatSeconds(seconds) {
	const abs = Math.abs(seconds);
	const scale = abs == 0 || abs >= 1 ? 1 : abs >= 1e-3 ? 1e3 : 1e6;
	const unit = scale == 1 ? 's' : scale == 1e3 ? 'ms' : 'µs';
	return `${Number((seconds * scale).toPrecision(3))} ${unit}`;
}


const format = value => Number(value.toPrecision(5)).toString();

function datasetLoader(id) {
	if (id === 'synthetic') return () => generateHeatmapCells({xGapProbability: 0.02})[0];
	if (id === 'categorical') return () => ({
		schema: {fields: [{name: 'Method', type: 'string'}, {name: '2xx'}, {name: '4xx'}, {name: '5xx'}]},
		data: {values: [['GET', 'POST', 'DELETE'], [25, 18, 6], [4, 3, 0], [1, 0, 2]]},
	});
	const file = id.replace(/[A-Z]/g, c => '-' + c.toLowerCase());
	return async signal => {
		const response = await fetch(`./data/heatmap-${file}.json`, {signal});
		if (!response.ok) throw new Error(`HTTP ${response.status}`);
		const [frame] = await response.json();
		return frame;
	};
}

export function createDemo(root, frames, {numericXY = [], zeroHeight = 4, ...additional} = {}) {
	const select = root.querySelector('#dataset');
	const options = new Map(Array.from(select.options, o => [o.value, o]));
	let sources;
	if (Array.isArray(frames)) {
		// Callers can still supply their own in-memory Grafana frames.
		const frame = type => frames.find(f => f.schema.meta?.type === type);
		sources = {synthetic: frame('heatmap-cells'), classic: frame('heatmap-rows'), timeseries: frame('timeseries-wide'),
			snapshot1: datasetLoader('snapshot1'), snapshot2: datasetLoader('snapshot2'), xyDense: numericXY[0],
			xySparse: numericXY[1], xyBounds: numericXY[2], categorical: datasetLoader('categorical'), ...additional};
	}
	else sources = frames ?? Object.fromEntries(Array.from(options.keys(), id => [id, datasetLoader(id)]));
	const added = [];
	for (const [id, source] of Object.entries(sources)) {
		if (!source || options.has(id)) continue;
		const option = root.ownerDocument.createElement('option');
		option.value = id;
		option.textContent = source.schema?.name || id;
		select.appendChild(option);
		added.push(option);
	}
	for (const [id, option] of options) option.disabled = !sources[id];
	if (!sources[select.value]) select.value = Object.keys(sources).find(id => sources[id]);
	const status = root.querySelector('#status'), legend = root.querySelector('#legend');
	let view, request;
	async function setDataset() {
		request?.abort();
		const {signal} = request = new AbortController();
		view?.destroy();
		view = null;
		legend.hidden = true;
		const id = select.value, label = select.selectedOptions[0].textContent;
		status.textContent = `Loading ${label}…`;
		try {
			let source = sources[id];
			if (typeof source === 'function') source = source(signal);
			if (source?.then) source = await source;
			if (signal.aborted) return;
			const dataset = adaptHeatmapFrame(source), y = dataset.grid.y;
			const numericY = y.ordinal && y.align !== 0 ? inferHeatmapGrid(source, true).y : y;
			const valueLabel = dataset.valueUnit === 'reqps' ? 'Requests/s' : dataset.valueUnit ??
				(source.schema.meta?.type?.startsWith('timeseries-') ? 'Value' : 'Count');
			// Only histograms need the original source to switch between ordinal and numeric buckets.
			view = createView(root, isHistogram(y) ? source : null, numericY, dataset, valueLabel, zeroHeight);
			legend.hidden = false;
		}
		catch (error) {
			if (!signal.aborted) status.textContent = `Cannot load ${label}: ${error.message}`;
		}
	}
	setDataset();
	select.disabled = false;
	select.addEventListener('change', setDataset);
	return {
		get plot() { return view?.plot; },
		// Keep the selected axes and units. Pass the source to keep bucket representation switching available.
		setFrame(frame) { view?.setFrame(frame); },
		destroy() {
			select.disabled = true;
			select.removeEventListener('change', setDataset);
			for (const option of added) option.remove();
			request.abort();
			view?.destroy();
			view = null;
		},
	};
}

const isHistogram = y => y.align !== 0 && (y.ordinal || y.labels != null);

function createView(root, source, numericY, activeFrame, valueLabel, zeroHeight) {
	const { grid } = activeFrame;
	const { time } = grid.x;
	const yUnit = grid.y.unit;
	const formatY = yUnit === 's' ? formatSeconds : yUnit ? v => `${format(v)} ${yUnit}` : format;
	let yKind, mode, plot;

	const colorCountInput = root.querySelector('#color-count');
	const colorCountValue = root.querySelector('#color-count-value').firstChild;
	let palette;

	function updatePalette() {
		const colorCount = colorCountInput.valueAsNumber;
		colorCountValue.data = `${colorCount}`;
		palette = Array.from({ length: colorCount }, (_, i) => {
			const t = i / (colorCount - 1) * (rgb.length - 1);
			const lo = Math.min(Math.floor(t), rgb.length - 2);
			return `rgb(${rgb[lo].map((v, c) => Math.round(v + (rgb[lo + 1][c] - v) * (t - lo))).join(',')})`;
		});
	}
	updatePalette();

	let heatmap, exemplars, hover;
	const exemplarToggle = root.querySelector('#exemplars');
	const hoverToggle = root.querySelector('#hover');

	const status = root.querySelector('#status');
	const colorRamp = root.querySelector('#color-ramp');
	const colorMin = root.querySelector('#color-min');
	const colorMax = root.querySelector('#color-max');

	const host = root.querySelector('#plot');
	const height = root.querySelector('#height');
	const heightValue = root.querySelector('#height-value').firstChild;
	const cellGap = root.querySelector('#cell-gap');
	const cellGapValue = root.querySelector('#cell-gap-value').firstChild;
	let gap = cellGap.valueAsNumber;
	cellGapValue.data = `${gap}px`;

	const setFrameButton = root.querySelector('#set-data');
	const yScale = root.querySelector('#y-scale');
	const colorScale = root.querySelector('#color-scale');
	const colorScaleLabel = root.querySelector('#color-scale-label');

	// Select from the ordinary grid; numericY controls which alternatives the menu offers.
	if (grid.y.ordinal) yScale.value = 'ordinal';
	else if (grid.y.factor == null) yScale.value = 'linear';
	else if (!canLog(grid.y)) yScale.value = 'asinh';
	else yScale.value = factorInfo(grid.y.factor)?.base === 2 ? 'log' : 'log10';

	function syncYScale() {
		const y = activeFrame.grid.y;
		const centered = y.ordinal && y.align === 0;
		const histogram = isHistogram(y);
		// A single native bin (or none) establishes no new progression for auto-ranging.
		const geometric = y.factor != null || (y.bins <= 1 && !y.zeroBucket && yKind === 'geometric');
		yKind = centered ? 'category' : histogram ? 'histogram' : geometric ? 'geometric' : 'numeric';

		const availableY = numericY ?? y;
		const numeric = !availableY.ordinal;
		const ordinal = !!y.ordinal || histogram && source != null;
		const log = canLog(availableY);
		const enabled = {ordinal, log, log10: log, linear: numeric, asinh: numeric};
		for (const option of yScale.options) option.disabled = !enabled[option.value];
		yScale.disabled = !numeric;
		if (y.ordinal) yScale.value = 'ordinal';
		else if (yScale.value === 'ordinal') yScale.value = 'linear';
		// With no bins there are no bounds to invalidate an already selected log scale.
		else if (y.bins > 0 && !log && yScale.value.startsWith('log')) yScale.value = 'asinh';
		mode = yScale.value;
	}

	heightValue.data = `${height.value}px`;

	function setFrame(frame) {
		exemplars = null;
		source = frame.schema ? frame : null;
		numericY = source ? inferHeatmapGrid(source, true).y : null;
		activeFrame = source ? adaptHeatmapFrame(source, yScale.value !== 'ordinal') : frame;
		installFrame();
	}

	function prepareExemplars() {
		const {x, y} = activeFrame.grid;
		const rows = source?.schema.meta?.type === 'heatmap-rows';
		const classic = rows || !source && y.ordinal && y.align !== 0;
		const native = !rows && !(numericY ?? y).ordinal;
		exemplarToggle.disabled = !x.time || x.ordinal || !(x.step > 0) || !(classic || native);
		if (exemplarToggle.disabled || !exemplarToggle.checked) {
			exemplars = null;
			return null;
		}
		if (exemplars == null) {
			// Sample source buckets, not their current display coordinates.
			let input = activeFrame;
			if (classic && !y.ordinal) input = adaptHeatmapFrame(source);
			else if (!classic && y.ordinal) input = adaptHeatmapFrame(source, true);
			const frame = (classic ? generateClassicExemplarFrame : generateNativeExemplarFrame)(input, {seed: 1});
			const columns = Object.fromEntries(frame.schema.fields.map((f, i) => [f.name, frame.data.values[i]]));
			exemplars = {frame, columns};
		}
		const positiveLog = mode.startsWith('log');
		if (exemplars.positiveLog !== positiveLog) {
			exemplars.points = adaptExemplarFrame(exemplars.frame, y, positiveLog);
			exemplars.positiveLog = positiveLog;
		}
		return exemplars.points;
	}

	function applyFrame(u, cells, points) {
		const {grid} = activeFrame;
		heatmap.config({grid});
		u.setData([null, cells, points]);
		const {x, y} = grid;
		const summary = `${cells[0].length.toLocaleString()} cells · ${x.bins}`;
		if (yKind === 'geometric') {
			const label = !time ? 'columns' : x.step % 60000 !== 0 ? `${x.step / 1000}-second intervals` :
				`${x.step === 60000 ? 'one' : x.step / 60000}-minute intervals`;
			const scale = mode === 'log10' ? 'log₁₀' : mode === 'log' ? 'log₂' : mode;
			status.textContent = `${summary} ${label} · ${scale} Y · ${hoverToggle.checked ? 'peak-per-pixel hover · ' : ''}sparse input`;
		}
		else {
			status.textContent = `${summary} columns · ${y.bins} ${y.ordinal ? 'ordinal rows' : 'rows'}`;
			if (yKind === 'histogram' && !y.ordinal && y.bins > 0) {
				const scale = u.scales.y;
				const [lo, hi] = scale.scan(u, 'y');
				const [min, max] = scale.range(u, lo, hi, 'y');
				status.textContent += ` · Y auto range: ${format(min)}–${format(max)}`;
				if (mode.startsWith('log') && y.start === 0) status.textContent += ` (zero clipped to ${format(min)} on log)`;
			}
		}
	}

	// Each tooltip probes index 0 for its columns before the first frame is installed.
	function cellValues(u, si, i) {
		const data = u.data?.[si];
		const cell = data && heatmap.cellAt(i);
		if (!cell) return {X: '', Y: '', [valueLabel]: ''};
		const {x0, x1, y0, y1, count} = cell;
		const {x: gx, y: gy} = activeFrame.grid;
		const X = bucketLabel(gx, data[0][i]) ?? (time ? formatTimeRange(x0, x1) : `${format(x0)}–${format(x1)}`);
		const Y = bucketLabel(gy, data[1][i]) ?? `${formatY(y0)}–${formatY(y1)}`;
		return {X, Y, [valueLabel]: format(count)};
	}

	function exemplarValues(u, si, i) {
		const t = u.data?.[si]?.[0]?.[i];
		if (t == null || !exemplars) return {Time: '', Value: '', Bucket: '', Method: '', Route: '', Status: '', 'Trace ID': ''};
		const {Value, le, ge, method, route, status_code, traceID} = exemplars.columns;
		return {
			Time: new Date(t).toISOString(), Value: String(Value[i]),
			Bucket: le ? `le: ${le[i]}` : ge ? `ge: ${ge[i]}` : '',
			Method: method[i], Route: route[i], Status: status_code[i], 'Trace ID': traceID[i],
		};
	}

	function createPlot(width, plotHeight = height.valueAsNumber) {
		const cellHover = hoverToggle.checked;
		const geometric = yKind === 'geometric', histogram = yKind === 'histogram';
		const isLog = mode.startsWith('log');
		const logBase = mode == 'log10' ? 10 : 2;

		const numericView = histogram && mode !== 'ordinal';
		const limitToOccupied = numericView && mode === 'linear';

		const distr = isLog ? 3 : mode == 'asinh' ? 4 : 1;
		const tickAware = geometric && mode === 'linear';
		let occupiedMax;

		// A one-sided marker needs pixels at zero, not an extension to its tiny source edge.
		function includeZero(min, max) {
			if (min == null || max == null) return [null, null];
			const zero = activeFrame.grid.y.zeroBucket;
			return [
				min === zero?.[0] && max !== zero[1] ? 0 : Math.min(0, min),
				max === zero?.[1] && min !== zero[0] ? 0 : Math.max(0, max),
			];
		}

		function frameYRange(u, min, max) {
			if (min == null || max == null) return [null, null];
			if (geometric && isLog) {
				const range = uPlot.rangeLog(min, max, logBase, true);
				if (activeFrame.grid.y.zeroBucket) range[0] = min; // Keep the reserved display interval, not the rounded power.
				return range;
			}
			if (geometric && mode === 'asinh') return uPlot.rangeAsinh(...includeZero(min, max), 2, true);
			return [min, limitToOccupied ? occupiedMax ?? max : max];
		}

		function clampDragRange(u, key, min, max) {
			// Use the frame's display bounds, not the current zoom or the raw zero-bucket edges.
			const scale = u.scales[key];
			let [lo, hi] = scale.scan(u, key);
			if (key === 'y' && tickAware) {
				const ticks = rangeY(lo, hi, u.bbox.height / u.pxRatio);
				if (ticks) ({min: lo, max: hi} = ticks);
			}
			else [lo, hi] = scale.range(u, lo, hi, key);
			if (lo == null || hi == null) return null;
			min = Math.max(min, lo);
			max = Math.min(max, hi);
			return min < max ? [min, max] : null;
		}

		const opts = {
			mode: 2,
			ms: 1,
			tzDate: utcDate,
			width,
			height: plotHeight,
			legend: { show: false, live: false },
			cursor: {
				x: false, y: false,
				dataIdx: () => null, // Only the plugins can report a hit.
				points: hover ? { one: true, fill: 'transparent', stroke: 'white', width: 1 } : { show: false },
				drag: { x: true, y: true, setRange: clampDragRange },
			},
			scales: {
				x: { time, range: exactRange },
				y: {
					distr, log: logBase, asinh: () => heatmap.asinhThreshold,
					...(tickAware ? {axis: 1} : {range: frameYRange}),
				},
			},
			axes: [
				// Canvas-only axes keep their DOM hit targets from intercepting edge-cell hover in Chrome.
				{ dom: false, stroke: '#b7bdc5', grid: axisLines, ticks: axisLines },
				{
					dom: false,
					stroke: '#b7bdc5',
					grid: axisLines,
					ticks: axisLines,
					size: histogram ? uPlot.autoAxisSize : 85,
				},
			],
			hooks: {init: [u => {
				if (tickAware) {
					const y = u.scales.y, scan = y.scan;
					y.scan = (...args) => includeZero(...scan(...args));
				}
				const axis = u.axes[1], filter = axis.filter;
				// Supply the numeric fallback before the plugin installs its grid-label formatter.
				if (yKind !== 'category' && (!histogram || numericView && yUnit))
					axis.values = (u, splits) => splits.map(v => v == null ? null : formatY(v));
				// Layout filters the labels first. Both line passes use those same positions until the next layout.
				let candidates, visible;
				axis.filter = (u, splits, ...rest) => {
					candidates = splits;
					return visible = filter(u, splits, ...rest);
				};
				axis.ticks.filter = axis.grid.filter = (u, splits, ...rest) => splits === candidates ? visible : axis.filter(u, splits, ...rest);
			}]},
			series: [
				{},
				{ label: 'Heatmap', values: cellHover ? cellValues : undefined },
				{ label: 'Exemplars', scan: false, values: hover ? exemplarValues : undefined },
			],
			plugins: [heatmap = heatmapPlugin({
				hover: cellHover, tooltip: true,
				cellGap: () => gap,
				zeroHeight,
				colors: () => palette,
				colorScale: () => colorScale.value,
				onColorScale({ min, max, stops, scale }) {
					colorMin.textContent = format(min);
					colorMax.textContent = format(max);
					colorScaleLabel.textContent = `${valueLabel} · ${scale == 'sqrt' ? '√' : scale == 'cbrt' ? '∛' : scale} scale`;
					colorRamp.style.background = min == max ? stops[0][1] :
						`linear-gradient(to right, ${stops.map(([offset, color]) => `${color} ${offset * 100}%`).join(', ')})`;
				},
				onPrepare: limitToOccupied ? (u, minY, maxY) => { occupiedMax = maxY; } : undefined,
			}), scatterPlugin({
				include: new Set([2]), hover, tooltip: true,
				points: {shape: 2, width: 0, fill: 'magenta'},
				// A size descriptor clips even uniform squares to the interactive plot area.
				disp: {size: {kind: 1, values: () => 7}},
			})],
		};
		if (!hover) {
			// Only the document needs mousemove during a drag. Neither series needs a hit test.
			opts.cursor.bind = {
				mousemove: (u, target, move) => target === u.over ? null : move,
				mouseleave: () => null,
			};
		}
		if (isLog) Object.assign(opts.axes[1], {logExp: true, filter: heatmap.filterLogSplits});
		return new uPlot(opts, null, host);
	}

	function installFrame(cells = activeFrame.data[1], restoreZoom) {
		const prevKind = yKind, prevMode = mode, prevHover = hover;
		syncYScale();
		const points = prepareExemplars();
		hover = hoverToggle.checked || points != null;
		if (!plot || restoreZoom || yKind !== prevKind || mode !== prevMode || hover !== prevHover) {
			const width = plot?.width ?? (host.clientWidth || 1000), plotHeight = plot?.height;
			plot?.destroy();
			plot = createPlot(width, plotHeight);
		}
		applyFrame(plot, cells, points);
		if (restoreZoom) {
			// Reapplying automatic bounds would lock them on the new plot.
			for (const key of ['x', 'y'])
				if (restoreZoom[key]._lock) plot.setScale(key, restoreZoom[key]);
		}
	}
	installFrame();

	const resize = () => plot.setSize({ width: host.clientWidth || 1000, height: height.valueAsNumber });
	const setHeight = () => {
		heightValue.data = `${height.value}px`;
		resize();
	};
	const setGap = () => {
		gap = cellGap.valueAsNumber;
		cellGapValue.data = `${gap}px`;
		plot.redraw(false, false);
	};

	const setColorScale = () => plot.redraw(false, false);
	const setColorCount = () => {
		updatePalette();
		setColorScale();
	};
	const setYScale = () => {
		if (source && yKind === 'histogram' && (yScale.value === 'ordinal') !== !!activeFrame.grid.y.ordinal)
			return setFrame(source);
		installFrame();
	};
	const toggleHover = () => installFrame(plot.data[1], plot.scales);
	const toggleExemplars = () => {
		// Without cell hover, exemplars also switch the cursor and tooltip infrastructure on or off.
		if (!hoverToggle.checked) return toggleHover();
		plot.setData([null, plot.data[1], prepareExemplars()], false);
		plot.redraw(false, false);
	};
	const refreshFrame = () => installFrame(activeFrame.data[1].slice());
	const controls = [
		[height, 'input', setHeight], [cellGap, 'input', setGap], [setFrameButton, 'click', refreshFrame],
		[yScale, 'change', setYScale], [colorScale, 'change', setColorScale],
		[colorCountInput, 'input', setColorCount], [exemplarToggle, 'change', toggleExemplars], [hoverToggle, 'change', toggleHover],
	];
	for (const [control, event, handler] of controls) {
		control.addEventListener(event, handler);
		if (control !== yScale && control !== exemplarToggle) control.disabled = false;
	}
	window.addEventListener('resize', resize);
	const cleanupRepeats = setupRepeatControls(root);

	return {
		get plot() { return plot; },
		setFrame,
		destroy() {
			cleanupRepeats();
			for (const [control, event, handler] of controls) {
				control.removeEventListener(event, handler);
				control.disabled = true;
			}
			window.removeEventListener('resize', resize);
			plot.destroy();
		},
	};
}
