import {prepRows} from './framework-runtime.mjs';
import {colors, keys, labels} from './server-events.mjs';
export {prepRows as prepData};

export function makeChart(data, host, wait) {
	const chart = new VChart.VChart({type: 'common', width: 1920, height: 600, autoFit: false,
		animation: false, title: {visible: true, text: 'Server Events'},
		data: [{id: 'events', values: data}], legends: {visible: true}, color: colors,
		series: keys.map((key, i) => ({id: key, name: labels[i], type: 'line', dataId: 'events',
			xField: 'time', yField: key, stack: false, sampling: 'lttb', point: {visible: false},
			line: {style: {stroke: colors[i], lineWidth: 1}}})),
		axes: [{orient: 'bottom', type: 'time'},
			{orient: 'left', type: 'linear', seriesId: ['cpu', 'ram'], label: {formatMethod: v => `${v}%`}},
			{orient: 'right', type: 'linear', seriesId: ['tcp'], label: {formatMethod: v => `${v} MB`}, grid: {visible: false}}],
	}, {dom: host});
	try { chart.renderSync(); }
	catch (error) { chart.release(); throw error; }
	if (wait) wait.textContent = 'Done!'; return chart;
}
export function updateChart(chart, data, host, wait) { chart.updateDataSync('events', data); if (wait) wait.textContent = 'Done!'; }
export function resizeChart(chart, {width, height}, host, wait) { chart.resizeSync(width, height); if (wait) wait.textContent = 'Done!'; }
export function destroyChart(chart) { chart.release(); }
