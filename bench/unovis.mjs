import {calendarLabel, prepRows} from './framework-runtime.mjs';
import {chartHeading, colors, keys} from './server-events.mjs';
export {prepRows as prepData};

export async function makeChart(data, host, wait) {
	const {Line} = benchmarkUnovisLine, {Axis} = benchmarkUnovisAxis, {XYContainer} = benchmarkUnovisContainer;
	chartHeading(host);
	const plot = document.createElement('div');
	plot.style.position = 'relative'; host.append(plot);
	const charts = [];
	try {
		// The upstream dual-axis example overlays two XYContainers with identical plot margins.
		for (const right of [false, true]) {
			const el = document.createElement('div');
			el.style.cssText = 'position:absolute;inset:0 auto auto 0'; plot.append(el);
			const components = (right ? [2] : [0, 1]).map(i => new Line({x: d => d.time, y: d => d[keys[i]],
				curveType: 'linear', color: colors[i], lineWidth: 1}));
			// The harness resizes explicitly. Fit mode would redraw again on ResizeObserver.
			charts.push(new XYContainer(el, {components, width: 1920, height: 576, sizing: 'extend', duration: 0,
				margin: {top: 10, bottom: 35, left: 65, right: 75}, autoMargin: false,
				xScale: benchmarkD3Scale.scaleUtc(), xAxis: right ? undefined : new Axis({type: 'x', gridLine: false, tickFormat: calendarLabel}),
				yAxis: new Axis({type: 'y', position: right ? 'right' : 'left', gridLine: !right,
					tickFormat: value => right ? `${value} MB` : `${value}%`}),
			}, data));
		}
		await Promise.all(charts.map(chart => chart.render()));
		if (wait) wait.textContent = 'Done!';
		return charts;
	}
	catch (error) { destroyChart(charts); throw error; }
}
export async function updateChart(charts, data, host, wait) {
	for (const chart of charts) chart.setData(data, true);
	await Promise.all(charts.map(chart => chart.render()));
	if (wait) wait.textContent = 'Done!';
}
export async function resizeChart(charts, {width, height}, host, wait) {
	for (const chart of charts) chart.updateContainer({...chart.config, width, height: height - 24}, true);
	await Promise.all(charts.map(chart => chart.render()));
	if (wait) wait.textContent = 'Done!';
}
export function destroyChart(charts) { charts.forEach(chart => chart.destroy()); }
