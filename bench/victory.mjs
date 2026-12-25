import {colors, eachRow, rowCount, unitLabels} from './server-events.mjs';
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
	const h = React.createElement, {VictoryAxis, VictoryLine, VictoryLegend, Wrapper} = benchmarkVictory;
	const common = {width, height: height - 40, standalone: false, scale: {x: 'time', y: 'linear'}};
	// Use VictoryChart's domain discovery on the unbound lines, grouped by unit.
	const lines = data.map((points, i) => h(VictoryLine, {key: i, data: points, sortKey: null, scale: common.scale}));
	const x = Wrapper.getDomain({children: lines}, 'x');
	const percent = {x, y: Wrapper.getDomain({children: lines.slice(0, 2)}, 'y')};
	const mb = {x, y: Wrapper.getDomain({children: lines.slice(2)}, 'y')};
	// Keep units in the legend so small values in scientific notation fit the default padding.
	const tickLabels = {fontSize: 11};

	return h(React.Fragment, null, title(React), h('svg', {width, height: common.height},
		h(VictoryLegend, {...common, x: 65, orientation: 'horizontal', data: unitLabels.map((name, i) => ({name, symbol: {fill: colors[i]}}))}),
		h(VictoryAxis, {...common, domain: percent}),
		h(VictoryAxis, {...common, dependentAxis: true, domain: percent, tickFormat: String, style: {tickLabels, grid: {stroke: '#ddd'}}}),
		h(VictoryAxis, {...common, dependentAxis: true, orientation: 'right', domain: mb, tickFormat: String, style: {tickLabels}}),
		...lines.map((line, i) => React.cloneElement(line, {...common,
			...(canvas ? {groupComponent: h(benchmarkVictory.CanvasGroup, {width, height: common.height}), dataComponent: h(FreshCanvasCurve)}
				: {groupComponent: h('g', {className: 'benchmark-line'})}),
			domain: i === 2 ? mb : percent, style: {data: {stroke: colors[i], strokeWidth: 1}}})),
	));
}
export function makeCanvasChart(data, host, wait) {
	return mountLifecycleReact(data, host, (...args) => build(...args, true), (chart, data, {width, height}) => {
		if (!data[0]?.length) return;
		const canvases = chart.element.querySelectorAll('foreignObject canvas');
		if (canvases.length !== 3 || [...canvases].some(c => c.width !== width || c.height !== height - 40))
			throw new Error('Expected three sized Victory CanvasGroup line canvases.');
	}, wait);
}
export function makeChart(data, host, wait) {
	const lineSelector = 'g.benchmark-line path';
	// VictoryLine emits no line segment for fewer than two points.
	return mountLifecycleReact(data, host, build, (chart, data, size, previous) => {
		if (data[0]?.length > 1) return waitForLines(chart, lineSelector, previous);
	}, wait, {lineSelector});
}
export {destroyReact as destroyChart, updateReact as updateChart, resizeReact as resizeChart};
