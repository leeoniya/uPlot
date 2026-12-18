import {colors, eachRow, rowCount, sharedLabels, tcpFactor} from './server-events.mjs';
import {requireFramework, destroyReact, title} from './framework-runtime.mjs';
import {mountLifecycleReact, updateReact, resizeReact} from './lifecycle-frameworks.mjs';

export function prepData(packed) {
	const count = rowCount(packed);
	const series = sharedLabels.map(id => ({id, data: new Array(count)}));
	eachRow(packed, (time, cpu, ram, tcp, i) => {
		const x = new Date(time);
		series[0].data[i] = {x, y: cpu};
		series[1].data[i] = {x, y: ram};
		series[2].data[i] = {x, y: tcp * tcpFactor};
	});
	return series;
}

export function validateInput(series, count) {
	if (series.length !== 3 || !series.every(s => s.data.length === count && s.data.every(p => Number.isFinite(+p.x) && Number.isFinite(p.y))))
		throw new Error('Nivo requires three complete time series.');
}

// Nivo formats every point even with points and interaction disabled. Axes use separate formatters.
const skipPointFormat = () => '';

export function makeLineChart(component, data, host, wait) {
	const Line = requireFramework('benchmarkNivo')[component];
	return mountLifecycleReact(data, host, (data, React, chart, {width, height}) =>
		React.createElement(React.Fragment, null, title(React), React.createElement(Line, {
			width, height: height - 40, data, margin: {top: 30, right: 32, bottom: 36, left: 60},
			xScale: {type: 'time', format: 'native', precision: 'minute'},
			yScale: {type: 'linear', min: 'auto', max: 'auto', stacked: false},
			xFormat: skipPointFormat, yFormat: skipPointFormat,
			axisBottom: {format: '%b %d', tickValues: 10}, enableGridX: false,
			colors, curve: 'linear', lineWidth: 1, enablePoints: false, animate: false,
			isInteractive: false, legends: [{anchor: 'top-left', direction: 'row', translateY: -25,
				itemWidth: 145, itemHeight: 18, symbolSize: 10}],
		})), chart => {
			if (!chart.element.querySelector(component === 'LineCanvas' ? 'canvas' : 'svg path[stroke-width="1"][fill="none"]'))
				throw new Error(`Nivo ${component} did not render.`);
		}, wait);
}

export const makeChart = (data, host, wait) => makeLineChart('Line', data, host, wait);
export {destroyReact as destroyChart, updateReact as updateChart, resizeReact as resizeChart};
