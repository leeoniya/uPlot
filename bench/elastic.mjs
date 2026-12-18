import {calendarLabel, destroyReact, prepRows, title} from './framework-runtime.mjs';
import {mountLifecycleReact, updateReact, resizeReact} from './lifecycle-frameworks.mjs';
import {colors, keys, labels} from './server-events.mjs';
export {prepRows as prepData};

function build(data, React, chart, {width, height}) {
	const h = React.createElement, E = benchmarkElastic;
	let done;
	chart.renderComplete = new Promise(resolve => { done = resolve; });
	return h(React.Fragment, null, title(React), h(E.Chart, {size: [width, height - 40]},
		h(E.Settings, {showLegend: true, animateData: false, onRenderChange: rendered => { if (rendered) done(); },
			theme: {lineSeriesStyle: {line: {strokeWidth: 1}, point: {visible: 'never'}}}}),
		h(E.Axis, {id: 'time', position: 'bottom', tickFormat: calendarLabel}),
		h(E.Axis, {id: 'percent', groupId: 'pct', position: 'left', tickFormat: v => `${v}%`, showGridLines: true}),
		h(E.Axis, {id: 'mb', groupId: 'mb', position: 'right', tickFormat: v => `${v} MB`}),
		...keys.map((key, i) => h(E.LineSeries, {key, id: labels[i], groupId: i === 2 ? 'mb' : 'pct',
			xScaleType: 'time', yScaleType: 'linear', xAccessor: 'time', yAccessors: [key], data, color: colors[i]})),
	));
}
export function makeChart(data, host, wait) {
	return mountLifecycleReact(data, host, build, chart => chart.renderComplete, wait);
}
export {destroyReact as destroyChart, updateReact as updateChart, resizeReact as resizeChart};
