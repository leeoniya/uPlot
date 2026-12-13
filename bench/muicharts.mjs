import {prepRows, requireFramework, destroyReact, waitForLines, calendarLabel, title} from './framework-runtime.mjs';

import {mountLifecycleReact, updateReact as updateChart, resizeReact as resizeChart} from './lifecycle-frameworks.mjs';

const lineSelector = '.benchmark-line';
const ready = (chart, data, dimensions, previousPaths) => data.length ? waitForLines(chart, lineSelector, previousPaths) : undefined;

function makeChart(initialData, host, wait) {
	const options = {
		skipAnimation: true,
		margin: {top: 30, right: 20, bottom: 20, left: 20},
		xAxis: [{id: 'time', dataKey: 'time', scaleType: 'time', valueFormatter: calendarLabel, tickNumber: 12}],
		yAxis: [
			{id: 'percent', position: 'left', scaleType: 'linear', width: 65, valueFormatter: value => `${value}%`},
			{id: 'mb', position: 'right', scaleType: 'linear', width: 75, valueFormatter: value => `${value} MB`},
		],
		series: ['cpu', 'ram', 'tcp'].map((key, i) => ({
			id: key, dataKey: key, label: ['CPU', 'RAM', 'TCP Out'][i], color: ['red', 'blue', 'green'][i],
			yAxisId: i === 2 ? 'mb' : 'percent', curve: 'linear', showMark: false, disableHighlight: true,
		})),
		grid: {horizontal: true},
		slotProps: {
			legend: {direction: 'horizontal', position: {vertical: 'top', horizontal: 'center'}},
			line: {className: 'benchmark-line', style: {strokeWidth: 1}},
		},
	};

	function buildChart(data, React, chart, {width, height}) {
		const {LineChart} = requireFramework('benchmarkMuiCharts');
		return React.createElement(React.Fragment, null, title(React),
			React.createElement(LineChart, {...options, width, height: height - 40, dataset: data}));
	}
	return mountLifecycleReact(initialData, host, buildChart, ready, wait, {lineSelector});
}

export {prepRows as prepData, makeChart, makeChart as makeLifecycleChart, destroyReact as destroyChart, updateChart, resizeChart};
