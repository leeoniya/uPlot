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
function axisMaxima(paths) {
	const maxima = [0, 0];
	for (let i = 0; i < paths.length; i++) {
		const axis = i === 2 ? 1 : 0;
		let max = maxima[axis];
		for (const point of paths[i]) max = Math.max(max, point[1]);
		maxima[axis] = max;
	}
	return maxima;
}

function options(paths, maxima) {
	const series = paths.map((coords, i) => ({type: 'linesGL', name: labels[i], coordinateSystem: 'cartesian2d', yAxisIndex: i === 2 ? 1 : 0,
		polyline: true, lineStyle: {width: 1, opacity: 1, color: colors[i]}, data: [{coords}]}));
	return {animation: false, legend: {}, color: colors, grid: {top: 50, bottom: 40, left: 70, right: 75},
		xAxis: {type: 'time', min: paths[0][0][0], max: paths[0].at(-1)[0]},
		yAxis: maxima.map((max, i) => ({type: 'value', min: 0, max: max || 1,
			splitLine: {show: i === 0}, axisLabel: {formatter: i ? '{value} MB' : '{value} %'}})), series};
}

export function makeChart(input, host, wait) {
	const native = echarts.init(host, null, {width: 1920, height: 600, devicePixelRatio});
	const chart = {native, input, getWebGLContexts() {
		// A redraw replaces the series views. Read their current layer, not a canvas support probe.
		return native.isDisposed() ? [] : [...new Set(native.getModel()?.getSeries().map(s => native.getViewOfSeriesModel(s)?.viewGL?.layer?.renderer?.gl).filter(Boolean))];
	}};
	try {
		chart.maxima = axisMaxima(input);
		native.setOption(options(input, chart.maxima));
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
	const maxima = axisMaxima(input);
	chart.native.setOption(options(input, maxima));
	chart.input = input;
	chart.maxima = maxima;
	if (wait) wait.textContent = 'Done!';
}
export function resizeChart(chart, {width, height}, host, wait) {
	chart.native.clear();
	chart.native.resize({width, height});
	// Rebuild the GPU series, but a size change does not change the data bounds.
	chart.native.setOption(options(chart.input, chart.maxima));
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
