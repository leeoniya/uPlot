import {chartHeading, eachRow, keys, rowCount} from './server-events.mjs';
import {calendarLabel} from './framework-runtime.mjs';

export function prepData(packed) {
	const count = rowCount(packed);
	const series = keys.map(name => ({name, data: new Array(count)}));
	eachRow(packed, (x, cpu, ram, tcp, i) => {
		series[0].data[i] = {x, y: cpu}; series[1].data[i] = {x, y: ram}; series[2].data[i] = {x, y: tcp};
	});
	return {series};
}
export function validateInput({series}, count) {
	if (series.length !== 3 || !series.every(s => s.data.length === count && s.data.every(p => Number.isFinite(p.x) && Number.isFinite(p.y))))
		throw new Error('Chartist requires three complete XY series.');
}
export function makeChart(data, host, wait) {
	const C = benchmarkChartist;
	chartHeading(host);
	const element = document.createElement('div'); host.append(element);
	const axis = (id, side, labelInterpolationFnc, offset) => ({id, side, type: C.autoScaleAxis(), labelInterpolationFnc, offset,
		scaleMinSpace: id === 'time' ? 150 : 40});
	const axes = C.cartesianAxes([axis('time', 'bottom', calendarLabel, 35), axis('pct', 'left', v => `${v}%`, 60), axis('mb', 'right', v => `${v} MB`, 72)], {normalize: {multi: true}});
	const line = (series, y) => C.line({series, y, lineSmooth: false, showPoint: false});
	const chart = C.chart(element, {width: 1920, height: 576, data, axes, labels: 'svg',
		layers: [C.axisGrid({axes: ['pct']}), line(['cpu', 'ram'], 'pct'), line(['tcp'], 'mb'), C.axisLabels()]});
	if (wait) wait.textContent = 'Done!'; return chart;
}
export function updateChart(chart, data, host, wait) { chart.update({data}); if (wait) wait.textContent = 'Done!'; }
export function resizeChart(chart, {width, height}, host, wait) { chart.update({width, height: height - 24}); if (wait) wait.textContent = 'Done!'; }
export function destroyChart(chart) { chart.destroy(); }
