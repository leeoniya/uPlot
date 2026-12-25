import {colors, eachRow, labels, rowCount} from './server-events.mjs';

export function prepData(packed) {
	const count = rowCount(packed);
	const series = [new Array(count), new Array(count), new Array(count)];
	eachRow(packed, (x, cpu, ram, tcp, i) => {
		series[0][i] = [x, cpu]; series[1][i] = [x, ram]; series[2][i] = [x, tcp];
	});
	return series;
}

// linesGL stores each polyline as one item. Its axis model cannot see the coordinates.
function extent(...paths) {
	let min = Infinity, max = -Infinity;
	for (const path of paths) {
		for (const point of path) {
			min = Math.min(min, point[1]);
			max = Math.max(max, point[1]);
		}
	}
	return {min, max};
}

function options(paths) {
	const series = paths.map((coords, i) => ({type: 'linesGL', name: labels[i], coordinateSystem: 'cartesian2d', yAxisIndex: i === 2 ? 1 : 0,
		polyline: true, lineStyle: {width: 1, opacity: 1, color: colors[i]}, data: [{coords}]}));
	return {animation: false, legend: {}, color: colors,
		xAxis: {type: 'time', min: paths[0][0][0], max: paths[0].at(-1)[0]},
		yAxis: [extent(paths[0], paths[1]), extent(paths[2])].map((bounds, i) => ({type: 'value', ...bounds,
			splitLine: {show: i === 0}, axisLabel: {formatter: i ? '{value} MB' : '{value} %'}})), series};
}

export function makeChart(input, host, wait) {
	const native = echarts.init(host, null, {width: 1920, height: 600, devicePixelRatio});
	const chart = {native, getWebGLContexts() {
		// A redraw replaces the series views. Read their current layer, not a canvas support probe.
		return native.isDisposed() ? [] : [...new Set(native.getModel()?.getSeries().map(s => native.getViewOfSeriesModel(s)?.viewGL?.layer?.renderer?.gl).filter(Boolean))];
	}};
	try {
		chart.options = options(input);
		native.setOption(chart.options);
		const contexts = chart.getWebGLContexts();
		if (contexts.length !== 1 || contexts[0].isContextLost())
			throw new Error('Expected three ECharts GL series on one live WebGL layer.');

		if (wait) wait.textContent = 'Done!';
		return chart;
	}
	catch (error) { destroyChart(chart); throw error; }
}
export function updateChart(chart, input, host, wait) {
	// linesGL 2.1.0 otherwise reuses stale GPU vertices after the CPU-side geometry changes.
	chart.native.clear();
	const next = options(input);
	chart.native.setOption(next);
	chart.options = next;
	if (wait) wait.textContent = 'Done!';
}
export function resizeChart(chart, {width, height}, host, wait) {
	chart.native.clear();
	chart.native.resize({width, height});
	// Rebuild the GPU series, but a size change does not change the data bounds.
	chart.native.setOption(chart.options);
	if (wait) wait.textContent = 'Done!';
}
export function destroyChart(chart) {
	const contexts = chart.getWebGLContexts();
	try { chart.native.dispose(); }
	finally {
		chart.options = null;
		for (const gl of contexts) gl.getExtension('WEBGL_lose_context')?.loseContext();
	}
}
