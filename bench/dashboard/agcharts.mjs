import {WIDTH, HEIGHT, SERIES, prepRows, assertSeries} from './common.mjs';
import {destroyChart} from '../agcharts.mjs';
export {updateChart, destroyChart} from '../agcharts.mjs';
export const prepData = prepRows;

export async function makeChart(input, host, wait) {
	let chart;
	try {
		chart = agCharts.AgCharts.create({
			container: host, width: WIDTH, height: HEIGHT,
			data: input,
			// Community has no animation module; retain native line aggregation.
			series: SERIES.map(({id, label, color}) => ({
				type: 'line', xKey: 'time', xKeyAxis: 'x', yKey: id, yKeyAxis: 'y',
				yName: label, stroke: color, strokeWidth: 1,
				marker: {enabled: false},
			})),
			axes: {x: {type: 'time', position: 'bottom'}, y: {type: 'number', position: 'left'}},
			legend: {position: 'top'},
		});
		await chart.waitForUpdate();
		if (wait) wait.textContent = 'Done!';
		return chart;
	}
	catch (error) { if (chart) destroyChart(chart); throw error; }
}

export function validateChart(chart, input, {rows}) {
	// Diagnostic only: the v15 proxy exposes the line nodes under chart.chart, not in getOptions().
	const series = chart.chart.series.map(s => s.getNodeData());
	assertSeries(series, rows);
	if (series.some((nodes, s) => nodes.some((point, i) =>
		+point.xValue !== +input[i].time || point.yValue !== input[i][SERIES[s].id])))
		throw new Error('AG Charts dashboard source data mismatch.');
	return true;
}
