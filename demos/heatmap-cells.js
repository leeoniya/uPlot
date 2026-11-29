import uPlot from '../src/uPlot.js';
import { rangeY } from '../src/rangeY.js';
import { snapshot1, snapshot2 } from './data/heatmap-snapshots.js';
import { heatmapRunEnd, onLogGrid } from './lib/heatmapFrame.js';
import { adaptHeatmapFrame } from './lib/heatmapFrameAdapters.js';
import { heatmapPlugin } from './lib/heatmapPlugin.js';


// Spectral, cool to warm; interpolate when the palette size changes, not for each cell.
const stops = ['5e4fa2', '3288bd', '66c2a5', 'abdda4', 'e6f598', 'ffffbf', 'fee08b', 'fdae61', 'f46d43', 'd53e4f', '9e0142'];
const rgb = stops.map(hex => [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16)));

const exactRange = (u, min, max) => [min, max];
const filterAxisSplits = (u, splits, axisIdx, space, incr) => u.axes[axisIdx].filter(u, splits, axisIdx, space, incr);
const axisLines = { stroke: '#252a30', width: 2 };
const utcDate = seconds => uPlot.tzDate(seconds * 1000, 'Etc/UTC');

function formatSeconds(seconds) {
	const abs = Math.abs(seconds);
	const scale = abs == 0 || abs >= 1 ? 1 : abs >= 1e-3 ? 1e3 : 1e6;
	const unit = scale == 1 ? 's' : scale == 1e3 ? 'ms' : 'µs';
	return `${Number((seconds * scale).toPrecision(3))} ${unit}`;
}

// Each Y split is an edge rank, even after zoom hides earlier ticks.
function bucketEdgeLabels(axis) {
	if (!axis) return;
	const { values } = axis;
	return {
		splits: (u, idx, min, max) => {
			const ranks = [];
			for (let i = Math.max(0, Math.ceil(min)); i <= max && i < values.length; i++) ranks.push(i);
			return ranks;
		},
		values: (u, visible) => visible.map(v => v == null ? null : values[v]),
	};
}


const format = value => Number(value.toPrecision(5)).toString();

export function createDemo(root, frames, {numericXY = [], zeroHeight = 4, ...additional} = {}) {
	const frame = type => frames.find(f => f.schema.meta?.type === type);
	const sources = new Map(Object.entries({
		synthetic: frame('heatmap-cells'), classic: frame('heatmap-rows'), timeseries: frame('timeseries-wide'),
		snapshot1, snapshot2, xyDense: numericXY[0], xySparse: numericXY[1], xyBounds: numericXY[2],
		categorical: {
			schema: {fields: [{name: 'Method', type: 'string'}, {name: '2xx'}, {name: '4xx'}, {name: '5xx'}]},
			data: {values: [['GET', 'POST', 'DELETE'], [25, 18, 6], [4, 3, 0], [1, 0, 2]]},
		},
		...additional,
	}));
	const datasets = new Map();
	const select = root.querySelector('#dataset');
	const options = new Map(Array.from(select.options, o => [o.value, o]));
	const added = [];
	for (const [id, source] of sources) {
		if (!source || options.has(id)) continue;
		const option = root.ownerDocument.createElement('option');
		option.value = id;
		option.textContent = source.schema.name || id;
		select.appendChild(option);
		added.push(option);
	}
	for (const [id, option] of options) option.disabled = !sources.get(id);
	select.value = [...sources].find(([, source]) => source != null)[0];
	let view;
	function setDataset() {
		const id = select.value, source = sources.get(id);
		if (!datasets.has(id)) datasets.set(id, adaptHeatmapFrame(source));
		const dataset = datasets.get(id);
		const valueLabel = dataset.valueUnit === 'reqps' ? 'Requests/s' : dataset.valueUnit ??
			(source.schema.meta?.type?.startsWith('timeseries-') ? 'Value' : 'Count');
		view?.destroy();
		view = createView(root, dataset, valueLabel, zeroHeight);
	}
	setDataset();
	select.disabled = false;
	select.addEventListener('change', setDataset);
	return {
		get plot() { return view.plot; },
		destroy() {
			select.disabled = true;
			select.removeEventListener('change', setDataset);
			for (const option of added) option.remove();
			view.destroy();
		},
	};
}

