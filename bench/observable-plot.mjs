import {colors, eachRow, keys, rowCount, sharedLabels, tcpFactor} from './server-events.mjs';

export function prepData(packed) {
	const rows = new Array(rowCount(packed));
	eachRow(packed, (time, cpu, ram, tcp, i) => {
		rows[i] = {time, cpu, ram, tcp, scaledTcp: tcp * tcpFactor};
	});
	return rows;
}

function draw(chart, data, width, height, wait) {
	// Plot has no retained data or size API. Remove its old figure before constructing the replacement.
	chart.figure?.remove();
	chart.figure = Plot.plot({
		width, height: height - 60, title: 'Server Events',
		x: {type: 'utc', label: null}, y: {grid: true, label: null},
		color: {domain: sharedLabels, range: colors, legend: true},
		marks: keys.map((key, i) => Plot.lineY(data, {x: 'time', y: key === 'tcp' ? 'scaledTcp' : key,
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
