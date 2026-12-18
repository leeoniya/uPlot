import { readCells, gridShape, cellText, format, setupControls } from './heatmap-cells-compare.js';
import { colorPieces } from './heatmap-cells-echarts.js';
import { getLargeBinnedHeatmapSeries, LARGE_MODE_ZLEVEL } from './lib/grafanaHeatmap.js';
import { setupRepeatControls } from './lib/heatmapRepeatControls.js';

// Convert only populated rows to Grafana's binned cell model. A missing column never widens its neighbor.
export function prepareData(frames) {
	const source = readCells(frames);
	const { times, y0, y1, counts, xSize, minX, maxX, minY, maxY, minCount, maxCount } = source;
	const { nx, ny } = gridShape(source);
	const cells = Array.from(times, (xEnd, i) => ({
		xStart: xEnd - xSize, xEnd, yStart: y0[i], yEnd: y1[i], value: counts[i],
	}));
	return { cells, nx, ny, minX, maxX, minY, maxY, minCount, maxCount };
}

export function createDemo(root, frames, echarts = globalThis.echarts) {
	if (!echarts) throw new Error('ECharts did not load from the CDN');
	let data = prepareData(frames);
	const host = root.querySelector('#plot');
	const height = root.querySelector('#height');
	const mode = root.querySelector('#color-scale');
	const hint = 'Hover a cell for its bounds and count. Drag to zoom. Double-click to reset.';
	const size = () => {
		host.style.height = `${height.value}px`;
		return { width: host.clientWidth || 1000, height: height.valueAsNumber };
	};
	function cellOptions() {
		const pieces = colorPieces(data.minCount, data.maxCount, mode.value);
		const series = getLargeBinnedHeatmapSeries(echarts.graphic, data, pieces);
		root.querySelector('#status').textContent = `${data.cells.length.toLocaleString()} cells · ${data.nx} × ${data.ny} grid · ${series.data.length} paths · UTC time / log₂ latency`;
		return {
			visualMap: { type: 'piecewise', show: false, dimension: 4, seriesIndex: 0, selectedMode: false, pieces },
			series: [series],
		};
	}

	const axis = {
		zlevel: LARGE_MODE_ZLEVEL,
		axisLine: { lineStyle: { color: '#343a42' } },
		axisTick: { show: false },
		splitLine: { show: false },
	};
	const fullX = { min: data.minX, max: data.maxX };
	const fullY = { min: 2 ** Math.floor(Math.log2(data.minY)), max: 2 ** Math.ceil(Math.log2(data.maxY)) };
	const plot = echarts.init(host, null, { renderer: 'canvas', ...size() });
	try {
		// As in Grafana's useChartOption, let the brush action perform the first layout and paint.
		plot.setOption({
			animation: false, useUTC: true,
			textStyle: { color: '#b7bdc5', fontFamily: 'system-ui, sans-serif' },
			grid: { left: 85, right: 20, top: 30, bottom: 40 },
			xAxis: { ...axis, ...fullX, type: 'time', axisLabel: { color: '#b7bdc5', hideOverlap: true } },
			// ECharts otherwise skips ten powers of two between labels on the full latency range.
			yAxis: { ...axis, ...fullY, type: 'log', logBase: 2, interval: 2, axisLabel: { color: '#b7bdc5', hideOverlap: true, formatter: format } },
			axisPointer: { show: true, zlevel: 0, triggerTooltip: false, triggerEmphasis: false, label: { show: false } },
			toolbox: { show: false },
			brush: { xAxisIndex: 0, yAxisIndex: 0, seriesIndex: [], transformable: false },
			...cellOptions(),
		}, { notMerge: true, lazyUpdate: true });
		plot.dispatchAction({ type: 'takeGlobalCursor', key: 'brush', brushOption: { brushType: 'rect' } }, { flush: true });
	}
	catch (error) {
		plot.dispose();
		throw error;
	}

	let lastCell;
	function showCell(cell) {
		if (cell === lastCell) return;
		lastCell = cell;
		readout.data = cell ? cellText(cell.xStart, cell.xEnd, cell.yStart, cell.yEnd, cell.value) : hint;
	}
	function onMove(event) {
		// Moving between cells of the same path does not fire another mouseover.
		const group = event.target?.shape?.cells;
		showCell(group && data.cells[group.cells[group.hit]]);
	}
	const clearHover = () => showCell(undefined);
	function onBrushEnd({ areas }) {
		const range = areas[0]?.coordRange;
		if (!range) return;
		clearHover();
		const [[left, right], [bottom, top]] = range;
		if (left < right && bottom < top) {
			plot.setOption({ xAxis: { min: left, max: right }, yAxis: { min: bottom, max: top } }, { lazyUpdate: true });
		}
		plot.dispatchAction({ type: 'brush', areas: [] }, { flush: true });
	}
	function resetZoom() {
		clearHover();
		plot.setOption({ xAxis: fullX, yAxis: fullY });
	}
	function updateCells() {
		clearHover();
		plot.setOption(cellOptions());
	}
	const cleanup = setupControls(root, data, {
		resize() { clearHover(); plot.resize(size()); },
		setData() { data = prepareData(frames); updateCells(); },
		setColor: updateCells,
	}, hint);
	const readout = root.querySelector('#hover').firstChild;
	const cleanupRepeats = setupRepeatControls(root);
	const zr = plot.getZr();
	zr.on('mousemove', onMove);
	zr.on('globalout', clearHover);
	zr.on('dblclick', resetZoom);
	plot.on('brushEnd', onBrushEnd);
	return {
		plot,
		destroy() {
			cleanupRepeats();
			cleanup();
			zr.off('mousemove', onMove);
			zr.off('globalout', clearHover);
			zr.off('dblclick', resetZoom);
			plot.off('brushEnd', onBrushEnd);
			plot.dispose();
		},
	};
}
