import {colors, eachRow, labels} from './server-events.mjs';


export function prepData(packed) {
	const series = [[], [], []];
	eachRow(packed, (x, cpu, ram, tcp) => {
		series[0].push([x, cpu]); series[1].push([x, ram]); series[2].push([x, tcp]);
	});
	return series;
}

// linesGL stores each polyline as one item. Its axis model cannot see the coordinates.
function options(paths) {
	const maxima = [0, 0];
	const series = paths.map((coords, i) => {
		const axis = i === 2 ? 1 : 0;
		for (const point of coords) maxima[axis] = Math.max(maxima[axis], point[1]);
		return {type: 'linesGL', name: labels[i], coordinateSystem: 'cartesian2d', yAxisIndex: axis,
			polyline: true, lineStyle: {width: 1, opacity: 1, color: colors[i]}, data: [{coords}]};
	});
	return {animation: false, legend: {}, color: colors, grid: {top: 50, bottom: 40, left: 70, right: 75},
		xAxis: {type: 'time', min: paths[0][0][0], max: paths[0].at(-1)[0]},
		yAxis: maxima.map((max, i) => ({type: 'value', min: 0, max: max || 1, axisLabel: {formatter: i ? '{value} MB' : '{value} %'}})), series};
}

export function makeChart(input, host, wait) {
	const native = echarts.init(host, null, {width: 1920, height: 600, devicePixelRatio});
	const chart = {native, input, getWebGLContexts() {
		// A redraw replaces the series views. Read their current layer, not a canvas support probe.
		return native.isDisposed() ? [] : [...new Set(native.getModel()?.getSeries().map(s => native.getViewOfSeriesModel(s)?.viewGL?.layer?.renderer?.gl).filter(Boolean))];
	}};
	try {
		native.setOption(options(input));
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
	chart.native.setOption(options(input));
	chart.input = input;
	if (wait) wait.textContent = 'Done!';
}
export function resizeChart(chart, {width, height}, host, wait) {
	chart.native.clear();
	chart.native.resize({width, height});
	chart.native.setOption(options(chart.input));
	if (wait) wait.textContent = 'Done!';
}
export function destroyChart(chart) {
	const contexts = chart.getWebGLContexts();
	try { chart.native.dispose(); }
	finally {
		chart.input = null;
		for (const gl of contexts) gl.getExtension('WEBGL_lose_context')?.loseContext();
	}
}
