import {prepRows} from './framework-runtime.mjs';
import {colors, keys, sharedLabels, tcpFactor} from './server-events.mjs';

export {prepRows as prepData};

function draw(chart, data, width, height, wait) {
	// Plot has no retained data or size API. Remove its old figure before constructing the replacement.
	chart.figure?.remove();
	chart.figure = Plot.plot({
		width, height: height - 60, title: 'Server Events',
		x: {type: 'utc', label: null}, y: {grid: true, label: null},
		color: {domain: sharedLabels, range: colors, legend: true},
		marks: keys.map((key, i) => Plot.lineY(data, {x: 'time', y: i === 2 ? d => d.tcp * tcpFactor : key,
			stroke: colors[i], strokeWidth: 1, tip: true,
			channels: {value: key}, format: {stroke: false, y: false, value: v => i === 2 ? `${v} MB` : `${v}%`}})),
	});
	chart.host.append(chart.figure);
	Object.assign(chart, {data, width, height});
	if (wait) wait.textContent = 'Done!';
}

export function makeChart(data, host, wait) {
	const chart = {host};
	draw(chart, data, 1920, 600, wait);
	return chart;
}
export function updateChart(chart, data, host, wait) { draw(chart, data, chart.width, chart.height, wait); }
export function resizeChart(chart, {width, height}, host, wait) { draw(chart, chart.data, width, height, wait); }
export function destroyChart(chart) { chart.figure.remove(); }
