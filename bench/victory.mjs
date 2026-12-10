import {colors, eachRow, labels} from './server-events.mjs';
import {destroyReact, title, waitForLines} from './framework-runtime.mjs';
import {mountLifecycleReact, updateReact, resizeReact} from './lifecycle-frameworks.mjs';

export function prepData(packed) {
	const series = [[], [], []];
	eachRow(packed, (time, cpu, ram, tcp) => {
		const x = new Date(time);
		series[0].push({x, y: cpu}); series[1].push({x, y: ram}); series[2].push({x, y: tcp});
	});
	return series;
}
export function validateInput(series, count) {
	if (series.length !== 3 || !series.every(s => s.length === count && s.every(p => Number.isFinite(+p.x) && Number.isFinite(p.y))))
		throw new Error('Victory requires three complete time series.');
}
function build(data, React, chart, {width, height}) {
	const h = React.createElement, {VictoryAxis, VictoryLine, VictoryLegend} = benchmarkVictory;
	const common = {width, height: height - 40, padding: {top: 32, right: 72, bottom: 42, left: 62}, standalone: false, scale: {x: 'time', y: 'linear'}};
	const max = series => series.reduce((v, p) => Math.max(v, p.y), 0);
	const x = [data[0][0].x, data[0].at(-1).x];
	const percent = {x, y: [0, Math.max(max(data[0]), max(data[1])) || 1]}, mb = {x, y: [0, max(data[2]) || 1]};
	return h(React.Fragment, null, title(React), h('svg', {width, height: common.height},
		h(VictoryLegend, {...common, x: 65, orientation: 'horizontal', data: labels.map((name, i) => ({name, symbol: {fill: colors[i]}}))}),
		h(VictoryAxis, {...common, domain: percent, tickCount: 10}),
		h(VictoryAxis, {...common, dependentAxis: true, domain: percent, tickFormat: v => `${v}%`, style: {grid: {stroke: '#ddd'}}}),
		h(VictoryAxis, {...common, dependentAxis: true, orientation: 'right', domain: mb, tickFormat: v => `${v} MB`}),
		...data.map((points, i) => h(VictoryLine, {...common, key: i, groupComponent: h('g', {className: 'benchmark-line'}), data: points,
			domain: i === 2 ? mb : percent, style: {data: {stroke: colors[i], strokeWidth: 1}}})),
	));
}
export function makeChart(data, host, wait) {
	return mountLifecycleReact(data, host, build, (chart, data, size, previous) => waitForLines(chart, 'g.benchmark-line path', previous), wait);
}
export {destroyReact as destroyChart, updateReact as updateChart, resizeReact as resizeChart};
