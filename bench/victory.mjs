import {colors, eachRow, labels, rowCount} from './server-events.mjs';
import {destroyReact, title, waitForLines} from './framework-runtime.mjs';
import {mountLifecycleReact, updateReact, resizeReact} from './lifecycle-frameworks.mjs';

export function prepData(packed) {
	const count = rowCount(packed);
	const series = [new Array(count), new Array(count), new Array(count)];
	eachRow(packed, (time, cpu, ram, tcp, i) => {
		const x = new Date(time);
		series[0][i] = {x, y: cpu}; series[1][i] = {x, y: ram}; series[2][i] = {x, y: tcp};
	});
	return series;
}
export function validateInput(series, count) {
	if (series.length !== 3 || !series.every(s => s.length === count && s.every(p => Number.isFinite(+p.x) && Number.isFinite(p.y))))
		throw new Error('Victory requires three complete time series.');
}
function FreshCanvasCurve(props) {
	const React = globalThis.benchmarkReact;
	const {canvasRef} = benchmarkVictory.useCanvasContext();
	// In victory-canvas 38.2.1, CanvasGroup calls clearRect(), which leaves the current path intact.
	// Reset it before CanvasCurve's useEffect calls stroke() so the update does not redraw the two-point line.
	React.useLayoutEffect(() => { canvasRef.current?.getContext('2d')?.beginPath(); });
	return React.createElement(benchmarkVictory.CanvasCurve, props);
}

function build(data, React, chart, {width, height}, canvas = false) {
	const h = React.createElement, {VictoryAxis, VictoryLine, VictoryLegend} = benchmarkVictory;
	const common = {width, height: height - 40, padding: {top: 32, right: 72, bottom: 42, left: 62}, standalone: false, scale: {x: 'time', y: 'linear'}};
	const x = [data[0][0].x, data[0].at(-1).x];
	// Standalone axes and lines must share the same domain for each unit.
	function domain(...series) {
		let min = Infinity, max = -Infinity;
		for (const points of series) {
			for (const {y} of points) {
				min = Math.min(min, y);
				max = Math.max(max, y);
			}
		}
		return {x, y: benchmarkVictory.Domain.getDomainFromMinMax(min, max)};
	}
	const percent = domain(data[0], data[1]), mb = domain(data[2]);
	return h(React.Fragment, null, title(React), h('svg', {width, height: common.height},
		h(VictoryLegend, {...common, x: 65, orientation: 'horizontal', data: labels.map((name, i) => ({name, symbol: {fill: colors[i]}}))}),
		h(VictoryAxis, {...common, domain: percent}),
		h(VictoryAxis, {...common, dependentAxis: true, domain: percent, tickFormat: v => `${v}%`, style: {grid: {stroke: '#ddd'}}}),
		h(VictoryAxis, {...common, dependentAxis: true, orientation: 'right', domain: mb, tickFormat: v => `${v} MB`}),
		// The fixture is already in chronological order.
		...data.map((points, i) => h(VictoryLine, {...common, key: i, data: points, sortKey: null,
					...(canvas ? {groupComponent: h(benchmarkVictory.CanvasGroup, {width, height: common.height}), dataComponent: h(FreshCanvasCurve)}
						: {groupComponent: h('g', {className: 'benchmark-line'})}),
			domain: i === 2 ? mb : percent, style: {data: {stroke: colors[i], strokeWidth: 1}}})),
	));
}
export function makeCanvasChart(data, host, wait) {

	return mountLifecycleReact(data, host, (...args) => build(...args, true), (chart, data, {width, height}) => {
		const canvases = chart.element.querySelectorAll('foreignObject canvas');
		if (canvases.length !== 3 || [...canvases].some(c => c.width !== width || c.height !== height - 40))
			throw new Error('Expected three sized Victory CanvasGroup line canvases.');
	}, wait);
}
export function makeChart(data, host, wait) {
	const lineSelector = 'g.benchmark-line path';
	return mountLifecycleReact(data, host, build, (chart, data, size, previous) => waitForLines(chart, lineSelector, previous), wait, {lineSelector});
}
export {destroyReact as destroyChart, updateReact as updateChart, resizeReact as resizeChart};
