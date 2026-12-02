import {WIDTH, HEIGHT, SERIES} from './common.mjs';

export const prepData = frame => ({x: Float64Array.from(frame.x), ys: frame.ys.map(y => Float64Array.from(y))});

function marks({x, ys}) {
	return SERIES.map(({id, label, color}, i) => benchmarkSwiftplot.line({key: id, label, color, x, y: ys[i]}));
}

export function makeChart(input, host, wait) {
	const {plot, time, legend, tooltip} = globalThis.benchmarkSwiftplot;
	let native;
	const instance = plot(host, {
		width: WIDTH, height: HEIGHT,
		x: time({label: ''}), marks: marks(input),
		use: [api => {
			// Keep the live feature API for out-of-band validation, not a copy of the input marks.
			native = api;
			return legend()(api);
		}, tooltip({mode: 'x', title: x => new Date(x).toISOString(), value: String})],
	});
	if (wait) wait.textContent = 'Done!';
	return {instance, native};
}

export function updateChart(chart, input, host, wait) {
	chart.instance.update({marks: marks(input)});
	if (wait) wait.textContent = 'Done!';
}

export function validateChart(chart, input, {rows}) {
	const visible = chart.native.marks();
	if (visible.length !== SERIES.length || input.x.length !== rows || visible.some((mark, i) =>
		mark.type !== 'line' || mark.label !== SERIES[i].label || mark.points !== rows ||
		mark.channels.x[0] !== input.x || mark.channels.y[0] !== input.ys[i] || input.ys[i].length !== rows))
		throw new Error(`SwiftPlot dashboard must retain five visible lines of ${rows} points from the prepared columns.`);
	return true;
}

export function destroyChart(chart) { chart.instance.destroy(); }