function createView(root, dataset, valueLabel, zeroHeight) {
	const { fields, grid, ySize = 1, time, data: sourceData, numeric, yUnit, hasZeroBucket, factor } = dataset;
		const xSize = fields ? grid.x.step ?? 1 : dataset.xSize;
	const formatY = yUnit === 's' ? formatSeconds : yUnit ? v => `${format(v)} ${yUnit}` : format;
	const ordinalY = dataset.axes?.[1] != null;

	const centeredX = grid?.x?.categories != null, centeredY = grid?.y?.categories != null;

	const canMirror = dataset.canLog && factor != null && onLogGrid(sourceData[1][1][0], 0, Math.log(factor));
	const columnLabel = !time ? 'columns' : xSize % 60 !== 0 ? `${xSize}-second intervals` :
		`${xSize === 60 ? 'one' : xSize / 60}-minute intervals`;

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
	const xRange = [0, xSize];

	let data = sourceData, activeFrame = dataset;
	let signedData, heatmap;


	function mirroredData() {
		if (signedData == null) {
			const [xs, yMin, yMax, counts] = sourceData[1];
			const cells = Array.from({ length: 4 }, () => new Array(xs.length * 2));
			let index = 0;
			const add = (x, lo, hi, count) => {
				cells[0][index] = x;
				cells[1][index] = lo;
				cells[2][index] = hi;
				cells[3][index++] = count;
			};
			for (let start = 0; start < xs.length;) {
				const end = heatmapRunEnd(xs, start);
				for (let i = end - 1; i >= start; i--) add(xs[i], -yMax[i], -yMin[i], counts[i]);

				for (let i = start; i < end; i++) add(xs[i], yMin[i], yMax[i], counts[i]);
				start = end;
			}
			signedData = [null, cells];
		}
		return signedData;
	}


	const readout = root.querySelector('#hover');
	const readoutText = readout.firstChild ?? readout.appendChild(document.createTextNode(''));
	let hoverIdx;
	const hint = `Hover a cell for its bounds and ${valueLabel.toLowerCase()}. Drag to zoom; double-click to reset. Changing Y scale resets zoom.`;
	const status = root.querySelector('#status');
	readoutText.data = hint;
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

	const setDataButton = root.querySelector('#set-data');
	const yScale = root.querySelector('#y-scale');
	const colorScale = root.querySelector('#color-scale');
	const colorScaleLabel = root.querySelector('#color-scale-label');

	const signed = root.querySelector('#signed-data');
	const logOptions = yScale.querySelectorAll('option[value^="log"]');
	if (!canMirror) signed.checked = false;
	const previousScale = yScale.value;
	yScale.querySelector('option[value="ordinal"]').disabled = !ordinalY;
	if (fields) yScale.value = ordinalY ? 'ordinal' : 'linear';
	if (signed.checked) data = mirroredData();
	heightValue.data = `${height.value}px`;

	function applyFrame(u) {
		heatmap.setFrame(activeFrame);
		const [x0, x1] = u.scales.x.scan(u, 'x'), [y0, y1] = u.scales.y.scan(u, 'y');
		const edges = activeFrame.grid.y.edges;
		const rows = edges ? edges.length - 1 : Math.round((y1 - y0) / ySize);
		const ordinal = centeredY || activeFrame.axes?.[1];
		status.textContent = `${u.data[1][0].length.toLocaleString()} cells · ${Math.round((x1 - x0) / xSize)} columns · ${rows} ${ordinal ? 'ordinal rows' : 'rows'}`;
		if (edges) {
			const [min, max] = u.scales.y.range(u, y0, y1, 'y');
			status.textContent += ` · Y auto range: ${format(min)}–${format(max)}`;
			if (dataset.logFloor != null && yScale.value.startsWith('log')) status.textContent += ` (zero clipped to ${dataset.logFloor} on log)`;
		}
	}

	function createPlot(width, plotHeight = height.valueAsNumber) {
		const nonpositive = signed.checked || dataset.canLog === false;
		for (const option of logOptions) option.disabled = nonpositive;
		if (nonpositive && yScale.value.startsWith('log')) yScale.value = 'asinh';
		const mode = yScale.value;
		const isLog = mode.startsWith('log');
		const logBase = mode == 'log10' ? 10 : 2;
		activeFrame = numeric && mode !== 'ordinal' ? numeric(isLog) : dataset;
		const labeledY = bucketEdgeLabels(activeFrame.axes?.[1]);
		const edges = activeFrame.grid?.y?.edges;
		const distr = isLog ? 3 : mode == 'asinh' ? 4 : 1;
		const yRange = isLog ? [1, logBase] : [0, 1];
		const scaleLabel = isLog ? (logBase == 10 ? 'log₁₀' : 'log₂') : mode;
		let asinhThreshold = 1;

		let zeroEdge = 0, autoBounds, occupiedMax;

		function zeroBucketRange(u) {
			const { height } = u.bbox;
			let [min, max] = yRange;
			if (mode == 'linear') {
				const ticks = rangeY(min, max, height / u.pxRatio || plotHeight);
				if (ticks != null) ({ min, max } = ticks);
			}
			if (zeroEdge != 0 && height > 0) {
				const pad = zeroHeight / 2 * Math.round(u.height * u.pxRatio) / u.height;
				if (pad < height) {
					const far = zeroEdge < 0 ? max : min;
					const ratio = -pad / (height - pad);
					const edge = mode == 'asinh' ? asinhThreshold * Math.sinh(Math.asinh(far / asinhThreshold) * ratio) : far * ratio;
					if (zeroEdge < 0) min = Math.min(min, zeroEdge, edge);
					else max = Math.max(max, zeroEdge, edge);
				}
			}
			return [min, max];
		}

		const geometry = fields ? {fields} : {
			xSize, grid: signed.checked ? {y: {distr: 3, factor}} : grid,
		};
		const opts = {
			mode: 2,
			tzDate: utcDate,
			width,
			height: plotHeight,
			legend: { show: false },
			cursor: { drag: { x: true, y: true } },
			scales: fields ? {
				x: { time, range: exactRange },
				y: {
					distr, log: logBase, asinh: edges?.find(v => v > 0),
					range: numeric && mode == 'linear' ? (u, min, max) => [min, occupiedMax ?? max] : exactRange,
				},
			} : {
				// Legacy transformed grids supply their own display bounds and adaptive threshold.
				x: { time, scan: false, range: () => xRange },
				y: {
					distr,
					log: logBase,
					asinh: () => asinhThreshold,
					axis: !hasZeroBucket && mode == 'linear' ? 1 : undefined,
					scan: !hasZeroBucket && mode == 'linear' ? () => yRange.slice() : false,
					range: hasZeroBucket ? u => autoBounds = zeroBucketRange(u) : mode == 'linear' ? undefined : () => yRange,
				},
			},
			axes: [
				// Canvas-only axes keep their DOM hit targets from intercepting edge-cell hover in Chrome.
				{ dom: false, stroke: '#b7bdc5', grid: axisLines, ticks: axisLines },
				{
					dom: false,
					stroke: '#b7bdc5',
					grid: { ...axisLines, filter: filterAxisSplits },
					ticks: { ...axisLines, filter: filterAxisSplits },
					size: labeledY || edges ? uPlot.autoAxisSize : 85,
					...labeledY,
					...(!labeledY && !centeredY && (!edges || yUnit) && {values: (u, splits) => splits.map(v => v == null ? null : formatY(v))}),
				},
			],
			hooks: hasZeroBucket ? { setSize: [u => {
				// Range callbacks precede layout. Refresh only automatic bounds once the plot height changes.
				const y = u.scales.y;
				if (autoBounds != null && y.min === autoBounds[0] && y.max === autoBounds[1]) {
					const [min, max] = zeroBucketRange(u);
					if (y.min !== min || y.max !== max) u.setRange('y', null, null);
				}
			}] } : {},
			series: [{}, { label: 'Heatmap' }],
			plugins: [heatmap = heatmapPlugin({
				...geometry,
				cellGap: () => gap,
				zeroHeight: hasZeroBucket ? zeroHeight : 0,
				colors: () => palette,
				colorScale: () => colorScale.value,
				onColorScale({ min, max, stops, scale }) {
					colorMin.textContent = format(min);
					colorMax.textContent = format(max);
					colorScaleLabel.textContent = `${valueLabel} · ${scale == 'sqrt' ? '√' : scale == 'cbrt' ? '∛' : scale} scale`;
					colorRamp.style.background = min == max ? stops[0][1] :
						`linear-gradient(to right, ${stops.map(([offset, color]) => `${color} ${offset * 100}%`).join(', ')})`;
				},
				onPrepare(u, minY, maxY, threshold, zeroMin, zeroMax) {
					hoverIdx = undefined;
					if (fields) {
						occupiedMax = maxY;
						return;
					}
					data = u.data;
					asinhThreshold = threshold;
					const xs = data[1][0];
					if (xs.length > 0) {
						xRange[0] = xs[0] - xSize;
						xRange[1] = xs.at(-1);
						// A zero row at just one end needs room on the side without regular buckets.
						zeroEdge = minY === zeroMin && maxY !== zeroMax ? minY : maxY === zeroMax && minY !== zeroMin ? maxY : 0;
						if (isLog)
							[yRange[0], yRange[1]] = uPlot.rangeLog(minY, maxY, logBase, true);
						else if (mode == 'asinh')
							[yRange[0], yRange[1]] = uPlot.rangeAsinh(Math.min(0, minY), Math.max(0, maxY), 2, true);
						else {
							yRange[0] = zeroEdge < 0 ? 0 : Math.min(0, minY);
							yRange[1] = zeroEdge > 0 ? 0 : Math.max(0, maxY);
						}
					}
					const intervals = xs.length == 0 ? 0 : Math.round((xRange[1] - xRange[0]) / xSize);
					status.textContent = `${xs.length.toLocaleString()} cells · ${intervals} ${columnLabel} · ${scaleLabel} Y · uniform-grid hover · ${signed.checked ? 'mirrored example' : 'no densification or exemplars'}`;
				},
				onHover(u, i) {
					if (i === hoverIdx)
						return;
					hoverIdx = i;
					if (i == null) { readoutText.data = hint; return; }
					const {xMin, xMax, yMin, yMax, count} = heatmap.cellAt(i);
					const x = centeredX ? grid.x.categories[(xMin + xMax) / 2] : time ?
						u.axes[0].values(u, [xMin, xMax], 0, 0, xSize).join('–').replace(/\n/g, ' ') + ' UTC' :
						`${format(xMin)}–${format(xMax)}`;
					const y = centeredY ? grid.y.categories[(yMin + yMax) / 2] :
						activeFrame.yBucketLabels?.get(yMin) ?? `${formatY(yMin)}–${formatY(yMax)}`;
					readoutText.data = `${x} · Y: ${y} · ${valueLabel}: ${format(count)}`;
				},
			})],
		};
		if (isLog) Object.assign(opts.axes[1], {logExp: true, filter: heatmap.filterLogSplits});
		const plot = new uPlot(opts, fields ? null : data, host);
		if (fields) applyFrame(plot);
		return plot;
	}

	let plot = createPlot(host.clientWidth || 1000);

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

	const setData = () => fields ? applyFrame(plot) : plot.setData(plot.data);
	const setColorScale = () => plot.redraw(false, false);
	const setColorCount = () => {
		updatePalette();
		setColorScale();
	};
	const setYScale = () => {
		const { width, height: plotHeight } = plot;
		plot.destroy();
		hoverIdx = undefined;
		readoutText.data = hint;
		plot = createPlot(width, plotHeight);
	};
	const setSigned = () => {
		data = signed.checked ? mirroredData() : sourceData;
		setYScale();
	};
	const controls = [
		[height, 'input', setHeight], [cellGap, 'input', setGap], [setDataButton, 'click', setData],
		[yScale, 'change', setYScale], [colorScale, 'change', setColorScale],
		[colorCountInput, 'input', setColorCount], [signed, 'change', setSigned],
	];
	for (const [control, event, handler] of controls) {
		control.addEventListener(event, handler);
		control.disabled = false;
	}
	window.addEventListener('resize', resize);
	signed.disabled = !canMirror;
	yScale.disabled = centeredY || (ordinalY && !numeric);

	return {
		get plot() { return plot; },
		destroy() {
			if (fields) yScale.value = previousScale;
			for (const [control, event, handler] of controls) {
				control.removeEventListener(event, handler);
				control.disabled = true;
			}
			window.removeEventListener('resize', resize);
			plot.destroy();
		},
	};
}
